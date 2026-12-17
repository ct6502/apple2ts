import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import "./apple2mirrordialog.css"
import { svgApple2MirrorLogo } from "../../img/icon_apple2mirror"
import { useTranslation } from "../../../i18n/useTranslation"
import {
  handleSetDiskFromURL,
  handleSetDiskOrFileFromBuffer,
  handleSetDiskSwapperFromURLs,
  resetAllDiskDrives,
  setStandbyDisks,
  type StandbyDisk,
} from "./driveprops"
import { showGlobalProgressModal } from "../../ui_utilities"
import { handleGetMachineName, passSetRunMode } from "../../main2worker"
import { RUN_MODE, canDriveTakeImage, getCleanDiskFilename, getDefaultDiskDriveIndex, machineHasThreeInchBay } from "../../../common/utility"
import { DEFAULT_DISK_EXTENSIONS, decompressAllDiskFiles, type DecompressedFile } from "../../../common/zip_utils"
import {
  APPLE2MIRROR_BASE_URL,
  APPLE2MIRROR_DIALOG_STATE_KEY,
  APPLE2MIRROR_FEATURED,
  APPLE2MIRROR_SORT_MODES,
  filterApple2MirrorTitles,
  getApple2MirrorCategories,
  getApple2MirrorGroups,
  loadApple2MirrorCatalogOnce,
  loadApple2MirrorFeaturedTitles,
  sortApple2MirrorTitles,
  type Apple2MirrorCatalog,
  type Apple2MirrorDisk,
  type Apple2MirrorFeatured,
  type Apple2MirrorProgress,
  type Apple2MirrorSortMode,
  type Apple2MirrorTitle,
} from "./apple2mirror"

const PAGE_SIZE = 48
// Multi-disk titles normally mean a two-sided game or a small install set, which
// belongs in the multi-disk changer. Some mirror titles are whole collections
// (one has 500+ disks); those must load only the disk that was clicked instead
// of downloading the entire set.
const MAX_SWAPPER_DISKS = 12

// Drive indices are paired D1/D2 within one controller: S7 (0/1), S6 (2/3) and
// the IIgs slot-5 3.5" pair (4/5).
const getDrivePairPartner = (index: number): number => {
  switch (index) {
    case 0: return 1
    case 1: return 0
    case 2: return 3
    case 3: return 2
    case 4: return 5
    case 5: return 4
    default: return 3
  }
}

interface Apple2MirrorDialogProps {
  driveIndex: number
  open: boolean
  onClose: () => void
  onLoadSuccess?: () => void
}

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return ""
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}K`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const groupLabel = (id: string): string => id.replace(/[_]+/g, " ").replace(/-/g, " ").trim()

interface DialogState {
  category: string
  group: string
  query: string
  sortMode: Apple2MirrorSortMode
}

const readDialogState = (): DialogState | null => {
  try {
    const saved = JSON.parse(localStorage.getItem(APPLE2MIRROR_DIALOG_STATE_KEY) || "null") as Partial<DialogState> | null
    if (!saved) return null
    return {
      category: typeof saved.category === "string" ? saved.category : "all",
      group: typeof saved.group === "string" ? saved.group : "all",
      query: typeof saved.query === "string" ? saved.query : "",
      sortMode: APPLE2MIRROR_SORT_MODES.includes(saved.sortMode as Apple2MirrorSortMode)
        ? saved.sortMode as Apple2MirrorSortMode
        : "titleAsc",
    }
  } catch {
    return null
  }
}

const saveDialogState = (state: DialogState) => {
  try {
    localStorage.setItem(APPLE2MIRROR_DIALOG_STATE_KEY, JSON.stringify(state))
  } catch {
    // localStorage can be disabled; the dialog still works without persistence.
  }
}

interface ResultCardProps {
  title: Apple2MirrorTitle
  onClick: (title: Apple2MirrorTitle) => void
}

const Apple2MirrorResultCard = (props: ResultCardProps) => {
  const [imageError, setImageError] = useState(false)
  const { title } = props
  return (
    <div className="a2m-card" onClick={() => props.onClick(title)}>
      <div className="a2m-card-image">
        {title.screenshotUrl && !imageError
          ? <img src={title.screenshotUrl} alt={title.title} loading="lazy" onError={() => setImageError(true)} />
          : <span className="a2m-card-placeholder">A2M</span>}
      </div>
      <div className="a2m-card-body">
        <div className="a2m-card-title" title={title.title}>{title.title}</div>
        <div className="a2m-card-meta">
          {groupLabel(title.group) || groupLabel(title.category)} · {title.disks.length} disk{title.disks.length === 1 ? "" : "s"}
          {title.totalSize > 0 ? ` · ${formatBytes(title.totalSize)}` : ""}
        </div>
      </div>
    </div>
  )
}

const Apple2MirrorDialog = (props: Apple2MirrorDialogProps) => {
  const { t, language } = useTranslation()
  const savedState = useMemo(() => readDialogState(), [])
  const [catalog, setCatalog] = useState<Apple2MirrorCatalog | null>(null)
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState<Apple2MirrorProgress | null>(null)
  const [error, setError] = useState("")
  const [category, setCategory] = useState(savedState?.category || "all")
  const [group, setGroup] = useState(savedState?.group || "all")
  const [query, setQuery] = useState(savedState?.query || "")
  const [sortMode, setSortMode] = useState<Apple2MirrorSortMode>(savedState?.sortMode || "titleAsc")
  const [page, setPage] = useState(0)
  const [pageInput, setPageInput] = useState("1")
  const [detail, setDetail] = useState<Apple2MirrorTitle | null>(null)
  const [loadingDisk, setLoadingDisk] = useState(false)
  const [view, setView] = useState<"featured" | "catalog">("featured")
  const [collectionTitles, setCollectionTitles] = useState<Apple2MirrorTitle[] | null>(null)
  const [collectionTitle, setCollectionTitle] = useState("")
  const [collectionLoading, setCollectionLoading] = useState(false)
  const [collectionError, setCollectionError] = useState("")
  const archiveCacheRef = useRef<Map<string, DecompressedFile[]>>(new Map())

  const onClose = props.onClose
  const closeDialog = useCallback(() => {
    setView("featured")
    setCollectionTitles(null)
    setCollectionTitle("")
    setCollectionError("")
    setQuery("")
    setCategory("all")
    setGroup("all")
    setPage(0)
    setPageInput("1")
    setDetail(null)
    onClose()
  }, [onClose])

  const startLoad = useCallback((force = false) => {
    setLoading(true)
    setError("")
    setProgress(null)
    loadApple2MirrorCatalogOnce({ force, onProgress: setProgress })
      .then(result => setCatalog(result))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => {
        setLoading(false)
        setProgress(null)
      })
  }, [])

  useEffect(() => {
    if (!props.open || catalog || loading) return
    // Defer so the effect body itself does not set state synchronously.
    const timer = window.setTimeout(() => startLoad(false), 0)
    return () => window.clearTimeout(timer)
  }, [catalog, loading, props.open, startLoad])

  useEffect(() => {
    saveDialogState({ category, group, query, sortMode })
  }, [category, group, query, sortMode])

  useEffect(() => {
    if (!props.open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      if (detail) setDetail(null)
      else closeDialog()
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [detail, props.open, closeDialog])

  const titles = useMemo(() => catalog?.titles || [], [catalog])
  const baseTitles = collectionTitles ?? titles
  const categories = useMemo(() => getApple2MirrorCategories(titles), [titles])
  const groups = useMemo(
    () => collectionTitles ? [] : getApple2MirrorGroups(titles, category),
    [collectionTitles, titles, category],
  )
  const filtered = useMemo(
    () => filterApple2MirrorTitles(collectionTitles ?? titles, {
      category: collectionTitles ? undefined : category,
      group: collectionTitles ? undefined : group,
      query,
    }),
    [collectionTitles, titles, category, group, query],
  )
  const sorted = useMemo(() => sortApple2MirrorTitles(filtered, sortMode), [filtered, sortMode])
  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE))
  const visiblePage = Math.min(page, pageCount - 1)
  const pageTitles = sorted.slice(visiblePage * PAGE_SIZE, visiblePage * PAGE_SIZE + PAGE_SIZE)

  const categoryLabel = (id: string): string => {
    switch (id) {
      case "collections": return t("apple2Mirror.categories.collections")
      case "library": return t("apple2Mirror.categories.library")
      case "iigs": return t("apple2Mirror.categories.iigs")
      case "demoscene": return t("apple2Mirror.categories.demoscene")
      case "modern": return t("apple2Mirror.categories.modern")
      case "historic": return t("apple2Mirror.categories.historic")
      case "asimov": return t("apple2Mirror.categories.asimov")
      case "sites": return t("apple2Mirror.categories.sites")
      case "tools": return t("apple2Mirror.categories.tools")
      case "docs": return t("apple2Mirror.categories.docs")
      case "releases": return t("apple2Mirror.categories.releases")
      default: return groupLabel(id)
    }
  }

  const selectCategory = (id: string) => {
    setCategory(id)
    setGroup("all")
    goToPage(1)
  }

  const selectGroup = (id: string) => {
    setGroup(id)
    goToPage(1)
  }

  const goToPage = (target: number) => {
    const nextPage = Math.min(Math.max(target, 1), pageCount)
    setPage(nextPage - 1)
    setPageInput(String(nextPage))
  }

  const handlePageInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      const requestedPage = Number.parseInt(pageInput, 10)
      goToPage(Number.isNaN(requestedPage) ? visiblePage + 1 : requestedPage)
    }
  }

  const resolvePrimaryDriveIndex = (filename: string, size: number): number => {
    const hasThreeInchBay = machineHasThreeInchBay(handleGetMachineName())
    return props.driveIndex >= 0 && canDriveTakeImage(props.driveIndex, filename, size, hasThreeInchBay)
      ? props.driveIndex
      : getDefaultDiskDriveIndex(filename, size, hasThreeInchBay)
  }

  const archiveFilesFor = async (title: Apple2MirrorTitle): Promise<DecompressedFile[] | null> => {
    const archive = title.archive
    if (!archive) return null
    const cached = archiveCacheRef.current.get(archive.url)
    if (cached) return cached
    const response = await fetch(archive.url, { cache: "no-store" })
    if (!response.ok) throw new Error(`Archive request failed: ${response.status}`)
    const buffer = await response.arrayBuffer()
    const filename = archive.url.split("/").pop() || "archive.zip"
    const files = await decompressAllDiskFiles(buffer, filename, DEFAULT_DISK_EXTENSIONS)
    if (!files || files.length === 0) return null
    archiveCacheRef.current.set(archive.url, files)
    return files
  }

  const toStandbyDisk = (file: DecompressedFile): StandbyDisk => ({
    filename: getCleanDiskFilename(file.filename),
    diskData: file.data,
    diskHasChanges: false,
    isWriteProtected: false,
    writableFileHandle: null,
    cloudData: null,
    lastAppleWriteTime: -1,
    lastLocalFileWriteTime: -1,
  })

  const loadArchiveDisk = async (title: Apple2MirrorTitle, disk: Apple2MirrorDisk) => {
    setLoadingDisk(true)
    showGlobalProgressModal(true, t("disk.downloadingDisk"))
    try {
      const files = await archiveFilesFor(title)
      const match = files?.find(file => file.filename.split("/").pop() === disk.name) || files?.[0]
      if (!match) {
        setError(t("apple2Mirror.loadFailed"))
        return
      }
      const primaryIndex = resolvePrimaryDriveIndex(match.filename, match.buffer.byteLength)
      handleSetDiskOrFileFromBuffer(
        primaryIndex,
        match.buffer,
        match.filename,
        null,
        null,
        undefined,
        true, // preserveDriveIndex
        false,
        true, // noReset
        true, // noBoot
      )
      passSetRunMode(RUN_MODE.NEED_BOOT)
      setDetail(null)
      closeDialog()
      props.onLoadSuccess?.()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t("apple2Mirror.loadFailed"))
    } finally {
      setLoadingDisk(false)
      showGlobalProgressModal(false)
    }
  }

  const loadArchiveSet = async (title: Apple2MirrorTitle) => {
    setLoadingDisk(true)
    showGlobalProgressModal(true, t("disk.downloadingDisk"))
    try {
      const files = await archiveFilesFor(title)
      if (!files || files.length === 0) {
        setError(t("apple2Mirror.loadFailed"))
        return
      }
      const primaryIndex = resolvePrimaryDriveIndex(files[0].filename, files[0].buffer.byteLength)
      handleSetDiskOrFileFromBuffer(
        primaryIndex,
        files[0].buffer,
        files[0].filename,
        null,
        null,
        undefined,
        true,
        false,
        true,
        true,
      )
      setStandbyDisks(primaryIndex, files.map(toStandbyDisk), 0)
      passSetRunMode(RUN_MODE.NEED_BOOT)
      setDetail(null)
      closeDialog()
      props.onLoadSuccess?.()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t("apple2Mirror.loadFailed"))
    } finally {
      setLoadingDisk(false)
      showGlobalProgressModal(false)
    }
  }

  const loadArchiveToBothDrives = async (title: Apple2MirrorTitle) => {
    setLoadingDisk(true)
    showGlobalProgressModal(true, t("disk.downloadingDisk"))
    try {
      const files = await archiveFilesFor(title)
      if (!files || files.length < 2) {
        setError(t("apple2Mirror.loadFailed"))
        return
      }
      const primaryIndex = resolvePrimaryDriveIndex(files[0].filename, files[0].buffer.byteLength)
      const partnerIndex = getDrivePairPartner(primaryIndex)
      handleSetDiskOrFileFromBuffer(
        primaryIndex,
        files[0].buffer,
        files[0].filename,
        null,
        null,
        undefined,
        true,
        false,
        true,
        true,
      )
      handleSetDiskOrFileFromBuffer(
        partnerIndex,
        files[1].buffer,
        files[1].filename,
        null,
        null,
        undefined,
        true,
        false,
        true,
        true,
      )
      setStandbyDisks(partnerIndex, files.slice(1).map(toStandbyDisk), 0)
      passSetRunMode(RUN_MODE.NEED_BOOT)
      setDetail(null)
      closeDialog()
      props.onLoadSuccess?.()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t("apple2Mirror.loadFailed"))
    } finally {
      setLoadingDisk(false)
      showGlobalProgressModal(false)
    }
  }

  const loadDisk = async (disk: Apple2MirrorDisk, title?: Apple2MirrorTitle) => {
    if (title?.archive) {
      await loadArchiveDisk(title, disk)
      return
    }
    setLoadingDisk(true)
    showGlobalProgressModal(true, t("disk.downloadingDisk"))
    try {
      // A multi-disk title loads as a swapper set: the clicked disk becomes the
      // active disk and the remaining disks wait in the multi-disk changer.
      const loadAsSwapper = title && title.disks.length > 1 && title.disks.length <= MAX_SWAPPER_DISKS
      const loaded = loadAsSwapper
        ? await handleSetDiskSwapperFromURLs(
          [disk.url, ...title.disks.filter(other => other.url !== disk.url).map(other => other.url)],
          undefined,
          props.driveIndex,
        )
        : await handleSetDiskFromURL(disk.url, undefined, props.driveIndex)
      if (!loaded) {
        setError(t("apple2Mirror.loadFailed"))
        return
      }
      setDetail(null)
      closeDialog()
      props.onLoadSuccess?.()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t("apple2Mirror.loadFailed"))
    } finally {
      setLoadingDisk(false)
      showGlobalProgressModal(false)
    }
  }

  // Mount disk 1 in D1 and the rest in D2 (active disk plus standby set), for
  // titles that expect two drives (Rastan and most GS games, What is the Apple
  // IIGS? launcher, ...).
  const loadDiskToBothDrives = async (title: Apple2MirrorTitle) => {
    if (title.disks.length < 2) return
    if (title.archive) {
      await loadArchiveToBothDrives(title)
      return
    }
    setLoadingDisk(true)
    showGlobalProgressModal(true, t("disk.downloadingDisk"))
    try {
      const hasThreeInchBay = machineHasThreeInchBay(handleGetMachineName())
      const first = title.disks[0]
      const requestedIndex = props.driveIndex
      const primaryIndex = requestedIndex >= 0 &&
        canDriveTakeImage(requestedIndex, first.name, first.size || 0, hasThreeInchBay)
        ? requestedIndex
        : getDefaultDiskDriveIndex(first.name, first.size || 0, hasThreeInchBay)
      const partnerIndex = getDrivePairPartner(primaryIndex)

      resetAllDiskDrives()
      const primaryLoaded = await handleSetDiskFromURL(
        first.url,
        undefined,
        primaryIndex,
        undefined,
        undefined,
        undefined,
        true, // preserveDriveIndex
        false,
        true, // noReset
        true, // noBoot (boot once both drives are ready)
      )
      if (!primaryLoaded) {
        setError(t("apple2Mirror.loadFailed"))
        return
      }

      const restUrls = title.disks.slice(1).map(disk => disk.url)
      const secondaryLoaded = restUrls.length > 1
        ? await handleSetDiskSwapperFromURLs(restUrls, undefined, partnerIndex, true, true, true)
        : await handleSetDiskFromURL(
          restUrls[0],
          undefined,
          partnerIndex,
          undefined,
          undefined,
          undefined,
          true,
          false,
          true,
          true,
        )
      if (!secondaryLoaded) {
        setError(t("apple2Mirror.loadFailed"))
        return
      }

      passSetRunMode(RUN_MODE.NEED_BOOT)
      setDetail(null)
      closeDialog()
      props.onLoadSuccess?.()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t("apple2Mirror.loadFailed"))
    } finally {
      setLoadingDisk(false)
      showGlobalProgressModal(false)
    }
  }

  const handleTitleClick = (title: Apple2MirrorTitle) => {
    if (title.disks.length === 1) void loadDisk(title.disks[0])
    else setDetail(title)
  }

  const sortButtonLabels: Record<Apple2MirrorSortMode, { label: string, tooltip: string }> = {
    titleAsc: { label: "A", tooltip: t("apple2Mirror.sortTitleAsc") },
    titleDesc: { label: "Z", tooltip: t("apple2Mirror.sortTitleDesc") },
    oldNew: { label: "O", tooltip: t("apple2Mirror.sortOldNew") },
    newOld: { label: "N", tooltip: t("apple2Mirror.sortNewOld") },
  }

  const selectSortMode = (mode: Apple2MirrorSortMode) => {
    setSortMode(mode)
    goToPage(1)
  }

  const openFeatured = async (feature: Apple2MirrorFeatured) => {
    setCollectionLoading(true)
    setCollectionError("")
    try {
      const collection = await loadApple2MirrorFeaturedTitles(feature, titles)
      setCollectionTitles(collection)
      setCollectionTitle(feature.title)
      setView("catalog")
      setCategory("all")
      setGroup("all")
      setQuery("")
      goToPage(1)
    } catch (err: unknown) {
      setCollectionError(err instanceof Error ? err.message : String(err))
    } finally {
      setCollectionLoading(false)
    }
  }

  const browseAll = () => {
    setView("catalog")
    setCollectionTitles(null)
    setCollectionTitle("")
    setCollectionError("")
    setCategory("all")
    setGroup("all")
    setQuery("")
    goToPage(1)
  }

  if (!props.open) return <></>

  const progressPercent = progress && progress.total > 0
    ? Math.min(100, Math.round((progress.loaded / progress.total) * 100))
    : undefined

  return (
    <div className="modal-overlay" onClick={closeDialog}>
      <div className="a2m-dialog" onClick={event => event.stopPropagation()}>
        <div className="a2m-header">
          <div className="a2m-header-left">
            {svgApple2MirrorLogo}
            <div>
              <div className="a2m-header-title">{t("disk.Apple2Mirror")}</div>
              <div className="a2m-header-sub">
                <a href={APPLE2MIRROR_BASE_URL} target="_blank" rel="noreferrer">{APPLE2MIRROR_BASE_URL}</a>
              </div>
            </div>
          </div>
          <button className="a2m-close" onClick={closeDialog} aria-label={t("messages.cancel")}>×</button>
        </div>

        <div className="a2m-toolbar">
          {view === "catalog" && (
            <div className="a2m-featured-crumb">
              <button
                className="a2m-featured-back"
                onClick={() => {
                  setView("featured")
                  setCollectionTitles(null)
                  setCollectionTitle("")
                  setCollectionError("")
                }}>
                &lsaquo; {t("apple2Mirror.featured")}
              </button>
              {collectionTitles && <span>{collectionTitle}</span>}
            </div>
          )}
          <div className="a2m-search-row">
            <input
              className="a2m-search-box"
              name="apple2mirrorSearch"
              type="text"
              autoFocus
              autoCorrect="off"
              autoComplete="off"
              spellCheck="false"
              placeholder={t("apple2Mirror.searchPlaceholder")}
              value={query}
              onChange={event => {
                setQuery(event.target.value)
                if (view === "featured") {
                  setView("catalog")
                  setCollectionTitles(null)
                  setCollectionTitle("")
                  setCollectionError("")
                }
                goToPage(1)
              }}
            />
            <span className="a2m-status">
              {catalog ? `${filtered.length} / ${baseTitles.length}` : ""}
            </span>
            <div className="a2m-sort-buttons">
              {APPLE2MIRROR_SORT_MODES.map(mode => {
                const { label, tooltip } = sortButtonLabels[mode]
                return (
                  <button
                    key={mode}
                    type="button"
                    className={`a2m-sort-btn ${sortMode === mode ? "a2m-sort-btn-selected" : ""}`}
                    title={tooltip}
                    aria-label={tooltip}
                    aria-pressed={sortMode === mode}
                    onClick={() => selectSortMode(mode)}>
                    {label}
                  </button>
                )
              })}
            </div>
          </div>
          {view === "catalog" && !collectionTitles && (
            <>
              <div className="a2m-categories">
                <div
                  className={`a2m-category ${category === "all" ? "a2m-category-selected" : ""}`}
                  onClick={() => selectCategory("all")}>
                  {t("apple2Mirror.all")}
                </div>
                {[...categories]
                  .sort((a, b) => categoryLabel(a.id).localeCompare(categoryLabel(b.id), language))
                  .map(item => (
                    <div
                      key={item.id}
                      className={`a2m-category ${category === item.id ? "a2m-category-selected" : ""}`}
                      onClick={() => selectCategory(item.id)}>
                      {categoryLabel(item.id)} ({item.count})
                    </div>
                  ))}
              </div>
              {category !== "all" && groups.length > 1 && (
                <div className="a2m-categories">
                  <div
                    className={`a2m-group ${group === "all" ? "a2m-group-selected" : ""}`}
                    onClick={() => selectGroup("all")}>
                    {t("apple2Mirror.all")}
                  </div>
                  {groups.slice(0, 18).map(item => (
                    <div
                      key={item.id}
                      className={`a2m-group ${group === item.id ? "a2m-group-selected" : ""}`}
                      onClick={() => selectGroup(item.id)}>
                      {groupLabel(item.id)} ({item.count})
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          {error && <div className="a2m-error-banner">{error}</div>}
        </div>

        <div className="a2m-body">
          {loading && (
            <div className="a2m-message">
              {t("apple2Mirror.loadingIndex")}
              {progressPercent !== undefined && ` ${progressPercent}%`}
              <div className="a2m-progress-track">
                <div className="a2m-progress-bar" style={{ width: `${progressPercent ?? 0}%` }} />
              </div>
            </div>
          )}
          {!loading && error && !catalog && (
            <div className="a2m-message">
              {t("apple2Mirror.indexFailed")}
              <div style={{ marginTop: "12px" }}>
                <button className="a2m-load-btn" onClick={() => startLoad(true)}>{t("apple2Mirror.retry")}</button>
              </div>
            </div>
          )}
          {!loading && catalog && view === "featured" && (
            <>
              <div className="a2m-featured-grid">
                {APPLE2MIRROR_FEATURED.map(feature => (
                  <div
                    className="a2m-featured-card"
                    key={feature.id}
                    onClick={() => { void openFeatured(feature) }}>
                    <div className="a2m-featured-image">
                      <img src={feature.imageUrl} alt="" loading="eager" />
                    </div>
                    <div className="a2m-featured-title">{feature.title}</div>
                    <div className="a2m-featured-subtitle">{feature.subtitle}</div>
                  </div>
                ))}
              </div>
              <div className="a2m-featured-actions">
                <button className="a2m-page-btn" onClick={browseAll}>
                  {t("apple2Mirror.browseAll")}
                </button>
              </div>
            </>
          )}
          {collectionLoading && (
            <div className="a2m-message">{t("apple2Mirror.loadingCollection")}</div>
          )}
          {!collectionLoading && collectionError && (
            <div className="a2m-message">{collectionError}</div>
          )}
          {!loading && !collectionLoading && catalog && view === "catalog" && !collectionError && pageTitles.length > 0 && (
            <div className="a2m-results">
              {pageTitles.map(title => (
                <Apple2MirrorResultCard
                  key={title.id}
                  title={title}
                  onClick={handleTitleClick}
                />
              ))}
            </div>
          )}
          {!loading && !collectionLoading && catalog && view === "catalog" && !collectionError && pageTitles.length === 0 && (
            <div className="a2m-message">{t("apple2Mirror.noResults")}</div>
          )}
        </div>

        {view === "catalog" && (
          <div className="a2m-footer">
            <div className="a2m-pagination">
              <button
                className="a2m-page-btn"
                title={t("demoZoo.firstPage")}
                aria-label={t("demoZoo.firstPage")}
                disabled={visiblePage <= 0}
                onClick={() => goToPage(1)}>
                &laquo;
              </button>
              <button
                className="a2m-page-btn"
                title={t("demoZoo.previous")}
                aria-label={t("demoZoo.previous")}
                disabled={visiblePage <= 0}
                onClick={() => goToPage(visiblePage)}>
                &lsaquo;
              </button>
              <input
                className="a2m-page-input"
                aria-label={t("demoZoo.pageInput")}
                value={pageInput}
                onChange={event => setPageInput(event.target.value)}
                onKeyDown={handlePageInputKeyDown}
                inputMode="numeric"
                size={3}
              />
              <span className="a2m-page-info">of {pageCount}</span>
              <button
                className="a2m-page-btn"
                title={t("demoZoo.next")}
                aria-label={t("demoZoo.next")}
                disabled={visiblePage >= pageCount - 1}
                onClick={() => goToPage(visiblePage + 2)}>
                &rsaquo;
              </button>
              <button
                className="a2m-page-btn"
                title={t("demoZoo.lastPage")}
                aria-label={t("demoZoo.lastPage")}
                disabled={visiblePage >= pageCount - 1}
                onClick={() => goToPage(pageCount)}>
                &raquo;
              </button>
            </div>
            <button className="a2m-page-btn" disabled={loading} onClick={() => startLoad(true)}>
              {t("apple2Mirror.refresh")}
            </button>
          </div>
        )}

        {detail && (
          <div className="a2m-detail-overlay" onClick={() => setDetail(null)}>
            <div className="a2m-detail" onClick={event => event.stopPropagation()}>
              <div className="a2m-detail-header">
                <div className="a2m-detail-shot">
                  {detail.screenshotUrl
                    ? <img src={detail.screenshotUrl} alt={detail.title} onError={event => { event.currentTarget.style.display = "none" }} />
                    : <span className="a2m-card-placeholder">A2M</span>}
                </div>
                <div>
                  <div className="a2m-detail-title">{detail.title}</div>
                  <div className="a2m-detail-meta">
                    {groupLabel(detail.group) || groupLabel(detail.category)}
                    {detail.totalSize > 0 ? ` · ${formatBytes(detail.totalSize)}` : ""}
                  </div>
                  <div className="a2m-detail-meta">{detail.path}</div>
                </div>
              </div>
              <div className="a2m-disk-list">
                {detail.disks.map(disk => (
                  <div className="a2m-disk-row" key={disk.path}>
                    <div className="a2m-disk-info">
                      <div className="a2m-disk-name" title={disk.name}>{disk.name}</div>
                      <div className="a2m-disk-size">{formatBytes(disk.size)}</div>
                    </div>
                    <button className="a2m-load-btn" disabled={loadingDisk} onClick={() => void loadDisk(disk)}>
                      {t("apple2Mirror.load")}
                    </button>
                  </div>
                ))}
              </div>
              <div className="a2m-detail-actions">
                {detail.disks.length > 1 && detail.disks.length <= MAX_SWAPPER_DISKS && (
                  <button
                    className="a2m-load-btn"
                    disabled={loadingDisk}
                    onClick={() => void loadDiskToBothDrives(detail)}>
                    {t("apple2Mirror.loadMultiDrive")}
                  </button>
                )}
                {detail.disks.length > 1 && detail.disks.length <= MAX_SWAPPER_DISKS && (
                  <button
                    className="a2m-load-btn"
                    disabled={loadingDisk}
                    onClick={() => void (detail.archive ? loadArchiveSet(detail) : loadDisk(detail.disks[0], detail))}>
                    {t("apple2Mirror.loadDiskSet", { count: String(detail.disks.length) })}
                  </button>
                )}
                <button className="a2m-detail-close" onClick={() => setDetail(null)}>{t("messages.cancel")}</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default Apple2MirrorDialog


