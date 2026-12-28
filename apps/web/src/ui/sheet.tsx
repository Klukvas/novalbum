'use client'
import { X } from 'lucide-react'
import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { CONFIRM_DELAY } from '@/lib/confirm'

/** Native dialog: the browser traps focus, returns it to the trigger and handles Escape.
 * React passes close and cancel of a sheet opened inside this one up to it, so only its own count. */
export function Sheet({ open, onClose, label, children }: { open: boolean; onClose: () => void; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), opened = useRef(0), drag = useRef<{ y: number; t: number } | null>(null), t = useTranslations('common')
  // showModal() focuses the first button (the handle), so a field that asks for focus gets it afterwards.
  // The second click of a double click that opened the sheet lands on the backdrop; it must not close it.
  useEffect(() => { const d = ref.current!; if (open && !d.open) { d.showModal(); opened.current = performance.now(); d.querySelector<HTMLElement>('[data-autofocus]')?.focus() } if (!open && d.open) d.close() }, [open])
  const move = (e: PointerEvent) => { if (drag.current) { const d = ref.current!; d.style.transition = 'none'; d.style.transform = `translateY(${Math.max(0, e.clientY - drag.current.y)}px)` } }
  const up = (e: PointerEvent) => {
    if (!drag.current) return
    const dy = e.clientY - drag.current.y, v = dy / Math.max(1, e.timeStamp - drag.current.t), d = ref.current!
    drag.current = null; d.style.transition = ''; d.style.transform = ''
    if (dy > 120 || v > 0.6) onClose()
  }
  return (
    <dialog ref={ref} className="sheet" aria-label={label} onClose={(e) => { if (open && e.target === e.currentTarget) onClose() }} onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); onClose() }} onClick={(e) => { if (e.target === ref.current && performance.now() - opened.current >= CONFIRM_DELAY) onClose() }}>
      <button type="button" className="grab" aria-label={t('close')} onClick={(e) => { if (e.detail === 0) onClose() }} onPointerDown={(e) => { drag.current = { y: e.clientY, t: e.timeStamp }; e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      {open && <button type="button" className="icon sheet-x" aria-label={t('close')} onClick={onClose}><X strokeWidth={1.5} /></button>}
      {open && children}
    </dialog>
  )
}
