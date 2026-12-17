import {
  apple2MirrorFileUrl,
  filterApple2MirrorTitles,
  getApple2MirrorCategories,
  getApple2MirrorGroups,
  isApple2MirrorDiskFile,
  loadApple2MirrorFeaturedTitles,
  APPLE2MIRROR_FEATURED,
  parseApple2MirrorIndex,
  prettifyApple2MirrorTitle,
  sortApple2MirrorDisks,
  sortApple2MirrorTitles,
  type Apple2MirrorTitle,
} from "./apple2mirror"

const listing = [
  "# path\tsize_bytes\tmtime_utc\tsha256",
  "collections/4am/0-9/2400AD4amCrack/00playable.dsk\t143360\t2020-01-01\tdeadbeef",
  "collections/4am/0-9/2400AD4amCrack/00playable_screenshot.png\t1234\t2020-01-01\tdeadbeef",
  "collections/4am/0-9/2400AD4amCrack/2400 A.D. (4am crack) extras.zip\t99999\t2020-01-01\tdeadbeef",
  "collections/4am/a/ABirdsEyeViewOfTheMainIdea4amCrack/00playable.dsk\t143360\t2020-01-01\tdeadbeef",
  "collections/4am/a/ABirdsEyeViewOfTheMainIdea4amCrack/screenshot_00.png\t2222\t2020-01-01\tdeadbeef",
  "collections/flux-capacity/hagstrom/f/Fluxed_disks_California_Pacific_Computers/Akalabeth (California Pacific Computers)/Akalabeth - Disk 1, Side A.woz\t233475\t2020-01-01\tdeadbeef",
  "collections/flux-capacity/hagstrom/f/Fluxed_disks_California_Pacific_Computers/Akalabeth (California Pacific Computers)/00-title.png\t3333\t2020-01-01\tdeadbeef",
  "library/Apple-II/Ultima IV/Ultima IV - Disk 2.dsk\t143360\t2020-01-01\tdeadbeef",
  "library/Apple-II/Ultima IV/Ultima IV - Disk 1.dsk\t143360\t2020-01-01\tdeadbeef",
  "library/Apple-II/Ultima IV/Ultima IV - Disk 1, Side B.dsk\t143360\t2020-01-01\tdeadbeef",
  "library/Apple-II/Ultima IV/manual.txt\t5555\t2020-01-01\tdeadbeef",
  "iigs/whatisthe2gs/games/track-and-field-gs/Track and Field GS.po\t819264\t2020-01-01\tdeadbeef",
  "iigs/whatisthe2gs/games/track-and-field-gs/shot4.png\t4444\t2020-01-01\tdeadbeef",
].join("\n")

describe("Apple II Mirror", () => {
  test("detects disk image extensions", () => {
    expect(isApple2MirrorDiskFile("Akalabeth - Disk 1, Side A.woz")).toBe(true)
    expect(isApple2MirrorDiskFile("Track and Field GS.po")).toBe(true)
    expect(isApple2MirrorDiskFile("game.2mg")).toBe(true)
    expect(isApple2MirrorDiskFile("game.zip")).toBe(false)
    expect(isApple2MirrorDiskFile("manual.txt")).toBe(false)
  })

  test("builds titles from disk-bearing directories and keeps categories", () => {
    const titles = parseApple2MirrorIndex(listing)
    expect(titles.map(title => title.title).sort()).toEqual([
      "2400 AD",
      "Akalabeth (California Pacific Computers)",
      "A Birds Eye View Of The Main Idea",
      "Track and Field Gs",
      "Ultima IV",
    ].sort())

    const akalabeth = titles.find(title => title.path.includes("Akalabeth"))
    expect(akalabeth?.category).toBe("collections")
    expect(akalabeth?.group).toBe("flux-capacity")
    expect(akalabeth?.disks).toHaveLength(1)
    expect(akalabeth?.disks[0].name).toBe("Akalabeth - Disk 1, Side A.woz")
    expect(akalabeth?.disks[0].url).toContain("Akalabeth%20-%20Disk%201%2C%20Side%20A.woz")
    expect(akalabeth?.screenshotUrl).toContain("00-title.png")

    const fourAm = titles.find(title => title.path.endsWith("2400AD4amCrack"))
    expect(fourAm?.group).toBe("4am")
    expect(fourAm?.screenshotUrl).toContain("00playable_screenshot.png")
    expect(fourAm?.updated).toBe(Date.parse("2020-01-01"))
  })

  test("sorts the playable disk first and uses natural order for the rest", () => {
    const titles = parseApple2MirrorIndex(listing)
    const ultima = titles.find(title => title.path.endsWith("Ultima IV"))
    expect(ultima?.disks.map(disk => disk.name)).toEqual([
      "Ultima IV - Disk 1.dsk",
      "Ultima IV - Disk 1, Side B.dsk",
      "Ultima IV - Disk 2.dsk",
    ])

    const sorted = sortApple2MirrorDisks([
      { name: "title.po", path: "x/title.po", size: 1, url: "u1" },
      { name: "00playable.dsk", path: "x/00playable.dsk", size: 1, url: "u2" },
      { name: "tracks.b.2mg", path: "x/tracks.b.2mg", size: 1, url: "u3" },
    ])
    expect(sorted[0].name).toBe("00playable.dsk")
  })

  test("groups and filters titles", () => {
    const titles = parseApple2MirrorIndex(listing)
    const categories = getApple2MirrorCategories(titles)
    expect(categories.find(category => category.id === "collections")?.count).toBe(3)
    expect(categories.find(category => category.id === "library")?.count).toBe(1)
    expect(categories.find(category => category.id === "iigs")?.count).toBe(1)

    const groups = getApple2MirrorGroups(titles, "collections")
    expect(groups[0]).toEqual({ id: "4am", count: 2 })
    expect(groups.some(group => group.id === "flux-capacity")).toBe(true)

    const filtered = filterApple2MirrorTitles(titles, { category: "iigs", query: "field" })
    expect(filtered.map(title => title.title)).toEqual(["Track and Field Gs"])

    const byDiskName = filterApple2MirrorTitles(titles, { query: "Akalabeth - Disk 1" })
    expect(byDiskName).toHaveLength(1)
  })

  test("pretty-prints folder names and encodes URLs", () => {
    expect(prettifyApple2MirrorTitle("Ultima_IV")).toBe("Ultima IV")
    expect(prettifyApple2MirrorTitle("ABirdsEyeViewOfTheMainIdea4amCrack"))
      .toBe("A Birds Eye View Of The Main Idea")
    expect(apple2MirrorFileUrl("library/Apple-II/Games & Stuff/Ultima IV - Disk 1.dsk"))
      .toBe("https://apple2mirror.com/library/Apple-II/Games%20%26%20Stuff/Ultima%20IV%20-%20Disk%201.dsk")
  })

  test("sorts titles by name and by update date", () => {
    const title = (name: string, updated: number): Apple2MirrorTitle => ({
      id: name,
      title: name,
      category: "library",
      group: "",
      path: name,
      disks: [],
      totalSize: 0,
      updated,
    })
    const titles = [title("Beta", 200), title("alpha", 100), title("Gamma", 300)]

    expect(sortApple2MirrorTitles(titles, "titleAsc").map(entry => entry.title))
      .toEqual(["alpha", "Beta", "Gamma"])
    expect(sortApple2MirrorTitles(titles, "titleDesc").map(entry => entry.title))
      .toEqual(["Gamma", "Beta", "alpha"])
    expect(sortApple2MirrorTitles(titles, "oldNew").map(entry => entry.title))
      .toEqual(["alpha", "Beta", "Gamma"])
    expect(sortApple2MirrorTitles(titles, "newOld").map(entry => entry.title))
      .toEqual(["Gamma", "Beta", "alpha"])
  })

  test("resolves a featured collection page into titles", async () => {
    const title = (path: string, name: string): Apple2MirrorTitle => ({
      id: path,
      title: name,
      category: path.split("/")[0],
      group: path.split("/")[1] || "",
      path,
      disks: [],
      totalSize: 0,
      updated: 0,
    })
    const catalog = [
      title("library/Apple-II/Games/Action/Airheart", "Airheart"),
    ]
    const html = [
      "<a href=\"/library/Apple-II/Games/Action/Airheart/\">Airheart</a>",
      "<a href=\"/modern/total-replay/v6.1/Total.Replay.hdv\">Total Replay HD</a>",
      "<a href=\"/iigs/ninjaforce/wita2gs_0_81.zip\">What is the Apple IIGS</a>",
      "<a href=\"/_assets/ignored.png\">ignored</a>",
    ].join("")
    const globalWithFetch = globalThis as unknown as { fetch?: typeof fetch }
    const originalFetch = globalWithFetch.fetch
    globalWithFetch.fetch = jest.fn(async () => ({ ok: true, text: async () => html })) as unknown as typeof fetch
    try {
      const titles = await loadApple2MirrorFeaturedTitles(APPLE2MIRROR_FEATURED[0], catalog)
      expect(titles.map(entry => entry.title)).toEqual(["Airheart", "Total Replay", "wita2gs 0 81"])
      expect(titles.find(entry => entry.title === "Total Replay")?.disks[0].url)
        .toContain("Total.Replay.hdv")
    } finally {
      globalWithFetch.fetch = originalFetch
    }
  })

  test("resolves a shallower Best of Apple IIgs collection page", async () => {
    const title = (path: string, name: string): Apple2MirrorTitle => ({
      id: path,
      title: name,
      category: path.split("/")[0],
      group: path.split("/")[1] || "",
      path,
      disks: [],
      totalSize: 0,
      updated: 0,
    })
    const catalog = [
      title("library/Apple-IIgs/Arcade-and-Action/Rastan", "Rastan"),
      title("library/Apple-IIgs/Arcade-and-Action/Zany-Golf", "Zany Golf"),
    ]
    const html = [
      "<a href=\"/library/Best-of/Apple-IIgs/\">Best of Apple IIgs</a>",
      "<a href=\"/library/Apple-IIgs/Arcade-and-Action/\">Arcade and Action</a>",
      "<a href=\"/library/Apple-IIgs/Arcade-and-Action/Rastan/\">Rastan</a>",
      "<a href=\"/library/Apple-IIgs/Arcade-and-Action/Zany-Golf/\">Zany Golf</a>",
    ].join("")
    const globalWithFetch = globalThis as unknown as { fetch?: typeof fetch }
    const originalFetch = globalWithFetch.fetch
    globalWithFetch.fetch = jest.fn(async () => ({ ok: true, text: async () => html })) as unknown as typeof fetch
    try {
      const titles = await loadApple2MirrorFeaturedTitles(APPLE2MIRROR_FEATURED[1], catalog)
      expect(titles.map(entry => entry.title)).toEqual(["Rastan", "Zany Golf"])
    } finally {
      globalWithFetch.fetch = originalFetch
    }
  })
})





