import { hair, r1, scatter, shape, Sym, tone } from './draw'

/** Tableware and the dinner, wedding and reception pieces, seen from straight above. */

const Plate = () => <Sym id="plate">
  <circle r={170} {...shape('china')} /><circle r={148} {...hair(undefined, 0.6)} /><circle r={112} {...shape('china-2')} />
</Sym>

const Charger = () => <Sym id="charger"><circle r={205} {...shape('champagne')} /><circle r={193} {...hair()} /></Sym>

const Napkin = () => <Sym id="napkin">
  <rect x={-80} y={-125} width={160} height={250} rx={4} {...shape('china-2')} />
  <path d="M-26 -125V125M-80 -60L-26 -86" {...hair()} /><rect x={-70} y={-115} width={140} height={230} rx={2} {...hair(undefined, 0.45)} />
</Sym>

const Fork = () => <Sym id="fork">
  {[0, 1, 2, 3].map((i) => <rect key={i} x={-15 + i * 8.3} y={-150} width={5} height={62} rx={2.5} fill={tone('metal')} />)}
  <path d="M-15 -96H15Q15 -62 4 -50H-4Q-15 -62 -15 -96Z" fill={tone('metal')} />
  <rect x={-4} y={-56} width={8} height={40} fill={tone('metal')} /><rect x={-8} y={-20} width={16} height={170} rx={8} {...shape('metal')} />
</Sym>

const Knife = () => <Sym id="knife">
  <path d="M-7 -150Q13 -118 13 -40V-20H-7Z" {...shape('metal')} /><rect x={-8} y={-20} width={16} height={170} rx={8} {...shape('metal')} />
</Sym>

const WineGlass = () => <Sym id="wineglass">
  <circle r={62} {...shape('glass')} />
  <circle cx={5} cy={6} r={40} fill={tone('wine')} /><path d="M-40 -22A46 46 0 0 1 -14 -44" {...hair(tone('flame'))} />
</Sym>

/** A champagne flute from above: a narrow rim and a pale drink with bubbles. Its stem and foot show in the shade
 * (shades.tsx), which is what tells a glass on a stem from a cup or a disc. */
const Flute = () => <Sym id="flute">
  <circle r={44} {...shape('glass')} /><circle r={35} fill={tone('champagne')} fillOpacity={0.55} /><circle r={35} {...hair()} />
  {[[-12, -8], [8, 14], [16, -14], [-4, 20], [20, 4]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r={2} fill={tone('flame')} />)}
  <path d="M-30 -18A35 35 0 0 1 -12 -33" {...hair(tone('flame'))} />
</Sym>

/** A wine bottle on its side, neck to the right, with a blank label. */
const Bottle = () => <Sym id="bottle">
  <rect x={-240} y={-55} width={320} height={110} rx={26} fill={tone('dark')} />
  <path d="M60 -55C110 -55 118 -18 150 -18H232V18H150C118 18 110 55 60 55Z" fill={tone('dark')} />
  <path d="M-224 -34H60C96 -34 110 -14 140 -12" {...hair(tone('detail-on-dark'))} />
  <rect x={160} y={-19} width={72} height={38} fill={tone('dark-2')} /><rect x={228} y={-23} width={12} height={46} rx={4} fill={tone('dark-2')} />
  <rect x={-170} y={-55} width={170} height={110} fill={tone('cream')} />
</Sym>

/** A flame seen a little from the side, as every top-down drawing shows one: a teardrop leaning away from the wick. */
const Flame = ({ y = 0 }: { y?: number }) => <g transform={`translate(0 ${y})`}>
  <path d="M0 -30C10 -18 11 -6 0 0C-11 -6 -10 -18 0 -30Z" {...shape('flame', tone('crema'))} /><path d="M0 -14C3 -9 3 -4 0 -2C-3 -4 -3 -9 0 -14Z" fill={tone('crema')} />
</g>

/** A taper in a candlestick from above: the drip pan, the candle's top with its wick and flame. Its height shows in
 * its long shade (shades.tsx). */
const Taper = () => <Sym id="taper">
  <circle r={52} {...shape('metal')} /><circle r={40} {...hair()} /><circle r={26} {...shape('metal-2')} />
  <circle r={18} {...shape('wax')} /><circle r={2.5} fill={tone('dark')} /><Flame y={-2} />
</Sym>

/** A tealight in a glass: thick glass wall, the foil cup's crimped rim, wax, wick and flame. */
const Votive = () => <Sym id="votive">
  <circle r={44} {...shape('glass')} /><circle r={37} {...hair(undefined, 0.6)} />
  <circle r={30} {...shape('metal')} />
  <path d={Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2; return `M${r1(Math.cos(a) * 26)} ${r1(Math.sin(a) * 26)}L${r1(Math.cos(a) * 30)} ${r1(Math.sin(a) * 30)}` }).join('')} {...hair()} />
  <circle r={25} fill={tone('wax')} /><circle r={2} fill={tone('dark')} /><Flame y={-2} />
</Sym>

const Slice = ({ x, y, r }: { x: number; y: number; r: number }) => {
  const d = 'M-55 40V-10C-55 -45 -30 -55 0 -55C30 -55 55 -45 55 -10V40Q55 50 45 50H-45Q-55 50 -55 40Z'
  return <g transform={`translate(${x} ${y}) rotate(${r})`}>
    <path d={d} {...shape('crust')} /><path d={d} transform="scale(.86)" fill={tone('crumb')} />
    {[[-18, -8], [12, 6], [-4, 22], [20, -22]].map(([cx, cy]) => <circle key={`${cx}${cy}`} cx={cx} cy={cy} r={3} fill={tone('crust-2')} />)}
  </g>
}

/** Dinner's own object: a bread board with a scored loaf and two slices. */
const Bread = () => <Sym id="bread">
  <rect x={-44} y={110} width={88} height={110} rx={30} {...shape('board')} /><circle cy={186} r={13} fill={tone('oak-seam')} />
  <rect x={-150} y={-220} width={300} height={350} rx={26} {...shape('board')} />
  <path d="M-100 -205C-92 -120 -110 -20 -98 115M-20 -210C-12 -90 -30 10 -16 120M78 -205C86 -100 70 0 82 118" {...hair(tone('crust'), 0.35)} />
  <g transform="translate(-28 -70) rotate(-12)">
    <ellipse rx={86} ry={128} {...shape('crust')} /><ellipse rx={68} ry={108} fill={tone('crust-2')} />
    <path d="M-40 -70Q0 -58 40 -84M-46 -22Q0 -8 46 -36M-46 26Q0 40 46 12M-40 74Q0 86 38 62" {...hair(tone('crumb'))} />
  </g>
  <Slice x={72} y={40} r={14} /><Slice x={56} y={98} r={-6} />
</Sym>

const Olives = () => <Sym id="olives">
  <circle r={60} {...shape('china')} /><circle r={47} fill={tone('china-2')} />
  {[[-16, -14, 20], [14, -18, -30], [22, 12, 60], [-12, 18, -10], [0, 0, 80], [-26, 4, 40]].map(([x, y, r], i) =>
    <ellipse key={`${x}${y}`} cx={x} cy={y} rx={13} ry={9} transform={`rotate(${r} ${x} ${y})`} fill={tone(i % 2 ? 'leaf-2' : 'dark-2')} />)}
</Sym>

const LEAF = 'M0 -34C14 -18 14 18 0 34C-14 18 -14 -18 0 -34Z'

/** Seen from above: a rose is rings inside rings, slightly off centre. */
const Rose = ({ x, y, r, fill }: { x: number; y: number; r: number; fill: string }) => <g transform={`translate(${x} ${y})`}>
  <circle r={r} {...shape(fill)} /><circle cx={r * 0.06} cy={r * 0.05} r={r * 0.72} {...hair()} />
  <circle cx={-r * 0.05} cy={r * 0.07} r={r * 0.48} {...hair()} /><circle cx={r * 0.05} cy={-r * 0.04} r={r * 0.27} {...hair()} />
  <circle r={r * 0.12} fill={tone('petal-2')} />
</g>

/** The wedding's own object: a low bowl of roses ringed with leaves. */
const Flowers = () => <Sym id="flowers">
  <circle r={190} {...shape('china-2')} /><circle r={177} {...hair()} />
  {Array.from({ length: 14 }, (_, i) => {
    const a = (i / 14) * 360 + (i % 2) * 8
    return <g key={i} transform={`rotate(${a}) translate(0 -${i % 2 ? 140 : 150}) rotate(${i % 2 ? 18 : -14})`}>
      <path d={LEAF} fill={tone(i % 3 ? 'leaf' : 'leaf-2')} /><path d="M0 -30V30" {...hair()} />
    </g>
  })}
  <Rose x={-58} y={-48} r={54} fill="petal" /><Rose x={58} y={-62} r={48} fill="rose" /><Rose x={8} y={42} r={58} fill="petal" />
  <Rose x={-92} y={60} r={40} fill="petal-2" /><Rose x={100} y={42} r={42} fill="petal" /><Rose x={-4} y={-118} r={30} fill="petal-2" />
  {[[-130, -10], [128, -40], [46, 118], [-50, 120]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r={11} fill={tone('rose')} />)}
</Sym>

const Sprig = () => <Sym id="sprig">
  <path d="M0 -175C10 -80 -10 60 0 175" fill="none" stroke={tone('leaf-2')} strokeWidth={4} strokeLinecap="round" />
  {Array.from({ length: 9 }, (_, i) => <circle key={i} cx={i % 2 ? 22 : -22} cy={-150 + i * 38} r={18 + (i % 3) * 4} fill={tone(i % 2 ? 'leaf' : 'leaf-2')} />)}
</Sym>

const Ribbon = () => <Sym id="ribbon">
  <path d="M-320 0C-200 -56 -120 56 0 0S200 -56 320 0" fill="none" stroke={tone('champagne')} strokeWidth={30} />
  <path d="M-320 -4C-200 -60 -120 52 0 -4S200 -60 320 -4" {...hair(tone('flame'))} />
</Sym>

/** A wedding menu on the plate: a tall card, two blank lines for the couple's names joined by a small knot, a sprig. */
const Menu = () => <Sym id="menu">
  <rect x={-90} y={-135} width={180} height={270} rx={3} {...shape('paper')} /><rect x={-78} y={-123} width={156} height={246} rx={1} {...hair(undefined, 0.5)} />
  <path d="M-46 -78H46M-46 -22H46" fill="none" stroke={tone('soft')} strokeWidth={3} strokeLinecap="round" />
  <circle cy={-50} r={6} {...hair(tone('soft'))} />
  <g transform="translate(0 62)"><path d="M-40 0C-12 -6 12 -6 40 0" {...hair(tone('leaf-2'))} />
    {[-28, -10, 10, 28].map((x, i) => <path key={x} d={LEAF} transform={`translate(${x} ${i % 2 ? -8 : -2}) rotate(${i % 2 ? 60 : -60}) scale(.32)`} fill={tone('leaf')} />)}
  </g>
</Sym>

/** The wedding's own object: two rings on a small dish, the band with the stone lying over the plain one. */
const Ring = ({ x, y, r, stone }: { x: number; y: number; r: number; stone?: boolean }) => <g transform={`translate(${x} ${y})`}>
  <circle r={r} fill="none" stroke={tone('crema')} strokeWidth={13} /><circle r={r + 6.5} {...hair()} /><circle r={r - 6.5} {...hair()} />
  {stone && <g transform={`translate(0 ${-r - 4})`}><circle r={13} {...shape('flame')} /><path d="M-13 0H13M0 -13V13M-9 -9L9 9M9 -9L-9 9" {...hair(undefined, 0.5)} /></g>}
</g>

const Rings = () => <Sym id="rings">
  <circle r={98} {...shape('china')} /><circle r={84} {...hair(undefined, 0.6)} /><circle r={70} fill={tone('china-2')} />
  <Ring x={-20} y={12} r={34} /><Ring x={22} y={-6} r={30} stone />
</Sym>

/** The reception's own objects: a champagne bucket with ice, and a tray of small pastries. */
const Bucket = () => <Sym id="bucket">
  <circle r={180} {...shape('metal')} /><circle r={164} fill={tone('metal-2')} />
  {scatter(7, 15).map(({ a, b, c }, i) => {
    const ang = a * Math.PI * 2, rad = 40 + b * 98
    return <rect key={i} x={-21} y={-21} width={42} height={42} rx={9} transform={`translate(${r1(Math.cos(ang) * rad)} ${r1(Math.sin(ang) * rad)}) rotate(${r1(c * 90)})`} {...shape('ice')} />
  })}
  <g transform="rotate(35)">
    <rect x={-34} y={-20} width={68} height={170} rx={28} fill={tone('dark')} /><rect x={-18} y={-110} width={36} height={100} fill={tone('dark')} />
    <rect x={-21} y={-124} width={42} height={84} rx={6} fill={tone('crema')} /><circle cy={-120} r={11} {...shape('metal')} />
  </g>
</Sym>

const Tart = () => <><circle r={44} {...shape('crust-2')} /><circle r={33} fill={tone('cream')} /><circle cx={-6} cy={-4} r={9} fill={tone('wine')} /><circle cx={10} cy={8} r={7} fill={tone('wine')} /></>
const Macaron = ({ fill }: { fill: string }) => <><circle r={36} {...shape(fill)} /><circle r={27} {...hair()} /></>
const Eclair = () => <><rect x={-56} y={-19} width={112} height={38} rx={19} {...shape('crust-2')} /><rect x={-48} y={-12} width={96} height={24} rx={12} fill={tone('coffee')} /></>

const Tray = () => <Sym id="tray">
  <rect x={-150} y={-230} width={300} height={460} rx={22} {...shape('metal')} /><rect x={-134} y={-214} width={268} height={428} rx={14} {...shape('china')} />
  {([[-62, -160, 't'], [62, -160, 'm'], [-62, -55, 'e'], [62, -55, 't'], [-62, 50, 'n'], [62, 50, 'e'], [-62, 155, 't'], [62, 155, 'm']] as const).map(([x, y, k]) =>
    <g key={`${x}${y}`} transform={`translate(${x} ${y})`}>{k === 't' ? <Tart /> : k === 'e' ? <Eclair /> : <Macaron fill={k === 'm' ? 'rose' : 'leaf'} />}</g>)}
</Sym>

/** The dinner's celebration cue: a small wrapped present with a ribbon crossing and a bow. */
const Gift = () => <Sym id="gift">
  <rect x={-85} y={-85} width={170} height={170} rx={6} {...shape('cream')} />
  <path d="M-85 -12H85V12H-85ZM-12 -85H12V85H-12Z" fill={tone('wine')} />
  <path d="M0 0C-30 -50 -78 -40 -64 -10C-56 8 -24 4 0 0ZM0 0C30 -50 78 -40 64 -10C56 8 24 4 0 0Z" {...shape('wine', tone('detail-on-dark'))} />
  <path d="M-4 4L-30 62M4 4L34 56" stroke={tone('wine')} strokeWidth={14} strokeLinecap="round" /><circle r={13} fill={tone('dark-2')} />
</Sym>

const Cocktail = () => <Sym id="cocktail"><rect x={-90} y={-90} width={180} height={180} rx={3} {...shape('china')} /><rect x={-76} y={-76} width={152} height={152} {...hair(undefined, 0.6)} /></Sym>

export const DiningSymbols = () => <>
  <Plate /><Charger /><Napkin /><Fork /><Knife /><WineGlass /><Flute /><Bottle /><Taper /><Votive /><Bread /><Olives /><Gift />
  <Flowers /><Sprig /><Ribbon /><Menu /><Rings /><Bucket /><Tray /><Cocktail />
</>
