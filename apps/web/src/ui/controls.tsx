'use client'
import { TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { createContext, useCallback, useContext, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { errorCode } from '@/lib/api'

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

/** Turns an API error into advice in the reader's language. */
export function useErrorText() {
  const t = useTranslations('errors')
  return useCallback((e: unknown) => { const code = typeof e === 'string' ? e : errorCode(e); const known = code as Parameters<typeof t>[0]; return t.has(known) ? t(known) : t('server_error') }, [t])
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
/** Button with confirm-in-place: first tap asks, second acts. */
export function Confirm({ ask, onConfirm, children, className = 'btn danger' }: { ask: string; onConfirm: () => void; children: ReactNode; className?: string }) {
  const [armed, setArmed] = useState(false)
  return <button type="button" className={className} onBlur={() => setArmed(false)} onClick={() => { if (armed) { setArmed(false); onConfirm() } else setArmed(true) }}><span aria-live="polite">{armed ? ask : children}</span></button>
}
