// functions/api/lib/auth-handlers.ts
import { error, json } from './response';
import { isValidHomeroom } from './homeroom';
import {
  buildClearOAuthStateCookie,
  buildOAuthErrorRedirect,
  buildOAuthLoginRedirect,
  buildOAuthSuccessRedirect,
  exchangeOAuthCode,
  parseOAuthCallback,
  type OAuthProvider,
} from './oauth';
import { createAndSendOtp, verifyOtpChallenge } from './email-otp';
import {
  buildClearUserSessionCookie,
  buildUserSessionCookie,
  getAuthenticatedUser,
  identityFromUser,
  isValidEmail,
} from './user-auth';
import {
  createUser,
  getUserByEmail,
  getUserByProviderSub,
  isProfileComplete,
  toPublicUser,
  touchUserLogin,
  updateUserProfile,
  type User,
} from './users-db';

interface AuthEnv {
  DB: D1Database;
  SESSION_SECRET: string;
  EMAIL?: SendEmail;
  AUTH_EMAIL_FROM?: string;
  AUTH_EMAIL_FROM_NAME?: string;
  RESEND_API_KEY?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  MICROSOFT_OAUTH_CLIENT_ID?: string;
  MICROSOFT_OAUTH_CLIENT_SECRET?: string;
}

/** Returns request origin for redirects. */
function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  return url.origin;
}

/** Returns whether request is HTTPS. */
function isSecureRequest(request: Request): boolean {
  return new URL(request.url).protocol === 'https:';
}

/** GET /api/auth/session */
export async function handleAuthSession(request: Request, env: AuthEnv): Promise<Response> {
  const user = await getAuthenticatedUser(request, env);
  if (!user) return json({ authenticated: false, user: null });
  return json({ authenticated: true, user: toPublicUser(user) });
}

/** POST /api/auth/logout */
export function handleAuthLogout(): Response {
  return json({ ok: true }, 200, { 'Set-Cookie': buildClearUserSessionCookie() });
}

/** POST /api/auth/email/send-code */
export async function handleAuthSendCode(request: Request, env: AuthEnv): Promise<Response> {
  const body = await request.json<{
    email: string;
    mode: 'login' | 'signup';
    homeroom?: string;
    student_number?: number;
    student_name?: string;
  }>();

  if (!body.email?.trim()) return error('メールアドレスは必須です');
  if (!isValidEmail(body.email)) return error('メールアドレスの形式が正しくありません');
  if (body.mode !== 'login' && body.mode !== 'signup') return error('mode が不正です');

  const result = await createAndSendOtp(env, body);
  if ('error' in result) return error(result.error, result.status ?? 400);
  return json({ ok: true, message: '認証コードを送信しました' });
}

/** POST /api/auth/email/verify */
export async function handleAuthVerifyCode(request: Request, env: AuthEnv): Promise<Response> {
  const body = await request.json<{ email: string; code: string }>();
  if (!body.email?.trim() || !body.code?.trim()) {
    return error('メールアドレスと認証コードは必須です');
  }
  if (!isValidEmail(body.email)) return error('メールアドレスの形式が正しくありません');

  const verified = await verifyOtpChallenge(env, body.email, body.code);
  if ('error' in verified) return error(verified.error, verified.status ?? 400);

  const { challenge } = verified;
  let user: User | null = null;

  if (challenge.mode === 'signup') {
    user = await createUser(env.DB, {
      id: crypto.randomUUID(),
      email: challenge.email,
      password_hash: null,
      provider: 'email',
      provider_sub: null,
      homeroom: challenge.homeroom!,
      student_number: challenge.student_number!,
      student_name: challenge.student_name!,
      created_at: new Date().toISOString(),
    });
  } else {
    user = await getUserByEmail(env.DB, challenge.email);
    if (!user || user.provider !== 'email') {
      return error('ログインに失敗しました', 401);
    }
    await touchUserLogin(env.DB, user.id);
  }

  const cookie = await buildUserSessionCookie(env, user.id, isSecureRequest(request));
  return json({ ok: true, user: toPublicUser(user) }, 200, { 'Set-Cookie': cookie });
}

/** PATCH /api/auth/profile */
export async function handleAuthProfile(request: Request, env: AuthEnv): Promise<Response> {
  const user = await getAuthenticatedUser(request, env);
  if (!user) return error('ログインが必要です', 401);

  const body = await request.json<{
    homeroom: string;
    student_number: number;
    student_name: string;
  }>();

  if (!body.homeroom || !body.student_number || !body.student_name?.trim()) {
    return error('ホームルーム・出席番号・名前は必須です');
  }
  if (!isValidHomeroom(String(body.homeroom))) {
    return error('ホームルームは 101〜109、201〜209、301〜309 から選択してください');
  }

  const updated = await updateUserProfile(env.DB, user.id, {
    homeroom: String(body.homeroom),
    student_number: Number(body.student_number),
    student_name: String(body.student_name).trim(),
  });
  if (!updated) return error('プロフィール更新に失敗しました', 500);

  return json({ ok: true, user: toPublicUser(updated) });
}

/** GET /api/auth/:provider/login */
export async function handleOAuthLoginStart(
  request: Request,
  env: AuthEnv,
  provider: OAuthProvider
): Promise<Response> {
  const url = new URL(request.url);
  const mode = url.searchParams.get('mode') === 'signup' ? 'signup' : 'login';
  return buildOAuthLoginRedirect(env, provider, requestOrigin(request), mode);
}

/** GET /api/auth/:provider/callback */
export async function handleOAuthCallback(
  request: Request,
  env: AuthEnv,
  provider: OAuthProvider
): Promise<Response> {
  const origin = requestOrigin(request);
  const secure = isSecureRequest(request);
  const clearState = buildClearOAuthStateCookie();

  const parsed = await parseOAuthCallback(env, request, provider);
  if ('error' in parsed) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: buildOAuthErrorRedirect(origin, parsed.error),
        'Set-Cookie': clearState,
      },
    });
  }

  try {
    const info = await exchangeOAuthCode(
      env,
      provider,
      parsed.code,
      parsed.payload.codeVerifier,
      origin
    );

    let user = await getUserByProviderSub(env.DB, provider, info.sub);

    if (!user) {
      const byEmail = await getUserByEmail(env.DB, info.email);
      if (byEmail) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: buildOAuthErrorRedirect(
              origin,
              'このメールアドレスは別の方法で登録されています。メールログインをお試しください'
            ),
            'Set-Cookie': clearState,
          },
        });
      }

      if (parsed.payload.mode === 'login') {
        user = await createUser(env.DB, {
          id: crypto.randomUUID(),
          email: info.email.toLowerCase(),
          password_hash: null,
          provider,
          provider_sub: info.sub,
          homeroom: null,
          student_number: null,
          student_name: info.name?.trim() || null,
          created_at: new Date().toISOString(),
        });
      } else {
        user = await createUser(env.DB, {
          id: crypto.randomUUID(),
          email: info.email.toLowerCase(),
          password_hash: null,
          provider,
          provider_sub: info.sub,
          homeroom: null,
          student_number: null,
          student_name: info.name?.trim() || null,
          created_at: new Date().toISOString(),
        });
      }
    } else {
      await touchUserLogin(env.DB, user.id);
    }

    const cookie = await buildUserSessionCookie(env, user.id, secure);
    const location = buildOAuthSuccessRedirect(origin, isProfileComplete(user));
    const headers = new Headers({ Location: location });
    headers.append('Set-Cookie', cookie);
    headers.append('Set-Cookie', clearState);

    return new Response(null, { status: 302, headers });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'OAuth ログインに失敗しました';
    return new Response(null, {
      status: 302,
      headers: {
        Location: buildOAuthErrorRedirect(origin, message),
        'Set-Cookie': clearState,
      },
    });
  }
}

/** Resolves reservation identity from logged-in user or request body. */
export function resolveReservationIdentity(
  user: User | null,
  body: { homeroom?: string; student_number?: number; student_name?: string }
): { homeroom: string; student_number: number; student_name: string } | { error: string } {
  const fromProfile = user ? identityFromUser(user) : null;
  if (fromProfile) return fromProfile;

  if (!body.homeroom || !body.student_number || !body.student_name?.trim()) {
    return { error: 'ホームルーム・出席番号・名前を入力してください' };
  }

  return {
    homeroom: String(body.homeroom),
    student_number: Number(body.student_number),
    student_name: String(body.student_name).trim(),
  };
}

/** Checks whether the caller may access a reservation. */
export function canAccessReservation(
  user: User | null,
  reservation: { user_id: string | null; homeroom: string; student_number: number; student_name: string },
  identity?: { homeroom: string; student_number: number; student_name: string }
): boolean {
  if (user && reservation.user_id && reservation.user_id === user.id) return true;

  const profile = user ? identityFromUser(user) : null;
  if (
    profile &&
    reservation.homeroom === profile.homeroom &&
    reservation.student_number === profile.student_number &&
    reservation.student_name === profile.student_name
  ) {
    return true;
  }

  if (!identity) return false;
  return (
    reservation.homeroom === identity.homeroom &&
    reservation.student_number === identity.student_number &&
    reservation.student_name === identity.student_name
  );
}
