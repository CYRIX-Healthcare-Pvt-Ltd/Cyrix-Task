import { notify } from '@/components/kit/notify'

/**
 * A line that says a thing was done, "Reminder sent to Amal", and goes.
 *
 * Now drawn by the shared kit (kit/notify, mounted by AppFrame), so every
 * Cyrix module's toasts look and sit the same (Adrian, 4 Dec 2026). This
 * file stays so the existing toast('...') calls keep working unchanged.
 */
export function toast(text: string) {
  notify.ok(text)
}

/** Kept for the old mount point in Shell; the kit's Notifier draws toasts now. */
export default function Toaster() {
  return null
}
