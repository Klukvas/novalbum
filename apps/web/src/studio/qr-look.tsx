'use client'
import { Check, Download } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import {
  QR_CAPTION_MAX,
  QR_CENTRES,
  QR_LOOKS,
  QR_PLAIN,
  QR_SHAPES,
  qrInitials,
  qrInk,
  qrSample,
  qrStyleEqual,
  qrUnprintable,
  type QrStyle,
} from '@app/shared/dist/qr'
import type { CardDesign } from '@app/shared/dist/card'
import { api } from '@/lib/api'
import { Confirm, useAction, useToast } from '@/ui/controls'
import { QrArt } from '@/ui/card-svg'
import { Sheet } from '@/ui/sheet'
import { CardPicture } from './card'
import type { AlbumFull } from './types'
import './qr-look.css'

const same = qrStyleEqual
/** A query that changes with the saved look, so the browser fetches qr.svg again after a save; none for the plain code. */
export const qrV = (a: Pick<AlbumFull, 'qrStyle'>) =>
  a.qrStyle
    ? `?v=${Array.from(JSON.stringify(a.qrStyle))
        .reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7)
        .toString(36)}`
    : ''
/** The design last chosen for the printed card, so the preview is the card that will be printed. */
const lastDesign = (album: AlbumFull): CardDesign => {
  try {
    const v = localStorage.getItem('card')
    return v === 'photo' && !album.cover ? 'journal' : ((v as CardDesign) ?? 'journal')
  } catch {
    return 'journal'
  }
}

/** "Вигляд QR-коду": every choice redraws the card here at once; only Save asks the server, which reads the code back first. */
export function QrLookSheet({
  album,
  open,
  onClose,
  onSaved,
}: {
  album: AlbumFull
  open: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const t = useTranslations('studio'),
    [key, setKey] = useState(0),
    leave = useRef<() => void>(() => onClose())
  // A fresh form every time it opens, so a closed sheet never keeps a half-made choice. Escape asks too, through `leave`.
  return (
    <Sheet open={open} onClose={() => leave.current()} label={t('qlTitle')}>
      {open && (
        <Form
          key={key}
          album={album}
          leaveRef={leave}
          onDone={() => {
            setKey((k) => k + 1)
            onClose()
          }}
          onSaved={onSaved}
        />
      )}
    </Sheet>
  )
}

function Form({
  album,
  leaveRef,
  onDone,
  onSaved,
}: {
  album: AlbumFull
  leaveRef: { current: () => void }
  onDone: () => void
  onSaved: () => void
}) {
  const t = useTranslations('studio'),
    tc = useTranslations('common'),
    a = useAction(),
    toast = useToast()
  const saved = album.qrStyle ?? null,
    [look, setLook] = useState<QrStyle>(saved ?? QR_PLAIN),
    [design] = useState(() => lastDesign(album))
  const dirty = !same(look, saved ?? QR_PLAIN),
    set = (p: Partial<QrStyle>) => {
      a.setError(null)
      setLook((v) => ({ ...v, ...p }))
    }
  const ink = qrInk(look.colour),
    path = `/studio/albums/${album.id}`,
    bad = look.caption ? qrUnprintable(look.caption) : null
  // Leaving with changes asks here, in the sheet and in the app's own words: the two-step Confirm, or back to choosing.
  const [asking, setAsking] = useState(false),
    stay = useRef<HTMLButtonElement>(null)
  const leave = () => {
    if (!dirty) onDone()
    else setAsking(true)
  }
  leaveRef.current = leave
  useEffect(() => {
    if (asking) {
      stay.current?.scrollIntoView({ block: 'nearest' })
      stay.current?.focus()
    }
  }, [asking])
  const save = (style: QrStyle | null) =>
    void a.run(async () => {
      await api('PUT', `${path}/qr-style`, { qrStyle: style })
      toast(tc('saved'))
      onSaved()
      onDone()
    })
  // Phones: once the card's own code has scrolled wholly out of sight (above the sheet's top edge, or under its sticky
  // handle), a small copy of it shows in the strip stuck to that edge, so no choice is made blind and the two codes are
  // never seen together. Checked on every scroll: an observer set up at mount saw the card before it had drawn its code.
  const card = useRef<HTMLDivElement>(null),
    [away, setAway] = useState(false)
  useEffect(() => {
    const el = card.current,
      root = el?.closest('dialog')
    if (!el || !root) return
    const check = () => {
      // A code not drawn yet (no element, or no height) is never counted as gone.
      const code = el.querySelector('[data-qr]'),
        box = code?.getBoundingClientRect()
      const grab = root.querySelector(':scope > .grab'),
        edge = Math.max(root.getBoundingClientRect().top + root.clientTop, grab?.getBoundingClientRect().bottom ?? 0)
      setAway(!!box && box.height > 0 && box.bottom <= edge)
    }
    check()
    // Measure again once the card's code gets its size; the dialog lays out after mount.
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check)
    sized?.observe(el)
    root.addEventListener('scroll', check, { passive: true })
    window.addEventListener('resize', check)
    return () => {
      sized?.disconnect()
      root.removeEventListener('scroll', check)
      window.removeEventListener('resize', check)
    }
  }, [])
  const art = (style: QrStyle, s: number) => (
    <QrArt link={album.qrLink} look={style} initials={qrInitials(album.nameA, album.nameB)} logo={album.qrLogo} s={s} />
  )
  const radios = <K extends 'dots' | 'corners' | 'centre'>(k: K, values: readonly QrStyle[K][]) => (
    <fieldset className="ql-opts">
      <legend className="t-s mute">{t(`ql_${k}` as 'ql_dots')}</legend>
      {values.map((v) => (
        <label key={v}>
          <input
            type="radio"
            className="sr"
            name={`ql-${k}`}
            value={v}
            checked={look[k] === v}
            disabled={v === 'logo' && !album.qrLogo}
            onChange={() => set({ [k]: v } as Partial<QrStyle>)}
          />
          <span>
            {k !== 'centre' && (
              <svg viewBox={k === 'dots' ? '-0.5 -0.5 4 4' : '-0.5 -0.5 8 8'} aria-hidden>
                <path d={qrSample(k as 'dots', v as QrStyle['dots'])} fill="currentColor" />
              </svg>
            )}
            {t(`ql_${k}_${v}` as 'ql_dots_square')}
          </span>
        </label>
      ))}
    </fieldset>
  )
  return (
    <div className="stack ql">
      <div className={`ql-mini${away ? ' on' : ''}`} aria-hidden>
        <div>
          <svg viewBox="0 0 100 100">{art(look, 100)}</svg>
        </div>
      </div>
      <h2 className="d-m">{t('qlTitle')}</h2>
      {asking && (
        <div className="ql-leave stack-s" role="alertdialog" aria-label={t('qlLeave')}>
          <p>{t('qlLeave')}</p>
          <div className="row wrap" style={{ gap: '8px 24px' }}>
            <button type="button" className="btn" ref={stay} onClick={() => setAsking(false)}>
              {t('qlLeaveStay')}
            </button>
            <Confirm className="link" ask={t('qlLeaveAsk')} onConfirm={onDone}>
              {t('qlLeaveGo')}
            </Confirm>
          </div>
        </div>
      )}
      <div className="ql-grid">
        <div className="ql-preview" ref={card}>
          <CardPicture album={album} design={design} look={look} />
        </div>
        <div className="stack">
          <fieldset className="ql-looks">
            <legend className="t-s mute">{t('qlStart')}</legend>
            {QR_LOOKS.map((l) => (
              // The top left of the album's own code in that look: corner, dots and colour are what tells them apart.
              <label key={l.id}>
                <input
                  type="radio"
                  className="sr"
                  name="ql-look"
                  value={l.id}
                  checked={same(look, l.style)}
                  onChange={() => set(l.style)}
                />
                <span>
                  <svg viewBox="0 0 58 58" aria-hidden>
                    {art(l.style, 100)}
                  </svg>
                  {t(`qlLook_${l.id}` as 'qlLook_plain')}
                  <Check className="ql-tick" size={14} strokeWidth={2.5} aria-hidden />
                </span>
              </label>
            ))}
          </fieldset>
          {radios('dots', QR_SHAPES)}
          {radios('corners', QR_SHAPES)}
          {radios('centre', album.qrLogo ? QR_CENTRES : QR_CENTRES.filter((c) => c !== 'logo'))}
          <label className="ql-colour">
            <span className="t-s mute">{t('qlColour')}</span>
            <input type="color" value={look.colour} onChange={(e) => set({ colour: e.target.value.toUpperCase() })} />
            <span className="num t-s">{look.colour}</span>
          </label>
          {ink.adjusted && (
            <p className="t-s" role="status">
              {t('qlDarker')}
            </p>
          )}
          {look.centre === 'logo' && <p className="mute t-s">{t('qlLogoSquare')}</p>}
          <label className="field">
            <span className="t-s mute">{t('qlCaption')}</span>
            <input
              className="input"
              maxLength={QR_CAPTION_MAX}
              value={look.caption ?? ''}
              placeholder={t('qlCaptionHint')}
              aria-invalid={!!bad}
              aria-describedby={bad ? 'ql-char' : undefined}
              onChange={(e) => set({ caption: e.target.value || null })}
            />
          </label>
          {/* Kept as typed and not saved: the person decides what to write instead (the server refuses it the same way). */}
          {bad && (
            <p className="msg" id="ql-char" role="alert">
              {t('qlChar', { char: bad })}
            </p>
          )}
          <p className="mute t-s">{t('qlPrinted')}</p>
          {a.error && (
            <p className="msg" role="alert">
              {a.error}
            </p>
          )}
          <div className="row wrap" style={{ gap: '8px 24px' }}>
            <button
              type="button"
              className="btn"
              aria-busy={a.busy}
              disabled={(!dirty && !!saved) || !!bad}
              onClick={() => save(same(look, QR_PLAIN) ? null : look)}
            >
              {tc('save')}
            </button>
            {saved && (
              <button type="button" className="link" onClick={() => save(null)}>
                {t('qlPlain')}
              </button>
            )}
          </div>
          <div className="row wrap" style={{ gap: '8px 24px' }}>
            <a className="link" href={`/api${path}/qr.svg?quiet=1`} download={`qr-${album.eventDate.slice(0, 10)}.svg`}>
              <Download size={16} strokeWidth={1.5} /> SVG
            </a>
            <a className="link" href={`/api${path}/qr.png`} download>
              <Download size={16} strokeWidth={1.5} /> PNG
            </a>
            <span className="mute t-s">{t('qlDownload')}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
