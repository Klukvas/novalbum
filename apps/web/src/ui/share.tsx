'use client'
import { Ellipsis, Link as LinkIcon, MessageCircle, Phone, Send } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Alert, useToast } from './controls'
import { Sheet } from './sheet'

const icon = { size: 20, strokeWidth: 1.5, 'aria-hidden': true } as const
/** Plain links to the messengers: no scripts and no counters of theirs on our pages. */
export function ShareLinks({ url, text, onDone }: { url: string; text: string; onDone?: () => void }) {
  const t = useTranslations('common'), toast = useToast(), both = encodeURIComponent(`${text}\n${url}`), [more, setMore] = useState(false)
  useEffect(() => setMore(!!navigator.share), [])
  const out = (href: string, label: string, i: ReactNode, app = false) => <a href={href} {...(app ? {} : { target: '_blank', rel: 'noopener noreferrer' })} onClick={onDone && (() => setTimeout(onDone, 300))}>{i}{label}</a>
  return <div className="menu">
    {out(`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`, 'Telegram', <Send {...icon} />)}
    {out(`viber://forward?text=${both}`, 'Viber', <Phone {...icon} />, true)}
    {out(`https://wa.me/?text=${both}`, 'WhatsApp', <MessageCircle {...icon} />)}
    <button type="button" onClick={() => void navigator.clipboard.writeText(url).then(() => { toast(t('copied')); onDone?.() }, () => toast(url))}><LinkIcon {...icon} />{t('copyLink')}</button>
    {more && <button type="button" onClick={() => void navigator.share({ text, url }).then(onDone, () => { /* closed */ })}><Ellipsis {...icon} />{t('shareMore')}</button>}
  </div>
}
export function ShareSheet({ open, onClose, title, note, url, text, children }: { open: boolean; onClose: () => void; title: string; note?: string; url: string; text: string; children?: ReactNode }) {
  return <Sheet open={open} onClose={onClose} label={title}><div className="stack"><h2 className="d-m">{title}</h2>{note && <p className="mute">{note}</p>}<ShareLinks url={url} text={text} onDone={onClose} />{children}</div></Sheet>
}

/** Phones open the share window only straight from a tap, so the files are made ready before the button appears. */
export function FilesSheet({ open, onClose, title, note, make, preview }: { open: boolean; onClose: () => void; title: string; note?: string; make: () => Promise<File[]>; preview?: boolean }) {
  return <Sheet open={open} onClose={onClose} label={title}>{open && <Files {...{ onClose, title, note, make, preview }} />}</Sheet>
}
function Files({ onClose, title, note, make, preview }: { onClose: () => void; title: string; note?: string; make: () => Promise<File[]>; preview?: boolean }) {
  const t = useTranslations('common'), [files, setFiles] = useState<File[] | null>(null), [bad, setBad] = useState(false), [src, setSrc] = useState(''), fn = useRef(make)
  useEffect(() => {
    let gone = false, url = ''
    fn.current().then((f) => { if (gone) return; if (preview) setSrc(url = URL.createObjectURL(f[0]!)); setFiles(f) }, () => { if (!gone) setBad(true) })
    return () => { gone = true; if (url) URL.revokeObjectURL(url) }
  }, [preview])
  const can = !!files && !!navigator.canShare?.({ files })
  const save = () => { for (const f of files!) { const a = document.createElement('a'), u = URL.createObjectURL(f); a.href = u; a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 20_000) } onClose() }
  return <div className="stack"><h2 className="d-m">{title}</h2>{note && <p className="mute">{note}</p>}
    {preview && <div className="story">{src ? <img src={src} alt={title} /> : !bad && <div className="sk" />}</div>}
    {bad ? <Alert>{t('filesFailed')}</Alert> : <div className="stack-s">
      {(can || !files) && <button type="button" className="btn full" disabled={!files} aria-busy={!files} onClick={() => void navigator.share({ files: files! }).then(onClose, () => { /* closed */ })}>{t(files ? 'send' : 'preparing')}</button>}
      {files && <button type="button" className={`btn full${can ? ' quiet' : ''}`} onClick={save}>{t('download')}</button>}</div>}
  </div>
}
