'use client'
import { TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react'
import { errorCode, errorRef } from '@/lib/api'
import { CONFIRM_DELAY, confirmStep } from '@/lib/confirm'

export const Alert = ({ children }: { children: ReactNode }) => <p className="msg" role="alert"><TriangleAlert size={16} strokeWidth={1.5} aria-hidden /><span>{children}</span></p>

type FieldProps = { label: string; error?: string | null; hint?: ReactNode }
export function Field({ label, error, hint, ...p }: FieldProps & ComponentProps<'input'>) {
  const id = useId()
  return <div className="field"><label htmlFor={id}>{label}</label><input id={id} className="input" aria-invalid={!!error} aria-describedby={error || hint ? `${id}h` : undefined} {...p} />{(error || hint) && <div id={`${id}h`}>{error ? <Alert>{error}</Alert> : <span className="t-s mute">{hint}</span>}</div>}</div>
}
export function Area({ label, error, ...p }: FieldProps & ComponentProps<'textarea'>) {
  const id = useId()
  return <div className="field"><label htmlFor={id}>{label}</label><textarea id={id} className="input" aria-invalid={!!error} {...p} />{error && <Alert>{error}</Alert>}</div>
}
export function Select({ label, hint, children, ...p }: FieldProps & ComponentProps<'select'>) {
  const id = useId()
  return <div className="field"><label htmlFor={id}>{label}</label><select id={id} className="input" {...p}>{children}</select>{hint && <span className="t-s mute">{hint}</span>}</div>
}
export const Check = ({ children, type = 'checkbox', ...p }: ComponentProps<'input'>) => <label className="check"><input type={type} {...p} /><span>{children}</span></label>
export const Switch = ({ label, hint, ...p }: { label: string; hint?: ReactNode } & ComponentProps<'input'>) => <label className="switch"><span className="stack-s" style={{ gap: 2 }}><span>{label}</span>{hint && <span className="t-s mute">{hint}</span>}</span><input type="checkbox" role="switch" {...p} /></label>

/** Turns an API error into advice in the reader's language, with the error number when the API gave one. */
export function useErrorText() {
  const t = useTranslations('errors'), tc = useTranslations('common')
  return useCallback((e: unknown) => {
    const code = typeof e === 'string' ? e : errorCode(e), known = code as Parameters<typeof t>[0], text = t.has(known) ? t(known) : t('server_error'), ref = errorRef(e)
    return ref ? `${text} ${tc('errorRef', { ref })}` : text
  }, [t, tc])
}
/** Runs an async action once at a time and keeps its error text. */
export function useAction() {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), text = useErrorText(), lock = useRef(false)
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (lock.current) return
    lock.current = true; setBusy(true); setError(null)
    try { return await fn() } catch (e) { setError(text(e)) } finally { lock.current = false; setBusy(false) }
  }, [text])
  return { busy, error, setError, run }
}

const ToastCtx = createContext<(text: string) => void>(() => {})
export const useToast = () => useContext(ToastCtx)
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<{ text: string; n: number } | null>(null), timer = useRef(0)
  const show = useCallback((text: string) => { clearTimeout(timer.current); setMsg((m) => ({ text, n: (m?.n ?? 0) + 1 })); timer.current = window.setTimeout(() => setMsg(null), 4200) }, [])
  return <ToastCtx value={show}>{children}<div aria-live="polite">{msg && <p className="toast" key={msg.n}>{msg.text}</p>}</div></ToastCtx>
}
/** A held Enter or Space repeats clicks; only the first press counts. */
const noRepeat = (e: KeyboardEvent) => { if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault() }
/** Button with confirm-in-place: first tap asks, second acts. A press within CONFIRM_DELAY of the last one is ignored and starts the wait again, so a double click never confirms. */
export function Confirm({ ask, onConfirm, children, className = 'btn danger' }: { ask: string; onConfirm: () => void; children: ReactNode; className?: string }) {
  const [armed, setArmed] = useState(false), [wait, setWait] = useState(false), at = useRef<number | null>(null), timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])
  const reset = () => { clearTimeout(timer.current); at.current = null; setArmed(false); setWait(false) }
  const press = () => {
    const now = performance.now()
    if (confirmStep(at.current, now) === 'fire') { reset(); onConfirm(); return }
    at.current = now; setArmed(true); setWait(true); clearTimeout(timer.current); timer.current = window.setTimeout(() => setWait(false), CONFIRM_DELAY)
  }
  return <button type="button" className={className} aria-disabled={wait || undefined} onKeyDown={noRepeat} onBlur={reset} onClick={press}><span aria-live="polite">{armed ? ask : children}</span></button>
}
/** Props for buttons that appear under the pointer, such as a dialog's: they ignore presses for CONFIRM_DELAY after mounting and after each ignored press, and held keys always. */
export function useSettle() {
  const [wait, setWait] = useState(true), timer = useRef(0)
  const hold = () => { setWait(true); clearTimeout(timer.current); timer.current = window.setTimeout(() => setWait(false), CONFIRM_DELAY) }
  useEffect(() => { timer.current = window.setTimeout(() => setWait(false), CONFIRM_DELAY); return () => clearTimeout(timer.current) }, [])
  return (act: () => void) => ({ 'aria-disabled': wait || undefined, onKeyDown: noRepeat, onClick: () => { if (wait) hold(); else act() } })
}
