// functions/api/lib/email-otp.ts
import { isValidHomeroom } from './homeroom';
import { sendAuthCodeEmail } from './email-send';
import { getUserByEmail } from './users-db';

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_COOLDOWN_MS = 60 * 1000;
const OTP_LENGTH = 6;

interface OtpEnv {
  DB: D1Database;
  SESSION_SECRET: string;
  EMAIL?: SendEmail;
  AUTH_EMAIL_FROM?: string;
  AUTH_EMAIL_FROM_NAME?: string;
  RESEND_API_KEY?: string;
}

export interface OtpChallengeRow {
  id: string;
  email: string;
  code_hash: string;
  mode: 'login' | 'signup';
  homeroom: string | null;
  student_number: number | null;
  student_name: string | null;
  expires_at: string;
  created_at: string;
}

/** Hashes an OTP code for storage. */
async function hashOtpCode(secret: string, email: string, code: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${email.toLowerCase()}:${code}`)
  );
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

/** Generates a numeric OTP code. */
function generateOtpCode(): string {
  const max = 10 ** OTP_LENGTH;
  const num = crypto.getRandomValues(new Uint32Array(1))[0]! % max;
  return String(num).padStart(OTP_LENGTH, '0');
}

/** Deletes expired OTP challenges for an email. */
async function purgeExpiredChallenges(db: D1Database, email: string): Promise<void> {
  await db
    .prepare(`DELETE FROM email_otp_challenges WHERE email = ? OR expires_at < ?`)
    .bind(email.trim().toLowerCase(), new Date().toISOString())
    .run();
}

/** Returns ms until another code can be sent, or 0 if allowed. */
async function getSendCooldownMs(db: D1Database, email: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT created_at FROM email_otp_challenges
       WHERE email = ? ORDER BY created_at DESC LIMIT 1`
    )
    .bind(email.trim().toLowerCase())
    .first<{ created_at: string }>();

  if (!row) return 0;
  const elapsed = Date.now() - new Date(row.created_at).getTime();
  return Math.max(0, OTP_COOLDOWN_MS - elapsed);
}

/** Creates and sends an OTP challenge. */
export async function createAndSendOtp(
  env: OtpEnv,
  input: {
    email: string;
    mode: 'login' | 'signup';
    homeroom?: string;
    student_number?: number;
    student_name?: string;
  }
): Promise<{ ok: true } | { error: string; status?: number }> {
  const email = input.email.trim().toLowerCase();
  const existing = await getUserByEmail(env.DB, email);

  if (input.mode === 'login') {
    if (!existing || existing.provider !== 'email') {
      return { error: 'このメールアドレスは登録されていません。サインインから新規登録してください', status: 404 };
    }
  } else {
    if (existing) {
      return { error: 'このメールアドレスは既に登録されています。ログインしてください', status: 409 };
    }
    if (!input.homeroom || !input.student_number || !input.student_name?.trim()) {
      return { error: 'ホームルーム・出席番号・名前は必須です' };
    }
    if (!isValidHomeroom(String(input.homeroom))) {
      return { error: 'ホームルームは 101〜109、201〜209、301〜309 から選択してください' };
    }
  }

  await purgeExpiredChallenges(env.DB, email);

  const cooldown = await getSendCooldownMs(env.DB, email);
  if (cooldown > 0) {
    return { error: `認証コードは ${Math.ceil(cooldown / 1000)} 秒後に再送できます`, status: 429 };
  }

  const code = generateOtpCode();
  const codeHash = await hashOtpCode(env.SESSION_SECRET, email, code);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS).toISOString();

  await env.DB
    .prepare(
      `INSERT INTO email_otp_challenges (
        id, email, code_hash, mode, homeroom, student_number, student_name, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      email,
      codeHash,
      input.mode,
      input.mode === 'signup' ? String(input.homeroom) : null,
      input.mode === 'signup' ? Number(input.student_number) : null,
      input.mode === 'signup' ? String(input.student_name).trim() : null,
      expiresAt,
      now.toISOString()
    )
    .run();

  try {
    await sendAuthCodeEmail(env, email, code);
  } catch (err) {
    await env.DB.prepare(`DELETE FROM email_otp_challenges WHERE email = ?`).bind(email).run();
    const message = err instanceof Error ? err.message : 'メール送信に失敗しました';
    return { error: message, status: 503 };
  }

  return { ok: true };
}

/** Verifies OTP and returns the matching challenge. */
export async function verifyOtpChallenge(
  env: OtpEnv,
  email: string,
  code: string
): Promise<{ challenge: OtpChallengeRow } | { error: string; status?: number }> {
  const normalized = email.trim().toLowerCase();
  const row = await env.DB
    .prepare(
      `SELECT * FROM email_otp_challenges
       WHERE email = ? ORDER BY created_at DESC LIMIT 1`
    )
    .bind(normalized)
    .first<OtpChallengeRow>();

  if (!row) {
    return { error: '認証コードが見つかりません。再送してください', status: 400 };
  }

  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await env.DB.prepare(`DELETE FROM email_otp_challenges WHERE id = ?`).bind(row.id).run();
    return { error: '認証コードの有効期限が切れました。再送してください', status: 400 };
  }

  const expectedHash = await hashOtpCode(env.SESSION_SECRET, normalized, code.trim());
  if (expectedHash !== row.code_hash) {
    return { error: '認証コードが正しくありません', status: 401 };
  }

  await env.DB.prepare(`DELETE FROM email_otp_challenges WHERE id = ?`).bind(row.id).run();
  return { challenge: row };
}
