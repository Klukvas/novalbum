import { hair, r1, scatter, shape, Sym, tone } from './draw'

/** The kids' party and the company event, seen from straight above. */

const BITS = ['rose', 'leaf', 'crema', 'dark-2', 'champagne', 'wine']

/** The kids' party's own object: a round cake on a stand, sprinkles and five candles. */
const Cake = () => (
  <Sym id="cake">
    <circle r={200} {...shape('china')} />
    <circle r={188} {...hair(undefined, 0.6)} />
    <circle r={160} {...shape('cream')} />
    {Array.from({ length: 28 }, (_, i) => {
      const a = (i / 28) * Math.PI * 2
      return <circle key={i} cx={r1(Math.cos(a) * 146)} cy={r1(Math.sin(a) * 146)} r={10} {...shape('cream')} />
    })}
    {scatter(11, 22).map(({ a, b, c, d }, i) => {
      const ang = a * Math.PI * 2,
        rad = 30 + b * 92
      return (
        <rect
          key={i}
          x={-7}
          y={-2.5}
          width={14}
          height={5}
          rx={2.5}
          transform={`translate(${r1(Math.cos(ang) * rad)} ${r1(Math.sin(ang) * rad)}) rotate(${r1(c * 180)})`}
          fill={tone(BITS[Math.floor(d * BITS.length)] ?? 'rose')}
        />
      )
    })}
    {[0, 1, 2, 3, 4].map((i) => {
      const a = (i / 5) * Math.PI * 2 - Math.PI / 2
      return (
        <g key={i} transform={`translate(${r1(Math.cos(a) * 78)} ${r1(Math.sin(a) * 78)})`}>
          <rect x={-9} y={-26} width={18} height={52} rx={4} {...shape(i % 2 ? 'rose' : 'china')} />
          <path d="M-9 -12L9 -20M-9 4L9 -4M-9 20L9 12" {...hair()} />
          <path d="M0 -62C11 -48 11 -36 0 -32C-11 -36 -11 -48 0 -62Z" {...shape('flame', tone('crema'))} />
        </g>
      )
    })}
  </Sym>
)

export const CONE = 'M0 -140L92 110Q0 146 -92 110Z'

/** A paper party hat lying flat, striped, with a pompom. */
const Hat = () => (
  <Sym id="hat">
    <clipPath id="t-hat-clip">
      <path d={CONE} />
    </clipPath>
    <path d={CONE} {...shape('china')} />
    <g clipPath="url(#t-hat-clip)">
      {[-120, -60, 0, 60, 120].map((x) => (
        <rect key={x} x={x} y={-180} width={26} height={360} transform={`rotate(24 ${x} 0)`} fill={tone('rose')} />
      ))}
    </g>
    <path d="M-92 110Q0 146 92 110" fill="none" stroke={tone('crema')} strokeWidth={10} />
    <circle cy={-140} r={22} {...shape('cream')} />
      <path d="M-88 118C-60 170 40 176 88 118" {...hair(tone('dark-2'))} />
  </Sym>
)

export const CUP = 'M-65 -100L65 -100L48 100L-48 100Z'

/** A striped paper cup on its side, its mouth at the top. */
const Cup = () => (
  <Sym id="cup">
    <clipPath id="t-cup-clip">
      <path d={CUP} />
    </clipPath>
    <path d={CUP} {...shape('china')} />
    <g clipPath="url(#t-cup-clip)">
      {[-52, -16, 20, 56].map((x) => (
        <rect key={x} x={x} y={-110} width={16} height={220} fill={tone('leaf')} />
      ))}
    </g>
    <ellipse cy={-100} rx={65} ry={16} {...shape('china-2')} />
    <ellipse cy={100} rx={48} ry={9} {...hair()} />
  </Sym>
)

const Confetti = () => (
  <Sym id="confetti">
    {scatter(3, 18).map(({ a, b, c, d }, i) => {
      const x = r1(-140 + a * 280),
        y = r1(-120 + b * 240),
        fill = tone(BITS[Math.floor(d * BITS.length)] ?? 'rose')
      return i % 3 ? (
        <rect key={i} x={-9} y={-4} width={18} height={8} rx={1.5} transform={`translate(${x} ${y}) rotate(${r1(c * 180)})`} fill={fill} />
      ) : (
        <circle key={i} cx={x} cy={y} r={6} fill={fill} />
      )
    })}
  </Sym>
)

const Crayon = () => (
  <Sym id="crayon">
    <rect x={-11} y={-70} width={22} height={150} rx={4} fill={tone('wine')} />
    <path d="M-11 -70L0 -85L11 -70Z" fill={tone('wine')} />
    <path d="M-11 -48H11M-11 58H11" {...hair(tone('detail-on-dark'))} />
  </Sym>
)

/** Two crepe-paper streamers unrolled across the table, one still on its roll. */
const STREAMERS = [
  { d: 'M-250 40C-170 -40 -90 60 -10 -10S150 -60 220 10', fill: 'rose' },
  { d: 'M-240 -50C-160 10 -60 -70 30 20S170 60 250 -20', fill: 'leaf' },
] as const

const Streamer = () => (
  <Sym id="streamer">
    {STREAMERS.map(({ d, fill }) => (
      <g key={fill}>
        <path d={d} fill="none" stroke={tone(fill)} strokeWidth={30} strokeLinecap="butt" />
        <path d={d} {...hair()} />
      </g>
    ))}
    <g transform="translate(250 -20)">
      <circle r={44} {...shape('leaf')} />
      <circle r={30} {...hair()} />
      <circle r={16} {...shape('kraft')} />
    </g>
  </Sym>
)

const Juice = () => (
  <Sym id="juice">
    <rect x={35} y={-150} width={10} height={50} rx={3} fill={tone('rose')} />
    <rect x={-70} y={-110} width={140} height={220} rx={6} {...shape('china-2')} />
    <rect x={-70} y={-110} width={140} height={26} fill={tone('cream')} />
    <rect x={-52} y={-60} width={104} height={140} rx={4} fill={tone('leaf')} />
  </Sym>
)

/** Key rows of the laptop, in key widths: each row is 14 wide, so the modifier keys stagger the letters as on a real
 * keyboard, and the last row has the space bar. */
const ROWS = [
  [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  [1.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1.5],
  [1.75, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.25],
  [2.25, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1.75],
  [1, 1, 1, 1.25, 5, 1.25, 1, 1, 1.5],
]
const KEY = 48, GAP = 7, KEYS_X = -(14 * KEY) / 2

/** The function row is half height; the rest are full keys, laid as one path. */
function keyboard() {
  const fn = Array.from({ length: 14 }, (_, i) => `M${KEYS_X + i * KEY} -196h${KEY - GAP}v20h${-(KEY - GAP)}z`).join('')
  const rows = ROWS.map((row, r) => {
    let x = KEYS_X
    return row.map((w) => {
      const d = `M${x} ${-168 + r * KEY}h${w * KEY - GAP}v${KEY - GAP}h${-(w * KEY - GAP)}z`
      x += w * KEY
      return d
    }).join('')
  })
  return fn + rows.join('')
}

/** The company event's own objects: the corner of an open laptop, a ruled notebook and a pen. A silver body with the
 * lid tipped back past the hinge, a keyboard in its well and the trackpad. */
const Laptop = () => (
  <Sym id="laptop">
    <rect x={-380} y={-260} width={760} height={46} rx={10} {...shape('metal-2')} />
    <rect x={-380} y={-230} width={760} height={490} rx={24} {...shape('metal')} />
    <path d="M-380 -222H380" {...hair(tone('dark-2'))} />
    <rect x={KEYS_X - 12} y={-208} width={14 * KEY + 17} height={5 * KEY + 52} rx={10} fill={tone('metal-2')} />
    <path d={keyboard()} fill={tone('dark')} />
    <rect x={-130} y={108} width={260} height={130} rx={12} {...shape('metal')} />
  </Sym>
)

const Notebook = () => (
  <Sym id="notebook">
    <rect x={-150} y={-200} width={300} height={400} rx={6} {...shape('china')} />
    <path d={Array.from({ length: 12 }, (_, i) => `M-150 ${-140 + i * 28}H150`).join('')} {...hair(undefined, 0.5)} />
    <path d="M-96 -200V200" {...hair(tone('rose'))} />
    {Array.from({ length: 11 }, (_, i) => (
      <ellipse key={i} cx={-125 + i * 25} cy={-200} rx={5} ry={12} {...hair(tone('dark-2'))} />
    ))}
  </Sym>
)

const Pen = () => (
  <Sym id="pen">
    <rect x={-11} y={-145} width={22} height={60} rx={11} fill={tone('dark-2')} />
    <rect x={-11} y={-110} width={22} height={220} rx={9} fill={tone('dark')} />
    <path d="M-11 108L0 145L11 108Z" fill={tone('metal')} />
    <rect x={-3} y={-140} width={6} height={86} rx={3} fill={tone('metal')} />
  </Sym>
)

const Coffee = () => (
  <Sym id="coffee">
    <circle r={110} {...shape('china')} />
    <circle r={82} {...hair()} />
    <rect x={54} y={-14} width={52} height={28} rx={12} {...shape('china')} />
    <circle r={66} {...shape('china')} />
    <circle r={56} fill={tone('coffee')} />
    <circle cx={-6} cy={-4} r={34} fill={tone('crema')} fillOpacity={0.45} />
  </Sym>
)

/** A conference badge on its lanyard, blank. */
const Badge = () => (
  <Sym id="badge">
    <path d="M-14 -350C-30 -200 40 -80 0 112" fill="none" stroke={tone('dark-2')} strokeWidth={22} />
    <rect x={-16} y={100} width={32} height={40} rx={6} fill={tone('metal')} />
    <rect x={-75} y={130} width={150} height={210} rx={10} {...shape('china')} />
    <path d="M-75 176H75" {...hair()} />
    <rect x={-20} y={144} width={40} height={8} rx={4} fill={tone('metal-2')} />
  </Sym>
)

/** A water bottle on its side, cap to the right. */
const Water = () => (
  <Sym id="water">
    <rect x={-210} y={-50} width={360} height={100} rx={36} {...shape('glass')} />
    <path d="M150 -42C168 -36 172 -24 182 -22V22C172 24 168 36 150 42" {...shape('glass')} />
    <rect x={180} y={-25} width={30} height={50} rx={6} fill={tone('dark-2')} />
    <path d="M-140 -50V50M-80 -50V50M-20 -50V50M40 -50V50" {...hair(undefined, 0.5)} />
  </Sym>
)

export const PartySymbols = () => (
  <>
    <Cake />
    <Hat />
    <Cup />
    <Confetti />
    <Crayon />
    <Streamer />
    <Juice />
    <Laptop />
    <Notebook />
    <Pen />
    <Coffee />
    <Badge />
    <Water />
  </>
)
