'use client'
import { X } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { num } from '@/lib/format'
import { findRun, forgetRun, openRoots, saveRoots } from '@/lib/runs'
import type { Uploader } from '@/lib/uploader'
import { useAction } from '@/ui/controls'

/** Has to be called inside the drop event: the browser takes the items away right after it. */
export function keepRoots(album: string, dt: DataTransfer) {
  const got = [...dt.items].map((i) => (i as DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }).getAsFileSystemHandle?.())
  if (got.length && got[0]) void Promise.all(got).then((h) => { const roots = h.filter((x): x is FileSystemHandle => !!x); if (roots.length <= 50) return saveRoots(album, roots) }).catch(() => {})
}
export function Interrupted({ id, up, busy, onFiles, onPick }: { id: string; up: Uploader; busy: boolean; onFiles: (f: File[]) => void; onPick: () => void }) {
  const t = useTranslations('studio'), tc = useTranslations('common'), l = useLocale(), a = useAction(), [run, setRun] = useState<Awaited<ReturnType<typeof findRun>>>(null)
  useEffect(() => { let on = true; if (!up.snapshot().active) void findRun(id).then((r) => { if (on) setRun(r) }); return () => { on = false } }, [id, up])
  if (!run || busy) return null
  const n = { done: num(run.done, l), total: num(run.total, l) }
  const go = () => void a.run(async () => { const f = run.roots ? await openRoots(id) : null; if (f?.length) onFiles(f); else { setRun({ ...run, roots: false }); onPick() } })
  return <section className="move"><div className="row between top"><div className="stack-s"><h2 className="t-b">{t('upBroken')}</h2><p className="mute num">{t(run.roots ? 'upBrokenAuto' : 'upBrokenText', n)}</p></div><button type="button" className="icon" style={{ margin: '-10px -10px 0 0' }} aria-label={tc('close')} onClick={() => { setRun(null); void forgetRun(id) }}><X strokeWidth={1.5} size={20} /></button></div>
    <div><button type="button" className="btn" aria-busy={a.busy} onClick={go}>{t(run.roots ? 'upContinue' : 'upChoose')}</button></div></section>
}
