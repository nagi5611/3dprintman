// functions/api/lib/user-auth.ts
import { SESSION_MAX_AGE, USER_SESSION_COOKIE } from './constants';
import type { User } from './users-db';
import { getUserById, isProfileComplete } from './users-db';

interface Env {
  SESSION_SECRET: string;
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
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/** Creates a signed user session token. */
export async function createUserSessionToken(env: Env, userId: string): Promise<string> {
  const payload = JSON.stringify({ userId, exp: Date.now() + SESSION_MAX_AGE * 1000 });
  const payloadB64 = toBase64Url(new TextEncoder().encode(payload));
  const key = await getHmacKey(env.SESSION_SECRET);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  return `${payloadB64}.${toBase64Url(new Uint8Array(sig))}`;
}

/** Verifies a user session token and returns userId if valid. */
export async function verifyUserSessionToken(token: string, env: Env): Promise<string | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payloadB64, sigB64] = parts;
  const key = await getHmacKey(env.SESSION_SECRET);
  const sig = fromBase64Url(sigB64);
  const valid = await crypto.subtle.verify('HMAC', key, sig, new TextEncoder().encode(payloadB64));
  if (!valid) return null;

  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64)));
    if (typeof payload.userId !== 'string' || typeof payload.exp !== 'number') return null;
    if (payload.exp <= Date.now()) return null;
    return payload.userId;
  } catch {
    return null;
  }
}

/** Extracts user session token from Cookie header. */
export function getUserSessionFromCookie(request: Request): string | null {
  const cookie = request.headers.get('Cookie');
  if (!cookie) return null;
  const match = cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${USER_SESSION_COOKIE}=`));
  return match ? decodeURIComponent(match.slice(USER_SESSION_COOKIE.length + 1)) : null;
}

/** Builds Set-Cookie header for a user session. */
export async function buildUserSessionCookie(
  env: Env,
  userId: string,
  secure: boolean
): Promise<string> {
  const token = await createUserSessionToken(env, userId);
  const parts = [
    `${USER_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${SESSION_MAX_AGE}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/** Builds Set-Cookie header to clear user session. */
export function buildClearUserSessionCookie(): string {
  return `${USER_SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}

/** Loads the authenticated user from the request, if any. */
export async function getAuthenticatedUser(
  request: Request,
  env: Env & { DB: D1Database }
): Promise<User | null> {
  const token = getUserSessionFromCookie(request);
  if (!token) return null;
  const userId = await verifyUserSessionToken(token, env);
  if (!userId) return null;
  return getUserById(env.DB, userId);
}

/** Hashes a password with PBKDF2. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    key,
    256
  );
  return `${toBase64Url(salt)}.${toBase64Url(new Uint8Array(bits))}`;
}

/** Verifies a password against a stored hash. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [saltB64, hashB64] = stored.split('.');
  if (!saltB64 || !hashB64) return false;
  const salt = fromBase64Url(saltB64);
  const expected = fromBase64Url(hashB64);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    key,
    256
  );
  const actual = new Uint8Array(bits);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

/** Validates email format. */
export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

/** Returns identity fields from user profile when complete. */
export function identityFromUser(user: User): {
  homeroom: string;
  student_number: number;
  student_name: string;
} | null {
  if (!isProfileComplete(user)) return null;
  return {
    homeroom: user.homeroom!,
    student_number: user.student_number!,
    student_name: user.student_name!.trim(),
  };
}
