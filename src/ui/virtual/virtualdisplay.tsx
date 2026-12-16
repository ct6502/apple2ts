import "./virtualdisplay.css"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "../../i18n/useTranslation"
import { getShowScanlines } from "../ui_settings"
import { isSuperHiResScreen, xmargin, ymargin } from "../graphics"
import { handleGetDriveProps } from "../devices/disk/driveprops"
import { VirtualScene } from "./virtualscene"
import { VIRTUAL_DRIVE_INDEX } from "./virtualcontrols"

type LoadState = "loading" | "ready" | "error"

const isWebGL2Available = () => {
  try {
    return document.createElement("canvas").getContext("webgl2") !== null
  } catch {
    return false
  }
}

const VirtualDisplay = () => {
  const { t } = useTranslation()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [hasWebGL] = useState(isWebGL2Available)
  const [loadState, setLoadState] = useState<LoadState>(hasWebGL ? "loading" : "error")
  const [progress, setProgress] = useState(0)

  useEffect(() => {
    const canvas = canvasRef.current
    const screenSource = document.getElementById("apple2canvas") as HTMLCanvasElement | null
    if (!hasWebGL || !canvas || !screenSource) return
    const reportError = (error: unknown) => {
      console.error("Virtual theme: the 3D view is unavailable", error)
      setLoadState("error")
    }
    let scene: VirtualScene
    try {
      scene = new VirtualScene({
        canvas,
        screenSource,
        modelUrl: window.assetRegistry.apple2Model,
        getScreenMargins: () => [xmargin, ymargin],
        getScanlineCount: () => getShowScanlines() ? (isSuperHiResScreen() ? 200 : 192) : 0,
        isDriveActive: target => Boolean(handleGetDriveProps(VIRTUAL_DRIVE_INDEX[target])?.motorRunning),
        onProgress: setProgress,
        onLoad: () => setLoadState("ready"),
        onError: reportError,
        onSelect: target => {
          // The monitor takes the keyboard for the Apple II; a drive or empty
          // space hands it to the camera so WASD can move it.
          if (target === "monitor") {
            document.getElementById("apple2canvas")?.focus({ preventScroll: true })
          } else {
            canvas.focus({ preventScroll: true })
          }
        },
      })
    } catch (error) {
      // Creating a WebGL context can still fail after the probe succeeded.
      queueMicrotask(() => reportError(error))
      return
    }
    return () => scene.dispose()
  }, [hasWebGL])

  return (
    <div className={`virtual-display virtual-display-${loadState}`}>
      <canvas ref={canvasRef}
        id="virtualCanvas"
        className="virtual-canvas"
        tabIndex={0}
        aria-label={t("virtual.viewLabel")} />
      {loadState === "loading" &&
        <div className="virtual-message">
          {t("virtual.loading", { percent: String(Math.round(progress * 100)) })}
        </div>}
      {loadState === "error" &&
        <div className="virtual-message virtual-error">{t("virtual.unavailable")}</div>}
    </div>
  )
}

export default VirtualDisplay
