// functions/api/lib/auth.ts
import { SESSION_COOKIE, SESSION_MAX_AGE } from './constants';

interface Env {
  SESSION_SECRET: string;
  ADMIN_PASSWORD: string;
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

/** Imports HMAC key for signing. */
async function getHmacKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/** Creates a signed session token. */
export async function createSessionToken(env: Env): Promise<string> {
  const payload = JSON.stringify({ admin: true, exp: Date.now() + SESSION_MAX_AGE * 1000 });
  const payloadB64 = toBase64Url(new TextEncoder().encode(payload));
  const key = await getHmacKey(env.SESSION_SECRET);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  return `${payloadB64}.${toBase64Url(new Uint8Array(sig))}`;
}

/** Verifies a session token and returns whether it is valid. */
export async function verifySessionToken(token: string, env: Env): Promise<boolean> {
  const parts = token.split('.');
  if (parts.length !== 2) return false;

  const [payloadB64, sigB64] = parts;
  const key = await getHmacKey(env.SESSION_SECRET);
  const sig = fromBase64Url(sigB64);
  const valid = await crypto.subtle.verify('HMAC', key, sig, new TextEncoder().encode(payloadB64));
  if (!valid) return false;

  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64)));
    return payload.admin === true && typeof payload.exp === 'number' && payload.exp > Date.now();
  } catch {
    return false;
  }
}

/** Extracts session token from Cookie header. */
export function getSessionFromCookie(request: Request): string | null {
  const cookie = request.headers.get('Cookie');
  if (!cookie) return null;
  const match = cookie.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return match ? decodeURIComponent(match.slice(SESSION_COOKIE.length + 1)) : null;
}

/** Builds Set-Cookie header for a new session. */
export async function buildSessionCookie(env: Env, secure: boolean): Promise<string> {
  const token = await createSessionToken(env);
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Strict',
    `Max-Age=${SESSION_MAX_AGE}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/** Builds Set-Cookie header to clear session. */
export function buildClearSessionCookie(): string {
  return `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0`;
}

/** Validates admin password. */
export function validatePassword(password: string, env: Env): boolean {
  return password === env.ADMIN_PASSWORD;
}

/** Checks if request has valid admin session. */
export async function isAdmin(request: Request, env: Env): Promise<boolean> {
  const token = getSessionFromCookie(request);
  if (!token) return false;
  return verifySessionToken(token, env);
}
