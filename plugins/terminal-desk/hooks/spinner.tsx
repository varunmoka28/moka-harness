// Frames from CLI kit by Ben Gordon (MIT, https://github.com/benjilx/cli-kit); its notice is in ../LICENSE.
import type { ClientModule } from 'claude-code'

import type { Activity } from '../types'

const SPINNERS: Record<Activity, { interval: number; frames: string[] }> = {
  reading: { interval: 200, frames: ['▬╍╍╍', '╍▬╍╍', '╍╍▬╍', '╍╍╍▬', '╍╍╍╍'] },
  writing: { interval: 100, frames: ['█   ', '█   ', '▪█  ', '▪█  ', '▪▪█ ', '▪▪█ ', '▪▪▪█', '▪▪▪█', '▪▪▪ ', '▪▪▪ ', '▪▪▪ ', '▪▪▪ ', '▪▪▪█', '▪▪▪█', '▪▪▪█', '▪▪▪█'] },
  testing: { interval: 200, frames: ['○○○○', '○○○○', '○●○○', '○●○●', '●●○●', '●●●●', '●●●●', '●●●●'] },
  waiting: { interval: 500, frames: ['◉', '○'] },
}

// Runs on the drawing thread's own clock, so a frame redraws these cells and not the whole band.
const Spinner: ClientModule<{ kind: Activity; color: string }, number> = ({ kind, color }, surface) => {
  const { Text } = surface.elements
  const { interval, frames } = SPINNERS[kind]

  if (surface.state === undefined) {
    let n = 0
    surface.setState(0)
    surface.every(interval, () => surface.setState(++n))
  }

  const at = surface.isMotionReduced ? 0 : (surface.state ?? 0) % frames.length

  return <Text color={color}>{frames[at]}</Text>
}

export default Spinner
