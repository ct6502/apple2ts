jest.mock("./devices/disk/driveprops", () => ({
  doSetUIDriveProps: jest.fn(),
  setDefaultBinaryAddress: jest.fn(),
  handleSetDiskFromURL: jest.fn().mockResolvedValue(true),
  handleSetDiskSwapperFromURLs: jest.fn().mockResolvedValue(true),
  resetAllDiskDrives: jest.fn(),
}))
jest.mock("./devices/disk/cloudscriptloader", () => ({
  loadOneDriveScript: jest.fn(),
}))
jest.mock("./devices/disk/onedrive_authredirect", () => ({
  isOneDriveMsalAuthCallback: jest.fn(),
}))
jest.mock("./devices/audio/speaker", () => ({
  audioEnable: jest.fn(),
  emulatorSoundEnable: jest.fn(),
  clickSpeaker: jest.fn(),
}))
jest.mock("./devices/audio/mockingboard_audio", () => ({}))
jest.mock("./panels/disassembly/disassembly_utilities", () => ({
  set6502Instructions: jest.fn(),
  setDisassemblyVisibleMode: jest.fn(),
}))
jest.mock("./devices/vera/verasdicon", () => ({
  handleSetVeraSdFromURL: jest.fn().mockResolvedValue(true),
}))

import { handleFragment, handleInputParams } from "./inputparams"
import { APP_MACHINE_NAMES } from "../common/app_target"
import { getPreferenceMachineName, getPreferenceSlotConfig, getPreferenceVeraSlot, PREFERENCE_SLOT_CONFIG_CLASSIC_KEY, PREFERENCE_SLOT_CONFIG_GS_KEY } from "./localstorage"
import { getTabView, getTheme, getUIStateBoolean, isMinimalTheme, isVirtualTheme, setAppMode, setTabView, setTheme } from "./ui_settings"
import { getPanelTabVisibility } from "./panels/paneltabs"
import { SETTINGS_CHANGED_EVENT } from "./settingschange"
import { handleSetDiskFromURL, handleSetDiskSwapperFromURLs, resetAllDiskDrives } from "./devices/disk/driveprops"
import { handleSetVeraSdFromURL } from "./devices/vera/verasdicon"
import * as main2worker from "./main2worker"
import { RUN_MODE, UI_THEME } from "../common/utility"

describe("handleInputParams slot configuration", () => {
  beforeEach(() => {
    localStorage.clear()
  })

  // Mirrors the right-hand panel: a tab the current layout cannot show falls
  // back to the info tab, and that fallback is written back to the stored tab
  // view, so a tab request issued before the slot layout is applied is lost.
  const withPanelTabFallback = (run: () => void) => {
    const onSettingsChanged = () => {
      const visibility = getPanelTabVisibility(getPreferenceMachineName(), getPreferenceSlotConfig())
      const requestedTab = getTabView()
      const tab = ((requestedTab === 1 && !visibility.showDebugTab) ||
        (requestedTab === 3 && !visibility.showExpectinTab) ||
        (requestedTab === 4 && !visibility.showVeraTab)) ? 0 : requestedTab
      setTabView(tab)
    }
    window.addEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged)
    try {
      run()
    } finally {
      window.removeEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged)
    }
  }

  test("configures slot 2 with VERA card", () => {
    handleInputParams("slot2=vera")
    const config = getPreferenceSlotConfig()
    expect(config[2]).toBe("vera")
    expect(getPreferenceVeraSlot()).toBe(2)
  })

  test("configures slot 4 with VERA card and clears slot 2 if it had VERA", () => {
    handleInputParams("slot2=vera")
    expect(getPreferenceSlotConfig()[2]).toBe("vera")
    expect(getPreferenceVeraSlot()).toBe(2)

    handleInputParams("slot4=vera")
    const config = getPreferenceSlotConfig()
    expect(config[4]).toBe("vera")
    expect(config[2]).toBe("none")
    expect(getPreferenceVeraSlot()).toBe(4)
  })

  test("supports veraslot=2 parameter", () => {
    handleInputParams("veraslot=2")
    const config = getPreferenceSlotConfig()
    expect(config[2]).toBe("vera")
    expect(getPreferenceVeraSlot()).toBe(2)
  })

  test("supports other slot cards like slot1=ssc and slot3=vidhd", () => {
    handleInputParams("slot1=ssc&slot3=vidhd")
    const config = getPreferenceSlotConfig()
    expect(config[1]).toBe("ssc")
    expect(config[3]).toBe("vidhd")
  })

  test("supports combined slot2=vera&tab=vera", () => {
    handleInputParams("slot2=vera&tab=vera")
    expect(getPreferenceSlotConfig()[2]).toBe("vera")
    expect(getPreferenceVeraSlot()).toBe(2)
    expect(getTabView()).toBe(4)
    expect(getUIStateBoolean("infoPanel")).toBe(true)
  })

  test("opens the VERA tab for a launch that installs the card without naming a tab", () => {
    withPanelTabFallback(() => handleInputParams("slot2=vera"))
    expect(getPreferenceSlotConfig()[2]).toBe("vera")
    expect(getTabView()).toBe(4)
    expect(getUIStateBoolean("infoPanel")).toBe(true)
  })

  test("keeps the tab=vera request of a launch that installs the card at the same time", () => {
    withPanelTabFallback(() => handleInputParams("slot2=vera&tab=vera"))
    expect(getPreferenceSlotConfig()[2]).toBe("vera")
    expect(getTabView()).toBe(4)
  })

  test("an explicit non-VERA tab still wins over the card install", () => {
    withPanelTabFallback(() => handleInputParams("slot2=vera&tab=basic"))
    expect(getTabView()).toBe(2)
  })

  test("boots a GS URL with the saved IIgs slot layout, not classic defaults", () => {
    const custom: SlotConfig = {
      1: "ssc",
      2: "gsModem",
      3: "gsText80",
      4: "mockingboard",
      5: "gsSmartPort",
      6: "gsDiskPort",
      7: "smartport",
    }
    localStorage.setItem("machineName", JSON.stringify("APPLE2EE"))
    localStorage.setItem(PREFERENCE_SLOT_CONFIG_GS_KEY, JSON.stringify(custom))
    const passSetSlotConfig = jest.spyOn(main2worker, "passSetSlotConfig")
    try {
      handleInputParams("machine=apple2gs")
      expect(passSetSlotConfig).toHaveBeenLastCalledWith(custom)
    } finally {
      passSetSlotConfig.mockRestore()
    }
  })

  test("boots a classic URL with the saved classic slot layout", () => {
    const custom: SlotConfig = {
      1: "ssc",
      2: "vera",
      3: "aux",
      4: "mockingboard",
      5: "mouse",
      6: "disk2",
      7: "smartport",
    }
    localStorage.setItem("machineName", JSON.stringify("APPLE2GS"))
    localStorage.setItem(PREFERENCE_SLOT_CONFIG_CLASSIC_KEY, JSON.stringify(custom))
    const passSetSlotConfig = jest.spyOn(main2worker, "passSetSlotConfig")
    try {
      handleInputParams("machine=apple2ee")
      expect(passSetSlotConfig).toHaveBeenLastCalledWith(custom)
    } finally {
      passSetSlotConfig.mockRestore()
    }
  })

  test("applies the URL speed only after its URL machine has been accepted", () => {
    const passSetMachineName = jest.spyOn(main2worker, "passSetMachineName")
    const passSpeedMode = jest.spyOn(main2worker, "passSpeedMode")
    try {
      handleInputParams("machine=apple2gs&speed=slow")

      expect(passSetMachineName).toHaveBeenCalledWith("APPLE2GS")
      expect(passSpeedMode).toHaveBeenCalledWith(-1)
      expect(passSetMachineName.mock.invocationCallOrder[0])
        .toBeLessThan(passSpeedMode.mock.invocationCallOrder[0])
    } finally {
      passSetMachineName.mockRestore()
      passSpeedMode.mockRestore()
    }
  })

  test("resolves ?machine= against every profile, not the Settings menu", () => {
    // Jest runs the classic target, so APP_MACHINE_NAMES excludes the IIgs while
    // the explicit title-link path still has to accept it.
    expect(APP_MACHINE_NAMES).toEqual(["APPLE2P", "APPLE2EU", "APPLE2EE"])
    const passSetMachineName = jest.spyOn(main2worker, "passSetMachineName")
    try {
      handleInputParams("machine=apple2gs")
      expect(passSetMachineName).toHaveBeenCalledWith("APPLE2GS")
    } finally {
      passSetMachineName.mockRestore()
    }
  })

  test("defaults a GS title link to ROM 03 and lets ?rom= override it", () => {
    const passSetIigsRomVersion = jest.spyOn(main2worker, "passSetIigsRomVersion")
    try {
      handleInputParams("machine=apple2gs&boot=1&s5d1=http://example.com/title.po")
      expect(passSetIigsRomVersion).toHaveBeenLastCalledWith("03")

      jest.mocked(passSetIigsRomVersion).mockClear()
      handleInputParams("machine=apple2gs&boot=1&s5d1=http://example.com/title.po&rom=rom01")
      expect(passSetIigsRomVersion).toHaveBeenLastCalledWith("01")
    } finally {
      passSetIigsRomVersion.mockRestore()
    }
  })

  test("keeps the saved ROM choice for a plain GS page load", () => {
    const passSetIigsRomVersion = jest.spyOn(main2worker, "passSetIigsRomVersion")
    try {
      handleInputParams("machine=apple2gs")
      expect(passSetIigsRomVersion).not.toHaveBeenCalled()
    } finally {
      passSetIigsRomVersion.mockRestore()
    }
  })

  test("ignores ?rom= on a classic machine", () => {
    const passSetIigsRomVersion = jest.spyOn(main2worker, "passSetIigsRomVersion")
    try {
      handleInputParams("machine=apple2ee&boot=1&s6d1=http://example.com/title.dsk&rom=rom03")
      expect(passSetIigsRomVersion).not.toHaveBeenCalled()
    } finally {
      passSetIigsRomVersion.mockRestore()
    }
  })
})

describe("handleInputParams theme", () => {
  afterEach(() => {
    setTheme(UI_THEME.CLASSIC)
    setAppMode("")
  })

  test("selects the Virtual theme", () => {
    handleInputParams("theme=Virtual")
    expect(getTheme()).toBe(UI_THEME.VIRTUAL)
    expect(isVirtualTheme()).toBe(true)
  })

  // Embedded pages show the bare emulator canvas, so the 3D view stays off.
  test("keeps the embedded canvas-only display", () => {
    handleInputParams("theme=virtual&appmode=embed")
    expect(isVirtualTheme()).toBe(false)
    expect(isMinimalTheme()).toBe(true)
  })
})

describe("handleFragment disk drive selection", () => {
  const { handleSetDiskFromURL } = jest.requireMock("./devices/disk/driveprops")

  // The URL fragment carries the disk to mount; the query string carries
  // ?drive=. Drive indices map to slots as 0/1 = S7, 2/3 = S6 (5.25"),
  // 4/5 = S5 (3.5"). On the Apple IIgs a 5.25" disk has to go into S6 or the
  // ROM never looks at it, so ?drive= is what makes one deep-linkable.
  const DISK = "http://example.com/disk.po"
  const setUrl = (query: string) =>
    window.history.replaceState({}, "", `/${query}#${DISK}`)

  beforeEach(() => {
    localStorage.clear()
    ;(handleSetDiskFromURL as jest.Mock).mockClear()
  })

  afterEach(() => {
    window.history.replaceState({}, "", "/")
  })

  test("defaults to drive 0 when no drive is given", async () => {
    setUrl("")
    await handleFragment(jest.fn(), false)
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(DISK, expect.anything())
  })

  test("mounts into drive 2 (S6,D1) with ?drive=2", async () => {
    setUrl("?drive=2")
    await handleFragment(jest.fn(), false)
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(DISK, expect.anything(), 2)
  })

  test("mounts into drive 3 (S6,D2) with ?drive=3", async () => {
    setUrl("?drive=3")
    await handleFragment(jest.fn(), false)
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(DISK, expect.anything(), 3)
  })

  test("mounts into drive 4 (S5,D1) with ?drive=4", async () => {
    setUrl("?drive=4")
    await handleFragment(jest.fn(), false)
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(DISK, expect.anything(), 4)
  })

  test("ignores an out-of-range drive", async () => {
    setUrl("?drive=9")
    await handleFragment(jest.fn(), false)
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(DISK, expect.anything())
  })

  test("ignores a non-numeric drive", async () => {
    setUrl("?drive=abc")
    await handleFragment(jest.fn(), false)
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(DISK, expect.anything())
  })
})

describe("handleFragment multi-disk loading", () => {
  let passSetRunModeSpy: jest.SpyInstance

  beforeEach(() => {
    jest.clearAllMocks()
    passSetRunModeSpy = jest.spyOn(main2worker, "passSetRunMode").mockImplementation(() => {})
  })

  afterEach(() => {
    passSetRunModeSpy.mockRestore()
  })

  test("loads multiple disks into s7d1 and s6d1 and triggers boot", async () => {
    await handleFragment(
      undefined,
      false,
      "?s7d1=TotalReplay&s6d1=https://example.com/game.dsk",
      "",
    )

    expect(resetAllDiskDrives).toHaveBeenCalledTimes(1)
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(
      "TotalReplay",
      undefined,
      0, // s7d1 -> index 0
      undefined,
      undefined,
      undefined,
      true,
      false,
      true,
      true,
    )
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(
      "https://example.com/game.dsk",
      undefined,
      2, // s6d1 -> index 2
      undefined,
      undefined,
      undefined,
      true,
      false,
      true,
      true,
    )
    expect(passSetRunModeSpy).toHaveBeenCalledWith(RUN_MODE.NEED_BOOT)
  })

  test("supports aliases hd1, hd2, d1, d2", async () => {
    await handleFragment(
      undefined,
      false,
      "?hd1=hd.hdv&d1=floppy1.dsk&d2=floppy2.dsk",
      "",
    )

    expect(resetAllDiskDrives).toHaveBeenCalledTimes(1)
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(
      "hd.hdv",
      undefined,
      0,
      undefined,
      undefined,
      undefined,
      true,
      false,
      true,
      true,
    )
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(
      "floppy1.dsk",
      undefined,
      2,
      undefined,
      undefined,
      undefined,
      true,
      false,
      true,
      true,
    )
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(
      "floppy2.dsk",
      undefined,
      3,
      undefined,
      undefined,
      undefined,
      true,
      false,
      true,
      true,
    )
    expect(passSetRunModeSpy).toHaveBeenCalledWith(RUN_MODE.NEED_BOOT)
  })

  test("mounts the IIgs 3.5\" pair via s5d1 and s5d2", async () => {
    await handleFragment(
      undefined,
      false,
      "?s5d1=SystemDisk.2mg&s5d2=MYCRATE.2MG",
      "",
    )

    expect(handleSetDiskFromURL).toHaveBeenCalledWith(
      "SystemDisk.2mg",
      undefined,
      4, // s5d1 -> index 4
      undefined,
      undefined,
      undefined,
      true,
      false,
      true,
      true,
    )
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(
      "MYCRATE.2MG",
      undefined,
      5, // s5d2 -> index 5
      undefined,
      undefined,
      undefined,
      true,
      false,
      true,
      true,
    )
    expect(passSetRunModeSpy).toHaveBeenCalledWith(RUN_MODE.NEED_BOOT)
  })

  test("reads bay parameters from the query only, never from the hash", async () => {
    // The hash carries exactly one disk URL, so "…#s5d1=disk.2mg" asks for a
    // disk named "s5d1=disk.2mg" in the default bay rather than the 3.5" drive.
    await handleFragment(
      undefined,
      false,
      "",
      "#s5d1=SystemDisk.2mg",
    )

    expect(handleSetDiskFromURL).toHaveBeenCalledWith("s5d1=SystemDisk.2mg", undefined)
  })

  test("falls back to hash fragment when no multi-drive parameters exist", async () => {
    await handleFragment(
      undefined,
      false,
      "",
      "#https://example.com/single.woz",
    )

    expect(handleSetDiskFromURL).toHaveBeenCalledWith(
      "https://example.com/single.woz",
      undefined,
    )
  })

  test("loads VERA SD image via s2d1 and auto-configures slot 2", async () => {
    handleInputParams("s2d1=https://example.com/sd.img")
    expect(getPreferenceSlotConfig()[2]).toBe("vera")
    expect(getPreferenceVeraSlot()).toBe(2)

    await handleFragment(
      undefined,
      false,
      "?s2d1=https://example.com/sd.img",
      "",
    )

    expect(handleSetVeraSdFromURL).toHaveBeenCalledWith("https://example.com/sd.img")
    expect(passSetRunModeSpy).toHaveBeenCalledWith(RUN_MODE.NEED_BOOT)
  })

  test("loads both floppy and VERA SD image via s6d1 and s4d1", async () => {
    handleInputParams("s6d1=disk1.dsk&s4d1=https://example.com/game.img")
    expect(getPreferenceSlotConfig()[4]).toBe("vera")
    expect(getPreferenceVeraSlot()).toBe(4)

    await handleFragment(
      undefined,
      false,
      "?s6d1=disk1.dsk&s4d1=https://example.com/game.img",
      "",
    )

    expect(resetAllDiskDrives).toHaveBeenCalledTimes(1)
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(
      "disk1.dsk",
      undefined,
      2,
      undefined,
      undefined,
      undefined,
      true,
      false,
      true,
      true,
    )
    expect(handleSetVeraSdFromURL).toHaveBeenCalledWith("https://example.com/game.img")
    expect(passSetRunModeSpy).toHaveBeenCalledWith(RUN_MODE.NEED_BOOT)
  })

  test("loads multi-drive parameter together with startup disk hash fragment", async () => {
    await handleFragment(
      undefined,
      false,
      "?s6d2=SaveDisk.dsk",
      "#Wizardry",
    )

    expect(resetAllDiskDrives).toHaveBeenCalledTimes(1)
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(
      "SaveDisk.dsk",
      undefined,
      3,
      undefined,
      undefined,
      undefined,
      true,
      false,
      true,
      true,
    )
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(
      "Wizardry",
      undefined,
      -1,
      undefined,
      undefined,
      undefined,
      true,
      false,
      true,
      true,
    )
    expect(passSetRunModeSpy).toHaveBeenCalledWith(RUN_MODE.NEED_BOOT)
  })

  test("loads multi-disk swapper parameter on slot 6 drive 1", async () => {
    await handleFragment(
      undefined,
      false,
      "?s6d1=%7Bdisk1.dsk%2Cdisk2.dsk%7D",
      "",
    )

    expect(resetAllDiskDrives).toHaveBeenCalledTimes(1)
    expect(handleSetDiskSwapperFromURLs).toHaveBeenCalledWith(
      ["disk1.dsk", "disk2.dsk"],
      undefined,
      2,
      true,
      true,
      true,
    )
    expect(passSetRunModeSpy).toHaveBeenCalledWith(RUN_MODE.NEED_BOOT)
  })

  test("does not overwrite explicit s6d1 boot drive with startup disk hash fragment", async () => {
    await handleFragment(
      undefined,
      false,
      "?s6d1=disk1.dsk&s6d2=disk2.dsk",
      "#Wizardry",
    )

    expect(resetAllDiskDrives).toHaveBeenCalledTimes(1)
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(
      "disk1.dsk",
      undefined,
      2,
      undefined,
      undefined,
      undefined,
      true,
      false,
      true,
      true,
    )
    expect(handleSetDiskFromURL).toHaveBeenCalledWith(
      "disk2.dsk",
      undefined,
      3,
      undefined,
      undefined,
      undefined,
      true,
      false,
      true,
      true,
    )
    expect(handleSetDiskFromURL).not.toHaveBeenCalledWith(
      "Wizardry",
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    )
    expect(passSetRunModeSpy).toHaveBeenCalledWith(RUN_MODE.NEED_BOOT)
  })
})

describe("handleFragment boot deferral with a fragment disk", () => {
  const { handleSetDiskFromURL } = jest.requireMock("./devices/disk/driveprops")
  const DISK = "http://localhost:6503/SystemDisk.2mg"
  let passSetRunModeSpy: jest.SpyInstance

  beforeEach(() => {
    localStorage.clear()
    jest.clearAllMocks()
    passSetRunModeSpy = jest.spyOn(main2worker, "passSetRunMode").mockImplementation(() => {})
  })

  afterEach(() => {
    passSetRunModeSpy.mockRestore()
    window.history.replaceState({}, "", "/")
    jest.useRealTimers()
  })

  // ?boot=true next to a fragment disk asks for a cold boot once the image has
  // landed, because the ROM's device scan sees an empty bay otherwise. The
  // deferral used to be a fixed 100 ms timer fired from the synchronous tail of
  // handleFragment, so a fetch slower than that still scanned an empty drive.
  test("waits for the mount instead of a fixed delay", async () => {
    jest.useFakeTimers()
    window.history.replaceState({}, "", `/?machine=apple2gs&boot=true&drive=4#${DISK}`)
    handleInputParams("machine=apple2gs&boot=true&drive=4")

    let settleMount: (v: boolean) => void = () => {}
    handleSetDiskFromURL.mockImplementation(
      () => new Promise<boolean>((resolve) => { settleMount = resolve }),
    )
    void handleFragment(jest.fn(), false)
    await Promise.resolve()

    expect(handleSetDiskFromURL).toHaveBeenCalledWith(DISK, expect.anything(), 4)
    expect(passSetRunModeSpy).not.toHaveBeenCalled()

    settleMount(true)
    await jest.advanceTimersByTimeAsync(200)
    expect(passSetRunModeSpy).toHaveBeenCalledWith(RUN_MODE.NEED_BOOT)
  })

  test("a failed mount still boots", async () => {
    jest.useFakeTimers()
    window.history.replaceState({}, "", `/?machine=apple2gs&boot=true&drive=4#${DISK}`)
    handleInputParams("machine=apple2gs&boot=true&drive=4")
    handleSetDiskFromURL.mockResolvedValue(false)

    await handleFragment(jest.fn(), false)
    await jest.advanceTimersByTimeAsync(200)

    expect(passSetRunModeSpy).toHaveBeenCalledWith(RUN_MODE.NEED_BOOT)
  })
})
