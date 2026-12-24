// WOZ 2.1 FLUX tracks on the IIgs's built-in 3.5" Sony drive (slot 5, drive
// index 4). Dungeon Master (1987) is captured with track 0 side 1 (quarter
// track 1) stored only as a FLUX track: its TMAP entry is empty. The decoder
// used to reject every FLUX chunk whose INFO disk type was 3.5", so the drive
// read random bits on that track and GS/OS stopped with system error $0027
// while loading the start FST file.
import { doSetMachineName, doSetRunMode, resetCpuSpeedForTesting } from "./motherboard"
import { getShr, getTextPageAsString, iigsDiskBitCellCycles35ForTesting, setIigsRomVersion } from "./memory"
import { doSetEmuDriveNewData, getDriveStateByIndex } from "./devices/drivestate"
import { iwmAdvance35, iwmReadDataRegister } from "./devices/diskdata"
import { isFluxTrack } from "./devices/fluxtrack"
import { encodeFlux, wozWithFlux } from "./devices/fluxtest_utils"
import { setCycleCount } from "./instructions"
import { FLUX_KIND, RUN_MODE } from "../common/utility"
import { setIsTesting } from "./worker2main"
import * as fs from "fs"

const DM_PATH = process.env.GS_DM_WOZ_PATH || "C:\\dev\\emu\\ap2\\DISKS\\Dungeon Master (1987).woz"
const testWithDungeonMaster = fs.existsSync(DM_PATH) ? test : test.skip

const mount35 = (diskData: Uint8Array, filename: string) =>
  doSetEmuDriveNewData({
    index: 4, hardDrive: false, drive: 1, filename, status: "",
    motorRunning: false, diskHasChanges: false, isWriteProtected: false,
    diskData, lastAppleWriteTime: 0, cloudData: null,
    writableFileHandle: null, lastLocalFileWriteTime: 0,
  } as DriveProps)

const syntheticWoz = (intervals: number[], q: number) => {
  const woz = wozWithFlux(encodeFlux(intervals), q)
  woz[21] = 2       // 3.5" WOZ disk type
  woz[59] = 16      // 2 us nominal cell
  // A 3.5" WOZ is larger than the 512 KB classifier boundary. Pad after the
  // chunks so the slot-5 bay keeps the media.
  const padded = new Uint8Array(600000)
  padded.set(woz)
  return padded
}

test("a 3.5-inch WOZ 2.1 flux track advances at its captured 2 us cells", () => {
  jest.useFakeTimers()
  setIsTesting()
  try {
    setIigsRomVersion("01")
    doSetMachineName("APPLE2GS")
    const woz = syntheticWoz(Array(8).fill(16), 0)
    expect(mount35(woz, "flux35.woz")).toBe(true)
    const ds = getDriveStateByIndex(4)
    expect(ds.is35).toBe(true)
    expect(ds.fluxKind).toBe(FLUX_KIND.WOZ)
    expect(isFluxTrack(ds, 0)).toBe(true)
    expect(ds.fluxLapEnd[0] - ds.fluxLapStart[0]).toBe(8)

    const cell = iigsDiskBitCellCycles35ForTesting(4)
    const start = 1000
    setCycleCount(start)
    iwmAdvance35(4, true, cell, true)
    setCycleCount(start + cell * 8 + 1)
    iwmAdvance35(4, true, cell, true)
    // Eight 16-tick gaps are eight nominal cells, all transitions: 0xFF.
    expect(iwmReadDataRegister(4, true, true)).toBe(0xFF)
    expect(iwmReadDataRegister(4, true, true)).toBe(0)
  } finally {
    resetCpuSpeedForTesting()
    jest.useRealTimers()
  }
})

test("a longer flux gap spreads its cells across the interval", () => {
  jest.useFakeTimers()
  setIsTesting()
  try {
    setIigsRomVersion("01")
    doSetMachineName("APPLE2GS")
    // Four 32-tick gaps (two cells each) give two cells per transition: 0,1
    // repeated four times = 0x55 in continuous shift mode.
    const woz = syntheticWoz(Array(4).fill(32), 0)
    expect(mount35(woz, "flux35-gap.woz")).toBe(true)
    const ds = getDriveStateByIndex(4)
    expect(ds.is35).toBe(true)
    expect(isFluxTrack(ds, 0)).toBe(true)

    const cell = iigsDiskBitCellCycles35ForTesting(4)
    const start = 2000
    setCycleCount(start)
    iwmAdvance35(4, true, cell, false)
    setCycleCount(start + cell * 8 + 1)
    iwmAdvance35(4, true, cell, false)
    expect(iwmReadDataRegister(4, true, false)).toBe(0x55)
  } finally {
    resetCpuSpeedForTesting()
    jest.useRealTimers()
  }
})

const bootDungeonMaster = (rom: "01" | "03") => {
  jest.useFakeTimers()
  setIsTesting()
  try {
    setIigsRomVersion(rom)
    doSetMachineName("APPLE2GS")
    const data = new Uint8Array(fs.readFileSync(DM_PATH))
    expect(mount35(data, "Dungeon Master (1987).woz")).toBe(true)
    const ds = getDriveStateByIndex(4)
    expect(ds.is35).toBe(true)
    expect(ds.fluxKind).toBe(FLUX_KIND.WOZ)
    expect(isFluxTrack(ds, 1)).toBe(true)

    doSetRunMode(RUN_MODE.NEED_BOOT)
    doSetRunMode(RUN_MODE.RUNNING, false)
    let sawError = false
    for (let f = 0; f < 5750; f++) {
      jest.advanceTimersByTime(17)
      if (f % 250 === 0 && getTextPageAsString().includes("0027")) sawError = true
    }
    expect(sawError).toBe(false)
    expect(getTextPageAsString()).not.toContain("0027")
    const shr = getShr()
    let nonzero = 0
    for (let i = 0; i < shr.length; i++) if (shr[i] !== 0) nonzero++
    expect(nonzero).toBeGreaterThan(5000)
  } finally {
    doSetRunMode(RUN_MODE.PAUSED, false)
    resetCpuSpeedForTesting()
    jest.useRealTimers()
  }
}

testWithDungeonMaster(
  "Dungeon Master boots from its 3.5-inch flux track to the title screen on ROM 01 and ROM 03",
  () => {
    bootDungeonMaster("01")
    bootDungeonMaster("03")
  }, 900000)
