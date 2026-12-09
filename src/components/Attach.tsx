import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { File as FileIcon, FileSpreadsheet, FileText, Image as ImageIcon, Mail, Paperclip, X } from 'lucide-react'
import { Spinner } from '@/components/ui'
import { supabase } from '@/lib/supabase'

/**
 * Attachments (mt_0026; the user, 9 Dec: "any attachment", "max 5 mb per task"). Any file, uploaded into the
 * uploader's own folder of task-files and then handed to task_add / task_assign / task_comment, which record it.
 * Photos are shrunk on the phone first, and HEIC becomes JPG so a computer opens it. All the files of a task,
 * its own and its updates', come to 5 MB at most.
 */
export const TASK_FILES_MAX = 5 * 1024 * 1024
const BUCKET = 'task-files'

export interface TaskFile { id: string; event_id: string | null; path: string; name: string; size: number; mime: string | null; by_id: string | null; by_name: string | null; at: string }
export interface Uploaded { path: string; name: string }

export const sizeWords = (n: number): string =>
  n >= 1048576 ? `${(n / 1048576).toFixed(1).replace(/\.0$/, '')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`

const isImage = (f: { type?: string; name: string }) => /^image\/(jpe?g|png|webp|hei[cf])$/i.test(f.type ?? '') || /\.(jpe?g|png|webp|hei[cf])$/i.test(f.name)

/** A photo made smaller (longest side 1600 px, JPG): a 5 MB phone photo comes to about 0.3–0.5 MB. */
async function prepare(f: File): Promise<File> {
  if (!isImage(f)) return f
  let src: Blob = f
  let name = f.name
  if (/image\/hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test(f.name)) {
    const { default: heic2any } = await import('heic2any')
    const out = await heic2any({ blob: f, toType: 'image/jpeg', quality: 0.85 })
    src = Array.isArray(out) ? out[0] : out
  }
  name = name.replace(/\.(hei[cf]|png|webp|jpe?g)$/i, '') + '.jpg'
  try {
    const bmp = await createImageBitmap(src)
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
    const cv = document.createElement('canvas')
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k)
    cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height)
    bmp.close?.()
    const blob = await new Promise<Blob | null>(ok => cv.toBlob(ok, 'image/jpeg', 0.8))
    if (!blob || blob.size >= src.size) return src === f ? f : new File([src], name, { type: 'image/jpeg' })
    return new File([blob], name, { type: 'image/jpeg' })
  } catch {
    return src === f ? f : new File([src], name, { type: 'image/jpeg' })
  }
}

/** Uploads into my own folder; returns what task_add / task_assign / task_comment take as p_files. */
export async function uploadFiles(files: File[]): Promise<Uploaded[]> {
  if (!files.length) return []
  const { data } = await supabase.auth.getUser()
  const uid = data.user?.id
  if (!uid) throw new Error('Sign in again to attach files')
  const done: Uploaded[] = []
  try {
    for (const f of files) {
      const safe = f.name.normalize('NFKD').replace(/[^\w.\-]+/g, '_').replace(/_+/g, '_').slice(-120) || 'file'
      const path = `${uid}/${crypto.randomUUID()}/${safe}`
      const { error } = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || 'application/octet-stream', upsert: false })
      if (error) throw new Error(`${f.name} could not be uploaded. Try again.`)
      done.push({ path, name: f.name })
    }
  } catch (e) {
    await dropUploads(done.map(d => d.path))
    throw e
  }
  return done
}

/** Uploads that were not recorded (the save was refused): removed again. */
export async function dropUploads(paths: string[]) {
  if (paths.length) await supabase.storage.from(BUCKET).remove(paths).catch(() => undefined)
}

export function useTaskFiles(taskId: string | null) {
  return useQuery({
    enabled: !!taskId,
    queryKey: ['tasks', 'files', taskId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('task_file_list', { p_task_id: taskId })
      if (error) throw new Error(error.message)
      return ((data ?? []) as TaskFile[]).map(f => ({ ...f, size: Number(f.size) }))
    },
  })
}

/** Opens a file in a new tab. The tab opens at once (a phone blocks one opened after waiting), then gets the link. */
async function openFile(path: string) {
  const w = window.open('', '_blank')
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300)
  if (error || !data) { w?.close(); return }
  if (w) w.location.href = data.signedUrl
  else window.location.href = data.signedUrl
}

function TypeIcon({ name, mime }: { name: string; mime?: string | null }) {
  const n = name.toLowerCase()
  const [Icon, cls] =
    isImage({ name, type: mime ?? '' }) ? [ImageIcon, 'bg-ink-100 text-ink-600']
    : /\.pdf$/.test(n) || mime === 'application/pdf' ? [FileText, 'bg-red-50 text-red-600 dark:bg-red-950/40']
    : /\.(xlsx?|csv)$/.test(n) ? [FileSpreadsheet, 'bg-green-50 text-green-700 dark:bg-green-950/40']
    : /\.(docx?|rtf|txt)$/.test(n) ? [FileText, 'bg-sky-50 text-sky-700 dark:bg-sky-950/40']
    : /\.(eml|msg)$/.test(n) ? [Mail, 'bg-sky-50 text-sky-700 dark:bg-sky-950/40']
    : [FileIcon, 'bg-ink-100 text-ink-600']
  return <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${cls}`} aria-hidden><Icon className="h-4 w-4" /></span>
}

/** One file as a small tile: picture or type icon, the name, and a cross when it may be taken off. */
function Tile({ name, mime, thumb, onOpen, onRemove }: { name: string; mime?: string | null; thumb?: string; onOpen?: () => void; onRemove?: () => void }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border border-ink-100 p-1.5">
      <button type="button" onClick={onOpen} disabled={!onOpen} className="btn-press flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-default">
        {thumb
          ? <img src={thumb} alt="" className="h-8 w-8 shrink-0 rounded-md object-cover" />
          : <TypeIcon name={name} mime={mime} />}
        <span className="min-w-0 flex-1 truncate text-sm text-ink-900" title={name}>{name}</span>
      </button>
      {onRemove && (
        <button type="button" aria-label={`Remove ${name}`} onClick={onRemove}
          className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-ink-400 hover:bg-ink-50 hover:text-ink-700"><X className="h-3.5 w-3.5" /></button>
      )}
    </div>
  )
}

/** Tiles side by side, so a few files do not take a row each (the user, 9 Dec). */
const GRID = 'grid grid-cols-2 gap-1.5 sm:grid-cols-3'

/** Files picked but not yet saved: tiles with a cross (body), and the paperclip (clip). `used` is what the task already has;
 *  `saved` (the task's files, on Change the task) shows under the heading. */
export function useAttach({ files, onChange, used = 0, compact = false, disabled = false, saved }: {
  files: File[]; onChange: (f: File[]) => void; used?: number; compact?: boolean; disabled?: boolean; saved?: ReactNode
}) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const total = used + files.reduce((s, f) => s + f.size, 0)
  const [urls, setUrls] = useState<string[]>([])
  useEffect(() => {
    const u = files.map(f => (isImage(f) ? URL.createObjectURL(f) : ''))
    setUrls(u)
    return () => u.forEach(x => x && URL.revokeObjectURL(x))
  }, [files])

  const pick = async (list: FileList | null) => {
    if (!list?.length) return
    setErr(null); setBusy(true)
    try {
      const ready: File[] = []
      for (const f of Array.from(list)) ready.push(await prepare(f))
      const after = total + ready.reduce((s, f) => s + f.size, 0)
      if (after > TASK_FILES_MAX) {
        const big = ready.length === 1 ? `${ready[0].name} is ${sizeWords(ready[0].size)}. ` : ''
        setErr(`${big}Files on a task can be 5 MB in all; ${sizeWords(Math.max(0, TASK_FILES_MAX - total))} is left.`)
      } else if (files.length + ready.length > 10) {
        setErr('Attach at most 10 files at a time.')
      } else onChange([...files, ...ready])
    } catch {
      setErr('That file could not be read. Try another.')
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  const clip = (
    <button type="button" disabled={disabled || busy} onClick={() => input.current?.click()} aria-label="Attach file"
      className={compact
        ? 'btn-secondary h-[44px] w-[44px] shrink-0 !p-0'
        : 'btn-press flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-ink-300 px-3 py-2.5 text-sm font-medium text-ink-600 hover:bg-ink-50 disabled:opacity-60'}>
      {busy ? <Spinner className="h-4 w-4" /> : <Paperclip className="h-4 w-4" aria-hidden />}
      {!compact && 'Attach file'}
    </button>
  )

  return {
    clip,
    body: (
      <div className="space-y-1.5">
        <input ref={input} type="file" multiple className="hidden" onChange={e => void pick(e.target.files)} />
        {!compact && (
          <div className="flex items-baseline justify-between">
            <span className="label !mb-0">Attachments</span>
            {total > 0 && <span className="text-xs text-ink-500">{sizeWords(total)} of 5 MB</span>}
          </div>
        )}
        {saved}
        {files.length > 0 && (
          <div className={GRID}>
            {files.map((f, i) => (
              <Tile key={`${f.name}-${i}`} name={f.name} mime={f.type} thumb={urls[i] || undefined}
                onRemove={() => onChange(files.filter((_, j) => j !== i))} />
            ))}
          </div>
        )}
        {!compact && clip}
        {err && <p role="alert" className="text-xs font-medium text-red-600">{err}</p>}
      </div>
    ),
  }
}

/** Saved files as tiles: a press opens one; photos show a small picture. The person who added one may remove it while open. */
export function FileList({ files, myId, canRemove }: { files: TaskFile[]; myId: string | null; canRemove: boolean }) {
  const qc = useQueryClient()
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [asking, setAsking] = useState<TaskFile | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const pics = files.filter(f => isImage({ name: f.name, type: f.mime ?? '' }))
  const key = pics.map(f => f.path).join('|')

  useEffect(() => {
    if (!pics.length) return
    let live = true
    supabase.storage.from(BUCKET).createSignedUrls(pics.map(f => f.path), 3600).then(({ data }) => {
      if (!live || !data) return
      const m: Record<string, string> = {}
      data.forEach(d => { if (d.signedUrl && d.path) m[d.path] = d.signedUrl })
      setThumbs(m)
    })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const remove = async (f: TaskFile) => {
    setBusy(true); setErr(null)
    const { data, error } = await supabase.rpc('task_file_remove', { p_file_id: f.id })
    if (error) setErr(error.message)
    else {
      if (data) await dropUploads([data as string])
      setAsking(null)
      void qc.invalidateQueries({ queryKey: ['tasks'] })
    }
    setBusy(false)
  }

  if (!files.length) return null
  return (
    <div className="space-y-1.5">
      <div className={GRID}>
        {files.map(f => (
          <Tile key={f.id} name={f.name} mime={f.mime} thumb={thumbs[f.path]} onOpen={() => void openFile(f.path)}
            onRemove={canRemove && f.by_id === myId ? () => { setAsking(f); setErr(null) } : undefined} />
        ))}
      </div>
      {asking && (
        <div className="flex items-center justify-end gap-2 text-xs">
          <span className="mr-auto min-w-0 truncate text-ink-600">Remove {asking.name}?</span>
          <button type="button" className="btn-secondary !px-3 !py-1 text-xs" onClick={() => setAsking(null)}>Keep</button>
          <button type="button" className="btn-press rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white disabled:opacity-60" disabled={busy} onClick={() => void remove(asking)}>
            {busy ? <Spinner className="h-3 w-3" /> : 'Remove'}
          </button>
        </div>
      )}
      {asking && err && <p role="alert" className="text-xs font-medium text-red-600">{err}</p>}
    </div>
  )
}
