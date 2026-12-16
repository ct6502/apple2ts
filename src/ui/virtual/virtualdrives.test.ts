import { BufferGeometry, Float32BufferAttribute } from "three"
import { DiskDoorAnimation, DOOR_DURATION_MS, DOOR_OPEN_ANGLE, splitDriveDoorGeometry } from "./virtualdrives"

describe("Virtual drive doors", () => {
  test("start open for empty drives and closed for mounted disks without a media change", () => {
    const empty = new DiskDoorAnimation("")
    const mounted = new DiskDoorAnimation("disk.woz")
    expect(empty.angle).toBe(DOOR_OPEN_ANGLE)
    expect(mounted.angle).toBe(0)
    expect(empty.update("", 0, false)).toBe(false)
    expect(empty.update("", 0, false, 1)).toBe(false)
    expect(mounted.update("disk.woz", 0, false)).toBe(false)
  })

  test("inserting and ejecting animate independently in both drives and report each change once", () => {
    const drive1 = new DiskDoorAnimation("")
    const drive2 = new DiskDoorAnimation("second.woz")
    expect(drive1.update("first.woz", 0, false)).toBe(true)
    expect(drive2.update("", 0, false)).toBe(true)
    expect(drive1.update("first.woz", DOOR_DURATION_MS / 2, false)).toBe(false)
    expect(drive2.update("", DOOR_DURATION_MS / 2, false)).toBe(false)
    expect(drive1.angle).toBeCloseTo(DOOR_OPEN_ANGLE / 2)
    expect(drive2.angle).toBeCloseTo(DOOR_OPEN_ANGLE / 2)
    drive1.update("first.woz", DOOR_DURATION_MS, false)
    drive2.update("", DOOR_DURATION_MS, false)
    expect(drive1.angle).toBe(0)
    expect(drive2.angle).toBe(DOOR_OPEN_ANGLE)
  })

  test("swapping disks opens then closes, including after a background-tab frame gap", () => {
    const door = new DiskDoorAnimation("first.woz")
    expect(door.update("second.woz", 0, false)).toBe(true)
    door.update("second.woz", DOOR_DURATION_MS, false)
    expect(door.angle).toBe(DOOR_OPEN_ANGLE)
    door.update("second.woz", DOOR_DURATION_MS * 1.5, false)
    expect(door.angle).toBeCloseTo(DOOR_OPEN_ANGLE / 2)
    door.update("second.woz", 5000, false)
    expect(door.angle).toBe(0)
  })

  test("replacing an image with the same filename still opens then closes the door", () => {
    const door = new DiskDoorAnimation("disk.woz", 1)
    expect(door.update("disk.woz", 0, false, 2)).toBe(true)
    expect(door.update("disk.woz", DOOR_DURATION_MS, false, 2)).toBe(false)
    expect(door.angle).toBe(DOOR_OPEN_ANGLE)
    door.update("disk.woz", DOOR_DURATION_MS * 2, false, 2)
    expect(door.angle).toBe(0)
  })

  test("reverses an interrupted insert continuously and settles immediately for reduced motion", () => {
    const door = new DiskDoorAnimation("")
    door.update("first.woz", 0, false)
    door.update("", DOOR_DURATION_MS / 2, false)
    expect(door.angle).toBeCloseTo(DOOR_OPEN_ANGLE / 2)
    door.update("", DOOR_DURATION_MS, false)
    expect(door.angle).toBeLessThan(DOOR_OPEN_ANGLE / 2)
    door.update("second.woz", DOOR_DURATION_MS, true)
    expect(door.angle).toBe(0)
    door.update("", DOOR_DURATION_MS, true)
    expect(door.angle).toBe(DOOR_OPEN_ANGLE)
  })

  test("extracts only latch triangles, preserving body geometry, texture coordinates and the shared source", () => {
    const geometry = new BufferGeometry()
    geometry.setAttribute("position", new Float32BufferAttribute([
      -0.18, 0.02, 0.95, 0.18, 0.02, 0.95, 0, 0.35, 0.99,
      -0.7, -0.4, -1, 0.7, -0.4, -1, 0.7, 0.4, 1,
    ], 3))
    geometry.setAttribute("uv", new Float32BufferAttribute([0, 0, 1, 0, 0.5, 1, 0, 0, 1, 0, 1, 1], 2))
    geometry.setIndex([0, 1, 2, 3, 4, 5])
    const { body, door } = splitDriveDoorGeometry(geometry)
    expect(Array.from(door.getIndex()!.array)).toEqual([0, 1, 2])
    expect(Array.from(body.getIndex()!.array)).toEqual([3, 4, 5])
    expect(Array.from(geometry.getIndex()!.array)).toEqual([0, 1, 2, 3, 4, 5])
    expect(door.getAttribute("uv").array).toEqual(geometry.getAttribute("uv").array)
    body.setIndex([3, 5, 4])
    expect(Array.from(door.getIndex()!.array)).toEqual([0, 1, 2])
    expect(() => splitDriveDoorGeometry(body)).toThrow("no separable door")
  })
})
