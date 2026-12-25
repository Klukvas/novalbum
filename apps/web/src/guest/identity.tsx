'use client'
import { Shuffle } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId, useMemo, useState } from 'react'
import type { AlbumPublic } from '@app/shared'
import { ANIMALS, type Animal } from '@app/shared/dist/constants'
import { NAME_MAX, pickNickname, stripInvisible } from '@app/shared/dist/identity'
import { api } from '@/lib/api'
import { useConfig } from '@/lib/config'
import { turnstileToken } from '@/lib/turnstile'
import { Avatar } from '@/ui/avatar'
import { Alert, Check, Field, useAction, useToast } from '@/ui/controls'
import { Sheet } from '@/ui/sheet'
import { useAlbum } from './context'

export type IdentityMode = 'introduce' | 'rename'
/** Literal numbers keep the dictionary keys typed: guest.nick.<animal><1|2|3>. Matches NICKNAMES_PER_ANIMAL. */
const NICK_NUMBERS = [1, 2, 3] as const
interface Nickname { name: string; animal: Animal }
interface Named { name: string | null; animal: Animal | null }

/** What the server stores: invisible characters gone, spaces collapsed. Compared with the answer to spot a suffix. */
const cleanName = (s: string) => stripInvisible(s).replace(/\s+/gu, ' ').trim()

/** The name step before a first upload, comment or voice wish, and the rename from the menu. Closing it cancels the action. */
export function IdentitySheet({ mode, onDone }: { mode: IdentityMode | null; onDone: (ok: boolean) => void }) {
  const t = useTranslations('guest')
  return <Sheet open={!!mode} onClose={() => onDone(false)} label={t('nameTitle')}><IdentityForm rename={mode === 'rename'} onDone={onDone} /></Sheet>
}

function useNicknames(): Nickname[] {
  const t = useTranslations('guest')
  return useMemo(() => ANIMALS.flatMap((animal) => NICK_NUMBERS.map((n) => ({ name: t(`nick.${animal}${n}`), animal }))), [t])
}

function firstName(album: AlbumPublic, nicknames: Nickname[]): { name: string; animal: Animal | null } {
  if (album.viewer.name) return { name: album.viewer.name, animal: album.viewer.animal }
  if (!album.nicknames) return { name: '', animal: null }
  const name = pickNickname(nicknames.map((n) => n.name), null)
  return { name, animal: nicknames.find((n) => n.name === name)?.animal ?? null }
}

function IdentityForm({ rename, onDone }: { rename: boolean; onDone: (ok: boolean) => void }) {
  const { album, setAlbum, base, subscribed, markSubscribed } = useAlbum(), { turnstile } = useConfig()
  const t = useTranslations('guest'), tc = useTranslations('common'), action = useAction(), toast = useToast(), nicknames = useNicknames()
  const [start] = useState(() => firstName(album, nicknames))
  const [name, setName] = useState(start.name), [animal, setAnimal] = useState<Animal | null>(start.animal)
  const [email, setEmail] = useState(''), [consent, setConsent] = useState(false), [consentError, setConsentError] = useState<string | null>(null)
  const askEmail = !album.viewer.under16 && album.stage !== 'FULL' && !subscribed, wantsEmail = askEmail && !!email.trim()
  // The error belongs to the unticked consent box, not to the email, which is valid.
  const consentErrorId = useId(), showConsentError = wantsEmail && !consent && !!consentError

  const shuffle = () => {
    const next = pickNickname(nicknames.map((n) => n.name), name)
    setName(next); setAnimal(nicknames.find((n) => n.name === next)?.animal ?? null); action.setError(null)
  }
  const save = async (value: string): Promise<Named> => {
    const body = { name: value, animal: album.nicknames ? animal : null }
    const saved = album.viewer.started
      ? await api<Named>('PUT', `${base}/name`, body)
      : await api<Named>('POST', `${base}/session`, { ...body, turnstile: turnstile ? await turnstileToken(turnstile) : null })
    setAlbum((a) => ({ ...a, viewer: { ...a.viewer, started: true, role: a.viewer.role ?? 'GUEST', name: saved.name, animal: saved.animal } }))
    return saved
  }
  // The email rides along: its failure never stops the photo or comment the guest came for.
  const subscribe = async (): Promise<string | null> => {
    try { await api('POST', `${base}/subscribe`, { email: email.trim(), consent: true }); markSubscribed(); return null } catch { return t('identityEmailFailed') }
  }
  const submit = () => {
    if (wantsEmail && !consent) { setConsentError(t('identityConsentNeeded')); return }
    const value = cleanName(name)
    void action.run(async () => {
      const saved = await save(value)
      const notes = [saved.name && saved.name !== value ? t('nameTaken', { name: saved.name }) : null, wantsEmail ? await subscribe() : null].filter(Boolean)
      if (notes.length) toast(notes.join(' '))
      onDone(true)
    })
  }

  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); submit() }}>
      <h2 className="d-m">{t('nameTitle')}</h2>
      <p className="mute">{t('nameText')}</p>
      <div className="who">
        <Avatar name={name.trim() || null} animal={animal} nicknames={album.nicknames} size="lg" />
        <div className="grow">
          <Field label={tc('name')} value={name} onChange={(e) => { setName(e.target.value); setAnimal(null); action.setError(null) }} maxLength={NAME_MAX} required={!album.nicknames} autoComplete="given-name" enterKeyHint="done" data-autofocus={!album.nicknames || rename || undefined} error={action.error} hint={t(album.nicknames ? 'nameOwn' : 'nameRequired')} />
        </div>
      </div>
      {album.nicknames && <button type="button" className="btn quiet" style={{ justifySelf: 'start' }} disabled={action.busy} onClick={shuffle}><Shuffle size={20} strokeWidth={1.5} aria-hidden />{t('nameShuffle')}</button>}
      {askEmail && <div className="stack-s">
        <Field label={tc('email')} type="email" value={email} onChange={(e) => { setEmail(e.target.value); setConsentError(null); if (!e.target.value.trim()) setConsent(false) }} autoComplete="email" inputMode="email" maxLength={200} hint={t('identityEmailHint')} />
        {wantsEmail && <Check checked={consent} aria-invalid={showConsentError} aria-describedby={showConsentError ? consentErrorId : undefined} onChange={(e) => { setConsent(e.target.checked); setConsentError(null) }}>{t('notifyConsent')}</Check>}
        {showConsentError && <div id={consentErrorId}><Alert>{consentError}</Alert></div>}
      </div>}
      <button className="btn full" aria-busy={action.busy} disabled={!cleanName(name)}>{tc('done')}</button>
    </form>
  )
}
