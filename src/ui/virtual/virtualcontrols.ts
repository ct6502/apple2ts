// Pure helpers for the Virtual theme's 3D view. They hold the camera and input
// rules without touching WebGL, so they can be unit tested under jsdom.

export type VirtualFocusTarget = "monitor" | "drive1" | "drive2"
export type VirtualSelectTarget = VirtualFocusTarget | "settings"

// Bounds of the inset case badge in appleII_body_6 coordinates.
export const isCaseLogoPoint = ({ x, y, z }: { x: number, y: number, z: number }) =>
  x >= -0.421 && x <= 0.376 && y >= 0.091 && y <= 0.146 && z >= 0.613 && z <= 0.855

// The two Disk II drives in the model are stacked: the lower one carries the
// "DRIVE 1" sticker and the upper one "DRIVE 2". They are the slot 6 drives,
// which the UI numbers 2 (S6,D1) and 3 (S6,D2).
export const VIRTUAL_DRIVE_INDEX: Record<Exclude<VirtualFocusTarget, "monitor">, number> = {
  drive1: 2,
  drive2: 3,
}

const cameraMoveSteps: Record<string, [number, number]> = {
  w: [0, 1],
  s: [0, -1],
  a: [-1, 0],
  d: [1, 0],
}

// WASD moves the camera in the plane of the screen: W up, S down, A left,
// D right. Both the physical WASD positions and the keys labelled W, A, S and
// D work, so the cluster also works on AZERTY and other layouts; no layout
// puts a different one of those letters on a physical WASD key.
export const getCameraMoveStep = (code: string, key: string): [number, number] | null => {
  const physical = /^Key([WASD])$/.exec(code)
  return cameraMoveSteps[physical ? physical[1].toLowerCase() : key.toLowerCase()] ?? null
}

// Unit direction for the held keys, so a diagonal is not faster than a single
// key and opposite keys cancel.
export const combineCameraMoveSteps = (steps: Iterable<[number, number]>): [number, number] => {
  let x = 0
  let y = 0
  for (const [stepX, stepY] of steps) {
    x += stepX
    y += stepY
  }
  const length = Math.hypot(x, y)
  return length > 0 ? [x / length, y / length] : [0, 0]
}

export const TAP_MAX_DURATION_MS = 500

// A tap selects; anything that moved further than a finger's or mouse's jitter
// is a camera drag and must not also select what is under the pointer.
export const isTap = (dx: number, dy: number, durationMs: number, pointerType: string) => {
  const slop = pointerType === "mouse" ? 5 : 12
  return Math.hypot(dx, dy) <= slop && durationMs <= TAP_MAX_DURATION_MS
}

// Camera distance at which a width x height rectangle, facing the camera,
// fills `fill` of the view in its tighter dimension.
export const getFramingDistance = (width: number, height: number,
  verticalFovDegrees: number, aspect: number, fill: number) => {
  const tanHalfFov = Math.tan(verticalFovDegrees * Math.PI / 360)
  const forHeight = height / (2 * tanHalfFov * fill)
  const forWidth = width / (2 * tanHalfFov * aspect * fill)
  return Math.max(forHeight, forWidth)
}

export type ScreenTextureWindow = {
  offsetX: number
  offsetY: number
  repeatX: number
  repeatY: number
}

// Map the canvas onto the CRT glass. The canvas holds the Apple II picture
// inside xmargin/ymargin; the picture keeps its aspect ratio and fills `fill`
// of the glass in its tighter dimension, so a little of the canvas margin
// (black, or the IIgs border colour) shows around it like a real tube.
export const getScreenTextureWindow = (canvasWidth: number, canvasHeight: number,
  xmargin: number, ymargin: number, glassAspect: number, fill: number): ScreenTextureWindow => {
  const contentWidth = 1 - 2 * xmargin
  const contentHeight = 1 - 2 * ymargin
  const contentAspect = canvasHeight > 0 && contentHeight > 0
    ? (canvasWidth * contentWidth) / (canvasHeight * contentHeight)
    : glassAspect
  // Fractions of the glass covered by the picture.
  const glassWidth = contentAspect >= glassAspect ? fill : fill * contentAspect / glassAspect
  const glassHeight = contentAspect >= glassAspect ? fill * glassAspect / contentAspect : fill
  const repeatX = contentWidth / glassWidth
  const repeatY = contentHeight / glassHeight
  return {
    offsetX: xmargin - (1 - glassWidth) / 2 * repeatX,
    offsetY: ymargin - (1 - glassHeight) / 2 * repeatY,
    repeatX,
    repeatY,
  }
}

// Rescale interleaved (u, v) pairs so each component spans 0..1. The model's
// screen glass only covers part of its "screen off" texture, but the emulator
// canvas has to cover all of it.
export const normalizeUvRange = (uv: ArrayLike<number>): Float32Array => {
  let minU = Infinity
  let minV = Infinity
  let maxU = -Infinity
  let maxV = -Infinity
  for (let i = 0; i + 1 < uv.length; i += 2) {
    minU = Math.min(minU, uv[i])
    maxU = Math.max(maxU, uv[i])
    minV = Math.min(minV, uv[i + 1])
    maxV = Math.max(maxV, uv[i + 1])
  }
  const spanU = maxU - minU || 1
  const spanV = maxV - minV || 1
  const result = new Float32Array(uv.length)
  for (let i = 0; i + 1 < uv.length; i += 2) {
    result[i] = (uv[i] - minU) / spanU
    result[i + 1] = (uv[i + 1] - minV) / spanV
  }
  return result
}

export const easeInOutCubic = (t: number) => {
  const clamped = Math.min(1, Math.max(0, t))
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2
}
