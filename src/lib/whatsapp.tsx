/* Tell on WhatsApp (the user, 1 Dec): free, WhatsApp's own chat link. It opens WhatsApp with the message typed and the
   sender picks the chat and presses send — no number needed, nothing paid, nothing sent by us. */
import { critOf } from '@/components/Criticality'
import { dayInSentence, timeWords, type Criticality } from '@/lib/tasks'

export const waLink = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`

export function taskMessage(kind: 'new' | 'reminder', t: { title: string; due_on: string; due_at?: string | null; criticality: Criticality }) {
  const due = `Due ${dayInSentence(t.due_on)}${t.due_at ? `, by ${timeWords(t.due_at)}` : ''}`
  return `${kind === 'new' ? 'New task' : 'Reminder'}: *${t.title.trim()}*\n${due} · ${critOf(t.criticality).word}\nOpen My Task: https://app.cyrix.in/tasks/`
}

/** WhatsApp's mark, in its own green. */
export function WaIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.2.1-.1 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z" />
    </svg>
  )
}
