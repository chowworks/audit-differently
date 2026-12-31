import { Injectable, Logger } from '@nestjs/common'
import { INITIAL_SYSTEM_VALUES, minutesInWords } from '@ad/types'
import { confirmationConfig } from '../inbound/confirmation'

/** "December 29, 2026". */
const day = (d: Date) =>
  d.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/New_York',
  })

/** An email: plain text for every reader, and the same words laid out like the shared link's page. */
export interface Mail {
  subject: string
  text: string
  html: string
}

const NAVY = '#0b1f2e'
const INK = '#0b1f2e'
const SOFT = '#5b6b78'
const LINE = '#dfe6ec'
const GREEN = '#27b35e'

/** Every value in the HTML is escaped: a workspace, person or engagement name is someone's typing. */
const esc = (v: string) =>
  v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/**
 * The shared link page's card as an email: the wordmark on navy, a navy head with the eyebrow and title, the body,
 * the facts on grey, then the small print. Tables and inline styles only, which is what mail clients draw. No image,
 * no tracking pixel, no remote font.
 */
function frame(m: {
  preheader: string
  eyebrow: string
  title: string
  body: string
  facts: string[]
  foot: string
}) {
  const facts = m.facts.length
    ? `<tr><td style="padding:16px 32px 20px;border-top:1px solid ${LINE};background:#fafbfc">${m.facts
        .map(
          (f) =>
            `<p style="margin:0 0 6px;font-size:13px;line-height:1.5;color:#4a5a67"><span style="color:${GREEN};font-weight:700">&#10003;</span>&nbsp;&nbsp;${esc(f)}</p>`
        )
        .join('')}</td></tr>`
    : ''
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#f3f4f1;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(m.preheader)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f3f4f1"><tr><td align="center" style="padding:28px 12px">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:520px">
    <tr><td style="padding:0 4px 14px;font-size:18px;font-weight:800;color:${NAVY}">audit<span style="color:${GREEN}">/</span>differently</td></tr>
    <tr><td style="border:1px solid ${LINE};border-radius:16px;overflow:hidden;background:#ffffff">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
        <tr><td align="center" style="padding:28px 32px 24px;background:${NAVY};border-radius:16px 16px 0 0">
          <p style="margin:0 0 8px;font-size:11px;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#8fe0b0">${esc(m.eyebrow)}</p>
          <p style="margin:0;font-size:21px;font-weight:800;line-height:1.3;color:#ffffff">${esc(m.title)}</p>
        </td></tr>
        <tr><td style="padding:26px 32px 24px">${m.body}</td></tr>
        ${facts}
      </table>
    </td></tr>
    <tr><td style="padding:16px 8px 0;font-size:12px;line-height:1.5;color:#7a8994;text-align:center">${esc(m.foot)}<br>Sent by Audit Differently. No document is ever sent by email.</td></tr>
  </table>
</td></tr></table>
</body></html>`
}

export interface LinkEmail {
  to: string
  recipientName: string
  sharedBy: string
  workspaceName: string
  engagementName: string
  transactions: number
  /** A funder link's months (#237): the email names the monthly reports, not the transactions. */
  months?: number
  url: string
  expiresAt: Date
}

/** The invitation: who shared what, and the link. It never holds a record or a document, only the link (Data rules). */
export function linkEmail(e: LinkEmail): Mail {
  const n = e.months
    ? `${e.months} monthly report${e.months === 1 ? '' : 's'}`
    : `${e.transactions} transaction${e.transactions === 1 ? '' : 's'}`
  return {
    subject: `${e.workspaceName} shared ${n} with you`,
    text: [
      `Hello ${e.recipientName},`,
      '',
      `${e.sharedBy} at ${e.workspaceName} shared ${n} of ${e.engagementName} with you, with the documents behind them.`,
      '',
      'Open them here:',
      e.url,
      '',
      `When you open the link, we email a code to this address. The link works until ${day(e.expiresAt)}.`,
      '',
      'If you were not expecting this, you can ignore this email.',
      '',
      'Audit Differently',
    ].join('\n'),
    html: frame({
      preheader: `${e.sharedBy} shared ${n} of ${e.engagementName} with you.`,
      eyebrow: 'Secure shared records',
      title: `${e.workspaceName} shared ${n} with you`,
      body: `
        <p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:${INK}">Hello ${esc(e.recipientName)},</p>
        <p style="margin:0 0 22px;font-size:15px;line-height:1.55;color:${INK}"><b>${esc(e.sharedBy)}</b> at ${esc(e.workspaceName)} shared ${n} of <b>${esc(e.engagementName)}</b> with you, with the documents behind them.</p>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center">
          <a href="${esc(e.url)}" style="display:inline-block;padding:14px 28px;border-radius:10px;background:${NAVY};color:#ffffff;font-size:15px;font-weight:700;text-decoration:none">Open the shared records</a>
        </td></tr></table>
        <p style="margin:18px 0 0;font-size:12px;line-height:1.5;color:${SOFT};text-align:center;word-break:break-all">Or paste this address into your browser:<br>${esc(e.url)}</p>`,
      facts: [
        `This link works until ${day(e.expiresAt)}`,
        'When you open it, we email a code to this address',
        `Every data access is logged for ${e.workspaceName}`,
      ],
      foot: 'If you were not expecting this, you can ignore this email. No account is needed, and we never ask for a password.',
    }),
  }
}

/** The code, and nothing of the records. */
export function codeEmail(
  code: string,
  workspaceName: string,
  { codeMinutes, sessionMinutes } = {
    codeMinutes: INITIAL_SYSTEM_VALUES['shared-code-minutes'],
    sessionMinutes: INITIAL_SYSTEM_VALUES['shared-session-minutes'],
  }
): Mail {
  return {
    subject: `Your code to access ${workspaceName} shared documents`,
    text: [
      `Your code is ${code}.`,
      '',
      `Enter it on the page you opened. It works for ${minutesInWords(codeMinutes)}.`,
      '',
      'If you did not ask for a code, you can ignore this email: nobody can open the link without it.',
      '',
      'Audit Differently',
    ].join('\n'),
    html: frame({
      // Never the code itself: the preview shows on lock screens and notifications.
      preheader: `Your one-time code works for ${minutesInWords(codeMinutes)}.`,
      eyebrow: 'Secure shared records',
      title: `Your code to access ${workspaceName} shared documents`,
      body: `
        <p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:${INK};text-align:center">Enter this code on the page you opened:</p>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto"><tr><td style="padding:14px 26px;border:2px solid ${LINE};border-radius:12px;background:#f7faf8;font-family:Menlo,Consolas,monospace;font-size:34px;font-weight:700;letter-spacing:10px;color:${NAVY}">${esc(code)}</td></tr></table>
        <p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:${SOFT};text-align:center">It works for ${minutesInWords(codeMinutes)}, and opens the records for ${minutesInWords(sessionMinutes)}.</p>`,
      facts: [],
      foot: 'If you did not ask for a code, you can ignore this email: nobody can open the link without it.',
    }),
  }
}

/**
 * Sends a shared link's emails through Resend, with the emailed documents' settings (RESEND_API_KEY, DOCS_REPLY_FROM,
 * FRONTEND_URL). Plain text and the same words in HTML, to the link's person alone. With any setting missing, nothing can be sent: the link is
 * still made (its owner copies it), and a code cannot be sent, so the link cannot be opened.
 */
@Injectable()
export class SharedLinkMail {
  private readonly logger = new Logger(SharedLinkMail.name)

  /** The web app's address for links, or null when emails cannot be sent here. */
  app(): string | null {
    return confirmationConfig()?.app ?? null
  }

  /** The web app's address, emails or not: the link the owner copies. */
  appUrl(): string {
    return (
      this.app() ??
      (process.env.FRONTEND_URL ?? 'http://localhost:5273').split(',')[0].trim().replace(/\/+$/, '')
    )
  }

  async send(to: string, mail: Mail): Promise<boolean> {
    const cfg = confirmationConfig()
    if (!cfg) return false
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: cfg.from,
        to: [to],
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        headers: { 'Auto-Submitted': 'auto-generated' },
      }),
    }).catch(() => null)
    // Never the address, the code or the words: the status alone.
    if (!response?.ok)
      this.logger.warn(
        `A shared link email was not accepted (${response?.status ?? 'no response'})`
      )
    return !!response?.ok
  }
}
