/*
  Outlook → Make task (the user, 26 Nov: "can we try outlook now"). Outlook shows this page beside an open mail; it
  reads only that mail's subject, sender and link through Microsoft's office.js. The form itself is panel.tsx, shared
  with Zoho Mail.
*/
import { startPanel, type Mail } from './panel'

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const Office: any

/**
 * The mail's own Outlook web link, as Microsoft Graph's webLink writes it (mt_0025; the user, 27 Nov: "if i click that
 * in cyra app, it should redirect to that mail"). It opens only in this mailbox.
 */
function linkOf(item: any): string | null {
  try {
    const id = item?.itemId
    if (!id) return null
    const mb = Office.context.mailbox
    const rest = mb.convertToRestId ? mb.convertToRestId(id, Office.MailboxEnums.RestVersion.v2_0) : id
    return `https://outlook.office365.com/owa/?ItemID=${encodeURIComponent(rest)}&exvsurl=1&viewmodel=ReadMessageItem`
  } catch { return null }
}

/** The open mail's subject, sender and link, or null outside Outlook (a plain browser shows an empty form). */
function readMail(): Promise<Mail | null> {
  return new Promise((resolve) => {
    if (typeof Office === 'undefined') { resolve(null); return }
    const t = setTimeout(() => resolve(null), 4000)
    Office.onReady(() => {
      clearTimeout(t)
      const item = Office.context?.mailbox?.item
      resolve(item ? {
        subject: String(item.subject ?? ''),
        from: String(item.from?.displayName || item.from?.emailAddress || ''),
        link: linkOf(item),
      } : null)
    })
  })
}

startPanel(set => { readMail().then(set) })
