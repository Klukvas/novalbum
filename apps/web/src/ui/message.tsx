import type { ReactNode } from 'react'
export const Message = ({ title, text, children }: { title: string; text?: ReactNode; children?: ReactNode }) => (
  <main className="page" style={{ paddingBlock: 'clamp(72px,18vh,180px) 72px' }}><div className="stack" style={{ maxWidth: 520 }}><h1 className="d-l">{title}</h1>{text && <p className="t-l mute">{text}</p>}{children}</div></main>
)
