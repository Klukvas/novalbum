import type { ReactNode } from 'react'

const inline = (s: string): ReactNode[] => s.split(/(\*\*.+?\*\*|\[.+?\]\((?:\/|https:).+?\))/).map((p, i) => {
  const link = /^\[(.+?)\]\((.+?)\)$/.exec(p)
  return link ? <a key={i} className="link in-text" href={link[2]}>{link[1]}</a> : p.startsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p
})
const cells = (row: string) => row.replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
/** Our own texts only: headings, paragraphs, lists, quotes and one kind of table. */
export function Prose({ text }: { text: string }) {
  return text.trim().split(/\n\s*\n/).map((b, i) => {
    const rows = b.trim().split('\n')
    if (b.startsWith('# ')) return <h1 key={i} className="d-l">{b.slice(2)}</h1>
    if (b.startsWith('## ')) return <h2 key={i} className="d-m">{b.slice(3)}</h2>
    if (b.startsWith('### ')) return <h3 key={i}>{b.slice(4)}</h3>
    if (b.startsWith('> ')) return <blockquote key={i}><p>{inline(rows.map((r) => r.replace(/^> ?/, '')).join(' '))}</p></blockquote>
    if (/^\d+\. /.test(b)) return <ol key={i}>{rows.map((r) => <li key={r}>{inline(r.replace(/^\d+\. /, ''))}</li>)}</ol>
    if (b.startsWith('- ')) return <ul key={i}>{rows.map((r) => <li key={r}>{inline(r.slice(2))}</li>)}</ul>
    if (b.startsWith('|')) { const [head, , ...body] = rows.map(cells); return <table key={i}><thead><tr>{head!.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>{body.map((r) => <tr key={r[0]}>{r.map((c, n) => <td key={n} data-label={head![n]}>{inline(c)}</td>)}</tr>)}</tbody></table> }
    return <p key={i}>{inline(b)}</p>
  })
}
