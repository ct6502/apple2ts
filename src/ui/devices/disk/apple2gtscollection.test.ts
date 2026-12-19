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


  it("mounts the What is the Apple IIGS? launcher from one archive", () => {
    const launcher = apple2gtsCollection.find(
      (disk) => disk.title === "What is the Apple IIgs Launcher")
    expect(launcher).toBeTruthy()
    // The collection's titles are built around ROM 01 and the stock clock.
    expect(launcher?.romVersion).toBe("01")
    expect(launcher?.params).toBe("speed=2.8mhz")
    expect(launcher?.imageUrl).toBe("disks/wita2gs.png")

    const diskUrl = launcher?.diskUrl as MultiDiskMap
    const archive = "https://apple2mirror.com/iigs/ninjaforce/wita2gs_0_81.zip"
    // The boot volume is pinned to S7,D1 and the other six volumes are the
    // S7,D2 changer set; both name members of the same archive.
    expect(diskUrl.s7d1).toBe(`${archive}::A_Boot.po`)
    const changer = diskUrl.s7d2 as string[]
    expect(changer).toEqual([
      `${archive}::B_Action Games.hdv`,
      `${archive}::C_Adventure and Sim Games.hdv`,
      `${archive}::D_Board Games and RPGs.hdv`,
      `${archive}::E_Sports and Unreleased Games.hdv`,
      `${archive}::F_Demos.hdv`,
      `${archive}::G_Games with Path Mods.hdv`,
    ])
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
