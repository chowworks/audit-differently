import { Injectable, Logger } from '@nestjs/common'
import { SHARED_CODE_MINUTES } from '@ad/types'
import { confirmationConfig } from '../inbound/confirmation'

/** "December 29, 2026". */
const day = (d: Date) =>
  d.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/New_York',
  })

export interface LinkEmail {
  to: string
  recipientName: string
  sharedBy: string
  workspaceName: string
  engagementName: string
  transactions: number
  url: string
  expiresAt: Date
}

/** The invitation: who shared what, and the link. It never holds a record or a document, only the link (Data rules). */
export function linkEmail(e: LinkEmail): { subject: string; text: string } {
  return {
    subject: `${e.workspaceName} shared ${e.transactions} transaction${e.transactions === 1 ? '' : 's'} with you`,
    text: [
      `Hello ${e.recipientName},`,
      '',
      `${e.sharedBy} at ${e.workspaceName} shared ${e.transactions} transaction${e.transactions === 1 ? '' : 's'} of ${e.engagementName} with you, with the documents behind them.`,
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
  }
}

/** The code, and nothing of the records. */
export function codeEmail(code: string, workspaceName: string): { subject: string; text: string } {
  return {
    subject: `Your code to open what ${workspaceName} shared`,
    text: [
      `Your code is ${code}.`,
      '',
      `Enter it on the page you opened. It works for ${SHARED_CODE_MINUTES} minutes.`,
      '',
      'If you did not ask for a code, you can ignore this email: nobody can open the link without it.',
      '',
      'Audit Differently',
    ].join('\n'),
  }
}

/**
 * Sends a shared link's emails through Resend, with the emailed documents' settings (RESEND_API_KEY, DOCS_REPLY_FROM,
 * FRONTEND_URL). Plain text, to the link's person alone. With any setting missing, nothing can be sent: the link is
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

  async send(to: string, mail: { subject: string; text: string }): Promise<boolean> {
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
