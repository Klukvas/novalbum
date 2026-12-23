'use client'
import { thumbHashToDataURL } from 'thumbhash'
import { useCallback, useState } from 'react'
import { imageUrl, srcSet, useConfig, type Size } from '@/lib/config'

const cache = new Map<string, string>()
export function placeholder(h: string | null) {
  if (!h) return undefined
  let url = cache.get(h)
  if (!url) { try { url = thumbHashToDataURL(Uint8Array.from(atob(h), (c) => c.charCodeAt(0))) } catch { return undefined } if (cache.size > 800) cache.clear(); cache.set(h, url) }
  return `url(${url})`
}
/** Preview with its thumbhash underneath. Fades in only when it was not cached already. */
export function Photo({ k, r, h, sizes, use = ['t', 'g'], alt = '', eager }: { k: string; r: number; h: string | null; sizes: string; use?: Size[]; alt?: string; eager?: boolean }) {
  const { media } = useConfig(), [ready, setReady] = useState(!!eager)
  const ref = useCallback((el: HTMLImageElement | null) => { if (el?.complete && el.naturalWidth) setReady(true) }, [])
  return (
    <span style={{ display: 'block', width: '100%', height: '100%', overflow: 'hidden', background: 'var(--raised)', backgroundImage: placeholder(h), backgroundSize: 'cover' }}>
      <img ref={ref} src={imageUrl(media, k, use[use.length - 1]!, 'jpg')} srcSet={srcSet(media, k, r, use)} sizes={sizes} alt={alt} decoding="async" fetchPriority={eager ? 'high' : undefined} draggable={false} onLoad={() => setReady(true)}
        style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: ready ? 1 : 0, transition: 'opacity var(--t-fast), transform 700ms var(--spring)' }} />
    </span>
  )
}
