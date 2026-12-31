'use client'
import { X } from 'lucide-react'
import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { CONFIRM_DELAY } from '@/lib/confirm'

// Catch a repeat press only where the sheet closed. Other controls are immediately usable.
function guardPress(x: number, y: number) {
  const guard = document.createElement('div')
  guard.style.cssText = `position:fixed;left:${x - 20}px;top:${y - 20}px;width:40px;height:40px;z-index:9999`
  guard.onpointerdown = (e) => e.preventDefault()
  document.body.append(guard)
  setTimeout(() => guard.remove(), 300)
}

/** Native dialog: the browser traps focus, returns it to the trigger and handles Escape.
 * React passes close and cancel of a sheet opened inside this one up to it, so only its own count.
 * The handle closes it on a tap, a click or a key; a drag of it closes it when long or fast enough.
 * `hold` (a filled form): a click beside it or a swipe down does not close it; Escape, the handle and the close button still do. */
export function Sheet({ open, onClose, label, hold = false, id, children }: { open: boolean; onClose: () => void; label: string; hold?: boolean; id?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), opened = useRef(0), drag = useRef<{ x: number; y: number; t: number } | null>(null), t = useTranslations('common')
  const press = useRef<{ x: number; y: number; time: number } | null>(null)
  // The click a drag of the handle ends with is not a tap: it never closes, so one gesture closes at most once.
  const dragged = useRef(false)
  // showModal() focuses the first button (the handle), so a field that asks for focus gets it afterwards.
  // The second click of a double click that opened the sheet lands on the backdrop; it must not close it.
  useEffect(() => {
    const d = ref.current!
    if (open && !d.open) { d.showModal(); opened.current = performance.now(); d.querySelector<HTMLElement>('[data-autofocus]')?.focus() }
    if (!open && d.open) {
      d.close()
      const p = press.current
      if (p && performance.now() - p.time < 300) guardPress(p.x, p.y)
      press.current = null
    }
  }, [open])
  const move = (e: PointerEvent) => { if (drag.current) { const d = ref.current!; if (Math.hypot(e.clientX - drag.current.x, e.clientY - drag.current.y) > 6) dragged.current = true; d.style.transition = 'none'; d.style.transform = `translateY(${Math.max(0, e.clientY - drag.current.y)}px)` } }
  const up = (e: PointerEvent) => {
    if (!drag.current) return
    const dy = e.clientY - drag.current.y, v = dy / Math.max(1, e.timeStamp - drag.current.t), d = ref.current!
    if (Math.hypot(e.clientX - drag.current.x, dy) > 6) dragged.current = true
    drag.current = null; d.style.transition = ''; d.style.transform = ''
    if (!hold && (dy > 120 || v > 0.6)) { dragged.current = true; onClose() }
  }
  const tap = (e: { detail: number }) => {
    if (e.detail === 0) { onClose(); return }
    if (dragged.current) { dragged.current = false; return }
    if (performance.now() - opened.current >= CONFIRM_DELAY) onClose()
  }
  return (
    <dialog ref={ref} id={id} className="sheet" aria-label={label} onClickCapture={(e) => { press.current = e.detail && (e.target as Element).closest('dialog') === e.currentTarget ? { x: e.clientX, y: e.clientY, time: performance.now() } : null }} onClose={(e) => { if (open && e.target === e.currentTarget) onClose() }} onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); onClose() }} onClick={(e) => { if (e.target === ref.current && !hold && performance.now() - opened.current >= CONFIRM_DELAY) onClose() }}>
      <button type="button" className="grab" aria-label={t('close')} onClick={tap} onPointerDown={(e) => { dragged.current = false; drag.current = { x: e.clientX, y: e.clientY, t: e.timeStamp }; e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      {open && <button type="button" className="icon sheet-x" aria-label={t('close')} onClick={onClose}><X strokeWidth={1.5} /></button>}
      {open && children}
    </dialog>
  )
}
