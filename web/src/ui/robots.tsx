/** Draws the robot avatars of `robot-avatars.ts` as SVG. */
import { ROBOTS, type RobotEyes, type RobotHead, type RobotMouth, type RobotTop } from './robot-avatars'

const MINT = '#5ce7c0', SHELL = '#ece6f0', SHADE = '#cfc6dc', FACE = '#0d2a35', JOINT = '#2b2a4a'

/** Where each head sits in the 64×64 box: its top, its left and right (for ears), and the eyes' height. */
const FRAME: Record<RobotHead, { top: number; left: number; right: number; eyeY: number }> = {
  cube: { top: 18, left: 12, right: 52, eyeY: 33 },
  sphere: { top: 14, left: 11, right: 53, eyeY: 33 },
  pyramid: { top: 12, left: 10, right: 54, eyeY: 40 },
  hexagon: { top: 15, left: 10, right: 54, eyeY: 33 },
  tv: { top: 20, left: 8, right: 56, eyeY: 33 },
  capsule: { top: 12, left: 16, right: 48, eyeY: 31 },
}

function Head({ head }: { head: RobotHead }) {
  switch (head) {
    case 'cube':
      return <><rect x={12} y={18} width={40} height={34} rx={9} fill={SHELL} /><rect x={12} y={42} width={40} height={10} rx={5} fill={SHADE} opacity={0.7} /><rect x={18} y={23} width={28} height={21} rx={6} fill={FACE} /></>
    case 'sphere':
      return <><circle cx={32} cy={35} r={21} fill={SHELL} /><path d="M13 42a21 21 0 0 0 38 0z" fill={SHADE} opacity={0.7} /><ellipse cx={32} cy={34} rx={14.5} ry={11.5} fill={FACE} /></>
    case 'pyramid':
      return <><path d="M32 13 54 51H10z" fill={SHELL} stroke={SHELL} strokeWidth={6} strokeLinejoin="round" /><path d="M32 27 44.5 47h-25z" fill={FACE} stroke={FACE} strokeWidth={3} strokeLinejoin="round" /></>
    case 'hexagon':
      return <><path d="M54 35 43 54H21L10 35l11-19h22z" fill={SHELL} stroke={SHELL} strokeWidth={3} strokeLinejoin="round" /><path d="M46 35l-7 12H25l-7-12 7-12h14z" fill={FACE} stroke={FACE} strokeWidth={2} strokeLinejoin="round" /></>
    case 'tv':
      return <><rect x={8} y={20} width={48} height={30} rx={7} fill={SHELL} /><rect x={8} y={42} width={48} height={8} rx={4} fill={SHADE} opacity={0.7} /><rect x={13} y={24.5} width={38} height={19} rx={4.5} fill={FACE} /></>
    case 'capsule':
      return <><rect x={16} y={12} width={32} height={42} rx={16} fill={SHELL} /><rect x={21} y={22} width={22} height={19} rx={8} fill={FACE} /></>
  }
}

function Eyes({ eyes, y }: { eyes: RobotEyes; y: number }) {
  switch (eyes) {
    case 'bars':
      return <>{[-6, 6].map((x) => <rect key={x} x={32 + x - 1.9} y={y - 4.8} width={3.8} height={9.6} rx={1.9} fill={MINT} />)}</>
    case 'dots':
      return <>{[-6, 6].map((x) => <circle key={x} cx={32 + x} cy={y} r={3.1} fill={MINT} />)}</>
    case 'visor':
      return <rect x={21} y={y - 2.3} width={22} height={4.6} rx={2.3} fill={MINT} />
    case 'cyclops':
      return <><circle cx={32} cy={y} r={5.6} fill={MINT} /><circle cx={32} cy={y} r={2.2} fill={FACE} /><circle cx={34} cy={y - 2.2} r={1} fill="#fff" /></>
    case 'happy':
      return <>{[-6, 6].map((x) => <path key={x} d={`M${32 + x - 3.4} ${y + 1.8}q3.4-6 6.8 0`} fill="none" stroke={MINT} strokeWidth={2.6} strokeLinecap="round" />)}</>
    case 'sleepy':
      return <>{[-6, 6].map((x) => <rect key={x} x={32 + x - 3.4} y={y - 1.2} width={6.8} height={2.4} rx={1.2} fill={MINT} />)}</>
  }
}

function Mouth({ mouth, y }: { mouth: RobotMouth; y: number }) {
  if (mouth === 'grille') return <>{[-4, 0, 4].map((x) => <rect key={x} x={32 + x - 0.8} y={y} width={1.6} height={3.6} rx={0.8} fill={MINT} opacity={0.75} />)}</>
  if (mouth === 'smile') return <path d={`M28 ${y}q4 3.6 8 0`} fill="none" stroke={MINT} strokeWidth={1.8} strokeLinecap="round" opacity={0.85} />
  return null
}

function Top({ top, y, accent }: { top: RobotTop; y: number; accent: string }) {
  switch (top) {
    case 'ball':
      return <><path d={`M32 ${y}v-7`} stroke={JOINT} strokeWidth={2} strokeLinecap="round" /><circle cx={32} cy={y - 8} r={3.2} fill={accent} /></>
    case 'twin':
      return <>{[-1, 1].map((s) => <g key={s}><path d={`M${32 + s * 5} ${y + 1}l${s * 4}-7`} stroke={JOINT} strokeWidth={2} strokeLinecap="round" /><circle cx={32 + s * 9.5} cy={y - 7} r={2.6} fill={accent} /></g>)}</>
    case 'bolt':
      return <path d={`M33.5 ${y - 10}l-5 6h4l-2 5 5.5-6.5h-4z`} fill={accent} stroke={accent} strokeWidth={0.8} strokeLinejoin="round" />
    case 'none':
      return null
  }
}

/** One robot avatar, drawn to fill its box (the round, coloured background is the `Avatar`'s). */
export function RobotFace({ index, className }: { index: number; className?: string }) {
  const r = ROBOTS[index]
  if (!r) return null
  const f = FRAME[r.head]
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden focusable="false">
      <Top top={r.top} y={f.top} accent={r.accent} />
      {r.ears && [f.left - 3.5, f.right - 1.5].map((x) => <rect key={x} x={x} y={f.eyeY - 5} width={5} height={10} rx={2.2} fill={r.accent} />)}
      <Head head={r.head} />
      <Eyes eyes={r.eyes} y={f.eyeY} />
      <Mouth mouth={r.mouth} y={f.eyeY + 6} />
    </svg>
  )
}
