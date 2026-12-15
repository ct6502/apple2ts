import { diskImages } from "./diskimages"
import { apple2gtsCollection, isApple2gtsCollectionDisk } from "./apple2gtscollection"

describe("Apple2GTS collection", () => {
  it("contains self-contained IIgs disk definitions", () => {
    expect(apple2gtsCollection.length).toBeGreaterThan(0)
    for (const disk of apple2gtsCollection) {
      expect(disk.type).toBe("apple2gts")
      expect(disk.title).not.toBe("")
      expect(disk.diskUrl).toBeTruthy()
      expect(disk.imageUrl).toBeTruthy()
      expect(disk.fileSize).toBeGreaterThan(0)
      expect(isApple2gtsCollectionDisk(disk)).toBe(true)
    }
  })

  it("does not list the same title twice", () => {
    const titles = apple2gtsCollection.map((disk) => disk.title)
    expect(new Set(titles).size).toBe(titles.length)
  })

  it("does not reuse the Apple II catalog entries", () => {
    const builtinTitles = new Set(diskImages.map((disk) => disk.title))
    for (const disk of apple2gtsCollection) {
      expect(builtinTitles.has(disk.title)).toBe(false)
    }
  })

  it("ignores disks that are not part of the Apple2GTS collection", () => {
    const builtinDisk: DiskCollectionItem = {
      type: "builtin",
      title: "Tass Times in Tonetown",
      lastUpdated: new Date(0),
      fileSize: 0,
    }
    expect(isApple2gtsCollectionDisk(builtinDisk)).toBe(false)
  })
})
