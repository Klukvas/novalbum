'use client'
import { Download, Link as LinkIcon, Send, UserPlus } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { api } from '@/lib/api'
import { Confirm, Field, useAction, useToast } from '@/ui/controls'
import { title } from '@/lib/format'
import { ShareLinks, ShareSheet } from '@/ui/share'
import { Sheet } from '@/ui/sheet'
import type { AlbumFull } from './types'

export function QrActions({ album, big, onInvite }: { album: AlbumFull; big?: boolean; onInvite: () => void }) {
  const t = useTranslations('studio'), tc = useTranslations('common'), toast = useToast(), l = useLocale(), [open, setOpen] = useState(false), pdf = `/api/studio/albums/${album.id}/card.pdf?size=`
  const copy = () => void navigator.clipboard.writeText(album.link).then(() => toast(tc('copied')), () => toast(album.link)), i = { size: 18, strokeWidth: 1.5 }
  const sheet = <ShareSheet open={open} onClose={() => setOpen(false)} title={t('sendLink')} url={album.link} text={t('sendLinkText', { names: title(album, l) })} />
  if (big) return <div className="row wrap" style={{ gap: 8 }}>{sheet}<a className="btn" href={`${pdf}A6`}><Download {...i} />{t('cardPdf')}</a><button type="button" className="btn quiet" onClick={() => setOpen(true)}><Send {...i} />{t('sendLink')}</button><button type="button" className="btn quiet" onClick={copy}><LinkIcon {...i} />{t('copyLink')}</button><button type="button" className="btn quiet" onClick={onInvite}><UserPlus {...i} />{t('inviteCouple')}</button></div>
  return <div className="links">{sheet}<button type="button" className="link" onClick={() => setOpen(true)}><Send {...i} />{t('sendLink')}</button><a className="link" href={`${pdf}A6`}><Download {...i} />{t('cardA6')}</a><a className="link" href={`${pdf}A5`}><Download {...i} />{t('cardA5')}</a><button type="button" className="link" onClick={copy}><LinkIcon {...i} />{t('copyLink')}</button><button type="button" className="link" onClick={onInvite}><UserPlus {...i} />{t('inviteCouple')}</button></div>
}
export function InviteSheet({ album, open, onClose, onReset }: { album: AlbumFull; open: boolean; onClose: () => void; onReset: () => void }) {
  const t = useTranslations('studio'), l = useLocale(), a = useAction(), toast = useToast(), path = `/studio/albums/${album.id}/invite`
  return <Sheet open={open} onClose={onClose} label={t('inviteTitle')}><form className="stack" onSubmit={(e) => { e.preventDefault(); const email = String(new FormData(e.currentTarget).get('email')); void a.run(async () => { await api('POST', path, { email }); toast(t('inviteSent')); onClose() }) }}><h2 className="d-m">{t('inviteTitle')}</h2><p className="mute">{t('inviteText')}</p><Field label={t('inviteEmail')} name="email" type="email" required error={a.error} /><button className="btn full" aria-busy={a.busy}>{t('inviteSend')}</button>
    <div><h3 className="t-b">{t('inviteOr')}</h3><ShareLinks url={album.invite} text={t('inviteMessage', { names: title(album, l) })} onDone={onClose} /></div><Confirm className="link" ask={t('inviteResetAsk')} onConfirm={() => void a.run(async () => { await api('POST', `${path}/reset`); onReset(); onClose() })}>{t('inviteReset')}</Confirm></form></Sheet>
}
