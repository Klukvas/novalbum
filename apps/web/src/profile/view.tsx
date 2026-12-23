'use client'
import { useTranslations } from 'next-intl'
import { useState, type ReactNode } from 'react'
import type { GalleryItem, ProfilePublic } from '@app/shared'
import { LeadForm } from '@/guest/lead'
import { Lightbox } from '@/guest/lightbox'
import { imageUrl, srcSet, useConfig } from '@/lib/config'
import { placeholder } from '@/ui/tile'

const host = (v: string) => { const u = new URL(v); return u.host.replace('www.', '') + u.pathname.replace(/\/$/, '') }
/** Plain rows made by CSS alone: every picture is in the HTML with its size, so nothing jumps and search engines see all of them. */
export function Profile({ p, title }: { p: ProfilePublic; title: ReactNode }) {
  const t = useTranslations('profile'), tg = useTranslations('guest'), { media } = useConfig(), [open, setOpen] = useState<number | null>(null), [lead, setLead] = useState(false), { studio } = p
  const items = p.photos.map((x): GalleryItem => ({ id: x.k, k: x.k, r: x.r, h: x.h, t: null })), [cover, ...rest] = items, alt = (i: number) => t('alt', { name: studio.name, n: i + 1 })
  const book = studio.leadMode === 'OFF' ? null : studio.leadMode === 'LINK' && studio.leadUrl ? <a className="btn" href={studio.leadUrl} target="_blank" rel="noopener noreferrer nofollow">{tg('leadButton')}</a> : <button type="button" className="btn" disabled={p.preview} onClick={() => setLead(true)}>{tg('leadButton')}</button>
  const site = studio.link && <a className="link" href={studio.link} target="_blank" rel="noopener noreferrer nofollow">{host(studio.link)}</a>
  return <>
    {p.preview && <p className="pf-note page" role="status">{t('preview')}</p>}
    {studio.logo && <header className="page top" style={{ alignItems: 'center' }}><img className="logo" src={studio.logo} alt="" height={28} /></header>}
    <main>
      <div className={`hero pf-hero${cover ? '' : ' bare'}`}>
        <div className="hero-names stack">{title}{studio.about && <p className="t-l measure">{studio.about}</p>}{(book || site) && <div className="row wrap" style={{ gap: '8px 24px', marginTop: 8 }}>{book}{site}</div>}</div>
        {cover && <div className="hero-photo" style={{ aspectRatio: String(cover.r) }}><button type="button" className="tile" data-id={cover.id} onClick={() => setOpen(0)}><img src={imageUrl(media, cover.k, 'g', 'jpg')} srcSet={srcSet(media, cover.k, cover.r, ['g', 'l'])} sizes="(min-width:1100px) 58vw, 85vw" alt={alt(0)} fetchPriority="high" /></button></div>}
      </div>
      {rest.length > 0 && <section className="page pf-rows" aria-label={t('photos')}>{rest.map((x, i) => <button type="button" key={x.id} className="tile" data-id={x.id} style={{ '--r': x.r, backgroundImage: placeholder(x.h) } as React.CSSProperties} onClick={() => setOpen(i + 1)}>
        <img src={imageUrl(media, x.k, 'g', 'jpg')} srcSet={srcSet(media, x.k, x.r, ['t', 'g', 'l'])} sizes={x.r > 1 ? '(min-width:1100px) 40vw, (min-width:640px) 50vw, 100vw' : '(min-width:1100px) 22vw, (min-width:640px) 30vw, 50vw'} alt={alt(i + 1)} loading="lazy" decoding="async" /></button>)}</section>}
      {rest.length > 0 && (book || site) && <section className="page pf-end"><h2 className="d-l">{t('end')}</h2><div className="row wrap" style={{ gap: '8px 24px' }}>{book}{site}</div></section>}
    </main>
    <footer className="page pf-foot"><a className="link t-s mute" href={`/${p.locale}/notice`}>{tg('legal')}</a></footer>
    {open !== null && items[open] && <Lightbox bare items={items} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    <LeadForm open={lead} onClose={() => setLead(false)} studio={studio.name} path={`/s/${p.slug}/leads`} />
  </>
}
