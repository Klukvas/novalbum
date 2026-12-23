interface Api { render: (el: HTMLElement, o: Record<string, unknown>) => string; remove: (id: string) => void }
let script: Promise<void> | null = null
/** Invisible check, loaded only at the first action. If Cloudflare is unreachable the server decides. */
export async function turnstileToken(sitekey: string): Promise<string | null> {
  script ??= new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.onload = () => res(); s.onerror = rej; document.head.append(s) })
  try { await script } catch { script = null; return null }
  const ts = (window as unknown as { turnstile: Api }).turnstile, box = document.body.appendChild(document.createElement('div'))
  return new Promise((resolve) => { const done = (v: string | null) => { clearTimeout(timer); box.remove(); resolve(v) }; const timer = setTimeout(() => done(null), 12_000); ts.render(box, { sitekey, size: 'invisible', callback: done, 'error-callback': () => done(null) }) })
}
