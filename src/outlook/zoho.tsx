/*
  Zoho Mail → Make task (the user, 8 Dec: "how to set my task for zoho users"). Our Zoho package (zoho/ in this repo)
  sits in Zoho Mail's right panel, reads the open mail with Zoho's own library and shows this page inside it, passing
  the mail's subject, sender and id by message. Only messages from the page holding this one are read, and only Zoho
  India (and our own pages) may hold it (vercel.json frame-ancestors).
*/
import { startPanel } from './panel'

type ZohoMail = { type: 'cyrix-zoho-mail'; subject?: string; from?: string; msgId?: string; folder?: string } | { type: 'cyrix-zoho-mail'; none: true }

/** Zoho Mail's own address for the mail, opened in the same mailbox. */
const linkOf = (msgId?: string, folder?: string) =>
  msgId ? `https://mail.zoho.in/zm/#mail/folder/${encodeURIComponent((folder || 'inbox').toLowerCase())}/p/${encodeURIComponent(msgId)}` : null

startPanel(set => {
  // Opened on its own (not inside Zoho): an empty form, as in Outlook.
  const t = setTimeout(() => set(null), window.parent === window ? 0 : 4000)
  window.addEventListener('message', (e: MessageEvent) => {
    if (e.source !== window.parent) return
    const d = e.data as ZohoMail
    if (!d || d.type !== 'cyrix-zoho-mail') return
    clearTimeout(t)
    if ('none' in d) { set(null); return }
    set({ subject: String(d.subject ?? ''), from: String(d.from ?? ''), link: linkOf(d.msgId, d.folder) })
  })
  window.parent?.postMessage({ type: 'cyrix-zoho-ready' }, '*')
})
