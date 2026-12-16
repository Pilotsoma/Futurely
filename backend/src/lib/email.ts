import nodemailer from 'nodemailer'

interface MailOptions {
  to: string
  subject: string
  html: string
  /** Plain-text version, sent alongside the HTML. */
  text?: string
}

/** No provider may hold a request longer than this: a hung send would outlast the app's 30s fetch. */
const SEND_TIMEOUT_MS = 10_000

/** A send that failed: timedOut when the provider did not answer in time. Never carries the address. */
export class EmailSendError extends Error {
  constructor(public provider: string, public timedOut: boolean, public status?: number) {
    super(`${provider} ${timedOut ? 'timed out' : `failed${status ? ` (${status})` : ''}`}`)
  }
}

async function post(provider: string, url: string, init: RequestInit): Promise<void> {
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(SEND_TIMEOUT_MS) })
  } catch (err) {
    const name = (err as { name?: string })?.name
    throw new EmailSendError(provider, name === 'TimeoutError' || name === 'AbortError')
  }
  if (!res.ok) {
    await res.text().catch(() => '')
    throw new EmailSendError(provider, false, res.status)
  }
}

// Brevo transactional email API (https://developers.brevo.com/reference/sendtransacemail).
// The sender address must be a verified sender or domain in the Brevo account.
function parseFrom(from: string): { name?: string; email: string } {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/)
  if (m) return { ...(m[1].trim() ? { name: m[1].trim() } : {}), email: m[2].trim() }
  return { email: from.trim() }
}

async function sendViaBrevo(opts: MailOptions): Promise<void> {
  const from = process.env.BREVO_FROM ?? process.env.SMTP_FROM ?? '"myFuturely" <noreply@myfuturely.ai>'

  await post('Brevo', 'https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': process.env.BREVO_API_KEY as string,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify({
      sender: parseFrom(from),
      to: [{ email: opts.to }],
      subject: opts.subject,
      htmlContent: opts.html,
      ...(opts.text ? { textContent: opts.text } : {}),
    }),
  })
}

// Use Resend's HTTP API when the API key is present — more reliable than SMTP
// in serverless environments (no TLS handshake, no connection timeout).
async function sendViaResend(opts: MailOptions): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY ?? process.env.SMTP_PASS
  const from = process.env.SMTP_FROM ?? 'myFuturely <onboarding@resend.dev>'

  await post('Resend', 'https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from, to: [opts.to], subject: opts.subject, html: opts.html, ...(opts.text ? { text: opts.text } : {}) }),
  })
}

async function sendViaSMTP(opts: MailOptions): Promise<void> {
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? '587'),
    secure: process.env.SMTP_SECURE === 'true',
    connectionTimeout: SEND_TIMEOUT_MS,
    greetingTimeout: SEND_TIMEOUT_MS,
    socketTimeout: SEND_TIMEOUT_MS,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  })
  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? '"myFuturely" <noreply@myfuturely.ai>',
    ...opts,
  })
}

export async function sendEmail(opts: MailOptions): Promise<void> {
  // Prefer Resend HTTP API (works reliably in Vercel serverless)
  const useResend =
    process.env.RESEND_API_KEY ||
    process.env.SMTP_HOST === 'smtp.resend.com' ||
    (process.env.SMTP_PASS ?? '').startsWith('re_')

  // Resend first when it is set; if it fails or does not answer, Brevo when that is set too.
  if (useResend) {
    try {
      await sendViaResend(opts)
      return
    } catch (err) {
      if (!process.env.BREVO_API_KEY) throw err
      console.warn(`[EMAIL] ${err instanceof Error ? err.message : 'Resend failed'}; trying Brevo`)
    }
  }

  if (process.env.BREVO_API_KEY) {
    await sendViaBrevo(opts)
    return
  }

  if (process.env.SMTP_HOST) {
    await sendViaSMTP(opts)
    return
  }

  // No email provider configured — log the full content for local dev so
  // OTP codes and links are still visible in the terminal.
  console.log(`[EMAIL] Not configured. To=${opts.to} Subject="${opts.subject}"\n${opts.html}`)
}
