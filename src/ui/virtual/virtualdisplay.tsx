import "./virtualdisplay.css"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "../../i18n/useTranslation"
import { getShowScanlines, MACHINE_BOOT_EVENT } from "../ui_settings"
import { isSuperHiResScreen, xmargin, ymargin } from "../graphics"
import { getDriveMediaRevision, handleGetDriveProps } from "../devices/disk/driveprops"
import DiskDrive from "../devices/disk/diskdrive"
import { playDiskDoorSound } from "../devices/disk/drivesounds"
import { openSettingsDialog } from "../controls/settingsdialog"
import { VirtualScene } from "./virtualscene"
import { VIRTUAL_DRIVE_INDEX, type VirtualFocusTarget } from "./virtualcontrols"

type LoadState = "loading" | "ready" | "error"

const isWebGL2Available = () => {
  try {
    return document.createElement("canvas").getContext("webgl2") !== null
  } catch {
    return false
  }
}

const VirtualDisplay = (props: Pick<DisplayProps, "renderCount" | "updateDisplay" | "setShowFileOpenDialog">) => {
  const { t } = useTranslation()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [hasWebGL] = useState(isWebGL2Available)
  const [loadState, setLoadState] = useState<LoadState>(hasWebGL ? "loading" : "error")
  const [driveMenu, setDriveMenu] = useState<{
    target: Exclude<VirtualFocusTarget, "monitor">,
    location: [number, number],
  } | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const screenSource = document.getElementById("apple2canvas") as HTMLCanvasElement | null
    if (!hasWebGL || !canvas || !screenSource) return
    const reportError = (error: unknown) => {
      console.error("Virtual theme: the 3D view is unavailable", error)
      setLoadState("error")
    }
    let scene: VirtualScene
    let focusMonitorAfterLoad = false
    const handleBoot = () => {
      focusMonitorAfterLoad = true
      scene.focusOn("monitor")
      screenSource.focus({ preventScroll: true })
      setDriveMenu(null)
    }
    try {
      scene = new VirtualScene({
        canvas,
        screenSource,
        modelUrl: window.assetRegistry.apple2Model,
        getScreenMargins: () => [xmargin, ymargin],
        getScanlineCount: () => getShowScanlines() ? (isSuperHiResScreen() ? 200 : 192) : 0,
        isDriveActive: target => Boolean(handleGetDriveProps(VIRTUAL_DRIVE_INDEX[target])?.motorRunning),
        getDriveMedia: target => {
          const index = VIRTUAL_DRIVE_INDEX[target]
          return { filename: handleGetDriveProps(index).filename, revision: getDriveMediaRevision(index) }
        },
        onDriveMediaChange: (_target, inserted) => playDiskDoorSound(inserted),
        onLoad: () => {
          setLoadState("ready")
          if (focusMonitorAfterLoad) scene.focusOn("monitor")
        },
        onError: reportError,
        onSelect: (target, clientX, clientY) => {
          if (target === "settings") {
            setDriveMenu(null)
            openSettingsDialog()
            return
          }
          // The monitor takes the keyboard for the Apple II; a drive or empty
          // space hands it to the camera so WASD can move it.
          if (target === "monitor") {
            document.getElementById("apple2canvas")?.focus({ preventScroll: true })
          } else {
            canvas.focus({ preventScroll: true })
          }
          setDriveMenu(target && target !== "monitor" ? { target, location: [clientX, clientY] } : null)
        },
      })
    } catch (error) {
      // Creating a WebGL context can still fail after the probe succeeded.
      queueMicrotask(() => reportError(error))
      return
    }
    window.addEventListener(MACHINE_BOOT_EVENT, handleBoot)
    return () => {
      window.removeEventListener(MACHINE_BOOT_EVENT, handleBoot)
      scene.dispose()
    }
  }, [hasWebGL])

  // The view stays black until the model is drawn, then fades in. Without
  // WebGL the emulator's flat screen underneath is shown instead.
  return (
    <>
      <div className={`virtual-display virtual-display-${loadState}`}>
        <canvas ref={canvasRef}
          id="virtualCanvas"
          className="virtual-canvas"
          tabIndex={0}
          aria-label={t("virtual.viewLabel")} />
        {loadState === "error" &&
          <div className="virtual-error">{t("virtual.unavailable")}</div>}
      </div>
      <div className="virtual-drive-menus">
        {Object.entries(VIRTUAL_DRIVE_INDEX).map(([target, index]) =>
          <DiskDrive key={target}
            index={index}
            renderCount={props.renderCount}
            updateDisplay={props.updateDisplay}
            setShowFileOpenDialog={props.setShowFileOpenDialog}
            menuOnly
            menuLocation={driveMenu?.target === target ? driveMenu.location : undefined}
            onMenuClose={() => setDriveMenu(null)} />)}
      </div>
    </>
  )
}

export default VirtualDisplay
