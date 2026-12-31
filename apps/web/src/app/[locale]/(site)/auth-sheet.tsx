'use client'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { LoginForm, RegisterForm } from '@/studio/auth-form'
import { Sheet } from '@/ui/sheet'
import { WINDOW_ID, type AuthBodyProps } from './auth-window'

/** Anything typed or chosen: then a click beside the window or a swipe does not throw it away. */
const filled = (root: Element) => [...root.querySelectorAll('input')].some((i) => (i.type === 'radio' ? i.checked : i.type !== 'hidden' && i.value.trim() !== ''))

/** Loaded on the first intent to sign in, so the landing's first load does not carry the forms. */
export function AuthSheet({ ask, email, onClose }: AuthBodyProps) {
  const t = useTranslations('auth'), box = useRef<HTMLDivElement>(null), [hold, setHold] = useState(false), mode = ask?.mode
  const typed = () => box.current?.querySelector<HTMLInputElement>('input[name=email]')?.value ?? email
  const close = () => { onClose(typed()); setHold(false) }
  // A phone keyboard covers the bottom of the sheet; the sheet then sits on what is left of the screen, so the button stays reachable.
  useEffect(() => {
    const vv = window.visualViewport, d = document.getElementById(WINDOW_ID)
    if (!ask || !vv || !d) return
    const fit = () => { const small = innerWidth < 640, cover = Math.max(0, innerHeight - vv.height - vv.offsetTop); d.style.bottom = small && cover ? `${cover}px` : ''; d.style.maxHeight = small && cover ? `${vv.height - 8}px` : '' }
    fit(); vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit)
    return () => { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); d.style.bottom = ''; d.style.maxHeight = '' }
  }, [ask])
  useEffect(() => { if (box.current) setHold(filled(box.current)) }, [mode])
  const title = mode === 'login' ? t('signInTitle') : t(ask?.own ? 'ownTitle' : 'signUpTitle'), text = mode === 'register' ? t(ask?.own ? 'ownText' : 'signUpText') : null
  return <Sheet id={WINDOW_ID} open={!!ask} onClose={close} label={title} hold={hold}>
    <div ref={box} className="stack auth-win" onInput={(e) => setHold(filled(e.currentTarget))}>
      <div className="stack-s"><h2 className="d-m">{title}</h2>{text && <p className="mute">{text}</p>}</div>
      {mode === 'login' ? <LoginForm email={email} /> : <RegisterForm key={String(ask?.own)} invite={null} own={!!ask?.own} email={email} />}
    </div>
  </Sheet>
}
