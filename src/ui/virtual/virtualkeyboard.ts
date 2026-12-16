import { Box3, BufferGeometry, Vector3 } from "three"
import { easeInOutCubic } from "./virtualcontrols"
import type { VirtualKeyActivity } from "./virtualkeyboardinput"

// Rows of the model's original Apple II keyboard, back to front.
const KEY_ROWS = [
  ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0", "Colon", "Minus", "Reset"],
  ["Escape", "KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP", "Repeat", "Enter"],
  ["ControlLeft", "KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK", "KeyL", "Semicolon", "ArrowLeft", "ArrowRight"],
  ["ShiftLeft", "KeyZ", "KeyX", "KeyC", "KeyV", "KeyB", "KeyN", "KeyM", "Comma", "Period", "Slash", "ShiftRight"],
  ["Power", "Space"],
]

export const KEY_TRAVEL = 0.035
const PRESS_MS = 35
const MIN_PRESS_MS = 65
const RELEASE_MS = 90

export const splitKeyboardGeometry = (geometry: BufferGeometry) => {
  const index = geometry.getIndex()
  if (!index) throw new Error("The Virtual keyboard mesh has no triangle index")
  const position = geometry.getAttribute("position")
  const parents = Array.from({ length: position.count }, (_, i) => i)
  const root = (i: number): number => {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]]
      i = parents[i]
    }
    return i
  }
  const join = (a: number, b: number) => { parents[root(a)] = root(b) }
  // UV and normal seams duplicate vertices; weld positions for connectivity only.
  const welded = new Map<string, number>()
  for (let i = 0; i < position.count; i++) {
    const key = `${position.getX(i)},${position.getY(i)},${position.getZ(i)}`
    const previous = welded.get(key)
    if (previous !== undefined) join(i, previous)
    else welded.set(key, i)
  }
  for (let i = 0; i < index.count; i += 3) {
    join(index.getX(i), index.getX(i + 1))
    join(index.getX(i), index.getX(i + 2))
  }
  const components = new Map<number, { indices: number[], box: Box3 }>()
  const point = new Vector3()
  for (let i = 0; i < index.count; i++) {
    const vertex = index.getX(i)
    const id = root(vertex)
    let component = components.get(id)
    if (!component) {
      component = { indices: [], box: new Box3() }
      components.set(id, component)
    }
    component.indices.push(vertex)
    component.box.expandByPoint(point.fromBufferAttribute(position, vertex))
  }
  if (components.size !== KEY_ROWS.flat().length) {
    throw new Error(`The Virtual keyboard has ${components.size} components; expected 53`)
  }
  const ordered = [...components.values()].map(component => ({
    ...component,
    center: component.box.getCenter(new Vector3()),
  })).sort((a, b) => a.center.z - b.center.z)
  const keys = new Map<string, BufferGeometry>()
  let offset = 0
  for (const row of KEY_ROWS) {
    const components = ordered.slice(offset, offset + row.length).sort((a, b) => a.center.x - b.center.x)
    row.forEach((code, i) => {
      const key = new BufferGeometry()
      // Share immutable vertex attributes; each key owns only its triangle index.
      for (const name of Object.keys(geometry.attributes)) {
        key.setAttribute(name, geometry.getAttribute(name))
      }
      key.setIndex(components[i].indices)
      keys.set(code, key)
    })
    offset += row.length
  }
  return keys
}

const KEY_NAMES = new Set(KEY_ROWS.flat().filter(code => code !== "Power"))
const KEY_ALIASES: Record<string, string> = {
  ControlRight: "ControlLeft",
  NumpadEnter: "Enter",
  Backspace: "ArrowLeft",
}
const SYMBOL_KEYS: Record<string, string> = {
  "!": "Digit1", "\"": "Digit2", "#": "Digit3", "$": "Digit4",
  "%": "Digit5", "&": "Digit6", "'": "Digit7", "(": "Digit8", ")": "Digit9",
  "@": "KeyP", "^": "KeyN",
  ":": "Colon", "*": "Colon", ";": "Semicolon", "+": "Semicolon",
  "-": "Minus", "=": "Minus", ",": "Comma", "<": "Comma",
  ".": "Period", ">": "Period", "/": "Slash", "?": "Slash",
}

type KeyMotion = { start: number, from: number, released: number | null }

export class VirtualKeyboardAnimation {
  private readonly held = new Map<string, string>()
  private readonly motions = new Map<string, KeyMotion>()

  setKey({ code, isDown, key }: VirtualKeyActivity, now: number) {
    if (isDown) {
      if (this.held.has(code)) return
      const characterKey = key && /^[a-z0-9]$/i.test(key)
        ? `${/^[0-9]$/.test(key) ? "Digit" : "Key"}${key.toUpperCase()}`
        : undefined
      const name = key === "Reset" ? key : SYMBOL_KEYS[key ?? ""] ?? characterKey ?? KEY_ALIASES[code] ?? code
      if (!KEY_NAMES.has(name)) return
      const alreadyDown = [...this.held.values()].includes(name)
      this.held.set(code, name)
      if (!alreadyDown) {
        this.motions.set(name, { from: this.depth(name, now), start: now, released: null })
      }
    } else {
      const name = this.held.get(code)
      this.held.delete(code)
      if (name && ![...this.held.values()].includes(name)) this.release(name, now)
      // macOS may omit other keyup events while Command is held.
      if (code === "MetaLeft" || code === "MetaRight") this.releaseAll(now)
    }
  }

  releaseAll(now: number) {
    for (const name of this.held.values()) this.release(name, now)
    this.held.clear()
  }

  depth(name: string, now: number, reducedMotion = false): number {
    if (reducedMotion) return [...this.held.values()].includes(name) ? 1 : 0
    const motion = this.motions.get(name)
    if (!motion) return 0
    if (motion.released !== null && now >= motion.released) {
      return 1 - easeInOutCubic((now - motion.released) / RELEASE_MS)
    }
    return motion.from + (1 - motion.from) * easeInOutCubic((now - motion.start) / PRESS_MS)
  }

  private release(name: string, now: number) {
    const motion = this.motions.get(name)
    if (motion) motion.released = Math.max(now, motion.start + MIN_PRESS_MS)
  }
}
