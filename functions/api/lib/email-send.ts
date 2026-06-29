// functions/api/lib/email-send.ts

interface EmailEnv {
  /** @deprecated Cloudflare Email Sending binding (optional fallback) */
  EMAIL?: SendEmail;
  AUTH_EMAIL_FROM?: string;
  AUTH_EMAIL_FROM_NAME?: string;
  RESEND_API_KEY?: string;
}

/** Returns whether transactional email sending is configured. */
export function isEmailSendingConfigured(env: EmailEnv): boolean {
  if (!env.AUTH_EMAIL_FROM?.trim()) return false;
  return Boolean(env.RESEND_API_KEY || env.EMAIL);
}

/** Sends email via Resend HTTP API. */
async function sendViaResend(
  env: EmailEnv,
  to: string,
  subject: string,
  text: string,
  html: string
): Promise<void> {
  const fromName = env.AUTH_EMAIL_FROM_NAME ?? '松山南高校 3D印刷予約';
  const from = `${fromName} <${env.AUTH_EMAIL_FROM!}>`;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      text,
      html,
    }),
  });

  if (!response.ok) {
    let detail = '';
    try {
      const body = (await response.json()) as { message?: string };
      detail = body.message ? `: ${body.message}` : '';
    } catch {
      /* ignore */
    }
    throw new Error(`メール送信に失敗しました${detail}`);
  }
}

/** Sends email via Cloudflare Email Sending binding (legacy fallback). */
async function sendViaCloudflare(
  env: EmailEnv,
  to: string,
  subject: string,
  text: string,
  html: string
): Promise<void> {
  const fromName = env.AUTH_EMAIL_FROM_NAME ?? '松山南高校 3D印刷予約';
  await env.EMAIL!.send({
    to,
    from: { email: env.AUTH_EMAIL_FROM!, name: fromName },
    subject,
    text,
    html,
  });
}

/** Sends a 6-digit authentication code email. */
export async function sendAuthCodeEmail(env: EmailEnv, to: string, code: string): Promise<void> {
  if (!env.AUTH_EMAIL_FROM?.trim()) {
    throw new Error('送信元メールアドレス (AUTH_EMAIL_FROM) が未設定です');
  }

  if (!isEmailSendingConfigured(env)) {
    throw new Error(
      'メール送信が未設定です。Resend API キー (RESEND_API_KEY) を設定してください'
    );
  }

  const subject = `認証コード: ${code}`;
  const text = `3D印刷予約サイトの認証コードは ${code} です。\n\n10分間有効です。心当たりがない場合はこのメールを無視してください。`;
  const html = `<p>3D印刷予約サイトの認証コード:</p><p style="font-size:24px;font-weight:bold;letter-spacing:4px">${code}</p><p>10分間有効です。心当たりがない場合はこのメールを無視してください。</p>`;

  if (env.RESEND_API_KEY) {
    await sendViaResend(env, to, subject, text, html);
    return;
  }

  await sendViaCloudflare(env, to, subject, text, html);
}
