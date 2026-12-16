/** @jest-environment node */
import { readFileSync } from "node:fs"
import { BufferAttribute, BufferGeometry } from "three"
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js"
import { splitKeyboardGeometry, VirtualKeyboardAnimation } from "./virtualkeyboard"

const readKeyboardGeometry = async () => {
  const file = readFileSync("public/assets/apple_ii_computer.glb")
  const jsonLength = file.readUInt32LE(12)
  const model: {
    meshes: { primitives: { attributes: Record<string, number>, indices: number }[] }[]
    accessors: { bufferView: number, byteOffset: number, count: number, normalized: boolean }[]
    bufferViews: {
      byteLength: number
      byteStride?: number
      extensions: { EXT_meshopt_compression: {
        count: number, byteStride: number, byteOffset: number, byteLength: number,
        mode: "ATTRIBUTES" | "TRIANGLES", filter?: "NONE",
      } }
    }[]
  } = JSON.parse(file.subarray(20, 20 + jsonLength).toString())
  const bin = file.subarray(28 + jsonLength)
  await MeshoptDecoder.ready
  const readAttribute = (id: number, size: number, signed: boolean) => {
    const accessor = model.accessors[id]
    const view = model.bufferViews[accessor.bufferView]
    const compression = view.extensions.EXT_meshopt_compression
    const bytes = new Uint8Array(view.byteLength)
    MeshoptDecoder.decodeGltfBuffer(bytes, compression.count, compression.byteStride,
      bin.subarray(compression.byteOffset, compression.byteOffset + compression.byteLength),
      compression.mode, compression.filter)
    const data = new DataView(bytes.buffer)
    const array = signed ? new Int16Array(accessor.count * size) : new Uint16Array(accessor.count * size)
    for (let i = 0; i < accessor.count; i++) {
      for (let c = 0; c < size; c++) {
        const offset = (accessor.byteOffset ?? 0) + i * (view.byteStride ?? size * 2) + c * 2
        array[i * size + c] = signed ? data.getInt16(offset, true) : data.getUint16(offset, true)
      }
    }
    return new BufferAttribute(array, size, accessor.normalized)
  }
  const keyboard = model.meshes[5].primitives[0]
  return new BufferGeometry()
    .setAttribute("position", readAttribute(keyboard.attributes.POSITION, 3, true))
    .setAttribute("normal", readAttribute(keyboard.attributes.NORMAL, 3, true))
    .setAttribute("uv", readAttribute(keyboard.attributes.TEXCOORD_0, 2, false))
    .setIndex(readAttribute(keyboard.indices, 1, false))
}

test("separates every real-model key without losing triangles, UVs or normal seams", async () => {
  const geometry = await readKeyboardGeometry()
  const keys = splitKeyboardGeometry(geometry)
  expect(keys.size).toBe(53)
  const original = Array.from(geometry.getIndex()!.array)
  const extracted = [...keys.values()].flatMap(key => {
    for (const name of ["position", "normal", "uv"]) {
      expect(key.getAttribute(name)).toBe(geometry.getAttribute(name))
    }
    return Array.from(key.getIndex()!.array)
  })
  expect(extracted.sort((a, b) => a - b)).toEqual([...original].sort((a, b) => a - b))
  const center = (code: string, axis: "x" | "z") => {
    const key = keys.get(code)!
    const position = key.getAttribute("position")
    const values = Array.from(key.getIndex()!.array,
      i => axis === "x" ? position.getX(i) : position.getZ(i))
    return (Math.min(...values) + Math.max(...values)) / 2
  }
  expect(center("Reset", "x")).toBeCloseTo(0.92688, 4)
  expect(center("Reset", "z")).toBeCloseTo(-0.29312, 4)
  expect(center("KeyA", "x")).toBeCloseTo(-0.74143, 4)
  expect(center("KeyA", "z")).toBeCloseTo(-0.00159, 4)
  expect(center("Power", "x")).toBeLessThan(center("Space", "x"))
  expect(center("Space", "z")).toBeGreaterThan(center("KeyM", "z"))
  expect(Array.from(geometry.getIndex()!.array)).toEqual(original)
  const missingKey = geometry.clone().setIndex(Array.from(keys.get("KeyA")!.getIndex()!.array))
  expect(() => splitKeyboardGeometry(missingKey)).toThrow("expected 53")
  expect(() => splitKeyboardGeometry(new BufferGeometry())).toThrow("no triangle index")
})

describe("Virtual key motion", () => {
  test("holds simultaneous keys without retriggering on repeat and releases smoothly", () => {
    const keyboard = new VirtualKeyboardAnimation()
    keyboard.setKey({ code: "KeyA", isDown: true, key: "a" }, 0)
    keyboard.setKey({ code: "KeyS", isDown: true, key: "s" }, 10)
    expect(keyboard.depth("KeyA", 17.5)).toBeCloseTo(0.5)
    expect(keyboard.depth("KeyA", 100)).toBe(1)
    keyboard.setKey({ code: "KeyA", isDown: true, key: "a" }, 100)
    expect(keyboard.depth("KeyA", 100)).toBe(1)
    keyboard.setKey({ code: "KeyA", isDown: false }, 110)
    expect(keyboard.depth("KeyA", 155)).toBeCloseTo(0.5)
    expect(keyboard.depth("KeyS", 155)).toBe(1)
    expect(keyboard.depth("KeyA", 200)).toBe(0)
  })

  test("quick taps remain visible for a frame and an interrupted release reverses continuously", () => {
    const keyboard = new VirtualKeyboardAnimation()
    keyboard.setKey({ code: "Space", isDown: true, key: " " }, 0)
    keyboard.setKey({ code: "Space", isDown: false }, 2)
    expect(keyboard.depth("Space", 35)).toBe(1)
    expect(keyboard.depth("Space", 65)).toBe(1)
    const halfway = keyboard.depth("Space", 110)
    expect(halfway).toBeCloseTo(0.5)
    keyboard.setKey({ code: "Space", isDown: true, key: " " }, 110)
    expect(keyboard.depth("Space", 110)).toBe(halfway)
    expect(keyboard.depth("Space", 145)).toBe(1)
  })

  test("uses the original legends for symbols and retains the mapping when Shift is released first", () => {
    const keyboard = new VirtualKeyboardAnimation()
    keyboard.setKey({ code: "Semicolon", isDown: true, key: ":" }, 0)
    keyboard.setKey({ code: "ShiftLeft", isDown: false }, 40)
    expect(keyboard.depth("Colon", 40)).toBe(1)
    expect(keyboard.depth("Semicolon", 40)).toBe(0)
    keyboard.setKey({ code: "Semicolon", isDown: false, key: ";" }, 100)
    expect(keyboard.depth("Colon", 190)).toBe(0)
    keyboard.setKey({ code: "Quote", isDown: true, key: "\"" }, 200)
    keyboard.setKey({ code: "Digit2", isDown: true, key: "@" }, 200)
    expect(keyboard.depth("Digit2", 240)).toBe(1)
    expect(keyboard.depth("KeyP", 240)).toBe(1)
  })

  test("shared modifier aliases stay down until both are released; reduced motion is immediate", () => {
    const keyboard = new VirtualKeyboardAnimation()
    keyboard.setKey({ code: "ControlLeft", isDown: true }, 0)
    keyboard.setKey({ code: "ControlRight", isDown: true }, 0)
    keyboard.setKey({ code: "ControlLeft", isDown: false }, 5)
    expect(keyboard.depth("ControlLeft", 5, true)).toBe(1)
    keyboard.setKey({ code: "ControlRight", isDown: false }, 10)
    expect(keyboard.depth("ControlLeft", 10, true)).toBe(0)
    expect(keyboard.depth("ControlLeft", 35)).toBe(1)
  })

  test("Command-R presses RESET, not R, and Command release clears missing keyup events", () => {
    const keyboard = new VirtualKeyboardAnimation()
    keyboard.setKey({ code: "KeyR", isDown: true, key: "Reset" }, 0)
    expect(keyboard.depth("Reset", 40)).toBe(1)
    expect(keyboard.depth("KeyR", 40)).toBe(0)
    keyboard.setKey({ code: "MetaLeft", isDown: false }, 100)
    expect(keyboard.depth("Reset", 190)).toBe(0)
    keyboard.setKey({ code: "KeyR", isDown: true, key: "r" }, 200)
    expect(keyboard.depth("KeyR", 240)).toBe(1)
    keyboard.releaseAll(250)
    expect(keyboard.depth("KeyR", 355)).toBe(0)
    keyboard.setKey({ code: "F1", isDown: true }, 350)
    expect(keyboard.depth("F1", 400)).toBe(0)
  })
})
