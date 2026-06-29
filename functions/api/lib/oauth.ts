// functions/api/lib/oauth.ts
import { OAUTH_STATE_COOKIE, OAUTH_STATE_MAX_AGE } from './constants';

export type OAuthProvider = 'google' | 'microsoft';

interface Env {
  SESSION_SECRET: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  MICROSOFT_OAUTH_CLIENT_ID?: string;
  MICROSOFT_OAUTH_CLIENT_SECRET?: string;
}

interface OAuthStatePayload {
  provider: OAuthProvider;
  state: string;
  codeVerifier: string;
  mode: 'login' | 'signup';
  exp: number;
}

const PROVIDER_CONFIG: Record<
  OAuthProvider,
  {
    authorizeUrl: string;
    tokenUrl: string;
    userInfoUrl: string;
    scope: string;
  }
> = {
  google: {
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    userInfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid email profile',
  },
  microsoft: {
    authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    userInfoUrl: 'https://graph.microsoft.com/oidc/userinfo',
    scope: 'openid email profile',
  },
};

/** Returns whether OAuth credentials are configured for a provider. */
export function isOAuthConfigured(env: Env, provider: OAuthProvider): boolean {
  if (provider === 'google') {
    return Boolean(env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET);
  }
  return Boolean(env.MICROSOFT_OAUTH_CLIENT_ID && env.MICROSOFT_OAUTH_CLIENT_SECRET);
}

/** Encodes bytes to base64url. */
function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Decodes base64url to bytes. */
function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Imports HMAC key for signing OAuth state. */
async function getHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/** Generates a PKCE code verifier. */
function generateCodeVerifier(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/** Creates a PKCE code challenge from a verifier. */
async function generateCodeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return toBase64Url(new Uint8Array(digest));
}

/** Signs and serializes OAuth state for cookie storage. */
async function signOAuthState(env: Env, payload: OAuthStatePayload): Promise<string> {
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await getHmacKey(env.SESSION_SECRET);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  return `${payloadB64}.${toBase64Url(new Uint8Array(sig))}`;
}

/** Verifies and parses OAuth state from cookie value. */
async function verifyOAuthState(env: Env, token: string): Promise<OAuthStatePayload | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const key = await getHmacKey(env.SESSION_SECRET);
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    fromBase64Url(sigB64),
    new TextEncoder().encode(payloadB64)
  );
  if (!valid) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64))) as OAuthStatePayload;
    if (payload.exp <= Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Reads OAuth state from request cookies. */
export function getOAuthStateFromCookie(request: Request): string | null {
  const cookie = request.headers.get('Cookie');
  if (!cookie) return null;
  const match = cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${OAUTH_STATE_COOKIE}=`));
  return match ? decodeURIComponent(match.slice(OAUTH_STATE_COOKIE.length + 1)) : null;
}

/** Builds redirect response to OAuth provider authorization page. */
export async function buildOAuthLoginRedirect(
  env: Env,
  provider: OAuthProvider,
  origin: string,
  mode: 'login' | 'signup'
): Promise<Response> {
  if (!isOAuthConfigured(env, provider)) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${origin}/login/?auth_error=${encodeURIComponent(`${provider} OAuth が未設定です`)}`,
      },
    });
  }

  const config = PROVIDER_CONFIG[provider];
  const state = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = await generateCodeChallenge(codeVerifier);
  const redirectUri = `${origin}/api/auth/${provider}/callback`;

  const payload: OAuthStatePayload = {
    provider,
    state,
    codeVerifier,
    mode,
    exp: Date.now() + OAUTH_STATE_MAX_AGE * 1000,
  };
  const signedState = await signOAuthState(env, payload);
  const secure = origin.startsWith('https://');

  const params = new URLSearchParams({
    client_id: provider === 'google' ? env.GOOGLE_OAUTH_CLIENT_ID! : env.MICROSOFT_OAUTH_CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: config.scope,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  if (provider === 'google') params.set('access_type', 'online');
  if (provider === 'microsoft') params.set('response_mode', 'query');

  const cookieParts = [
    `${OAUTH_STATE_COOKIE}=${encodeURIComponent(signedState)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${OAUTH_STATE_MAX_AGE}`,
  ];
  if (secure) cookieParts.push('Secure');

  return new Response(null, {
    status: 302,
    headers: {
      Location: `${config.authorizeUrl}?${params.toString()}`,
      'Set-Cookie': cookieParts.join('; '),
    },
  });
}

/** Clears OAuth state cookie header value. */
export function buildClearOAuthStateCookie(): string {
  return `${OAUTH_STATE_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}

interface OAuthUserInfo {
  sub: string;
  email: string;
  name?: string;
}

/** Exchanges authorization code for tokens and fetches user info. */
export async function exchangeOAuthCode(
  env: Env,
  provider: OAuthProvider,
  code: string,
  codeVerifier: string,
  origin: string
): Promise<OAuthUserInfo> {
  const config = PROVIDER_CONFIG[provider];
  const redirectUri = `${origin}/api/auth/${provider}/callback`;
  const clientId =
    provider === 'google' ? env.GOOGLE_OAUTH_CLIENT_ID! : env.MICROSOFT_OAUTH_CLIENT_ID!;
  const clientSecret =
    provider === 'google'
      ? env.GOOGLE_OAUTH_CLIENT_SECRET!
      : env.MICROSOFT_OAUTH_CLIENT_SECRET!;

  const tokenRes = await fetch(config.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      client_secret: clientSecret,
      code_verifier: codeVerifier,
    }),
  });

  if (!tokenRes.ok) {
    throw new Error('OAuth トークン取得に失敗しました');
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) throw new Error('OAuth アクセストークンがありません');

  const userRes = await fetch(config.userInfoUrl, {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!userRes.ok) throw new Error('OAuth ユーザー情報の取得に失敗しました');

  const info = (await userRes.json()) as Record<string, string>;
  const sub = info.sub;
  const email = info.email;
  if (!sub || !email) throw new Error('OAuth ユーザー情報が不足しています');

  return { sub, email, name: info.name };
}

/** Validates OAuth callback query params against stored state. */
export async function parseOAuthCallback(
  env: Env,
  request: Request,
  provider: OAuthProvider
): Promise<{ payload: OAuthStatePayload; code: string } | { error: string }> {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const oauthError = url.searchParams.get('error');

  if (oauthError) return { error: `OAuth がキャンセルされました (${oauthError})` };
  if (!code || !state) return { error: 'OAuth パラメータが不足しています' };

  const cookieValue = getOAuthStateFromCookie(request);
  if (!cookieValue) return { error: 'OAuth セッションが見つかりません' };

  const payload = await verifyOAuthState(env, cookieValue);
  if (!payload || payload.provider !== provider || payload.state !== state) {
    return { error: 'OAuth 状態が無効です' };
  }

  return { payload, code };
}

/** Builds redirect URL after successful OAuth login. */
export function buildOAuthSuccessRedirect(origin: string, profileComplete: boolean): string {
  const param = profileComplete ? 'auth_success=1' : 'auth_profile=1';
  return `${origin}/login/?${param}`;
}

/** Builds redirect URL after OAuth failure. */
export function buildOAuthErrorRedirect(origin: string, message: string): string {
  return `${origin}/login/?auth_error=${encodeURIComponent(message)}`;
}
