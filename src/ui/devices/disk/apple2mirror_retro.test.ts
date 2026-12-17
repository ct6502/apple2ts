const mockLoadCatalog = jest.fn()
const mockHandleSetDiskFromURL = jest.fn()

jest.mock("./apple2mirror", () => ({
  loadApple2MirrorCatalogOnce: () => mockLoadCatalog(),
  getApple2MirrorCategories: (titles: Array<{ category: string }>) => {
    const counts = new Map<string, number>()
    for (const title of titles) counts.set(title.category, (counts.get(title.category) || 0) + 1)
    return [...counts.entries()].map(([id, count]) => ({ id, count }))
  },
  filterApple2MirrorTitles: (titles: Array<{ title: string, category: string }>, filter: { category?: string, query?: string }) => titles.filter(
    title => (!filter.category || filter.category === "all" || title.category === filter.category) &&
      (!filter.query || title.title.toLowerCase().includes(filter.query.toLowerCase())),
  ),
}))
jest.mock("./driveprops", () => ({
  handleSetDiskFromURL: (...args: unknown[]) => mockHandleSetDiskFromURL(...args),
}))
jest.mock("../../ui_utilities", () => ({ showGlobalProgressModal: jest.fn() }))

import { ControlRegistry } from "../../controls/controlregistry"
import { createControlContext } from "../../retro/retromenucontext"
import { createRetroApple2MirrorControl } from "./apple2mirror_retro"

const titles = Array.from({ length: 55 }, (_, index) => ({
  id: `dir${index}`,
  title: `Title ${index}`,
  category: "library",
  group: "Apple-II",
  path: `library/Apple-II/dir${index}`,
  disks: [{ name: "00playable.dsk", path: `library/Apple-II/dir${index}/00playable.dsk`, size: 143360, url: `https://apple2mirror.com/${index}.dsk` }],
  screenshotUrl: "",
  totalSize: 143360,
}))

describe("retro Apple II Mirror screen", () => {
  test("loads the catalogue, filters, pages, and loads the primary disk", async () => {
    const context = createControlContext(undefined, key => key, "en", () => undefined)
    context.close = jest.fn()
    const control = createRetroApple2MirrorControl(2)
    control.parentId = null
    const registry = new ControlRegistry([control])
    const screen = registry.resolve(context)[0]
    const children = screen.children as (items?: never[]) => ReturnType<typeof registry.resolve>
    let items = children()

    expect(screen.submenuTitle).toBe("disk.loadDiskFromApple2Mirror")
    expect(screen.actionLabel).toBe("Search")
    expect(items.map(item => item.label)).toEqual(["Category", "Title"])

    mockLoadCatalog.mockResolvedValueOnce({ fetchedAt: 0, titles })
    await items[0].action?.()
    items = children(items as never[])
    expect(items).toHaveLength(53)
    expect(items[2].label).toBe("Results")
    expect(items[3].label).toBe("Title 0")

    items = items[0].refreshOptions?.(1) ?? []
    expect(items[0].label).toBe("Category")
    expect(items[3].label).toBe("Title 0")

    items = items[1].onTextInput?.("title 50") ?? []
    expect(items.map(item => item.label)).toEqual(["Category", "Title", "Results", "Title 50"])

    mockHandleSetDiskFromURL.mockResolvedValueOnce(true)
    await items[3].action?.()
    expect(mockHandleSetDiskFromURL).toHaveBeenCalledWith("https://apple2mirror.com/50.dsk", undefined, 2)
    expect(context.close).toHaveBeenCalled()
  })

  test("pages past the first screen of results", async () => {
    const context = createControlContext(undefined, key => key, "en", () => undefined)
    context.close = jest.fn()
    const control = createRetroApple2MirrorControl(0)
    control.parentId = null
    const registry = new ControlRegistry([control])
    const screen = registry.resolve(context)[0]
    const children = screen.children as (items?: never[]) => ReturnType<typeof registry.resolve>
    let items = children()
    mockLoadCatalog.mockResolvedValueOnce({ fetchedAt: 0, titles })
    await items[0].action?.()
    items = children(items as never[])
    expect(items).toHaveLength(53)
    items = await items.at(-1)?.loadMoreOnNavigatePastEnd?.() ?? []
    expect(items).toHaveLength(58)
    expect(items.at(-1)?.label).toBe("Title 54")
  })
})
