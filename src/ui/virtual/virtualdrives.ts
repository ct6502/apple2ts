import { BufferGeometry } from "three"
import { easeInOutCubic } from "./virtualcontrols"

export const DOOR_OPEN_ANGLE = -Math.PI / 2
export const DOOR_DURATION_MS = 250
// Coordinates of the separate latch component in the quantized drive mesh.
export const DOOR_HINGE = [0, 0.3571, 0.95] as const

export const splitDriveDoorGeometry = (geometry: BufferGeometry) => {
  const index = geometry.getIndex()
  if (!index) throw new Error("The Virtual drive mesh has no triangle index")
  const position = geometry.getAttribute("position")
  const doorIndices: number[] = []
  const bodyIndices: number[] = []
  const isDoorVertex = (i: number) => (
    Math.abs(position.getX(i)) < 0.184 &&
    position.getY(i) > 0.011 && position.getY(i) < 0.358 &&
    position.getZ(i) > 0.949 && position.getZ(i) < 0.995
  )
  for (let i = 0; i < index.count; i += 3) {
    const triangle = [index.getX(i), index.getX(i + 1), index.getX(i + 2)]
    const indices = triangle.every(isDoorVertex) ? doorIndices : bodyIndices
    indices.push(...triangle)
  }
  if (doorIndices.length === 0 || bodyIndices.length === 0) {
    throw new Error("The Virtual drive mesh has no separable door")
  }
  const body = geometry.clone().setIndex(bodyIndices)
  const door = geometry.clone().setIndex(doorIndices)
  return { body, door }
}

type DoorMotion = { from: number, to: number, start: number, closeAfter: boolean }

export class DiskDoorAnimation {
  angle: number
  private filename: string
  private revision: number
  private motion: DoorMotion | null = null

  constructor(filename: string, revision = 0) {
    this.filename = filename
    this.revision = revision
    this.angle = filename ? 0 : DOOR_OPEN_ANGLE
  }

  // Returns a media change once, not on worker activity or a theme's initial load.
  update(filename: string, now: number, reducedMotion: boolean, revision = 0): boolean {
    this.advance(now)
    const changed = filename !== this.filename || Boolean(filename && revision !== this.revision)
    if (changed) {
      const swapping = Boolean(filename && this.filename)
      this.filename = filename
      this.revision = revision
      this.motion = {
        from: this.angle,
        to: !filename || swapping ? DOOR_OPEN_ANGLE : 0,
        start: now,
        closeAfter: swapping,
      }
    }
    if (reducedMotion) {
      this.angle = filename ? 0 : DOOR_OPEN_ANGLE
      this.motion = null
    }
    return changed
  }

  private advance(now: number) {
    const motion = this.motion
    if (!motion) return
    const progress = (now - motion.start) / DOOR_DURATION_MS
    this.angle = motion.from + (motion.to - motion.from) * easeInOutCubic(progress)
    if (progress < 1) return
    this.motion = motion.closeAfter ? {
      from: DOOR_OPEN_ANGLE,
      to: 0,
      start: motion.start + DOOR_DURATION_MS,
      closeAfter: false,
    } : null
    if (this.motion) this.advance(now)
  }
}
