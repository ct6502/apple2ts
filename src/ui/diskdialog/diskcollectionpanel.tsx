import { ChangeEvent, type ReactElement, useEffect, useRef, useState } from "react"
import "./diskcollectionpanel.css"
import Flyout from "../flyout"
import { faCommentDots, faCheckCircle, faClock, faCloud, faDownload, faFloppyDisk, faHardDrive, faLayerGroup, faStar } from "@fortawesome/free-solid-svg-icons"
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome"
import { svgDemoZooLogo } from "../img/icon_demozoo"
import PopupMenu from "../controls/popupmenu"
import { DISK_DRIVE_LABELS } from "../devices/disk/diskdrive"
import { newReleases } from "../devices/disk/newreleases"
import { isApple2gtsCollectionDisk } from "../devices/disk/apple2gtscollection"
import { DiskBookmarks } from "../devices/disk/diskbookmarks"
import {
  DiskCollectionSortMode,
  setPreferenceDiskCollectionSort,
  setPreferenceNewReleasesChecked,
} from "../localstorage"
import { isMinimalTheme } from "../ui_settings"
import { faCircle, faStar as faStarOutline } from "@fortawesome/free-regular-svg-icons"
import { getDiskImageUrlFromIdentifier } from "../devices/disk/internetarchive_utils"
import { showGlobalProgressModal } from "../ui_utilities"
import { useTranslation } from "../../i18n/useTranslation"
import {
  cloudProviderDisplayName,
  cloudProviderHasAuthToken,
  signInToCloudProvider,
} from "../devices/disk/cloudauth"
import { sortDisks, diskCollectionSortOptions, getDiskCollectionSortMode, DISK_COLLECTION_ITEM_TYPE, TAB_INDEX, getDiskCollection, getExportFilename, isDiskExportable, getExportBadgeInfo, getMultiDiskConfigFromItem, hasMultipleDisks, getPrimaryDiskUrl, loadDisk, loadDiskIntoDrive, createHdv, diskItemKey, formatBytes } from "./diskpanel_utils"
import { DiskItemTitle } from "./diskitemtitle"
import { DiskPanelVtoc } from "./diskpanel_vtoc"
import { isHardDriveImage } from "../../common/utility"
import { floppy35, Floppy35Icon } from "../img/icon_floppy35"
import { isGSMachine } from "../../common/machine_profile"
import { handleGetMachineName } from "../main2worker"
import { faInternetArchive } from "@fortawesome/free-brands-svg-icons"

const maxHdvBytes = 33554432

const minDate = new Date(0)
const dateFormatter = new Intl.DateTimeFormat("en-US", {
  year: "2-digit",
  month: "numeric",
  day: "numeric"
})

const tabIcon = (icon: typeof faFloppyDisk | ReactElement) =>
  "iconName" in icon
    ? <FontAwesomeIcon icon={icon} size="lg" />
    : icon

type DiskCollectionPanelProps = DisplayProps & {
  onDismissDialog?: () => void
}

const DiskCollectionPanel = (props: DiskCollectionPanelProps) => {
  const { t } = useTranslation()
  const [isFlyoutOpen, setIsFlyoutOpen] = useState(false)
  const [diskBookmarks, setDiskBookmarks] = useState<DiskBookmarks>(() => new DiskBookmarks())
  const [diskCollection, setDiskCollection] = useState<DiskCollectionItem[]>(() => getDiskCollection(new DiskBookmarks(), newReleases))
  const [drivePopupLocation, setDrivePopupLocation] = useState<[number, number]>()
  const [selectPopupLocation, setSelectPopupLocation] = useState<[number, number]>()
  const [popupItem, setPopupItem] = useState<DiskCollectionItem>()
  // On a IIgs the curated GTS collection is the first tab, so it also opens as
  // the selected tab; classic machines keep the Apple2TS collection first.
  const [activeTab, setActiveTab] = useState<TAB_INDEX>(() =>
    isGSMachine(handleGetMachineName())
      ? TAB_INDEX.APPLE2GTS_COLLECTION
      : TAB_INDEX.BUILT_IN)
  const [sortModeByTab, setSortModeByTab] = useState<Record<number, DiskCollectionSortMode>>(() => ({
    [TAB_INDEX.BUILT_IN]: getDiskCollectionSortMode(TAB_INDEX.BUILT_IN),
    [TAB_INDEX.APPLE2GTS_COLLECTION]: getDiskCollectionSortMode(TAB_INDEX.APPLE2GTS_COLLECTION),
    [TAB_INDEX.NEW_RELEASES]: getDiskCollectionSortMode(TAB_INDEX.NEW_RELEASES),
    [TAB_INDEX.FAVORITES]: getDiskCollectionSortMode(TAB_INDEX.FAVORITES),
    [TAB_INDEX.EXPORT]: getDiskCollectionSortMode(TAB_INDEX.EXPORT),
  }))
  const [hasNewRelease, setHasNewRelease] = useState<boolean>(false)
  const [selectedDisks, setSelectedDisks] = useState<DiskCollectionItem[]>([])
  const [exportQueue, setExportQueue] = useState<DiskCollectionItem[]>([])
  const [downloadedDisks, setDownloadedDisks] = useState<DownloadedExportDisk[]>([])
  // Bumped after a cloud sign-in completes so the render re-reads each provider's
  // in-memory auth-token state (which lives outside React) to hide the auth
  // notification bar, re-enable the Export button, and trigger VTOC checks for
  // cloud disks that were previously skipped due to missing auth.
  const [authRefresh, setAuthRefresh] = useState<number>(0)
  const [pendingBookmarkRemovals, setPendingBookmarkRemovals] = useState<Set<string>>(new Set())
  const pendingBookmarkRemovalsRef = useRef<Set<string>>(new Set())
  const suppressClickUntilRef = useRef(0)
  const popupOpenRef = useRef(false)
  const primaryPressRef = useRef(false)
  const [forceVtocCheck, setForceVtocCheck] = useState<((disk: DiskCollectionItem) => void) | null>(null)
  const [activeVtocCheckKey, setActiveVtocCheckKey] = useState<string | null>(null)

  useEffect(() => {
    pendingBookmarkRemovalsRef.current = pendingBookmarkRemovals
  }, [pendingBookmarkRemovals])



  if (isMinimalTheme()) {
    import("./diskcollectionpanel.minimal.css")
  }

  const tabs: Record<TAB_INDEX, { icon: typeof faFloppyDisk | ReactElement, label: string, disks: DiskCollectionItem[], isHighlighted: boolean }> = {
    [TAB_INDEX.BUILT_IN]: {
      icon: faFloppyDisk,
      label: t("collection.showApple2TSCollection"),
      disks: sortDisks(
        diskCollection.filter(x => x.type == DISK_COLLECTION_ITEM_TYPE.A2TS_ARCHIVE),
        sortModeByTab[TAB_INDEX.BUILT_IN]
      ),
      isHighlighted: false
    },
    [TAB_INDEX.APPLE2GTS_COLLECTION]: {
      // The collection holds 3.5" IIgs disks, so both the tab and the card
      // badge show a 3.5" microfloppy.
      icon: floppy35,
      label: t("collection.showApple2GTSCollection"),
      disks: sortDisks(
        diskCollection.filter(x => isApple2gtsCollectionDisk(x)),
        sortModeByTab[TAB_INDEX.APPLE2GTS_COLLECTION]
      ),
      isHighlighted: false
    },
    [TAB_INDEX.NEW_RELEASES]: {
      icon: faClock,
      label: t("collection.showNewReleases"),
      disks: sortDisks(
        diskCollection.filter(x => x.type == DISK_COLLECTION_ITEM_TYPE.NEW_RELEASE),
        sortModeByTab[TAB_INDEX.NEW_RELEASES]
      ),
      isHighlighted: hasNewRelease
    },
    [TAB_INDEX.FAVORITES]: {
      icon: faStar,
      label: t("collection.showFavorites"),
      disks: sortDisks(
        diskCollection.filter(x => x.type == DISK_COLLECTION_ITEM_TYPE.INTERNET_ARCHIVE || x.type == DISK_COLLECTION_ITEM_TYPE.CLOUD_DRIVE || x.type == DISK_COLLECTION_ITEM_TYPE.DEMOZOO),
        sortModeByTab[TAB_INDEX.FAVORITES]
      ),
      isHighlighted: false
    },
    [TAB_INDEX.EXPORT]: {
      icon: faDownload,
      label: t("collection.exportDisksToHdv") || "Export disks to HDV",
      // Show all potentially exportable disks, including those whose VTOC is
      // still pending (undefined). Disks whose VTOC is "other"/"dosup", too
      // large, or explicitly disabled are excluded by isDiskExportable.
      disks: sortDisks(
        diskCollection.filter(x => isDiskExportable(x)),
        sortModeByTab[TAB_INDEX.EXPORT]
      ),
      isHighlighted: false
    }
  }

  // Display order of the tabs. TAB_INDEX values double as the persisted sort
  // preference keys, so the new tab takes a fresh index instead of renumbering
  // the existing ones. The Apple2GTS tab only makes sense on the IIgs.
  const showApple2gtsTab = isGSMachine(handleGetMachineName())
  const tabOrder: TAB_INDEX[] = [
    ...(showApple2gtsTab ? [TAB_INDEX.APPLE2GTS_COLLECTION] : []),
    TAB_INDEX.BUILT_IN,
    TAB_INDEX.NEW_RELEASES,
    TAB_INDEX.FAVORITES,
    TAB_INDEX.EXPORT,
  ]

  // If the machine changed to a classic model while the dialog was open, the
  // Apple2GTS tab disappears; fall back instead of showing a stale GTS list.
  const visibleActiveTab = tabOrder.includes(activeTab) ? activeTab : TAB_INDEX.BUILT_IN

  const handleSortModeChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const mode = event.target.value as DiskCollectionSortMode
    setSortModeByTab((prev) => ({
      ...prev,
      [activeTab]: mode,
    }))
    setPreferenceDiskCollectionSort(activeTab, mode)
  }

  const handleHelpClick = (diskCollectionItem: DiskCollectionItem) => (event: React.MouseEvent<HTMLElement>) => {
    event.stopPropagation()
    window.open(diskCollectionItem.detailsUrl, "_blank")
    return false
  }

  const showItemContextMenu = (diskCollectionItem: DiskCollectionItem, event: React.MouseEvent<HTMLElement>) => {
    popupOpenRef.current = true
    setPopupItem(diskCollectionItem)
    if (activeTab == TAB_INDEX.EXPORT) {
      setSelectPopupLocation([event.clientX, event.clientY])
    } else {
      setDrivePopupLocation([event.clientX, event.clientY])
    }
    event.stopPropagation()
    event.preventDefault()
  }

  const showBookmarkContextMenu = (diskCollectionItem: DiskCollectionItem, event: React.MouseEvent<HTMLElement>) => {
    popupOpenRef.current = true
    setPopupItem(diskCollectionItem)
    setSelectPopupLocation([event.clientX, event.clientY])
    event.stopPropagation()
    event.preventDefault()
  }

  const handleItemRightClick = (diskCollectionItem: DiskCollectionItem) => (event: React.MouseEvent<HTMLElement>) => {
    // Some browsers fire a trailing click after context-menu gestures.
    primaryPressRef.current = false
    suppressClickUntilRef.current = Date.now() + 800
    showItemContextMenu(diskCollectionItem, event)
    return false
  }

  const handleBookmarkRightClick = (diskCollectionItem: DiskCollectionItem) => (event: React.MouseEvent<HTMLElement>) => {
    primaryPressRef.current = false
    suppressClickUntilRef.current = Date.now() + 800
    showBookmarkContextMenu(diskCollectionItem, event)
    return false
  }

  const beginPrimaryPress = (event: React.MouseEvent<HTMLElement>) => {
    primaryPressRef.current = event.button === 0 && !event.ctrlKey
    if (!primaryPressRef.current) {
      suppressClickUntilRef.current = Date.now() + 800
    }
  }

  const handleBookmarkMouseUp = (diskCollectionItem: DiskCollectionItem) => (event: React.MouseEvent<HTMLElement>) => {
    if (!primaryPressRef.current) {
      event.stopPropagation()
      return
    }
    primaryPressRef.current = false
    if (popupOpenRef.current) {
      event.stopPropagation()
      return
    }
    if (Date.now() < suppressClickUntilRef.current) {
      event.stopPropagation()
      return
    }
    if ((event.nativeEvent as MouseEvent).button !== 0 || event.ctrlKey) {
      event.stopPropagation()
      return
    }

    const bookmarkId = diskCollectionItem.bookmarkId
    if (bookmarkId) {
      setPendingBookmarkRemovals((prev) => {
        const next = new Set(prev)
        if (next.has(bookmarkId)) {
          next.delete(bookmarkId)
        } else {
          next.add(bookmarkId)
        }
        return next
      })
    }

    event.stopPropagation()
  }

  const prepareSelectedItem = async (diskCollectionItem: DiskCollectionItem): Promise<DiskCollectionItem | null> => {
    // Selecting a cloud disk must not trigger any auth or VTOC check. Its VTOC
    // type was already determined (from the in-memory bytes) when it was
    // bookmarked, and any sign-in is deferred to the notification bar's "Sign in"
    // button (or the actual export). This keeps selection side-effect free and
    // avoids background auth popups the browser would block.
    if (diskCollectionItem.cloudData && (!diskCollectionItem.cloudData.fileSize || diskCollectionItem.cloudData.fileSize <= 0)) {
      let fileSize = 0

      if (diskCollectionItem.type == DISK_COLLECTION_ITEM_TYPE.INTERNET_ARCHIVE) {
        // Try to resolve the download URL and file size, but don't block
        // selection if resolution fails (CORS from localhost). The export
        // pipeline will resolve the URL again at download time.
        try {
          const [downloadUrl, newFileSize] = await getDiskImageUrlFromIdentifier(diskCollectionItem.cloudData.itemId)
          if (downloadUrl) {
            diskCollectionItem.cloudData.downloadUrl = downloadUrl.toString()
            fileSize = newFileSize
          }
        } catch {
          // Resolution failed; proceed with selection anyway.
        }
      } else if (diskCollectionItem.type == DISK_COLLECTION_ITEM_TYPE.DEMOZOO) {
        // DemoZoo favorites store the production page as their URL, so their
        // actual disk size is only known after the API/external-link resolver
        // downloads and parses the disk image.
        await new Promise<void>((resolve) => {
          loadDisk(-1, diskCollectionItem, props.updateDisplay, (buffer) => {
            fileSize = buffer ? buffer.byteLength : 0
            resolve()
          })
        })
      }
      diskCollectionItem.cloudData.fileSize = fileSize

      if (diskCollectionItem.bookmarkId) {
        const bookmark = diskBookmarks.get(diskCollectionItem.bookmarkId)
        if (bookmark && bookmark.cloudData) {
          bookmark.cloudData.downloadUrl = diskCollectionItem.cloudData.downloadUrl
          bookmark.cloudData.fileSize = fileSize
          diskBookmarks.set(bookmark)
        }
      }
    }

    return diskCollectionItem
  }

  const toggleSelectedItem = async (diskCollectionItem: DiskCollectionItem, selectItem: boolean = false) => {
    if (!isDiskExportable(diskCollectionItem)) {
      return
    }

    if (!selectItem && selectedDisks.includes(diskCollectionItem)) {
      setSelectedDisks(selectedDisks.filter(x => x !== diskCollectionItem))
      return
    }

    const preparedItem = await prepareSelectedItem(diskCollectionItem)
    if (!preparedItem) {
      return
    }
    setSelectedDisks((prevSelectedDisks) => {
      if (prevSelectedDisks.includes(diskCollectionItem)) {
        return prevSelectedDisks
      }
      return [...prevSelectedDisks, diskCollectionItem]
    })
  }

  const handleSelectedMouseUp = (diskCollectionItem: DiskCollectionItem) => async (event: React.MouseEvent<HTMLElement>) => {
    if (!primaryPressRef.current) {
      event.stopPropagation()
      return
    }
    primaryPressRef.current = false
    if (popupOpenRef.current) {
      event.stopPropagation()
      return
    }
    if (Date.now() < suppressClickUntilRef.current) {
      event.stopPropagation()
      return
    }
    if ((event.nativeEvent as MouseEvent).button !== 0 || event.ctrlKey) return
    toggleSelectedItem(diskCollectionItem)
    event.stopPropagation()
  }

  const handleTabClick = (tabIndex: TAB_INDEX) => (event: React.MouseEvent<HTMLElement>) => {
    setHasNewRelease(false)
    setPreferenceNewReleasesChecked(Date.now())

    const element = event.target as HTMLElement
    element.classList.remove("dcp-tab-highlighted")
    setActiveTab(tabIndex)

    event.stopPropagation()
  }

  const handleExportClick = () => {
    const newExportQueue = tabs[TAB_INDEX.EXPORT].disks.filter((diskCollectionItem) => {
      return selectedDisks.includes(diskCollectionItem) && isDiskExportable(diskCollectionItem)
    })

    // Leave the panel open on the export tab so it stays visible behind the
    // export progress modal; it is closed once the export completes (createHdv's
    // finally block) or is aborted on error (processExportQueue).
    setDownloadedDisks([])
    setExportQueue(newExportQueue)
  }

  const processExportQueue = (buffer?: ArrayBuffer | null) => {
    if (buffer === null) {
      showGlobalProgressModal(false)
      setExportQueue([])
      setDownloadedDisks([])
      setSelectedDisks([])
      setActiveTab(0)
      // Dismiss the disk collection dialog/flyout so the error isn't left
      // hanging over a half-finished export.
      dismissDiskCollection()
      alert(t("collection.hdvDownloadFailed"))
    } else if (buffer !== undefined) {
      const currentItem = exportQueue[0]
      if (!currentItem) {
        return
      }
      const diskBuffer = new Uint8Array(buffer)
      const filename = getExportFilename(currentItem, diskBuffer)
      setDownloadedDisks((prevDownloadedDisks) => ([
        ...prevDownloadedDisks,
        { item: currentItem, buffer: diskBuffer, filename }
      ]))
      setExportQueue((prevExportQueue) => prevExportQueue.slice(1))
    } else if (exportQueue.length > 0) {
      showGlobalProgressModal(true, t("collection.fetchingDisk", {
        current: String(selectedDisks.length - exportQueue.length + 1),
        total: String(selectedDisks.length),
      }))
      loadDisk(-1, exportQueue[0], props.updateDisplay, processExportQueue)
    }
  }

  const estimateHdvSize = () => {
    let estimatedSize = 0

    selectedDisks.forEach((selectedDisk) => {
      if (selectedDisk.cloudData) {
        if (selectedDisk.cloudData.fileSize > 0) {
          estimatedSize += selectedDisk.cloudData.fileSize
        } else {
          // Internet Archive disks whose metadata couldn't be resolved (CORS)
          // have fileSize 0. Use a conservative estimate (140K for a typical
          // floppy) so the export button isn't disabled.
          estimatedSize += 143360
        }
      } else if (selectedDisk.fileSize >= 0) {
        estimatedSize += selectedDisk.fileSize
      }
    })

    return estimatedSize
  }

  // Cloud providers that need a sign-in (no access token cached in memory).
  // On the Export tab, only show auth bars when cloud disks from a provider are
  // pending VTOC check (vtocType undefined) or selected for export — not for
  // cloud disks that already resolved and weren't selected. On other tabs, show
  // auth bars for any visible cloud disk. Reading the token state here never
  // triggers an auth popup.
  const currentTabCloudDisks = tabs[visibleActiveTab].disks
    .filter((d) => d.type === DISK_COLLECTION_ITEM_TYPE.CLOUD_DRIVE && d.cloudData?.providerName)
  const relevantCloudProviderNames = Array.from(new Set(
    activeTab === TAB_INDEX.EXPORT
      ? [
        ...currentTabCloudDisks
          .filter((d) => d.vtocType === undefined)
          .map((d) => d.cloudData!.providerName as string),
        ...selectedDisks
          .filter((d) => d.type === DISK_COLLECTION_ITEM_TYPE.CLOUD_DRIVE && d.cloudData?.providerName)
          .map((d) => d.cloudData!.providerName as string),
      ]
      : currentTabCloudDisks.map((d) => d.cloudData!.providerName as string)
  ))
  const cloudProvidersNeedingAuth = relevantCloudProviderNames.filter(
    (providerName) => !cloudProviderHasAuthToken(providerName)
  )

  const handleCloudSignIn = async (providerName: string) => {
    // Runs from an explicit "Sign in" click, so the provider popup is allowed.
    const authReady = await signInToCloudProvider(providerName)
    if (authReady) {
      // The token is now cached in memory; re-render so the bar hides and Export enables.
      setAuthRefresh((n) => n + 1)
    }
  }

  const isExportButtonDisabled = () => {
    const hdvSize = estimateHdvSize()

    // Block export while any selected cloud disk's provider is not signed in;
    // fetching that disk during export would fail (or trigger a blocked popup).
    const selectedNeedAuth = selectedDisks.some(
      (d) => d.type === DISK_COLLECTION_ITEM_TYPE.CLOUD_DRIVE &&
        d.cloudData?.providerName &&
        !cloudProviderHasAuthToken(d.cloudData.providerName)
    )
    if (selectedNeedAuth) {
      return true
    }

    // Not sure how this happens given the blocking VTOC check logic,
    // but if any selected disk's VTOC is still pending (undefined), block export until it resolves.
    // This avoids exporting a disk that may be too large or otherwise not exportable.
    const selectedPendingVtocCheck = selectedDisks.some((d) => d.vtocType === undefined)
    if (selectedPendingVtocCheck) {
      return true
    }

    return hdvSize <= 0 || hdvSize > maxHdvBytes
  }

  const commitPendingBookmarkRemovals = (pending: Set<string>, refreshBookmarks: boolean = true) => {
    if (pending.size > 0) {
      const bookmarks = new DiskBookmarks()
      pending.forEach((bookmarkId) => {
        bookmarks.remove(bookmarkId)
      })
    }

    if (refreshBookmarks) {
      const newBookmarks = new DiskBookmarks()
      setPendingBookmarkRemovals(new Set())
      setDiskBookmarks(newBookmarks)
      setDiskCollection(getDiskCollection(newBookmarks, newReleases))
    }
  }

  const dismissDiskCollection = (notifyParent: boolean = true) => {
    commitPendingBookmarkRemovals(pendingBookmarkRemovals)
    setIsFlyoutOpen(false)
    if (notifyParent) {
      props.onDismissDialog?.()
    }
  }

  useEffect(() => {
    return () => {
      commitPendingBookmarkRemovals(pendingBookmarkRemovalsRef.current, false)
    }
  }, [])

  useEffect(() => {
    showGlobalProgressModal(false)
    if (exportQueue.length > 0) {
      processExportQueue()
    } else if (downloadedDisks.length > 0) {
      const orderedDownloadedDisks = tabs[TAB_INDEX.EXPORT].disks
        .filter((diskCollectionItem) => selectedDisks.includes(diskCollectionItem))
        .map((diskCollectionItem) => downloadedDisks.find((downloadedDisk) => downloadedDisk.item === diskCollectionItem))
        .filter((downloadedDisk): downloadedDisk is DownloadedExportDisk => downloadedDisk !== undefined)
      createHdv(orderedDownloadedDisks).then(() => {
        setDownloadedDisks([])
        setSelectedDisks([])
        setActiveTab(0)
        dismissDiskCollection()
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exportQueue])

  const getMenuItemsForDiskContextMenu = () => {
    const filename = (popupItem ? getPrimaryDiskUrl(popupItem) : "") || "foobar"
    const filesize = popupItem?.fileSize || 0
    const multiDiskItems: PopupMenuItem[] = []
    if (popupItem) {
      const config = getMultiDiskConfigFromItem(popupItem)
      if (hasMultipleDisks(config)) {
        multiDiskItems.push({
          label: "Load All Disks",
          icon: faLayerGroup,
          isSelected: () => false,
          onClick: () => {
            setDrivePopupLocation(undefined)
            loadDisk(-1, popupItem, props.updateDisplay)
            dismissDiskCollection()
          }
        })
      }
    }
    const hardDriveMenuItems = [0, 1].map((i) => (
      {
        label: `${t("collection.loadDiskIntoDrive")} ${DISK_DRIVE_LABELS[i]}`,
        icon: faHardDrive,
        isSelected: () => { return false },
        onClick: () => {
          setDrivePopupLocation(undefined)
          loadDiskIntoDrive(i, popupItem, props.updateDisplay)
          dismissDiskCollection()
        }
      }
      ))
    const floppyDriveMenuItems = [2, 3].map((i) => (
      {
        label: `${t("collection.loadDiskIntoDrive")} ${DISK_DRIVE_LABELS[i]}`,
        icon: faFloppyDisk,
        isSelected: () => { return false },
        onClick: () => {
          setDrivePopupLocation(undefined)
          loadDiskIntoDrive(i, popupItem, props.updateDisplay)
          dismissDiskCollection()
        }
      }
      ))
    const isHD = isHardDriveImage(filename, filesize)
    if (isHD) {
      return [[
        ...multiDiskItems,
        ...hardDriveMenuItems
      ]]
    }
    return [[
      ...multiDiskItems,
      ...floppyDriveMenuItems
    ]]
  }

  const isSmallDevice = window.innerWidth <= 768 || window.innerHeight <= 600

  return (
    <Flyout
      icon={faFloppyDisk}
      buttonId="tour-disk-images"
      title={t("collection.diskCollection")}
      isOpen={() => { return isFlyoutOpen }}
      onClick={() => {
        if (isFlyoutOpen) {
          dismissDiskCollection(false)
        } else {
          const newBookmarks = new DiskBookmarks()
          setPendingBookmarkRemovals(new Set())
          setDiskBookmarks(newBookmarks)
          setDiskCollection(getDiskCollection(newBookmarks, newReleases))
          setIsFlyoutOpen(true)
        }
      }}
      width={`max( ${isMinimalTheme() ? "95%" : "75vw"}, 348px )`}
      highlight={hasNewRelease}
      shift={true}
      position="top-right">
      <div onContextMenuCapture={(e) => e.preventDefault()}>
        <div className="flex-row dcp-tab-row"
          onClick={(e) => { if (e.target === e.currentTarget) e.stopPropagation() }}>
          {tabOrder.map((tabIndex) => {
            const tab = tabs[tabIndex]
            return (
              <div
                key={`tab-${tabIndex}`}
                className={`dcp-tab ${tabIndex == activeTab ? " dcp-tab-active" : ""} ${tab.isHighlighted ? " dcp-tab-highlighted" : ""}`}
                title={tab.label}
                onClick={handleTabClick(tabIndex)}>
                {tabIcon(tab.icon)}
              </div>
            )
          })}
        </div>
        {cloudProvidersNeedingAuth.length > 0 && cloudProvidersNeedingAuth.map((providerName) => (
          <div
            key={`dcp-auth-bar-${providerName}`}
            className="dcp-auth-bar"
            onClick={(e) => e.stopPropagation()}>
            <span className="dcp-auth-bar-text">{`${cloudProviderDisplayName(providerName)} ${t("collection.cloudAuthRequired") || "auth required"}`}</span>
            <button
              className="dcp-auth-bar-button"
              onClick={(e) => {
                e.stopPropagation()
                handleCloudSignIn(providerName)
              }}>{t("collection.signIn") || "Sign in"}</button>
          </div>
        ))}
        <div className={`disk-collection-panel ${isSmallDevice ? "disk-collection-panel-small" : ""}`}
          style={{ minHeight: isSmallDevice ? "150px" : "300px" }}
          onClick={(e) => { if (e.target === e.currentTarget) e.stopPropagation() }}>
          {tabs[visibleActiveTab].disks.map((diskCollectionItem, index) => {
            const isExportTab = activeTab == TAB_INDEX.EXPORT
            const isDisabledForExport = isExportTab && !isDiskExportable(diskCollectionItem)
            const isBookmarkPendingRemoval = !!diskCollectionItem.bookmarkId && pendingBookmarkRemovals.has(diskCollectionItem.bookmarkId)

            return (
              <div
                key={`dcp-${tabs[visibleActiveTab].label}-${index}`}
                className={`dcp-item${isDisabledForExport ? " dcp-item-disabled" : ""}`}
                onContextMenu={handleItemRightClick(diskCollectionItem)}
                onClickCapture={(e) => {
                  if (Date.now() < suppressClickUntilRef.current) {
                    e.preventDefault()
                    e.stopPropagation()
                  }
                }}
                onAuxClickCapture={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                }}
                onMouseDown={(e) => {
                  beginPrimaryPress(e)
                }}
                onMouseUp={(e) => {
                  if (!primaryPressRef.current) {
                    e.stopPropagation()
                    return
                  }
                  primaryPressRef.current = false
                  if (popupOpenRef.current) {
                    e.stopPropagation()
                    return
                  }
                  if (Date.now() < suppressClickUntilRef.current) {
                    e.preventDefault()
                    e.stopPropagation()
                    return
                  }
                  if (e.button !== 0 || e.ctrlKey) {
                    return
                  }
                  if (activeTab == TAB_INDEX.EXPORT && !isDisabledForExport) {
                    toggleSelectedItem(diskCollectionItem)
                    e.stopPropagation()
                  }
                }}>
                <div className="dcp-item-title-box">
                  <DiskItemTitle
                    text={diskCollectionItem.title}
                    className={`dcp-item-title ${diskCollectionItem.detailsUrl ? "dcp-item-title-link" : ""}`}
                    title={diskCollectionItem.detailsUrl ? `${t("collection.clickToShowDetails")} "${diskCollectionItem.title}"` : diskCollectionItem.title}
                    onMouseDown={(e) => {
                      beginPrimaryPress(e as unknown as React.MouseEvent<HTMLElement>)
                    }}
                    onMouseUp={(e) => {
                      if (!primaryPressRef.current) {
                        e.stopPropagation()
                        return
                      }
                      primaryPressRef.current = false
                      if (popupOpenRef.current) {
                        e.stopPropagation()
                        return
                      }
                      if (Date.now() < suppressClickUntilRef.current) {
                        e.preventDefault()
                        e.stopPropagation()
                        return
                      }
                      if (e.button !== 0 || e.ctrlKey) return
                      if (activeTab != TAB_INDEX.EXPORT && diskCollectionItem.detailsUrl) {
                        handleHelpClick(diskCollectionItem)(e as unknown as React.MouseEvent<HTMLElement>)
                      }
                    }} />
                </div>
                {(diskCollectionItem.lastUpdated > minDate && !isSmallDevice) && <div className="dcp-item-updated">{dateFormatter.format(diskCollectionItem.lastUpdated)}</div>}
                <div
                  className="dcp-item-image-box"
                  title={activeTab == TAB_INDEX.EXPORT
                    ? (selectedDisks.includes(diskCollectionItem)
                      ? t("collection.clickToRemoveFromSelected") || "Click to remove from selected disks"
                      : t("collection.clickToAddToSelected") || "Click to add to selected disks")
                    : `${t("collection.clickToLoadDisk")} "${diskCollectionItem.title}"`}
                  onMouseDown={(event) => {
                    beginPrimaryPress(event as unknown as React.MouseEvent<HTMLElement>)
                  }}
                  onMouseUp={(event) => {
                    if (!primaryPressRef.current) {
                      event.stopPropagation()
                      return
                    }
                    primaryPressRef.current = false
                    if (popupOpenRef.current) {
                      event.stopPropagation()
                      return
                    }
                    if (Date.now() < suppressClickUntilRef.current) {
                      event.preventDefault()
                      event.stopPropagation()
                      return
                    }
                    if (event.button !== 0 || event.ctrlKey) return
                    if (activeTab == TAB_INDEX.EXPORT) {
                      if (!isDisabledForExport) {
                        toggleSelectedItem(diskCollectionItem)
                        event.stopPropagation()
                      }
                    } else {
                      loadDisk(-1, diskCollectionItem, props.updateDisplay)
                      dismissDiskCollection()
                    }
                  }}
                  onContextMenu={(event) => {
                    handleItemRightClick(diskCollectionItem)(event as unknown as React.MouseEvent<HTMLElement>)
                  }}
                  onAuxClick={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                  }}
                >
                  <img className="dcp-item-image" src={diskCollectionItem.imageUrl} />
                  <div className={`dcp-item-icon-top-right ${isSmallDevice ? "dcp-item-smallicon" : ""}`}>
                    {activeTab == 2 && diskCollectionItem.bookmarkId &&
                      <div
                        className="dcp-item-bookmark"
                        title={isBookmarkPendingRemoval
                          ? t("collection.clickToKeepInCollection") || "Click to keep in disk collection"
                          : t("collection.clickToRemoveFromCollection") || "Click to mark for removal from disk collection"}
                        onMouseDown={(event) => {
                          beginPrimaryPress(event as unknown as React.MouseEvent<HTMLElement>)
                        }}
                        onMouseUp={handleBookmarkMouseUp(diskCollectionItem)}
                        onContextMenu={(event) => {
                          handleBookmarkRightClick(diskCollectionItem)(event as unknown as React.MouseEvent<HTMLElement>)
                        }}
                        onAuxClick={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                        }}>
                        <FontAwesomeIcon icon={isBookmarkPendingRemoval ? faStarOutline : faStar} size="lg" className="dcp-item-bookmark-icon" />
                      </div>}
                    {activeTab == TAB_INDEX.EXPORT && isDiskExportable(diskCollectionItem) &&
                      <div
                        className="dcp-item-select"
                        title={selectedDisks.includes(diskCollectionItem) ? t("collection.clickToRemoveFromSelected") || "Click to remove from selected disks" : t("collection.clickToAddToSelected") || "Click to add to selected disks"}
                        onMouseDown={(event) => {
                          beginPrimaryPress(event as unknown as React.MouseEvent<HTMLElement>)
                        }}
                        onMouseUp={isDisabledForExport ? undefined : handleSelectedMouseUp(diskCollectionItem)}
                        onContextMenu={(event) => {
                          handleItemRightClick(diskCollectionItem)(event as unknown as React.MouseEvent<HTMLElement>)
                        }}
                        onAuxClick={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                        }}>
                        <FontAwesomeIcon icon={selectedDisks.includes(diskCollectionItem) ? faCheckCircle : faCircle} size="lg" className="dcp-item-select-icon" />
                        {selectedDisks.includes(diskCollectionItem) && <div className="dcp-item-select-icon-bg">&nbsp;</div>}
                      </div>}
                  </div>
                  <div className="dcp-item-icon-row">
                    <div className="dcp-item-icon-left-group">
                      {diskCollectionItem.type == DISK_COLLECTION_ITEM_TYPE.NEW_RELEASE &&
                        <div className={`dcp-item-icon ${isSmallDevice ? "dcp-item-smallicon" : ""}`}
                          title={t("collection.diskIsNewRelease")}>
                          <FontAwesomeIcon icon={faClock} size="lg" className="dcp-item-new-icon" onClick={(event) => {
                            if (activeTab != TAB_INDEX.EXPORT) {
                              event.stopPropagation()
                            }
                          }} />
                          <div className="dcp-item-new-icon-bg">&nbsp;</div>
                        </div>}
                      {diskCollectionItem.type == DISK_COLLECTION_ITEM_TYPE.A2TS_ARCHIVE &&
                        <div className={`dcp-item-icon ${isSmallDevice ? "dcp-item-smallicon" : ""}`} title={t("collection.diskIsApple2TSCollection")}>
                          <FontAwesomeIcon icon={faFloppyDisk} size="lg" className="dcp-item-a2ts-icon"
                            onClick={(event) => {
                              if (activeTab != TAB_INDEX.EXPORT) {
                                event.stopPropagation()
                              }
                            }} />
                          <div className="dcp-item-a2ts-icon-bg">&nbsp;</div>
                        </div>}
                      {diskCollectionItem.type == DISK_COLLECTION_ITEM_TYPE.APPLE2GTS &&
                        <div className={`dcp-item-icon ${isSmallDevice ? "dcp-item-smallicon" : ""}`} title={t("collection.diskIsApple2GTSCollection")}>
                          <span className="dcp-item-a2ts-icon"
                            onClick={(event) => {
                              if (activeTab != TAB_INDEX.EXPORT) {
                                event.stopPropagation()
                              }
                            }}>
                            <Floppy35Icon style={{ width: "1.25em", height: "1.25em" }} />
                          </span>
                          <div className="dcp-item-a2ts-icon-bg">&nbsp;</div>
                        </div>}
                      {diskCollectionItem.type == DISK_COLLECTION_ITEM_TYPE.INTERNET_ARCHIVE &&
                        <div className={`dcp-item-icon ${isSmallDevice ? "dcp-item-smallicon" : ""}`}
                          title={t("collection.diskIsInternetArchive")}>
                          <FontAwesomeIcon icon={faInternetArchive} size="lg" className="dcp-item-a2ts-icon"
                            onClick={(event) => {
                              if (activeTab != TAB_INDEX.EXPORT) {
                                event.stopPropagation()
                              }
                            }} />
                          <div className="dcp-item-ia-icon-bg">&nbsp;</div>
                        </div>}
                      {diskCollectionItem.type == DISK_COLLECTION_ITEM_TYPE.DEMOZOO &&
                        <div className={`dcp-item-ia ${isSmallDevice ? "dcp-item-smallicon" : ""}`}
                          title={t("collection.diskIsDemoZoo")}>
                          <span
                            className="dcp-item-ia-icon"
                            onClick={(event) => {
                              if (activeTab != TAB_INDEX.EXPORT) {
                                event.stopPropagation()
                              }
                            }}>
                            {svgDemoZooLogo}
                          </span>
                          <div className="dcp-item-ia-icon-bg">&nbsp;</div>
                        </div>}
                      {diskCollectionItem.type == DISK_COLLECTION_ITEM_TYPE.CLOUD_DRIVE &&
                        <div className={`dcp-item-icon ${isSmallDevice ? "dcp-item-smallicon" : ""}`}
                          title={`${t("collection.diskIsSyncedVia")} ${diskCollectionItem.cloudData?.providerName}`}>
                          <FontAwesomeIcon icon={faCloud} size="lg" className="dcp-item-cloud-icon" onClick={(event) => {
                            if (activeTab != TAB_INDEX.EXPORT) {
                              event.stopPropagation()
                            }
                          }} />
                        </div>}
                      {(() => {
                        const multiConfig = getMultiDiskConfigFromItem(diskCollectionItem)
                        if (!hasMultipleDisks(multiConfig)) return null
                        const tooltip = multiConfig.isSwapper
                          ? "Multi-Disk (Multiple disks swapping)"
                          : "Multi-Disk (Multiple drives configured)"
                        return (
                          <div className={`dcp-item-icon ${isSmallDevice ? "dcp-item-smallicon" : ""}`}
                            title={tooltip}>
                            <FontAwesomeIcon icon={faLayerGroup} size="lg" className="dcp-item-multidisk-icon"
                              onClick={(event) => {
                                if (activeTab != TAB_INDEX.EXPORT) {
                                  event.stopPropagation()
                                }
                              }} />
                          </div>
                        )
                      })()}
                      {(() => {
                        const exportBadge = getExportBadgeInfo(diskCollectionItem)
                        const badgeStateClass = exportBadge.state === "blocked"
                          ? " dcp-item-export-badge-disabled"
                          : exportBadge.state === "pending"
                            ? (activeVtocCheckKey === diskItemKey(diskCollectionItem)
                              ? " dcp-item-export-badge-checking"
                              : " dcp-item-export-badge-pending")
                            : ""
                        return (
                          <div
                            className={`dcp-item-icon ${badgeStateClass} ${isSmallDevice ? "dcp-item-smallicon" : ""}`}
                            title={exportBadge.title}
                            onMouseDown={(e) => e.stopPropagation()}
                            onMouseUp={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation()
                              forceVtocCheck?.(diskCollectionItem)
                            }}>
                            <FontAwesomeIcon icon={faDownload} size="lg" className="dcp-item-export-badge-icon" />
                            <div className="dcp-item-export-badge-icon-bg">&nbsp;</div>
                          </div>
                        )
                      })()}
                    </div>
                    <div className="dcp-item-icon-right-group">
                      {activeTab == TAB_INDEX.EXPORT &&
                        <div
                          className={`dcp-item-icon ${isSmallDevice ? "dcp-item-smallicon" : ""}`}
                          title={t("collection.reportExportIssue") || "Report an export issue"}
                          onClick={(event) => {
                            event.stopPropagation()
                            const reportUrl = `https://github.com/ct6502/apple2ts/issues/new?assignees=boredsenseless&labels=bug&title=%5BExport+to+HDV%5D+${encodeURIComponent(diskCollectionItem.title)}`
                            window.open(reportUrl, "_blank", "noopener,noreferrer")
                          }}>
                          <FontAwesomeIcon icon={faCommentDots} size="lg" className="dcp-item-report-icon" />
                          <div className="dcp-item-report-icon-bg">&nbsp;</div>
                        </div>}
                    </div>
                  </div>
                </div>
                <img className="dcp-item-disk" src={diskCollectionItem.type == DISK_COLLECTION_ITEM_TYPE.APPLE2GTS ? "assets/floppy_iigs.png" : "assets/floppy.png"} />
              </div>
            )
          })}
        </div>
        <div
          className="dcp-export-row"
          onClick={(e) => e.stopPropagation()}>
          <div className="dcp-sort-controls">
            <select
              id="dcp-sort-select"
              className="dcp-sort-select"
              value={sortModeByTab[visibleActiveTab]}
              onChange={handleSortModeChange}
              onClick={(e) => e.stopPropagation()}>
              {diskCollectionSortOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <div className="dcp-export-size-cell">
            {activeTab == TAB_INDEX.EXPORT &&
              <div className="dcp-export-size"><span className={`${estimateHdvSize() > maxHdvBytes ? "dcp-export-size-exceeded" : ""}`}>{formatBytes(estimateHdvSize())}</span> / {formatBytes(maxHdvBytes)}</div>
            }
          </div>
          <div className={`dcp-export-controls${activeTab == TAB_INDEX.EXPORT ? "" : " dcp-export-row-inactive"}`}>
            <button
              className="dcp-export-button"
              disabled={activeTab != TAB_INDEX.EXPORT || isExportButtonDisabled()}
              onClick={(e) => {
                e.stopPropagation()
                if (activeTab == TAB_INDEX.EXPORT) {
                  handleExportClick()
                }
              }}>{t("collection.export") || "Export"}</button>
          </div>
        </div>
        <PopupMenu
          key="drive-popup"
          location={drivePopupLocation}
          style={{
            padding: "5px",
            paddingLeft: "10px",
            paddingRight: "10px"
          }}
          onClose={() => {
            popupOpenRef.current = false
            setDrivePopupLocation(undefined)
          }}
          menuItems={getMenuItemsForDiskContextMenu()}
        />
        <PopupMenu
          key="select-popup"
          location={selectPopupLocation}
          style={{
            padding: "5px",
            paddingLeft: "10px",
            paddingRight: "10px"
          }}
          onClose={() => {
            popupOpenRef.current = false
            setSelectPopupLocation(undefined)
          }}
          menuItems={[[
            ...(activeTab == TAB_INDEX.EXPORT
              ? [
                {
                  label: t("collection.selectAllDisks"),
                  icon: faCheckCircle,
                  onClick: () => {
                    const newSelectedDisks = [...selectedDisks]
                    for (const diskCollectionItem of tabs[TAB_INDEX.EXPORT].disks) {
                      if (isDiskExportable(diskCollectionItem) && diskCollectionItem.vtocType !== undefined && !newSelectedDisks.includes(diskCollectionItem)) {
                        newSelectedDisks.push(diskCollectionItem)
                      }
                    }
                    setSelectedDisks(newSelectedDisks)
                  }
                },
                {
                  label: t("collection.clearDiskSelection"),
                  icon: faCircle,
                  onClick: () => {
                    setSelectedDisks([])
                  }
                }
              ]
              : [
                {
                  label: t("collection.deleteAllBookmarks"),
                  icon: faStarOutline,
                  onClick: () => {
                    const allBookmarkIds = new Set<string>()
                    for (const diskCollectionItem of tabs[TAB_INDEX.FAVORITES].disks) {
                      if (diskCollectionItem.bookmarkId) {
                        allBookmarkIds.add(diskCollectionItem.bookmarkId)
                      }
                    }
                    setPendingBookmarkRemovals(allBookmarkIds)
                  }
                },
                {
                  label: t("collection.restoreAllBookmarks"),
                  icon: faStar,
                  onClick: () => {
                    setPendingBookmarkRemovals(new Set())
                  }
                }
              ])
          ]]}
        />
        <DiskPanelVtoc
          activeTab={activeTab}
          isFlyoutOpen={isFlyoutOpen}
          diskBookmarks={diskBookmarks}
          setDiskCollection={setDiskCollection}
          exportQueue={exportQueue}
          downloadedDisks={downloadedDisks}
          visibleCandidates={activeTab === TAB_INDEX.EXPORT
            ? diskCollection.filter(isDiskExportable)
            : tabs[visibleActiveTab].disks.filter(isDiskExportable)}
          authRefresh={authRefresh}
          cloudProviderHasAuthToken={cloudProviderHasAuthToken}
          setForceVtocCheck={setForceVtocCheck}
          setActiveVtocCheckKey={setActiveVtocCheckKey}
        />
      </div>
    </Flyout >
  )
}

export default DiskCollectionPanel
