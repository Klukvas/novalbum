'use client'
import { X } from 'lucide-react'
import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'

/** Native dialog: the browser traps focus, returns it to the trigger and handles Escape. */
export function Sheet({ open, onClose, label, children }: { open: boolean; onClose: () => void; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), drag = useRef<{ y: number; t: number } | null>(null), t = useTranslations('common')
  // showModal() focuses the first button (the handle), so a field that asks for focus gets it afterwards.
  useEffect(() => { const d = ref.current!; if (open && !d.open) { d.showModal(); d.querySelector<HTMLElement>('[data-autofocus]')?.focus() } if (!open && d.open) d.close() }, [open])
  const move = (e: PointerEvent) => { if (drag.current) { const d = ref.current!; d.style.transition = 'none'; d.style.transform = `translateY(${Math.max(0, e.clientY - drag.current.y)}px)` } }
  const up = (e: PointerEvent) => {
    if (!drag.current) return
    const dy = e.clientY - drag.current.y, v = dy / Math.max(1, e.timeStamp - drag.current.t), d = ref.current!
    drag.current = null; d.style.transition = ''; d.style.transform = ''
    if (dy > 120 || v > 0.6) onClose()
  }
  return (
    <dialog ref={ref} className="sheet" aria-label={label} onClose={() => { if (open) onClose() }} onCancel={(e) => { e.preventDefault(); onClose() }} onClick={(e) => { if (e.target === ref.current) onClose() }}>
      <button type="button" className="grab" aria-label={t('close')} onClick={(e) => { if (e.detail === 0) onClose() }} onPointerDown={(e) => { drag.current = { y: e.clientY, t: e.timeStamp }; e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      {open && <button type="button" className="icon sheet-x" aria-label={t('close')} onClick={onClose}><X strokeWidth={1.5} /></button>}
      {open && children}
    </dialog>
  )
}
