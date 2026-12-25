import type { JSX } from 'react'
import { hair, r1, scatter, tone } from './draw'
import { VIEW, type Surface } from './scenes'

/** Table tops drawn once across the whole view, not tiled, so no repeat shows. Each is darker than the card's paper. */

const { w: W, h: H } = VIEW
const Base = ({ fill }: { fill: string }) => <rect width={W} height={H} fill={tone(fill)} />

/** A gently wandering line from top to bottom, for wood grain. */
const grain = (x: number, sway: number) => `M${x} 0C${x + sway} 300 ${x - sway} 600 ${x} 900S${x + sway} 1200 ${x} 1200`

/** Oak planks along the table, with a linen runner down the middle for the card to lie on. */
function Oak() {
  const seams = [100, 345, 590, 1010, 1255, 1500]
  const grains = [30, 160, 230, 290, 420, 500, 1080, 1150, 1210, 1330, 1420, 1560].map((x, i) => grain(x, i % 2 ? 14 : -10)).join('')
  const weave = Array.from({ length: 14 }, (_, i) => `M${618 + i * 28} 0V${H}`).join('')
  return <>
    <Base fill="oak" />
    {[345, 1010].map((x) => <rect key={x} x={x} width={245} height={H} fill={tone('oak-grain')} fillOpacity={0.28} />)}
    <path d={grains} {...hair(tone('oak-grain'))} />
    <ellipse cx={210} cy={360} rx={9} ry={26} {...hair(tone('oak-seam'))} /><ellipse cx={1380} cy={880} rx={8} ry={22} {...hair(tone('oak-seam'))} />
    <path d={seams.map((x) => `M${x} 0V${H}`).join('')} {...hair(tone('oak-seam'))} />
    <rect x={590} width={420} height={H} fill={tone('linen')} />
    <path d={weave} {...hair(tone('linen-line'), 0.7)} />
    <path d={`M606 0V${H}M994 0V${H}`} {...hair(tone('vein'))} />
  </>
}

/** White linen: a fine weft and two pressed folds, each a dark crease beside a light one. */
function Linen() {
  // Weft only, close and faint: a grid this size reads as tiles, not cloth.
  const lines = Array.from({ length: 100 }, (_, i) => `M0 ${6 + i * 12}H${W}`).join('')
  return <>
    <Base fill="linen" />
    <path d={lines} {...hair(tone('linen-line'), 0.35)} />
    <path d={`M0 330H${W}M1180 0V${H}`} {...hair(tone('vein'))} /><path d={`M0 333H${W}M1183 0V${H}`} {...hair(tone('paper'))} />
  </>
}

/** Kraft paper rolled over the table: fine specks only, so nothing on it reads as a drawn mark. */
function Kraft() {
  const specks = scatter(5, 90).map(({ a, b, c }) => {
    const x = r1(a * W), y = r1(b * H), r = r1(1.5 + c * 2.5)
    return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`
  }).join('')
  return <><Base fill="kraft" /><path d={specks} fill={tone('speck')} /></>
}

/** Grey laminate: faint drawn lines and the rounded front edge of the desk. */
function Laminate() {
  const lines = Array.from({ length: 20 }, (_, i) => `M0 ${30 + i * 60}H${W}`).join('')
  return <>
    <Base fill="laminate" /><path d={lines} {...hair(tone('laminate-line'), 0.45)} />
    <rect y={1172} width={W} height={28} fill={tone('laminate-line')} /><path d={`M0 1172H${W}`} {...hair()} />
  </>
}

/** White marble: a few long veins, each a soft wide stroke under a hairline. */
function Marble() {
  const veins = [
    'M-20 160C180 200 260 120 420 260S640 330 760 300 1000 420 1180 380 1460 470 1640 430',
    'M120 1240C160 1060 300 980 340 820S300 600 420 480',
    'M1660 120C1500 200 1440 330 1300 380S1160 520 1120 640',
    'M980 1240C1020 1120 1160 1060 1240 960S1420 900 1640 780',
    'M-20 900C120 860 200 940 300 880',
  ]
  return <>
    <Base fill="marble" />
    {veins.map((d) => <path key={d} d={d} fill="none" stroke={tone('vein')} strokeWidth={7} strokeOpacity={0.22} strokeLinecap="round" />)}
    {veins.map((d) => <path key={`h${d}`} d={d} {...hair(tone('vein'))} />)}
  </>
}

const SURFACES: Record<Surface, () => JSX.Element> = { oak: Oak, linen: Linen, kraft: Kraft, laminate: Laminate, marble: Marble }

export function TableTop({ kind }: { kind: Surface }) {
  const Top = SURFACES[kind]
  return <Top />
}
