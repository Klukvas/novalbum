'use client'
import { GalleryVertical } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import type { GalleryItem } from '@app/shared'
import { useConfig } from '@/lib/config'
import { AND, dayText, title } from '@/lib/format'
import { imageUrl } from '@/lib/images'
import { FilesSheet, ShareSheet } from '@/ui/share'
import { useAlbum } from './context'
import { fetchImage, storyCard } from './story'

/** Sends the album, or one photo of it. The story card appears only where the photographer allows saving photos. */
export function GuestShare({ open, onClose, item, story }: { open: boolean; onClose: () => void; item?: GalleryItem; story: { k: string; r: number } | null }) {
  const { album } = useAlbum(), { media } = useConfig(), l = useLocale(), t = useTranslations('guest'), [card, setCard] = useState(false), names = title(album, l), link = album.studio.link && new URL(album.studio.link)
  return <>
    <ShareSheet open={open} onClose={onClose} title={t(item ? 'sharePhoto' : 'shareAlbum')} url={typeof location === 'undefined' ? '' : `${location.origin}/a/${album.token}${item ? `?p=${item.id}` : ''}`} text={t(item ? 'sharePhotoText' : 'shareAlbumText', { names })}>
      {story && <button type="button" className="btn quiet full" onClick={() => { onClose(); setCard(true) }}><GalleryVertical size={20} strokeWidth={1.5} />{t('story')}</button>}
    </ShareSheet>
    {story && <FilesSheet key={story.k} open={card} onClose={() => setCard(false)} title={t('story')} preview make={async () => [await storyCard({
      media, k: story.k, r: story.r, names: album.nameB ? [album.nameA, album.nameB] : [album.nameA], and: AND[l as 'uk'] ?? '&', date: dayText(album.eventDate, l),
      by: t('storyBy'), studio: album.studio.name, site: link ? link.host.replace('www.', '') + link.pathname.replace(/\/$/, '') : null,
    })]} />}
  </>
}
export const MAX_SEND = 10
/** Real files into any app of the phone: messengers keep them as photos, not as a link. */
export function SendPhotos({ items, onClose }: { items: GalleryItem[] | null; onClose: () => void }) {
  const { media } = useConfig(), t = useTranslations('guest'), tc = useTranslations('common')
  return <FilesSheet key={items?.map((i) => i.k).join(',')} open={!!items} onClose={onClose} title={tc('photos', { n: items?.length ?? 0 })} note={t('sendNote')} make={() => Promise.all(items!.map(async (i, n) => new File([await fetchImage(imageUrl(media, i.k, 'l', 'jpg'))], `photo-${n + 1}.jpg`, { type: 'image/jpeg' })))} />
}
