import {
  combineCameraMoveSteps,
  getCameraMoveStep,
  getFramingDistance,
  getScreenTextureWindow,
  isCaseLogoPoint,
  isTap,
  normalizeUvRange,
} from "./virtualcontrols"

describe("Virtual theme camera keys", () => {
  test("move with the physical WASD keys and with the keys labelled W, A, S and D", () => {
    expect(getCameraMoveStep("KeyW", "w")).toEqual([0, 1])
    expect(getCameraMoveStep("KeyD", "D")).toEqual([1, 0])
    // AZERTY: the physical W key types "z", and "w" sits on the physical Z key.
    expect(getCameraMoveStep("KeyW", "z")).toEqual([0, 1])
    expect(getCameraMoveStep("KeyZ", "w")).toEqual([0, 1])
    expect(getCameraMoveStep("KeyQ", "a")).toEqual([-1, 0])
    expect(getCameraMoveStep("KeyE", "e")).toBeNull()
    expect(getCameraMoveStep("ArrowUp", "ArrowUp")).toBeNull()
  })

  test("move no faster on a diagonal, and stop when opposite keys are held", () => {
    const [x, y] = combineCameraMoveSteps([[0, 1], [1, 0]])
    expect(x).toBeCloseTo(Math.SQRT1_2)
    expect(y).toBeCloseTo(Math.SQRT1_2)
    expect(combineCameraMoveSteps([[0, 1], [0, -1]])).toEqual([0, 0])
  })
})

describe("Virtual theme pointer taps", () => {
  test("allow more jitter for a finger than for a mouse, but not a long press", () => {
    expect(isTap(4, 0, 100, "mouse")).toBe(true)
    expect(isTap(8, 0, 100, "mouse")).toBe(false)
    expect(isTap(8, 0, 100, "touch")).toBe(true)
    expect(isTap(0, 0, 600, "touch")).toBe(false)
  })

  test("limits the settings hotspot to the case badge, not the surrounding case or underside", () => {
    expect(isCaseLogoPoint({ x: -0.02, y: 0.119, z: 0.738 })).toBe(true)
    expect(isCaseLogoPoint({ x: -0.41, y: 0.14, z: 0.63 })).toBe(true)
    expect(isCaseLogoPoint({ x: 0.37, y: 0.1, z: 0.84 })).toBe(true)
    expect(isCaseLogoPoint({ x: -0.48, y: 0.126, z: 0.77 })).toBe(false)
    expect(isCaseLogoPoint({ x: -0.02, y: 0.085, z: 0.965 })).toBe(false)
    expect(isCaseLogoPoint({ x: -0.02, y: -0.2, z: 0.738 })).toBe(false)
  })
})

describe("Virtual theme framing", () => {
  test("fits a rectangle by its tighter dimension", () => {
    // A 90 degree field of view sees 2 units across at distance 1.
    expect(getFramingDistance(1, 1, 90, 1, 1)).toBeCloseTo(0.5)
    expect(getFramingDistance(2, 1, 90, 1, 1)).toBeCloseTo(1)
    expect(getFramingDistance(2, 1, 90, 2, 0.5)).toBeCloseTo(1)
  })

  // Texture coordinate on the glass (0..1) -> position in the emulator canvas.
  const toCanvas = (offset: number, repeat: number, glass: number) => offset + glass * repeat

  test("maps a picture wider than the glass across its width, centred vertically", () => {
    const fill = 0.9
    const mapping = getScreenTextureWindow(1100, 600, 0.05, 0.1, 1.5, fill)
    expect(toCanvas(mapping.offsetX, mapping.repeatX, (1 - fill) / 2)).toBeCloseTo(0.05)
    expect(toCanvas(mapping.offsetX, mapping.repeatX, 1 - (1 - fill) / 2)).toBeCloseTo(0.95)
    // 990 x 480 pixels of picture keep their shape on a 1.5:1 glass.
    const glassHeight = fill * 1.5 / (990 / 480)
    expect(toCanvas(mapping.offsetY, mapping.repeatY, (1 - glassHeight) / 2)).toBeCloseTo(0.1)
    expect(toCanvas(mapping.offsetY, mapping.repeatY, 0.5)).toBeCloseTo(0.5)
  })

  test("maps a picture narrower than the glass across its height", () => {
    const fill = 0.9
    const mapping = getScreenTextureWindow(800, 800, 0, 0, 1.5, fill)
    expect(toCanvas(mapping.offsetY, mapping.repeatY, (1 - fill) / 2)).toBeCloseTo(0)
    expect(toCanvas(mapping.offsetY, mapping.repeatY, 1 - (1 - fill) / 2)).toBeCloseTo(1)
    const glassWidth = fill / 1.5
    expect(toCanvas(mapping.offsetX, mapping.repeatX, (1 - glassWidth) / 2)).toBeCloseTo(0)
  })

  test("stretches the screen's texture coordinates over the whole canvas", () => {
    const uv = normalizeUvRange([0.25, 0.125, 0.75, 0.875, 0.5, 0.5])
    expect(Array.from(uv)).toEqual([0, 0, 1, 1, 0.5, 0.5])
  })
})
