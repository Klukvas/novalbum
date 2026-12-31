'use client'
import { Link as LinkIcon, Printer, QrCode, Send, UserPlus } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { Confirm, Field, useAction, useToast } from '@/ui/controls'
import { dayText, title } from '@/lib/format'
import { ShareLinks, ShareSheet } from '@/ui/share'
import { Sheet } from '@/ui/sheet'
import { CardSheet } from './card'
import { isHost } from './kind'
import { useStudio } from './shell'
import type { AlbumFull } from './types'

/** Everything one does with the album's code, «Вигляд QR-коду» among them, in one list with icons of one style. */
export function QrActions({ album, big, onInvite, onLook }: { album: AlbumFull; big?: boolean; onInvite: () => void; onLook: () => void }) {
  const t = useTranslations('studio'), tc = useTranslations('common'), toast = useToast(), l = useLocale(), [open, setOpen] = useState(false), [card, setCard] = useState(false)
  // A host shares the same invitation with a partner or co-organiser; a photographer invites the couple.
  const share = t(isHost(useStudio().me) ? 'partnerShare' : 'inviteCouple')
  const copy = () => void navigator.clipboard.writeText(album.link).then(() => toast(tc('copied')), () => toast(album.link)), i = { size: 18, strokeWidth: 1.5 }
  const sheet = <><CardSheet album={album} open={card} onClose={() => setCard(false)} /><ShareSheet open={open} onClose={() => setOpen(false)} title={t('sendLink')} url={album.link} text={t('sendLinkText', { names: title(album, l) })} /></>
  if (big) return <div className="row wrap" style={{ gap: 8 }}>{sheet}<button type="button" className="btn" onClick={() => setCard(true)}><Printer {...i} />{t('cardOpen')}</button><button type="button" className="btn quiet" onClick={() => setOpen(true)}><Send {...i} />{t('sendLink')}</button><button type="button" className="btn quiet" onClick={copy}><LinkIcon {...i} />{t('copyLink')}</button><button type="button" className="btn quiet" onClick={onInvite}><UserPlus {...i} />{share}</button><button type="button" className="btn quiet" onClick={onLook}><QrCode {...i} />{t('qlTitle')}</button></div>
  return <div className="links">{sheet}<button type="button" className="link" onClick={() => setOpen(true)}><Send {...i} />{t('sendLink')}</button><button type="button" className="link" onClick={() => setCard(true)}><Printer {...i} />{t('cardOpen')}</button><button type="button" className="link" onClick={copy}><LinkIcon {...i} />{t('copyLink')}</button><button type="button" className="link" onClick={onLook}><QrCode {...i} />{t('qlTitle')}</button><button type="button" className="link" onClick={onInvite}><UserPlus {...i} />{share}</button></div>
}
export function InviteSheet({ album, open, onClose, onReset, onChange }: { album: AlbumFull; open: boolean; onClose: () => void; onReset: () => void; onChange: () => void }) {
  const t = useTranslations('studio'), l = useLocale(), a = useAction(), toast = useToast(), path = `/studio/albums/${album.id}/invite`, host = isHost(useStudio().me)
  return <Sheet open={open} onClose={onClose} label={t(host ? 'partnerTitle' : 'inviteTitle')}><form className="stack" onSubmit={(e) => { e.preventDefault(); const email = String(new FormData(e.currentTarget).get('email')); void a.run(async () => { await api('POST', path, { email }); toast(t('inviteSent')); onClose() }) }}><h2 className="d-m">{t(host ? 'partnerTitle' : 'inviteTitle')}</h2><p className="mute">{t(host ? 'partnerText' : 'inviteText')}</p><Field label={t(host ? 'partnerEmail' : 'inviteEmail')} name="email" type="email" required error={a.error} /><button className="btn full" aria-busy={a.busy}>{t('inviteSend')}</button>
    <div><h3 className="t-b">{t('inviteOr')}</h3><ShareLinks url={album.invite} text={t(host ? 'partnerMessage' : 'inviteMessage', { names: title(album, l) })} onDone={onClose} /></div><Confirm className="link" ask={t('inviteResetAsk')} onConfirm={() => void a.run(async () => { await api('POST', `${path}/reset`); onReset(); onClose() })}>{t('inviteReset')}</Confirm><Couple album={album} onChange={onChange} /></form></Sheet>
}
/** One person can lose access while the other one keeps it. */
function Couple({ album, onChange }: { album: AlbumFull; onChange: () => void }) {
  const t = useTranslations('studio'), l = useLocale(), a = useAction(), toast = useToast(), path = `/studio/albums/${album.id}/couple`, [rows, setRows] = useState<{ id: string; name: string | null; createdAt: string }[]>([])
  useEffect(() => { api<typeof rows>('GET', path).then(setRows, () => {}) }, [path])
  if (!rows.length) return null
  return <div><h3 className="t-b">{t('coupleWho')}</h3><ul>{rows.map((g) => <li className="row between" key={g.id} style={{ borderBottom: '1px solid var(--line)' }}><span className="ell">{g.name ?? t('coupleNoName')} <span className="mute t-s num">{t('coupleSince', { date: dayText(g.createdAt, l) })}</span></span><Confirm className="link" ask={t('coupleDropAsk')} onConfirm={() => void a.run(async () => { await api('DELETE', `${path}/${g.id}`); setRows((r) => r.filter((x) => x.id !== g.id)); toast(t('coupleDropped')); onChange() })}>{t('coupleDrop')}</Confirm></li>)}</ul>{a.error && <p className="msg" role="alert">{a.error}</p>}</div>
}
