// functions/api/lib/dev-auth.ts
import { DEV_SESSION_COOKIE, SESSION_MAX_AGE } from './constants';

interface Env {
  SESSION_SECRET: string;
  DEV_PASSWORD?: string;
}

/** Temporary default dev password until DEV_PASSWORD is configured. */
const TEMP_DEV_PASSWORD = '1234';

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

/** Imports HMAC key for signing. */
async function getHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/** Creates a signed developer session token. */
export async function createDevSessionToken(env: Env): Promise<string> {
  const payload = JSON.stringify({ dev: true, exp: Date.now() + SESSION_MAX_AGE * 1000 });
  const payloadB64 = toBase64Url(new TextEncoder().encode(payload));
  const key = await getHmacKey(env.SESSION_SECRET);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  return `${payloadB64}.${toBase64Url(new Uint8Array(sig))}`;
}

/** Verifies a developer session token. */
export async function verifyDevSessionToken(token: string, env: Env): Promise<boolean> {
  const parts = token.split('.');
  if (parts.length !== 2) return false;

  const [payloadB64, sigB64] = parts;
  const key = await getHmacKey(env.SESSION_SECRET);
  const sig = fromBase64Url(sigB64);
  const valid = await crypto.subtle.verify('HMAC', key, sig, new TextEncoder().encode(payloadB64));
  if (!valid) return false;

  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64)));
    return payload.dev === true && typeof payload.exp === 'number' && payload.exp > Date.now();
  } catch {
    return false;
  }
}

/** Extracts developer session token from Cookie header. */
export function getDevSessionFromCookie(request: Request): string | null {
  const cookie = request.headers.get('Cookie');
  if (!cookie) return null;
  const match = cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${DEV_SESSION_COOKIE}=`));
  return match ? decodeURIComponent(match.slice(DEV_SESSION_COOKIE.length + 1)) : null;
}

/** Builds Set-Cookie header for a developer session. */
export async function buildDevSessionCookie(env: Env, secure: boolean): Promise<string> {
  const token = await createDevSessionToken(env);
  const parts = [
    `${DEV_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Strict',
    `Max-Age=${SESSION_MAX_AGE}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/** Builds Set-Cookie header to clear developer session. */
export function buildClearDevSessionCookie(): string {
  return `${DEV_SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0`;
}

/** Validates developer site password. */
export function validateDevPassword(password: string, env: Env): boolean {
  const expected = env.DEV_PASSWORD?.trim() || TEMP_DEV_PASSWORD;
  return password === expected;
}

/** Checks if request has a valid developer session. */
export async function isDevAuthenticated(request: Request, env: Env): Promise<boolean> {
  const token = getDevSessionFromCookie(request);
  if (!token) return false;
  return verifyDevSessionToken(token, env);
}
