// Apple II Mirror (https://apple2mirror.com/) disk source.
//
// The mirror publishes a machine-readable listing of every file it serves at
// `apple2mirror.com_files.txt.gz` (gzip, TAB-separated: path, size, mtime,
// sha256) and answers with `Access-Control-Allow-Origin: *`, so the whole
// catalogue can be built in the browser without a proxy or HTML scraping.
// This module turns that listing into titles (directories that contain disk
// images), groups them by the mirror's top-level categories, and caches the
// parsed catalogue in IndexedDB so later dialog opens are instant.
import * as fflate from "fflate"

export const APPLE2MIRROR_BASE_URL = "https://apple2mirror.com/"
export const APPLE2MIRROR_INDEX_URL = `${APPLE2MIRROR_BASE_URL}apple2mirror.com_files.txt.gz`
export const APPLE2MIRROR_DIALOG_STATE_KEY = "apple2ts.apple2mirror.dialogState"

const DISK_EXTENSIONS = ["woz", "dsk", "po", "2mg", "hdv", "do", "nib", "img", "d13", "a2r"]
const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp"]
// Directory names that are parts of a title rather than titles themselves.
const SUBDIRECTORY_NAMES = [
  "software",
  "additional reads",
  "additional_reads",
  "disk images",
  "disk_images",
  "diskimags",
  "disks",
  "disk",
  "extras",
  "extras disk",
  "manual",
  "manuals",
  "docs",
  "scans",
  "artwork",
  "box",
  "box art",
  "screenshots",
  "images",
  "floppy",
  "hard drive",
  "hard_drive",
]

export interface Apple2MirrorDisk {
  name: string
  path: string
  size: number
  url: string
}

export interface Apple2MirrorArchiveEntry {
  name: string
  size: number
}

export interface Apple2MirrorArchive {
  url: string
  entries: Apple2MirrorArchiveEntry[]
}

export interface Apple2MirrorTitle {
  id: string
  title: string
  category: string
  group: string
  path: string
  disks: Apple2MirrorDisk[]
  screenshotUrl?: string
  totalSize: number
  /** Newest disk mtime in the title directory, in epoch milliseconds (0 if unknown). */
  updated: number
  /** Set when the title is a multi-disk archive (e.g. the What is the Apple IIGS? zip). */
  archive?: Apple2MirrorArchive
}

export interface Apple2MirrorCatalog {
  fetchedAt: number
  etag?: string
  titles: Apple2MirrorTitle[]
}

export interface Apple2MirrorGroup {
  id: string
  count: number
}

const decodeUtf8 = (bytes: Uint8Array): string => {
  if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(bytes)
  // Jest's Node environment has no TextDecoder; Buffer exists there.
  return Buffer.from(bytes).toString("utf8")
}

const extensionOf = (name: string): string => {
  const match = name.match(/\.([A-Za-z0-9]{1,6})$/)
  return match ? match[1].toLowerCase() : ""
}

export const isApple2MirrorDiskFile = (name: string): boolean =>
  DISK_EXTENSIONS.includes(extensionOf(name))

const encodePath = (path: string): string =>
  path.split("/").map(segment => encodeURIComponent(segment)).join("/")

export const apple2MirrorFileUrl = (path: string): string =>
  `${APPLE2MIRROR_BASE_URL}${encodePath(path)}`

export const prettifyApple2MirrorTitle = (name: string): string => {
  // 4am's title folders end with "…4amCrack"; the collection is already the
  // group chip, so drop the suffix from the displayed title.
  let title = name.replace(/[\s_-]?4am[\s_-]?crack$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim()
  if (!title) title = name
  if (/\s/.test(title)) return title
  if (/^[a-z0-9-]+$/.test(title)) {
    const smallWords = new Set(["and", "of", "the", "a", "an", "in", "on", "for", "to"])
    return title.split("-").map((word, index) => {
      if (index > 0 && smallWords.has(word)) return word
      return word.charAt(0).toUpperCase() + word.slice(1)
    }).join(" ")
  }
  // Split CamelCase names such as "ABirdsEyeViewOfTheMainIdea".
  return title
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim()
}

interface DirectoryFiles {
  disks: { name: string; size: number; mtime: string }[]
  images: string[]
}

const extensionOrder = (ext: string): number => {
  const order = ["2mg", "hdv", "po", "woz", "dsk", "do", "nib", "img", "d13", "a2r"]
  const index = order.indexOf(ext)
  return index < 0 ? order.length : index
}

const diskSortScore = (name: string): number => {
  const lower = name.toLowerCase()
  if (/^00playable/.test(lower)) return 0
  if (/(disk|side)[\s._-]*a\b/.test(lower) || /(disk|side)[\s._-]*1([^\d]|$)/.test(lower)) {
    // "Disk 1, Side B" is still Disk 1, but the plain Disk 1 comes first.
    return /side[\s._-]*b/.test(lower) ? 2 : 1
  }
  if (/boot/.test(lower)) return 3
  return 4
}

export const sortApple2MirrorDisks = (disks: Apple2MirrorDisk[]): Apple2MirrorDisk[] =>
  [...disks].sort((a, b) => {
    const score = diskSortScore(a.name) - diskSortScore(b.name)
    if (score !== 0) return score
    const ext = extensionOrder(extensionOf(a.name)) - extensionOrder(extensionOf(b.name))
    if (ext !== 0) return ext
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
  })

const pickScreenshot = (images: string[]): string | undefined => {
  if (images.length === 0) return undefined
  const preferred = [
    /^00playable_screenshot/i,
    /^00_coverscreenshot/i,
    /^00-title/i,
    /^00-?title/i,
    /^cover/i,
    /^shot1?/i,
    /screenshot/i,
  ]
  for (const pattern of preferred) {
    const match = images.find(name => pattern.test(name))
    if (match) return match
  }
  const sorted = [...images].sort((a, b) => {
    const pa = /\.png$/i.test(a) ? 0 : /\.jpe?g$/i.test(a) ? 1 : 2
    const pb = /\.png$/i.test(b) ? 0 : /\.jpe?g$/i.test(b) ? 1 : 2
    return pa - pb || a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })
  })
  return sorted[0]
}

const buildTitle = (dir: string, files: DirectoryFiles): Apple2MirrorTitle | undefined => {
  if (files.disks.length === 0) return undefined
  const segments = dir.split("/")
  const name = segments[segments.length - 1]
  const disks = files.disks
    .map(disk => ({
      name: disk.name,
      path: `${dir}/${disk.name}`,
      size: disk.size,
      url: apple2MirrorFileUrl(`${dir}/${disk.name}`),
    }))
  const totalSize = disks.reduce((sum, disk) => sum + disk.size, 0)
  const updated = files.disks.reduce((newest, disk) => {
    const parsed = Date.parse(disk.mtime)
    return Number.isNaN(parsed) ? newest : Math.max(newest, parsed)
  }, 0)
  const screenshotName = pickScreenshot(files.images)
  const category = segments[0]
  let group = segments.length > 1 ? segments[1] : ""
  if (group && (group === name || group.length <= 2)) group = ""
  const title: Apple2MirrorTitle = {
    id: dir,
    title: prettifyApple2MirrorTitle(name),
    category,
    group,
    path: dir,
    disks: sortApple2MirrorDisks(disks),
    totalSize,
    updated,
  }
  if (screenshotName) {
    title.screenshotUrl = apple2MirrorFileUrl(`${dir}/${screenshotName}`)
  }
  return title
}

/**
 * Parse the mirror's file listing into titles. The listing header is
 * `# path<TAB>size_bytes<TAB>mtime_utc<TAB>sha256`; one directory can provide
 * disks and screenshots for its title.
 */
export const parseApple2MirrorIndex = (text: string): Apple2MirrorTitle[] => {
  const filesByDir = new Map<string, DirectoryFiles & { hasAny: boolean }>()
  const lines = text.split("\n")
  for (const line of lines) {
    if (!line || line.startsWith("#")) continue
    const columns = line.split("\t")
    if (columns.length < 2) continue
    const path = columns[0].trim()
    if (!path || path.endsWith("/")) continue
    const size = Number(columns[1]) || 0
    const mtime = columns[2] || ""
    const slash = path.lastIndexOf("/")
    const dir = slash >= 0 ? path.slice(0, slash) : ""
    const name = slash >= 0 ? path.slice(slash + 1) : path
    const extension = extensionOf(name)
    if (!dir) continue
    const entry = filesByDir.get(dir) || { disks: [], images: [], hasAny: false }
    entry.hasAny = true
    if (DISK_EXTENSIONS.includes(extension)) {
      entry.disks.push({ name, size, mtime })
    } else if (IMAGE_EXTENSIONS.includes(extension)) {
      entry.images.push(name)
    }
    filesByDir.set(dir, entry)
  }

  const titleDirs = new Map<string, DirectoryFiles>()
  for (const [dir, files] of filesByDir) {
    if (files.disks.length === 0) continue
    // Collapse "Title/software", "Title/additional reads", ... onto the title.
    let titleDir = dir
    for (let i = 0; i < 2; i += 1) {
      const segments = titleDir.split("/")
      const last = segments[segments.length - 1].toLowerCase()
      if (!SUBDIRECTORY_NAMES.includes(last)) break
      const parent = segments.slice(0, -1).join("/")
      const parentFiles = filesByDir.get(parent)
      if (!parentFiles || parentFiles.disks.length === 0) break
      titleDir = parent
    }
    const existing = titleDirs.get(titleDir)
    if (existing) {
      existing.disks.push(...files.disks)
      existing.images.push(...files.images)
    } else {
      titleDirs.set(titleDir, { disks: [...files.disks], images: [...files.images] })
    }
  }

  const titles: Apple2MirrorTitle[] = []
  for (const [dir, files] of titleDirs) {
    const title = buildTitle(dir, files)
    if (title) titles.push(title)
  }
  return titles.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }))
}

export interface Apple2MirrorCategory {
  id: string
  count: number
}

export const APPLE2MIRROR_CATEGORY_ORDER = [
  "collections",
  "library",
  "iigs",
  "demoscene",
  "modern",
  "historic",
  "asimov",
  "sites",
  "tools",
  "docs",
  "releases",
]

export interface Apple2MirrorFeatured {
  id: string
  title: string
  subtitle: string
  path: string
  imageUrl: string
  url: string
}

// The four cards apple2mirror.com features on its home page (Best of Apple II,
// Best of Apple IIgs, Total Replay and What is the Apple IIGS?). Clicking a card
// opens the same collection page the mirror site links to and turns its title
// directories (and any direct disk files) into a list of loadable titles.
export const APPLE2MIRROR_FEATURED: Apple2MirrorFeatured[] = [
  {
    id: "best-apple-ii",
    title: "★ Best of Apple II",
    subtitle: "8-Bit Apple II, II+, IIe & IIc Hall of Fame",
    path: "library/Best-of/Apple-II",
    imageUrl: apple2MirrorFileUrl("library/Apple-II/Games/Action-Platform-and-Stealth/Prince-of-Persia/Prince of Persia - Title.png"),
    url: `${APPLE2MIRROR_BASE_URL}library/Best-of/Apple-II/`,
  },
  {
    id: "best-apple-iigs",
    title: "★ Best of Apple IIgs",
    subtitle: "16-Bit Super Hi-Res & Ensoniq Hall of Fame",
    path: "library/Best-of/Apple-IIgs",
    imageUrl: apple2MirrorFileUrl("library/Apple-IIgs/Arcade-and-Action/Rastan/Rastan - Title.gif"),
    url: `${APPLE2MIRROR_BASE_URL}library/Best-of/Apple-IIgs/`,
  },
  {
    id: "total-replay",
    title: "Total Replay",
    subtitle: "500+ 8-bit Apple II games on one 32 MB HD",
    path: "library/Compilations/Total-Replay",
    imageUrl: apple2MirrorFileUrl("library/Compilations/Total-Replay/Total Replay - Launcher.png"),
    url: `${APPLE2MIRROR_BASE_URL}library/Compilations/Total-Replay/`,
  },
  {
    id: "what-is-apple-iigs",
    title: "What is the Apple IIGS?",
    subtitle: "7×32 MB IIgs game & demoscene HD launcher",
    path: "library/Compilations/What-is-the-Apple-IIGS",
    imageUrl: apple2MirrorFileUrl("library/Compilations/What-is-the-Apple-IIGS/What is the Apple IIGS - Menu.png"),
    url: `${APPLE2MIRROR_BASE_URL}library/Compilations/What-is-the-Apple-IIGS/`,
  },
]

const COLLECTION_DIR_MIN_DEPTH = 3
const COLLECTION_DIR_MAX_DEPTH = 8

/**
 * Read a remote zip's central directory through small range requests and list
 * the disk images it contains. Used by the featured collections so an archive
 * such as the What is the Apple IIGS? download shows its individual volumes on
 * the detail page instead of one opaque zip.
 */
export const listApple2MirrorArchiveEntries = async (
  url: string,
): Promise<Apple2MirrorArchiveEntry[]> => {
  const readRange = async (start: number, end: number): Promise<Uint8Array> => {
    const response = await fetch(url, {
      headers: { Range: `bytes=${start}-${end}` },
      cache: "no-store",
    })
    if (!response.ok && response.status !== 206) throw new Error(`Archive range request failed: ${response.status}`)
    return new Uint8Array(await response.arrayBuffer())
  }

  try {
    const head = await fetch(url, { method: "HEAD", cache: "no-store" })
    if (!head.ok) return []
    const totalSize = Number(head.headers.get("Content-Length"))
    if (!Number.isFinite(totalSize) || totalSize <= 0) return []

    const tailLength = Math.min(totalSize, 128 * 1024)
    const tail = await readRange(totalSize - tailLength, totalSize - 1)
    let eocd = -1
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
        eocd = i
        break
      }
    }
    if (eocd < 0) return []
    const entryCount = tail[eocd + 10] | (tail[eocd + 11] << 8)
    const centralSize = tail[eocd + 12] | (tail[eocd + 13] << 8) | (tail[eocd + 14] << 16) | (tail[eocd + 15] << 24)
    const centralOffset = tail[eocd + 16] | (tail[eocd + 17] << 8) | (tail[eocd + 18] << 16) | (tail[eocd + 19] << 24)
    if (entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) return []

    const centralStart = totalSize - tail.length
    const central = centralOffset >= centralStart && centralOffset + centralSize <= totalSize
      ? tail.subarray(centralOffset - centralStart, centralOffset - centralStart + centralSize)
      : await readRange(centralOffset, centralOffset + centralSize - 1)

    const decoder = new TextDecoder()
    const entries: Apple2MirrorArchiveEntry[] = []
    let pointer = 0
    while (pointer + 46 <= central.length) {
      if (central[pointer] !== 0x50 || central[pointer + 1] !== 0x4b ||
        central[pointer + 2] !== 0x01 || central[pointer + 3] !== 0x02) break
      const nameLength = central[pointer + 28] | (central[pointer + 29] << 8)
      const extraLength = central[pointer + 30] | (central[pointer + 31] << 8)
      const commentLength = central[pointer + 32] | (central[pointer + 33] << 8)
      const size = central[pointer + 20] | (central[pointer + 21] << 8) |
        (central[pointer + 22] << 16) | (central[pointer + 23] << 24)
      const name = decoder.decode(central.subarray(pointer + 46, pointer + 46 + nameLength))
      pointer += 46 + nameLength + extraLength + commentLength
      if (!name || name.endsWith("/")) continue
      const extension = extensionOf(name)
      if (!DISK_EXTENSIONS.includes(extension)) continue
      entries.push({ name, size })
    }
    return entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }))
  } catch {
    return []
  }
}

const decodeMirrorPath = (href: string): string => {
  try {
    return decodeURIComponent(href)
  } catch {
    return href
  }
}

const scoreCollectionDepths = (
  candidateDirs: Set<string>,
  catalogTitles: Apple2MirrorTitle[],
): number | undefined => {
  const catalogPaths = new Set(catalogTitles.map(title => title.path))
  const exactMatchesByDepth = new Map<number, number>()
  for (const dir of candidateDirs) {
    const depth = dir.split("/").length
    if (catalogPaths.has(dir)) exactMatchesByDepth.set(depth, (exactMatchesByDepth.get(depth) || 0) + 1)
  }
  let bestDepth: number | undefined
  let bestCount = 0
  for (const [depth, count] of exactMatchesByDepth) {
    if (count > bestCount || (count === bestCount && bestDepth !== undefined && depth > bestDepth)) {
      bestDepth = depth
      bestCount = count
    }
  }
  return bestDepth
}

/**
 * Load a featured collection page from apple2mirror.com and resolve it into
 * titles. The "Best of" pages list title directories at different depths
 * (Apple II titles sit one level deeper than the IIgs ones), so the resolver
 * picks the directory depth that matches the most existing catalogue titles
 * instead of assuming a fixed layout. Direct disk/zip links (the exhibits)
 * become single-disk titles of their own.
 */
export const loadApple2MirrorFeaturedTitles = async (
  featured: Apple2MirrorFeatured,
  catalogTitles: Apple2MirrorTitle[],
): Promise<Apple2MirrorTitle[]> => {
  const response = await fetch(featured.url, { cache: "no-store" })
  if (!response.ok) throw new Error(`Apple II Mirror collection request failed: ${response.status}`)
  const html = await response.text()
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1])

  const candidateDirs = new Set<string>()
  const directFiles: { path: string, href: string }[] = []
  for (const href of hrefs) {
    if (!href.startsWith("/") || href.startsWith("/_assets/")) continue
    const path = decodeMirrorPath(href)
    if (href.endsWith("/")) {
      const dir = path.replace(/^\//, "").replace(/\/$/, "")
      const depth = dir.split("/").length
      if (depth >= COLLECTION_DIR_MIN_DEPTH && depth <= COLLECTION_DIR_MAX_DEPTH) candidateDirs.add(dir)
    } else {
      const extension = extensionOf(path)
      if (DISK_EXTENSIONS.includes(extension) || extension === "zip") {
        directFiles.push({ path: path.replace(/^\//, ""), href })
      }
    }
  }

  const byPath = new Map(catalogTitles.map(title => [title.path, title]))
  const titleDepth = scoreCollectionDepths(candidateDirs, catalogTitles)
  const titleDirs = [...candidateDirs].filter(dir => titleDepth === undefined || dir.split("/").length === titleDepth)
  // Some curated cards sit at a different depth than the rest of the list (for
  // example the Wolfenstein 3D IIgs compilation). Any directory link that is
  // exactly a catalogue title is a title regardless of the detected depth.
  const titleDirSet = new Set(titleDirs)
  for (const dir of candidateDirs) {
    if (byPath.has(dir)) titleDirSet.add(dir)
  }
  const collected = new Map<string, Apple2MirrorTitle>()
  for (const dir of titleDirs) {
    const exact = byPath.get(dir)
    if (exact) {
      collected.set(exact.id, exact)
    } else {
      for (const title of catalogTitles) {
        if (title.path.startsWith(`${dir}/`)) collected.set(title.id, title)
      }
    }
  }

  for (const file of directFiles) {
    const slash = file.path.lastIndexOf("/")
    const dir = slash >= 0 ? file.path.slice(0, slash) : ""
    if (titleDirSet.has(dir)) continue
    const extension = extensionOf(file.path)
    const catalogTitle = byPath.get(dir)
    const catalogNameIsVersion = catalogTitle
      ? /^v?\d+(\.\d+)*$/i.test(catalogTitle.title.trim())
      : false
    if (catalogTitle && catalogTitle.disks.length > 0 && extension !== "zip" && !catalogNameIsVersion) {
      collected.set(catalogTitle.id, catalogTitle)
      continue
    }
    const name = file.path.slice(slash + 1).replace(/\.[^.]+$/, "").replace(/\./g, " ")
    const id = `featured:${file.path}`
    if (collected.has(id)) continue
    const segments = dir.split("/")
    const fileUrl = apple2MirrorFileUrl(file.path)

    // A zip can be a real multi-volume release (the What is the Apple IIGS?
    // download holds a boot .po plus six .hdv volumes). Expose its disks so the
    // detail page can offer per-disk and whole-set loading.
    if (extension === "zip") {
      const archiveEntries = await listApple2MirrorArchiveEntries(fileUrl)
      if (archiveEntries.length > 1) {
        collected.set(id, {
          id,
          title: prettifyApple2MirrorTitle(name),
          category: segments[0] || "",
          group: segments[1] || "",
          path: dir,
          disks: archiveEntries.map(entry => ({
            name: entry.name.split("/").pop() || entry.name,
            path: `${dir}/${entry.name}`,
            size: entry.size,
            url: fileUrl,
          })),
          screenshotUrl: featured.imageUrl,
          totalSize: archiveEntries.reduce((sum, entry) => sum + entry.size, 0),
          updated: 0,
          archive: {
            url: fileUrl,
            entries: archiveEntries.map(entry => ({
              name: entry.name.split("/").pop() || entry.name,
              size: entry.size,
            })),
          },
        })
        continue
      }
    }

    collected.set(id, {
      id,
      title: prettifyApple2MirrorTitle(name),
      category: segments[0] || "",
      group: segments[1] || "",
      path: dir,
      disks: [{
        name: file.path.slice(slash + 1),
        path: file.path,
        size: 0,
        url: fileUrl,
      }],
      screenshotUrl: featured.imageUrl,
      totalSize: 0,
      updated: 0,
    })
  }

  const entries = [...collected.values()]
  // A page that exposes a single direct file (Total Replay's HDV, the What is
  // the Apple IIGS zip) is best labelled by the featured card itself rather
  // than the archive file or a version folder.
  if (entries.length === 1 && entries[0].id.startsWith("featured:")) {
    entries[0].title = featured.title
  }
  return entries.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }))
}

export const getApple2MirrorCategories = (titles: Apple2MirrorTitle[]): Apple2MirrorCategory[] => {
  const counts = new Map<string, number>()
  for (const title of titles) {
    counts.set(title.category, (counts.get(title.category) || 0) + 1)
  }
  const known = APPLE2MIRROR_CATEGORY_ORDER.filter(id => counts.has(id)).map(id => ({ id, count: counts.get(id) || 0 }))
  const other = [...counts.keys()].filter(id => !APPLE2MIRROR_CATEGORY_ORDER.includes(id)).sort()
  return [...known, ...other.map(id => ({ id, count: counts.get(id) || 0 }))]
}

export const getApple2MirrorGroups = (titles: Apple2MirrorTitle[], category: string): Apple2MirrorGroup[] => {
  const counts = new Map<string, number>()
  for (const title of titles) {
    if (category !== "all" && title.category !== category) continue
    const group = title.group || "Other"
    counts.set(group, (counts.get(group) || 0) + 1)
  }
  return [...counts.entries()]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
}

export interface Apple2MirrorFilter {
  category?: string
  group?: string
  query?: string
  /** Restrict to titles under this directory path (featured collections). */
  pathPrefix?: string
}

export const filterApple2MirrorTitles = (
  titles: Apple2MirrorTitle[],
  filter: Apple2MirrorFilter,
): Apple2MirrorTitle[] => {
  const category = filter.category && filter.category !== "all" ? filter.category : undefined
  const group = filter.group && filter.group !== "all" ? filter.group : undefined
  const query = filter.query?.trim().toLowerCase()
  const pathPrefix = filter.pathPrefix
  return titles.filter(title => {
    if (category && title.category !== category) return false
    if (group && (title.group || "Other") !== group) return false
    if (pathPrefix && title.path !== pathPrefix && !title.path.startsWith(`${pathPrefix}/`)) return false
    if (query) {
      const haystack = `${title.title} ${title.category} ${title.group} ${title.path} ${title.disks.map(disk => disk.name).join(" ")}`.toLowerCase()
      if (!haystack.includes(query)) return false
    }
    return true
  })
}

export type Apple2MirrorSortMode = "titleAsc" | "titleDesc" | "oldNew" | "newOld"

export const APPLE2MIRROR_SORT_MODES: Apple2MirrorSortMode[] = ["titleAsc", "titleDesc", "oldNew", "newOld"]

const compareTitles = (a: Apple2MirrorTitle, b: Apple2MirrorTitle): number =>
  a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" })

export const sortApple2MirrorTitles = (
  titles: Apple2MirrorTitle[],
  mode: Apple2MirrorSortMode,
): Apple2MirrorTitle[] => {
  const sorted = [...titles]
  switch (mode) {
    case "titleDesc":
      return sorted.sort((a, b) => compareTitles(b, a))
    case "oldNew":
      return sorted.sort((a, b) => (a.updated - b.updated) || compareTitles(a, b))
    case "newOld":
      return sorted.sort((a, b) => (b.updated - a.updated) || compareTitles(a, b))
    case "titleAsc":
    default:
      return sorted.sort(compareTitles)
  }
}

// ---------------------------------------------------------------------------
// Index cache (IndexedDB). Parsed catalogue JSON is a few MB; storing it makes
// every open after the first one instant, and the ETag gate keeps it fresh.
// ---------------------------------------------------------------------------
const CACHE_DB_NAME = "apple2ts-apple2mirror"
const CACHE_DB_VERSION = 1
const CACHE_STORE = "indexes"
const CACHE_KEY = "catalog"
// Bump whenever the parsed title shape changes (for example when `updated` was
// added for the O/N sort modes): an older cached catalogue must not be reused
// through an unchanged index ETag, or new fields would stay undefined.
const CATALOG_SCHEMA_VERSION = 2

interface CatalogCacheRecord {
  schemaVersion: number
  fetchedAt: number
  etag?: string
  titlesJson: string
}

const openCacheDb = (): Promise<IDBDatabase | null> => {
  if (typeof indexedDB === "undefined") return Promise.resolve(null)
  return new Promise(resolve => {
    try {
      const request = indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(CACHE_STORE)) db.createObjectStore(CACHE_STORE)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

const readCacheRecord = async (): Promise<CatalogCacheRecord | null> => {
  const db = await openCacheDb()
  if (!db) return null
  return new Promise(resolve => {
    try {
      const tx = db.transaction(CACHE_STORE, "readonly")
      const request = tx.objectStore(CACHE_STORE).get(CACHE_KEY)
      request.onsuccess = () => {
        const record = request.result as CatalogCacheRecord | undefined
        if (!record || record.schemaVersion !== CATALOG_SCHEMA_VERSION || typeof record.titlesJson !== "string") {
          resolve(null)
          return
        }
        resolve(record)
      }
      request.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

const writeCacheRecord = async (record: CatalogCacheRecord): Promise<void> => {
  const db = await openCacheDb()
  if (!db) return
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(CACHE_STORE, "readwrite")
      tx.objectStore(CACHE_STORE).put(record, CACHE_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

const catalogFromRecord = (record: CatalogCacheRecord): Apple2MirrorCatalog => ({
  fetchedAt: record.fetchedAt,
  etag: record.etag,
  titles: JSON.parse(record.titlesJson) as Apple2MirrorTitle[],
})

const fetchRemoteEtag = async (): Promise<string | undefined> => {
  try {
    const response = await fetch(APPLE2MIRROR_INDEX_URL, { method: "HEAD", cache: "no-store" })
    if (!response.ok) return undefined
    const etag = response.headers.get("etag") || undefined
    if (etag) return etag
    return response.headers.get("last-modified") || undefined
  } catch {
    return undefined
  }
}

export type Apple2MirrorProgress = {
  phase: "download" | "parse"
  loaded: number
  total: number
}

export interface LoadApple2MirrorOptions {
  force?: boolean
  onProgress?: (progress: Apple2MirrorProgress) => void
}

let inFlight: Promise<Apple2MirrorCatalog> | null = null

const downloadAndParse = async (options: LoadApple2MirrorOptions): Promise<Apple2MirrorCatalog> => {
  options.onProgress?.({ phase: "download", loaded: 0, total: 0 })
  const response = await fetch(APPLE2MIRROR_INDEX_URL, { cache: "no-store" })
  if (!response.ok) throw new Error(`Apple II Mirror index request failed: ${response.status}`)
  const total = Number(response.headers.get("content-length")) || 0
  const chunks: Uint8Array[] = []
  let loaded = 0
  if (response.body) {
    const reader = response.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value)
        loaded += value.length
        options.onProgress?.({ phase: "download", loaded, total })
      }
    }
  } else {
    const buffer = new Uint8Array(await response.arrayBuffer())
    chunks.push(buffer)
    loaded = buffer.length
  }
  const compressed = new Uint8Array(loaded)
  let offset = 0
  for (const chunk of chunks) {
    compressed.set(chunk, offset)
    offset += chunk.length
  }
  options.onProgress?.({ phase: "parse", loaded: compressed.length, total: compressed.length })
  const isGzip = compressed.length >= 2 && compressed[0] === 0x1f && compressed[1] === 0x8b
  const plain = isGzip ? fflate.gunzipSync(compressed) : compressed
  const text = decodeUtf8(plain)
  const titles = parseApple2MirrorIndex(text)
  const etag = response.headers.get("etag") || undefined
  const catalog: Apple2MirrorCatalog = { fetchedAt: Date.now(), etag, titles }
  await writeCacheRecord({
    schemaVersion: CATALOG_SCHEMA_VERSION,
    fetchedAt: catalog.fetchedAt,
    etag,
    titlesJson: JSON.stringify(titles),
  })
  return catalog
}

/**
 * Load the Apple II Mirror catalogue. Uses the IndexedDB cache when the
 * mirror's index ETag has not changed; the raw gzip download is only fetched
 * on the first run (or when the mirror regenerates its listing).
 */
export const loadApple2MirrorCatalog = async (
  options: LoadApple2MirrorOptions = {},
): Promise<Apple2MirrorCatalog> => {
  const cached = await readCacheRecord()
  if (cached && !options.force) {
    const remoteTag = await fetchRemoteEtag()
    if (remoteTag && cached.etag && remoteTag === cached.etag && cached.titlesJson) {
      return catalogFromRecord(cached)
    }
  }
  try {
    return await downloadAndParse(options)
  } catch (error) {
    if (cached && cached.titlesJson) return catalogFromRecord(cached)
    throw error
  }
}

export const loadApple2MirrorCatalogOnce = (
  options: LoadApple2MirrorOptions = {},
): Promise<Apple2MirrorCatalog> => {
  if (!inFlight) {
    inFlight = loadApple2MirrorCatalog(options).finally(() => {
      inFlight = null
    })
  }
  return inFlight
}

export const resetApple2MirrorCatalogForTesting = () => {
  inFlight = null
}





