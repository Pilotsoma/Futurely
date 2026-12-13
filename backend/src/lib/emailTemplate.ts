/**
 * Shared look for every transactional email (code, verify link, password reset, welcome).
 *
 * Built for email clients, not browsers: table layout, inline styles, system fonts,
 * a fixed 560px column for Outlook (MSO ghost table) and a fluid one elsewhere.
 * Colours follow the signed-in app's light-blue theme (DESIGN.md). A <style> block
 * adds dark-mode colours for clients that honour prefers-color-scheme (Apple Mail,
 * iOS Mail, Outlook.com via [data-ogsc]); clients that force-invert (Gmail apps)
 * get colours that still read, because nothing relies on a light background alone.
 */

const C = {
  page: '#EEF3FF',
  card: '#FFFFFF',
  border: '#DFE6F3',
  ink: '#12141A',
  inkSoft: '#5A5F6B',
  brand: '#123692',
  link: '#1D5BDC',
  codeBg: '#F2F6FF',
  footer: '#8A8F99',
}

const FONT = `-apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif`
const SUPPORT = 'support@myfuturely.ai'

export interface EmailParts {
  /** Hidden inbox preview line. */
  preheader: string
  heading: string
  /** One short paragraph under the heading. */
  intro: string
  /** A one-time code, shown in the code box. */
  code?: string
  /** A link button, for emails that need a click instead of a code. */
  action?: { label: string; url: string }
  /** Small line under the code or button. */
  note?: string
}

export interface RenderedEmail {
  html: string
  text: string
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function renderEmail(p: EmailParts): RenderedEmail {
  const codeBlock = p.code
    ? `
              <tr><td style="padding:0 0 24px 0;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;">
                  <tr><td class="fx-code" style="background-color:${C.codeBg};border:1px solid ${C.border};border-radius:12px;padding:20px;font-family:${FONT};font-size:36px;line-height:40px;font-weight:600;letter-spacing:0.12em;color:${C.brand};font-variant-numeric:tabular-nums;font-feature-settings:'tnum';mso-line-height-rule:exactly;">${esc(p.code)}</td></tr>
                </table>
              </td></tr>`
    : ''

  const actionBlock = p.action
    ? `
              <tr><td style="padding:0 0 20px 0;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;">
                  <tr><td class="fx-btn" bgcolor="${C.brand}" style="background-color:${C.brand};border-radius:10px;">
                    <a href="${esc(p.action.url)}" class="fx-btn-a" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:10px;">${esc(p.action.label)}</a>
                  </td></tr>
                </table>
              </td></tr>
              <tr><td class="fx-soft" style="padding:0 0 24px 0;font-family:${FONT};font-size:13px;line-height:20px;color:${C.inkSoft};">
                Button not working? Paste this link into your browser:<br>
                <a href="${esc(p.action.url)}" class="fx-link" style="color:${C.link};text-decoration:underline;word-break:break-all;">${esc(p.action.url)}</a>
              </td></tr>`
    : ''

  const noteBlock = p.note
    ? `
              <tr><td class="fx-soft" style="font-family:${FONT};font-size:14px;line-height:21px;color:${C.inkSoft};">${esc(p.note)}</td></tr>`
    : ''

  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="x-apple-disable-message-reformatting">
<title>${esc(p.heading)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  body { margin:0; padding:0; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table { border-collapse:collapse; }
  a[x-apple-data-detectors] { color:inherit !important; text-decoration:none !important; }
  @media only screen and (max-width:600px) {
    .fx-pad { padding:28px 24px !important; }
    .fx-outer { padding:16px 12px !important; }
    .fx-code { font-size:30px !important; line-height:34px !important; }
  }
  @media (prefers-color-scheme: dark) {
    .fx-page { background-color:#0D1220 !important; }
    .fx-card { background-color:#151C2E !important; border-color:#27314A !important; }
    .fx-brand, .fx-code { color:#B9CBFF !important; }
    .fx-code { background-color:#1B2540 !important; border-color:#2E3A5A !important; }
    .fx-ink { color:#E8ECF5 !important; }
    .fx-soft { color:#A7AEBD !important; }
    .fx-foot { color:#8A91A3 !important; }
    .fx-link { color:#8FB0FF !important; }
    .fx-btn { background-color:#3D63D8 !important; }
  }
  [data-ogsc] .fx-brand, [data-ogsc] .fx-code { color:#B9CBFF !important; }
  [data-ogsc] .fx-ink { color:#E8ECF5 !important; }
  [data-ogsc] .fx-soft { color:#A7AEBD !important; }
  [data-ogsc] .fx-link { color:#8FB0FF !important; }
  [data-ogsb] .fx-page { background-color:#0D1220 !important; }
  [data-ogsb] .fx-card { background-color:#151C2E !important; }
  [data-ogsb] .fx-code { background-color:#1B2540 !important; }
</style>
</head>
<body class="fx-page" style="margin:0;padding:0;background-color:${C.page};">
  <div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${C.page};">${esc(p.preheader)}${'&#847;&zwnj;&nbsp;'.repeat(60)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="fx-page" bgcolor="${C.page}" style="background-color:${C.page};">
    <tr><td align="center" class="fx-outer" style="padding:40px 16px;">
      <!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;border-collapse:separate;">
        <tr><td class="fx-card" bgcolor="${C.card}" style="background-color:${C.card};border:1px solid ${C.border};border-radius:16px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr><td class="fx-pad" align="left" style="padding:40px;text-align:left;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr><td class="fx-brand" style="padding:0 0 28px 0;font-family:${FONT};font-size:20px;line-height:24px;font-weight:600;color:${C.brand};letter-spacing:-0.01em;">myFuturely</td></tr>
              <tr><td class="fx-brand" style="padding:0 0 10px 0;font-family:${FONT};font-size:24px;line-height:30px;font-weight:600;color:${C.brand};letter-spacing:-0.01em;">${esc(p.heading)}</td></tr>
              <tr><td class="fx-ink" style="padding:0 0 24px 0;font-family:${FONT};font-size:16px;line-height:24px;color:${C.ink};">${esc(p.intro)}</td></tr>${codeBlock}${actionBlock}${noteBlock}
              </table>
            </td></tr>
          </table>
        </td></tr>
        <tr><td class="fx-foot" align="left" style="padding:20px 8px 0 8px;font-family:${FONT};font-size:12px;line-height:18px;color:${C.footer};text-align:left;">
          myFuturely &middot; <a href="mailto:${SUPPORT}" class="fx-link" style="color:${C.link};text-decoration:none;">${SUPPORT}</a>
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`

  const text = [
    'myFuturely',
    '',
    p.heading,
    '',
    p.intro,
    ...(p.code ? ['', p.code] : []),
    ...(p.action ? ['', `${p.action.label}: ${p.action.url}`] : []),
    ...(p.note ? ['', p.note] : []),
    '',
    '--',
    `myFuturely · ${SUPPORT}`,
  ].join('\n')

  return { html, text }
}

// ── The emails ───────────────────────────────────────────────────────────────

export function codeEmail(code: string, minutes: number): RenderedEmail & { subject: string } {
  return {
    subject: `${code} is your myFuturely code`,
    ...renderEmail({
      preheader: `Your code expires in ${minutes} minutes.`,
      heading: 'Your sign-in code',
      intro: `Enter this code to finish signing in. It expires in ${minutes} minutes.`,
      code,
      note: 'Didn\'t request this? You can ignore this email. Your account is safe.',
    }),
  }
}

export function verifyEmail(url: string, hours: number): RenderedEmail & { subject: string } {
  return {
    subject: 'Verify your myFuturely email',
    ...renderEmail({
      preheader: `This link expires in ${hours} hours.`,
      heading: 'Verify your email',
      intro: `Confirm this is your email address to finish setting up myFuturely. The link expires in ${hours} hours.`,
      action: { label: 'Verify email', url },
      note: 'Didn\'t create an account? You can ignore this email.',
    }),
  }
}

export function resetEmail(url: string, minutes: number): RenderedEmail & { subject: string } {
  return {
    subject: 'Reset your myFuturely password',
    ...renderEmail({
      preheader: `This link expires in ${minutes} minutes.`,
      heading: 'Reset your password',
      intro: `We got a request to reset your password. The link expires in ${minutes} minutes.`,
      action: { label: 'Reset password', url },
      note: 'Didn\'t request this? You can ignore this email. Your password won\'t change.',
    }),
  }
}

/** Ready for use; not sent anywhere yet. */
export function welcomeEmail(appUrl: string, name?: string | null): RenderedEmail & { subject: string } {
  return {
    subject: 'Welcome to myFuturely',
    ...renderEmail({
      preheader: 'Your account is ready.',
      heading: name ? `Welcome, ${name}` : 'Welcome to myFuturely',
      intro: 'Your account is ready. Your grades, planner and college list are waiting for you.',
      action: { label: 'Open myFuturely', url: appUrl },
    }),
  }
}
