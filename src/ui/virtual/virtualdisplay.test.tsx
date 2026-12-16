import { act } from "react"
import { createRoot } from "react-dom/client"
import VirtualDisplay from "./virtualdisplay"
import { VirtualScene, type VirtualSceneOptions } from "./virtualscene"
import { handleGetDriveProps } from "../devices/disk/driveprops"
import { playDiskDoorSound } from "../devices/disk/drivesounds"
import DiskDrive from "../devices/disk/diskdrive"
import { MACHINE_BOOT_EVENT } from "../ui_settings"
import { openSettingsDialog } from "../controls/settingsdialog"

jest.mock("../controls/settingsdialog", () => ({ openSettingsDialog: jest.fn() }))
jest.mock("./virtualscene", () => ({
  VirtualScene: jest.fn().mockImplementation(() => ({ dispose: jest.fn(), focusOn: jest.fn() })),
}))
jest.mock("../devices/disk/driveprops", () => ({
  handleGetDriveProps: jest.fn(),
  getDriveMediaRevision: (index: number) => index + 10,
}))
jest.mock("../devices/disk/drivesounds", () => ({ playDiskDoorSound: jest.fn() }))
jest.mock("../devices/disk/diskdrive", () => ({
  __esModule: true,
  default: jest.fn(() => null),
}))
jest.mock("../../i18n/useTranslation", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
jest.mock("../ui_settings", () => ({
  getShowScanlines: () => false,
  MACHINE_BOOT_EVENT: "apple2ts-machine-boot",
}))
jest.mock("../graphics", () => ({ isSuperHiResScreen: () => false, xmargin: 0, ymargin: 0 }))

test("Virtual drive menus and sounds preserve camera control until a boot focuses the monitor", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const context = jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(jest.fn())
  // The WebGL availability probe only checks for a non-null context.
  context.mockReturnValue(Object.create(null))
  jest.mocked(handleGetDriveProps).mockImplementation(index => ({
    index,
    hardDrive: false,
    drive: index - 1,
    filename: index === 2 ? "first.woz" : "second.woz",
    status: "",
    diskHasChanges: false,
    isWriteProtected: false,
    motorRunning: index === 3,
    spindleOn: false,
    diskData: new Uint8Array(),
    lastAppleWriteTime: -1,
    cloudData: null,
    writableFileHandle: null,
    lastLocalFileWriteTime: -1,
  }))
  const container = document.createElement("div")
  const screen = document.createElement("canvas")
  screen.id = "apple2canvas"
  screen.tabIndex = 0
  document.body.append(screen, container)
  const root = createRoot(container)
  const props = {
    renderCount: 0,
    setShowFileOpenDialog: jest.fn(),
    updateDisplay: jest.fn(),
  }
  const assets = Object.getOwnPropertyDescriptor(window, "assetRegistry")
  Object.defineProperty(window, "assetRegistry", { configurable: true, value: { apple2Model: "model.glb" } })
  try {
    await act(async () => root.render(<VirtualDisplay {...props} />))
    const options = jest.mocked(VirtualScene).mock.calls[0][0] satisfies VirtualSceneOptions
    const scene = jest.mocked(VirtualScene).mock.results[0].value
    expect(options.getDriveMedia("drive1")).toEqual({ filename: "first.woz", revision: 12 })
    expect(options.getDriveMedia("drive2")).toEqual({ filename: "second.woz", revision: 13 })
    expect(options.isDriveActive("drive1")).toBe(false)
    expect(options.isDriveActive("drive2")).toBe(true)
    for (const [target, index] of [["drive1", 2], ["drive2", 3]] as const) {
      await act(async () => options.onSelect(target, 100, 200))
      const menus = jest.mocked(DiskDrive).mock.calls.slice(-2).map(([menu]) => menu)
      const selected = menus.find(menu => menu.index === index)!
      const other = menus.find(menu => menu.index !== index)!
      expect(selected.menuOnly).toBe(true)
      expect(selected.menuLocation).toEqual([100, 200])
      expect(selected.setShowFileOpenDialog).toBe(props.setShowFileOpenDialog)
      expect(other.menuLocation).toBeUndefined()
      await act(async () => selected.onMenuClose!())
      expect(jest.mocked(DiskDrive).mock.calls.slice(-2).every(([menu]) => !menu.menuLocation)).toBe(true)
    }
    options.onDriveMediaChange("drive1", true)
    options.onDriveMediaChange("drive2", false)
    expect(playDiskDoorSound).toHaveBeenNthCalledWith(1, true)
    expect(playDiskDoorSound).toHaveBeenNthCalledWith(2, false)
    expect(scene.focusOn).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(container.querySelector("canvas"))

    await act(async () => options.onSelect("drive1", 100, 200))
    await act(async () => options.onSelect("settings", 480, 610))
    expect(openSettingsDialog).toHaveBeenCalledTimes(1)
    expect(scene.focusOn).not.toHaveBeenCalled()
    expect(jest.mocked(DiskDrive).mock.calls.slice(-2).every(([menu]) => !menu.menuLocation)).toBe(true)

    await act(async () => options.onSelect("drive1", 100, 200))
    await act(async () => window.dispatchEvent(new Event(MACHINE_BOOT_EVENT)))
    expect(scene.focusOn).toHaveBeenLastCalledWith("monitor")
    expect(document.activeElement).toBe(screen)
    expect(jest.mocked(DiskDrive).mock.calls.slice(-2).every(([menu]) => !menu.menuLocation)).toBe(true)
    // A boot can arrive before the asynchronous 3D model finishes loading.
    await act(async () => options.onLoad())
    expect(scene.focusOn).toHaveBeenCalledTimes(2)

    await act(async () => options.onSelect("drive2", 100, 200))
    await act(async () => window.dispatchEvent(new Event(MACHINE_BOOT_EVENT)))
    expect(scene.focusOn).toHaveBeenCalledTimes(3)
    expect(document.activeElement).toBe(screen)
    await act(async () => options.onSelect("monitor", 10, 20))
    expect(document.activeElement).not.toBe(container.querySelector("canvas"))
    await act(async () => root.unmount())
    expect(scene.dispose).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event(MACHINE_BOOT_EVENT))
    expect(scene.focusOn).toHaveBeenCalledTimes(3)
  } finally {
    container.remove()
    screen.remove()
    context.mockRestore()
    if (assets) Object.defineProperty(window, "assetRegistry", assets)
    else Reflect.deleteProperty(window, "assetRegistry")
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
  }
})
