'use client'
import { Download, Link as LinkIcon, UserPlus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { api } from '@/lib/api'
import { Confirm, Field, useAction, useToast } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'
import type { AlbumFull } from './types'

export function QrActions({ album, big, onInvite }: { album: AlbumFull; big?: boolean; onInvite: () => void }) {
  const t = useTranslations('studio'), tc = useTranslations('common'), toast = useToast(), pdf = `/api/studio/albums/${album.id}/card.pdf?size=`
  const copy = () => void navigator.clipboard.writeText(album.link).then(() => toast(tc('copied')), () => toast(album.link)), i = { size: 18, strokeWidth: 1.5 }
  if (big) return <div className="row wrap" style={{ gap: 8 }}><a className="btn" href={`${pdf}A6`}><Download {...i} />{t('cardPdf')}</a><button type="button" className="btn quiet" onClick={copy}><LinkIcon {...i} />{t('copyLink')}</button><button type="button" className="btn quiet" onClick={onInvite}><UserPlus {...i} />{t('inviteCouple')}</button></div>
  return <div className="links"><a className="link" href={`${pdf}A6`}><Download {...i} />{t('cardA6')}</a><a className="link" href={`${pdf}A5`}><Download {...i} />{t('cardA5')}</a><button type="button" className="link" onClick={copy}><LinkIcon {...i} />{t('copyLink')}</button><button type="button" className="link" onClick={onInvite}><UserPlus {...i} />{t('inviteCouple')}</button></div>
}
export function InviteSheet({ album, open, onClose, onReset }: { album: AlbumFull; open: boolean; onClose: () => void; onReset: () => void }) {
  const t = useTranslations('studio'), tc = useTranslations('common'), a = useAction(), toast = useToast(), path = `/studio/albums/${album.id}/invite`
  return <Sheet open={open} onClose={onClose} label={t('inviteTitle')}><form className="stack" onSubmit={(e) => { e.preventDefault(); const email = String(new FormData(e.currentTarget).get('email')); void a.run(async () => { await api('POST', path, { email }); toast(t('inviteSent')); onClose() }) }}><h2 className="d-m">{t('inviteTitle')}</h2><p className="mute">{t('inviteText')}</p><Field label={t('inviteEmail')} name="email" type="email" required error={a.error} /><button className="btn full" aria-busy={a.busy}>{t('inviteSend')}</button>
    <button type="button" className="btn quiet full" onClick={() => void navigator.clipboard.writeText(album.invite).then(() => { toast(tc('copied')); onClose() }, () => toast(album.invite))}>{t('inviteCopy')}</button><Confirm className="link" ask={t('inviteResetAsk')} onConfirm={() => void a.run(async () => { await api('POST', `${path}/reset`); onReset(); onClose() })}>{t('inviteReset')}</Confirm></form></Sheet>
}
