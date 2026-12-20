// Chris Torrence, 2022
import { passAudioReset, passClickSpeaker, passMachineState, passSoftSwitchDescriptions, passTxCommData, passWorkerOperationResult } from "./worker2main"
import { setCpuPcGetter } from "./cpu_pc"
import { s6502, setState6502, setCycleCount, setPC, getStackString, get6502Instructions } from "./instructions"
import { hiresAddressToLine, RUN_MODE, TEST_DEBUG, DEFAULT_SLOT_CONFIG, MEMORY_DUMP_STATE, AUTO_SNAPSHOT } from "../common/utility"
import { getMachineCapabilities, getMachineProfile, getProfileCyclesPerRefresh, getProfileDefaultSlotConfig, getProfileDefaultSpeedMode, getProfileSlotChoices, isGSMachine } from "../common/machine_profile"
import { sanitizeSlotConfig } from "../common/slot_options"
import { iigsSlotRegisterFor } from "../common/iigs_slots"
import { resetFloppyDrives, doPauseDrive, getHardDriveState } from "./devices/drivestate"
import { iigsEnsoniq } from "./devices/iigs_ensoniq"
// import { slot_omni } from "./roms/slot_omni_cx00"
import { SWITCHES, overrideSoftSwitch, resetSoftSwitches, setVideo7Override,
  restoreSoftSwitches, getSoftSwitchDescriptions, 
  syncSoftSwitchStatusFlags,
  SoftSwitchStates,
  SoftSwitchName} from "./softswitches"
import { memory, memGet, getTextPage, getHires, memoryReset,
  updateAddressTables, setMemoryBlock, addressGetTable,
  loadMainMemoryBlock,
  setRamWorks,
  setAuxCardEnabled,
  RamWorksMaxBank,
  C800SlotGet,
  RamWorksBankGet,
  doSetRom,
  getZeroPage,
  getShrCompletedDisplay,
  getShrRowMode,
  getShrLinePalettes,
  getBorderDisplay,
  isIigsShrFrameActive,
  resetShrBeamFrame,
  memSet,
  exportMemoryToHiresLine,
  getDataBlock,
  setSlotDriver,
  clearSlot,
  getHeatMapMemGet,
  getHeatMapMemSet,
  getHeatMapMemGetMax,
  getHeatMapMemSetMax,
  resetHeatMapMemSet,
  resetHeatMapMemGet,
  getCurrentMemory,
  getMainMemory,
  getAuxMemory,
  getHgr1Memory,
  getHgr2Memory,
  memGet24,
  memSet24,
  gsROM,
  iigsInitInterrupts,
  iigsClearInterrupts,

  setIigsSlotRegister,
  setIigsRomVersion,
  isIigsRom03,
  setIigs35MediaTurboForTesting,
  setIigsSccPrinterSink,
  iigsRegisters} from "./memory"
import { setButtonState, setJoystickClockSource, setJoystickCyclesPerRefresh } from "./devices/joystick"
import { handleGameSetup } from "./games/game_mappings"
import { breakpointMap, clearInterrupts, doSetBreakpointSkipOnce, doSetMemoryWriteWatchpoint as setCpuMemoryWriteWatchpoint, resetCycleCountCallbacks, setStepOut, getHeatMapCPU, getHeatMapCPUMax, resetHeatMapCPU } from "./cpu6502"
import { ICPU } from "./icpu"
import { CPU6502Wrapper } from "./cpu6502_wrapper"
import { CPU65816 } from "./cpu65816"

let cpu: ICPU = new CPU6502Wrapper()
export const getCPU = (): ICPU => cpu
import { enableSerialCard, resetSerial } from "./devices/superserial/serial"
import { enableMouseCard } from "./devices/mouse"
import { enablePassportCard, resetPassport } from "./devices/passport/passport"
import { enableVera, releaseVeraAudioHold, resetVera } from "./devices/vera/vera"
import { videoTerm, enableVideoTerm, disableVideoTerm } from "./devices/videoterm"
import { vidhd } from "./devices/vidhd"
import { enableMockingboard, resetMockingboard } from "./devices/mockingboard"
import { clearSlotCardStateHandlers } from "./devices/slot_card_state"
import { resetMouse, onMouseVBL } from "./devices/mouse"
import { enableDiskDrive, enableDiskDrive35, iwmResetTiming, setIigs35TimerScale } from "./devices/diskdata"
import { interruptKeySequence, sendPastedText } from "./devices/keyboard"
import {
  finishConditionalInputSequence,
  requestConditionalInputTermination,
} from "./conditional_input"
import { enableHardDrive } from "./devices/harddrivedata"
import { resetNativeHardDrive } from "./devices/harddrivenative"
import { parseAssembly } from "./utility/assembler"
import { code } from "../common/assemblycode"
import { clearTracelog, getTracelog, updateTrace } from "./tracelog"
import { compareSessionMemory, createSessionSnapshot, fixSaveStates, getGoBackwardIndex, getGoForwardIndex, getTempStateIndex, getTimeTravelThumbnails, restoreSessionSnapshot } from "./save_restore_worker"
import { SoftCard } from "./devices/softcard"
import { setSlotIOCallback } from "./memory"
import { hasHardDriveMounted } from "./devices/drivestate"
import { findMemory, getMemoryView, resolveMemoryRangeRequest } from "./memory_view"
import { iigsADB } from "./iigs_adb"
import { iigsClock } from "./iigs_clock"
import { setEnsoniqMachineView } from "./motherboard_ensoniq"
import { isGsDiskLoadAccelerationEnabled, setGsLoadMachineView } from "./motherboard_gs_load"

import {
  getIigsCpuCyclesPerRefresh,
  getSpeedMode,
  isIigsSlowMode,
  setIigsMachineView,
  setIigsSpeedRegister,
  setSpeedModeDefault,
  setSpeedModeState,
  VIDEO_CYCLES_PER_FRAME,
} from "./motherboard_iigs"
import {
  doAdvance6502Timer,
  getCpuSpeed,
  getIigsBeamFrameCount,
  getIigsBeamPos,
  resetIigsVideoClock,
  resetRefreshCounter,
  setCpuSpeed,
} from "./motherboard_run"
export {
  attachAudioClockPort,
  getIigsBeamFrameCount,
  getIigsBeamPos,
  getIigsVideoClock,
  getLastShrFrameForTesting,
  gsSlot5TurboFrameCountForTesting,
  iigsRefreshCatchUpPlan,
  resetCpuSpeedForTesting,
  resetGsSlot5TurboForTesting,
  resetIigsVideoClock,
  resetRefreshCounter,
  setGsSlot5TurboPacerForTesting,
  setIigsBeamPosForTesting,
  setIigsVideoClockForTesting,
} from "./motherboard_run"
export {
  getIigsCpuCyclesPerRefresh,
  iigsSpeedRegister,
  getIigsVblCount,
  resetIigsVblCount,
  isIigsSlowMode,
  setIigsSpeedRegister,
  SHR_FETCH_PASS_HC,
  SHR_SCB_FETCH_VIDEO_CYCLES,
  VBL_VIDEO_CYCLES,
  VIDEO_CYCLES_PER_FRAME,
  VIDEO_CYCLES_PER_LINE,
} from "./motherboard_iigs"
export { ensoniqCatchUp, ensoniqRebaseAfterRateChange } from "./motherboard_ensoniq"
export {
  gsAztecDelayCycleCountForTesting,
  gsAztecDelaySkipCountForTesting,
  resetGsAztecDelaySkipCountForTesting,
  gsSlot5EnblReleaseCountForTesting,
  resetGsSlot5EnblReleaseCountForTesting,
  gsSlot5SettleSkipCountForTesting,
  resetGsSlot5SettleSkipCountForTesting,
  setGsDiskLoadAccelerationForTesting,
} from "./motherboard_gs_load"



// Settings speed rate: the fast-clock cycles per refresh. The effective clock is
// getIigsCpuCyclesPerRefresh() instead; tests that pin the Settings rate use this.
export const getIigsFrameUnits = () => cpuCyclesPerRefresh
export let isDebugging = false
let appMode = "default"
let showDebugTab = false
let refreshTime = 16.6881 // = 17030 / 1020.488
let cpuCyclesPerRefresh = 17030
export const getCpuCyclesPerRefresh = () => cpuCyclesPerRefresh
export const getRefreshTime = () => refreshTime
export const getCyclesToRun = () => cyclesToRun
export const getCycleToRunStart = () => cycleToRunStart
export const setCyclesToRunValue = (cycles: number) => { cyclesToRun = cycles }
export const getPendingRunModeOperation = () => pendingRunModeOperation
export const setPendingRunModeOperation = (operationId: number | undefined) => { pendingRunModeOperation = operationId }
export const getAutoSnapshot = () => autoSnapshot
export const getAutoSnapshotThreshold = () => autoSnapshotThreshold
export const getCyclesSinceLastSnapshot = () => cyclesSinceLastSnapshot
export const setCyclesSinceLastSnapshot = (cycles: number) => { cyclesSinceLastSnapshot = cycles }
export const getTakeSnapshot = () => takeSnapshot
export const setTakeSnapshot = (snapshot: boolean) => { takeSnapshot = snapshot }
export const getTraceCallback = () => tracing ? updateTrace : null

// Machine view for the split-out IIgs clock module: it needs the current
// machine name and Settings frame budget, but must not import this module back.
setIigsMachineView({
  isGS: () => isGSMachine(machineName),
  cyclesPerRefresh: () => cpuCyclesPerRefresh,
})

// Module wiring for the split-out IIgs helpers: the Ensoniq scheduler reads the
// clock/beam state and the disk-load hooks read the current CPU, both owned here.
setEnsoniqMachineView({
  beamPos: getIigsBeamPos,
  beamFrames: getIigsBeamFrameCount,
  cyclesPerRefresh: () => cpuCyclesPerRefresh,
  speedMode: getSpeedMode,
  videoCyclesPerFrame: VIDEO_CYCLES_PER_FRAME,
})
setGsLoadMachineView({
  getCpu: () => cpu,
  isGS: () => isGSMachine(machineName),
})


let cpuRunMode = RUN_MODE.IDLE
export const getCpuRunMode = () => cpuRunMode

let pendingRunModeOperation: number | undefined
let cyclesToRun = 0
let cycleToRunStart = -1
let executionSequence = 0
let executionState: "running" | "paused" = "paused"
let executionPauseReason: ExecutionPauseReason | null = "idle"
let executionBreakpointAddress: number | null = null
let executionMemoryWrite: MemoryWriteEvent | null = null
// let heatMapGetMem = false
let memoryDumpState: MEMORY_DUMP_STATE = MEMORY_DUMP_STATE.NONE
let machineName: MACHINE_NAME = "APPLE2EE"
let veraSlot: VERA_SLOT = 0
let autoSnapshot: AUTO_SNAPSHOT = AUTO_SNAPSHOT.AUTO_OFF
let autoSnapshotThreshold = 100000
let cyclesSinceLastSnapshot = 0
let takeSnapshot = false
let gameSetupTimerID: NodeJS.Timeout | number = 0
let tracing = TEST_DEBUG

// export const setHeatMapGetMem = (state: boolean) => {
//   heatMapGetMem = state
//   updateExternalMachineState()
// }

export const setMemoryDumpState = (state: MEMORY_DUMP_STATE) => {
  memoryDumpState = state
  updateExternalMachineState()
}
  

export const getExternalMemoryView = (request: MemoryViewRequest) => {
  if (cpuRunMode !== RUN_MODE.PAUSED) {
    throw new Error("Memory is available only while the emulator is paused")
  }
  return getMemoryView(request)
}

export const findExternalMemory = (request: MemorySearchRequest) => {
  if (cpuRunMode !== RUN_MODE.PAUSED) {
    throw new Error("Memory is available only while the emulator is paused")
  }
  return findMemory(request)
}

export const createExternalSessionSnapshot = (snapshotId: string) => {
  if (cpuRunMode !== RUN_MODE.PAUSED) {
    throw new Error("Session snapshots can be created only while the emulator is paused")
  }
  return createSessionSnapshot(snapshotId)
}

export const compareExternalSessionMemory = (request: SessionMemoryComparisonRequest) => {
  if (cpuRunMode !== RUN_MODE.PAUSED) {
    throw new Error("Memory is available only while the emulator is paused")
  }
  return compareSessionMemory(request)
}

export const restoreExternalSessionSnapshot = (snapshotId: string) => {
  if (cpuRunMode !== RUN_MODE.PAUSED) {
    throw new Error("Session snapshots can be restored only while the emulator is paused")
  }
  const receipt = restoreSessionSnapshot(snapshotId)
  doSetRunMode(RUN_MODE.PAUSED, false, undefined, {reason: "explicit"})
  return receipt
}

export const doSetMemoryWriteWatchpoint = (request: MemoryViewRequest) => {
  if (cpuRunMode !== RUN_MODE.PAUSED) {
    throw new Error("Memory write watchpoints can be changed only while the emulator is paused")
  }
  const resolved = resolveMemoryRangeRequest(request)
  if (resolved.length > 4096) {
    throw new Error("Memory write watchpoint length must be between 1 and 4096")
  }
  const auxBank = resolved.space === "aux" ? resolved.auxBank : null
  const watchpoint: MemoryWriteWatchpoint = {
    watchpointId: `mwp:${resolved.space}:${auxBank ?? "-"}:${resolved.address}:${resolved.length}`,
    address: resolved.address,
    length: resolved.length,
    space: resolved.space,
    auxBank,
  }
  setCpuMemoryWriteWatchpoint(watchpoint)
  return {...watchpoint, executionSequence}
}

export const doClearMemoryWriteWatchpoint = () => {
  if (cpuRunMode !== RUN_MODE.PAUSED) {
    throw new Error("Memory write watchpoints can be changed only while the emulator is paused")
  }
  return {cleared: setCpuMemoryWriteWatchpoint(null)}
}

export const setTracing = (doTracing: boolean) => {
  tracing = doTracing
}

// methods to capture start and end of VBL for other devices that may need it (mouse)
export const startVBL = (): void => {
  SWITCHES.VBLINV.isSet = false
  onMouseVBL()
}

export const endVBL = (): void => {
  SWITCHES.VBLINV.isSet = true
}

export const getSoftSwitches = (): SoftSwitchStates => {
  const softSwitches = {} as SoftSwitchStates
  for (const key in SWITCHES) {
    softSwitches[key as SoftSwitchName] = SWITCHES[key as SoftSwitchName].isSet
  }
  return softSwitches
}

export const getMachineName = () => {
  return machineName
}

export const doSetState6502 = (newState: STATE6502, operationId?: number) => {
  setState6502(newState)
  updateExternalMachineState()
  if (operationId !== undefined) passWorkerOperationResult(operationId)
}

const resetHeatMapCounts = () => {
  resetHeatMapCPU()
  resetHeatMapMemGet()
  resetHeatMapMemSet()
}

export const doSetCycleCount = (count: number) => {
  setCycleCount(count)
  resetHeatMapCounts()
  cyclesSinceLastSnapshot = s6502.cycleCount
  updateExternalMachineState()
}

export const doSetShowDebugTab = (show: boolean) => {
  showDebugTab = show
  updateExternalMachineState()
}

// const testTiming = () => {
//   let t0 = performance.now()
//   for (let j = 0; j < 10000; j++) {
//     for (let i = 0; i < 0xBFFF; i++) {
//       memGet(i, false)    
//     }
//   }
//   let tdiff = performance.now() - t0
//   console.log(`memGet time = ${tdiff}`)
//   t0 = performance.now()
//   for (let j = 0; j < 10000; j++) {
//     for (let i = 0; i < 0xBFFF; i++) {
//       memSet(i, 255)    
//     }
//   }
//   tdiff = performance.now() - t0
//   console.log(`memSet time = ${tdiff}`)
// }

export const softCard = new SoftCard(2)
let currentSlotConfig: SlotConfig = { ...DEFAULT_SLOT_CONFIG }

export const doSetSlotConfig = (config: SlotConfig) => {
  // The UI may post the saved classic layout first, before it applies a new
  // machine name. Never let a card that the selected machine has no hardware for
  // linger in the worker's slot config: a stale VERA at $C0xx otherwise keeps
  // its audio control visible after switching to the IIgs.
  currentSlotConfig = sanitizeSlotConfig(config, machineName)
  didConfiguration = false
  configureMachine()
  updateExternalMachineState()
}

export const getSlotConfig = () => {
  return currentSlotConfig
}

// $C02D follows the Control Panel assignment: a built-in function leaves the
// motherboard's slot firmware mapped, a card maps the card's ROM. Re-applied
// after any cold-boot path that touches the MMU registers.
export const applyIigsSlotConfig = () => {
  if (!isGSMachine(machineName)) return
  const register = iigsSlotRegisterFor(currentSlotConfig)
  setIigsSlotRegister(register)
  iigsRegisters[0x2D] = register
  updateAddressTables()
}

let didConfiguration = false
export const configureMachine = () => {
  if (didConfiguration) return
  didConfiguration = true
  // Slot-5 media turbo follows the browser load-acceleration switch (see
  // setGsDiskLoadAccelerationForTesting and memory.ts iigs35MediaTurbo).
  setIigs35MediaTurboForTesting(isGsDiskLoadAccelerationEnabled())
  resetCycleCountCallbacks()
  clearSlotCardStateHandlers()

  for (let s = 1; s <= 7; s++) {
    clearSlot(s)
  }

  // Apple IIgs: slots are Control Panel assignments, not card scans. Slots 1-6
  // normally run the motherboard's own slot firmware; only a configured card
  // gets its $C02D (SLTROMSEL) bit set.
  if (isGSMachine(machineName)) {
    disableVideoTerm()
    disableVidHD()
    setAuxCardEnabled(true)

    // Neither a SoftCard nor a Vera exists on the IIgs. A configure pass taken
    // for another machine - the UI posts the stored slot config before the
    // machine name on a fresh profile - leaves both flags set, and doBoot()
    // reads softCard.enabled as an input to the slot-7 decision.
    softCard.enabled = false
    veraSlot = 0

    // The built-in IWM serves both built-in drive families. The slot-5 Smart
    // Port (3.5") and slot-6 Disk Port (5.25") firmware lives in ROM, so no
    // card is installed for either.
    enableDiskDrive35()

    if (currentSlotConfig[1] === "gsPrinter" || currentSlotConfig[1] === "ssc") {
      // The SSC card and the built-in printer port are both a 6551 ACIA in the
      // slot-1 I/O space; $C02D decides whether the card's ROM or the internal
      // firmware at $FF:C100 answers.
      enableSerialCard(true, 1)
    }
    // The slot-1 firmware is only the IIe-compatible path; GS/OS and most
    // IIgs-native programs drive the built-in printer port through the SCC at
    // $C038-$C03F instead (channel A for PR#1, channel B for the ROM serial
    // firmware behind the Print Manager). Hand every byte the SCC transmits to
    // the same printer stream the 6551 uses, so both paths reach the device.
    setIigsSccPrinterSink((value) => passTxCommData(new Uint8Array([value])))
    if (currentSlotConfig[4] === "mockingboard") {
      enableMockingboard(true, 4)
    }
    if (currentSlotConfig[7] === "smartport") {
      enableHardDrive(hasHardDriveMounted())
    }

    applyIigsSlotConfig()

    get6502Instructions()
    return
  }

  // Apple IIe/II+ configuration continues below...

  // Ensure Slot 3 is configured properly: on IIe default to 'aux', 'vidhd' or 'none', on II+ allow 'videoterm', 'vidhd' or 'none'
  if (machineName === "APPLE2P") {
    if (currentSlotConfig[3] !== "none" && currentSlotConfig[3] !== "videoterm" && currentSlotConfig[3] !== "vidhd") {
      currentSlotConfig[3] = "videoterm"
    }
  } else {
    if (currentSlotConfig[3] !== "none" && currentSlotConfig[3] !== "aux" && currentSlotConfig[3] !== "vidhd") {
      currentSlotConfig[3] = "aux"
    }
  }

  softCard.enabled = false
  veraSlot = 0

  const setupSoftCard = (slot: number) => {
    clearSlot(slot)
    softCard.slot = slot
    softCard.enabled = true
    softCard.setMemoryBus({
      read: (addr: number) => memGet(addr, false),
      write: (addr: number, val: number) => memSet(addr, val),
    })
    setSlotIOCallback(slot, (addr: number, value = -1) => {
      if ((addr >> 8) === (0xC0 + slot) && value >= 0) {
        softCard.activateZ80()
      }
      return -1
    })
  }

  // Slot 1
  if (currentSlotConfig[1] === "ssc") {
    enableSerialCard()
  }

  // Slot 2
  if (currentSlotConfig[2] === "softcard") {
    setupSoftCard(2)
  } else if (currentSlotConfig[2] === "passport") {
    enablePassportCard(true, 2)
  } else if (currentSlotConfig[2] === "vera") {
    enableVera(true, 2)
    veraSlot = 2
  }

  // Slot 3
  if (currentSlotConfig[3] === "videoterm") {
    enableVideoTerm()
  } else {
    disableVideoTerm()
  }
  if (currentSlotConfig[3] === "vidhd") {
    enableVidHD(3)
  } else {
    disableVidHD()
  }
  setAuxCardEnabled(currentSlotConfig[3] === "aux" || currentSlotConfig[3] === "vidhd")

  // Slot 4
  if (currentSlotConfig[4] === "mockingboard") {
    enableMockingboard(true, 4)
  } else if (currentSlotConfig[4] === "mouse") {
    enableMouseCard(true, 4)
  } else if (currentSlotConfig[4] === "vera") {
    enableVera(true, 4)
    veraSlot = 4
  } else if (currentSlotConfig[4] === "softcard") {
    setupSoftCard(4)
  }

  // Slot 5
  if (currentSlotConfig[5] === "mouse") {
    enableMouseCard(true, 5)
  } else if (currentSlotConfig[5] === "mockingboard") {
    enableMockingboard(true, 5)
  } else if (currentSlotConfig[5] === "softcard") {
    setupSoftCard(5)
  }

  // Slot 6
  if (currentSlotConfig[6] === "disk2") {
    enableDiskDrive()
  }

  // Slot 7
  if (currentSlotConfig[7] === "smartport") {
    if (!softCard.enabled || hasHardDriveMounted()) {
      enableHardDrive()
    }
  }

  get6502Instructions()
}

export const enableVidHD = (slot = 3) => {
  vidhd.enabled = true
  vidhd.slot = slot
  vidhd.reset()
  setSlotDriver(slot, vidhd.rom)
}

export const disableVidHD = () => {
  vidhd.enabled = false
  vidhd.reset()
}

const resetMachine = () => {
  softCard.reset()
  videoTerm.reset()
  if (vidhd.enabled) {
    vidhd.reset()
  }
  resetFloppyDrives()
  setButtonState()
  resetMouse()
  // The ADB micro's internal RAM survives a system reset, and the ROM keeps its
  // warm-boot marker in uC RAM $51 ($A5 = warm, see iigsADB.reset()). Ctrl-Reset
  // must leave that RAM in place, including when it is pressed during the boot's
  // device scan: a real Ctrl-Reset is warm, and clearing this marker made every
  // press restart the full power-on ADB/device scan, which is what the user felt
  // as a complete reset. doBoot() still clears it for a real power-on cold start.
  iigsADB.reset(false)
  resetPassport()
  if (veraSlot !== 0) {
    resetVera()
  }
  resetSerial()
  // A Ctrl-Reset or reboot can arrive mid-RTC transaction; without clearing the
  // CB serial framing/serial state the ROM's battery-RAM signature read fails
  // into the fatal-error path (ROM 03 in particular). Cold boot reseeds BRAM
  // through memoryReset()/iigsClock.reset(true); a reset only clears transaction.
  if (isGSMachine(machineName)) {
    iigsClock.reset(false)
  }
  // A reset or reboot must silence every sound device still holding state, not
  // just the slot cards. The Mockingboard oscillators keep their timer state in
  // slot ROM, and the IIgs DOC keeps its oscillator/wavetable state in the chip,
  // so both would keep sounding (or ringing) after Ctrl-Reset without this.
  if (currentSlotConfig[4] === "mockingboard") {
    resetMockingboard(4)
  }
  if (currentSlotConfig[5] === "mockingboard") {
    resetMockingboard(5)
  }
  if (isGSMachine(machineName)) {
    iigsEnsoniq.reset()
  }
}

export const doBoot = () => {
  setCycleCount(0)
  memoryReset()
  // Power-on is a cold start: invalidate the warm-start signature before the
  // ROM starts. A Ctrl-Reset deliberately keeps it (see doReset); gssquared's
  // computer_t::reset(cold_start) only zeroes $03F2-$03F4 for a cold start.
  if (isGSMachine(machineName)) {
    memSet24(0x03f2, 0x00)
    memSet24(0x03f3, 0x00)
    memSet24(0x03f4, 0x00)
  }
  if (isGSMachine(machineName)) iigsEnsoniq.reset()
  doSetRom(machineName)
  // memoryReset() wipes the peripheral-card windows, so a boot has to rebuild
  // the slot layout even when configureMachine() already ran for a mounted
  // image. Leaving didConfiguration set made the second boot leave every slot
  // ROM at the power-up fill: VERA, serial, and the other cards vanished until
  // the next doSetSlotConfig() call, and the rebooted game could not initialize
  // the card whose reset handler had just asked the ROM to boot it.
  didConfiguration = false
  configureMachine()
  if (code.length > 0) {
    const pcode = parseAssembly(0x300, code.split("\n"))
    memory.set(pcode, 0x300)
  }
//  testTiming()

  const isIigs = isGSMachine(machineName)

  resetNativeHardDrive()   // power-on: /A2TS back, no unit ejected
  if (isIigs ? hasHardDriveMounted() : (!softCard.enabled || hasHardDriveMounted())) {
    enableHardDrive()
  }

  if (isIigs) {
    iigsInitInterrupts()
    applyIigsSlotConfig()
  }
  doReset()
  // Like the ADB below, VERA's audio hold belongs to warm starts only: doBoot()
  // runs doReset() to initialize the machine, but a power-on must not mute a
  // card whose software never programs the display composer (audio-only use).
  if (veraSlot !== 0) releaseVeraAudioHold()
  // Power-on is a cold start: the ADB micro-controller's internal RAM (and with
  // it the ROM's warm-boot marker at uC RAM $51) is undefined until the ROM
  // writes it, unlike a Ctrl-Reset which leaves it in place. doReset() above
  // deliberately keeps that RAM warm for every reset, so the boot must clear it
  // after, not before (the reset would otherwise undo the power-on cold start).
  iigsADB.reset(true)
  // This is a hack. If we don't currently have a hard drive image on boot,
  // temporarily disable the hard drive and then re-enable it later.
  // This allows the floppy disk to boot instead.
  const ds = getHardDriveState(1)
  if (ds.filename === "") {
    enableHardDrive(false)
    // The IIgs does not re-enable on a timer: mounting an image enables the
    // driver itself, and the ROM's device scan is still running 200 ms after a
    // cold boot, so a card that appears mid-scan becomes the startup device and
    // the 3.5"/5.25" firmware is never tried.
    if (!isIigs && (!softCard.enabled || hasHardDriveMounted())) {
      setTimeout(() => { enableHardDrive() }, 200)
    }
  }
}

// On a real IIgs the ROM's Ctrl-Reset handler beeps before it looks at the
// warm-start signature: FF:FA87 does JSR $F89A (the tone call) and only then
// FF:FA8A runs the $03F3 ^ $A5 == $03F4 check and FF:FADE does JMP ($03F2).
// When that signature is valid doReset jumps straight through $03F2, so the
// handler never runs and Ctrl-Reset would be silent. Replay the ROM's tone with
// the number of toggles and the $C030 cadence its speaker loop drives (FF:A0AF
// LDA $C030: three ~1612-cycle iterations then one ~2014-cycle iteration): a
// single 93-toggle beep.
//
// The tone is delivered 24 toggles per frame instead of all at once. A reset
// posts AUDIO_RESET, and the UI tears its speaker worklet down on that message,
// so a single batch would be dropped while the graph rebuilds. Spreading the
// batches lets the later ones land in the live worklet, the way the ROM's own
// frame-spread beep survives the same teardown.
const iigsResetBeepToggles = 93
const iigsResetBeepPattern = [1612, 1612, 1612, 2014]
const iigsResetBeepBatch = 24
const iigsResetBeepFrameMs = 17
const playIigsResetBeep = () => {
  // The cadence is deliberately not tied to the CPU's real cycle counter: the
  // worklet only plays the spacing between toggles, and keeping this sequence
  // contiguous means a batch boundary cannot change the tone's pitch.
  let cycle = s6502.cycleCount + iigsResetBeepPattern[0]
  let toggle = 0
  const postBatch = () => {
    const end = Math.min(toggle + iigsResetBeepBatch, iigsResetBeepToggles)
    while (toggle < end) {
      passClickSpeaker(cycle)
      cycle += iigsResetBeepPattern[toggle % iigsResetBeepPattern.length]
      toggle++
    }
    if (toggle < iigsResetBeepToggles) setTimeout(postBatch, iigsResetBeepFrameMs)
  }
  postBatch()
}

export const doReset = () => {
  // The Programmer's Guide warm-start signature lives at $03F2-$03F4:
  // $03F2/$03F3 are the little-endian warm-start address, and $03F4 is the
  // checksum ($03F3 ^ $A5). Capture it before any reset state is torn down so a
  // valid signature can survive a Ctrl-Reset and be honoured below.
  const gsWarmSignature = isGSMachine(machineName)
    ? [(memGet24(0x03f2) & 0xff), (memGet24(0x03f3) & 0xff), (memGet24(0x03f4) & 0xff)]
    : null
  clearInterrupts()
  resetSoftSwitches()
  resetIigsVideoClock()
  // The displayed SHR frame is beam-captured, so a reset must drop the last
  // frame's contents instead of letting them be posted until the beam repaints
  // a line (which never happens while the machine sits paused).
  resetShrBeamFrame()
  // Reset banked RAM
  memGet(0xC082, false)
  cpu.reset()
  if (isGSMachine(machineName)) {
    iigsClearInterrupts()
    // A hardware reset clears the interrupt enable register as well as the
    // pending flags: iigsClearInterrupts() leaves $C041 INTEN untouched, and
    // GS/OS keeps its VBL enable (bit 3) there. Cold boot already zeroes $C041
    // in memory.ts, so Ctrl-Reset does the same. (Note: $C046 bit7 is the mouse
    // button state, not an interrupt flag; the ROM's FF:71A0 check treats it as
    // "mouse held" to enter the self-test, so stale INTEN alone is not what
    // produces System Bad: FFFF0000.)
    iigsRegisters[0x41] = 0
    // A hardware reset returns the CPU to fast mode; software reads the same
    // value back from $C036, so keep both views in step across Ctrl-Reset.
    // ROM 03 additionally latches bit 6 (power-on status) on reset.
    const speedRegister = isIigsRom03() ? 0xC0 : 0x80
    setIigsSpeedRegister(speedRegister)
    iigsRegisters[0x36] = speedRegister
    // Hardware reset values for the IIgs GCB/shadow and NEWVIDEO registers
    // (gssquared MMU_IIgs::reset: reg_shadow=0x08, reg_new_video=0x01) and the
    // ROMBANK bit of the $C068 state register. Doom and Wolfenstein leave
    // $C035 at 0x7F (all shadowing inhibits, including IOLC) and $C029 at
    // 0xC1 (SHR on, aux linear); without resetting them a Boot or Ctrl-Reset
    // from those titles exposes fast RAM at bank $00/$01 $C000-$FFFF, so the
    // reset vector and boot ROM read 0xFF: the CPU slides through 0xFF bytes
    // and the screen shows the garbage grid (cold Boot), or a GS/OS warm start
    // re-enters Doom's init and stops at the status-bar step (Reset).
    // SWITCHES.NEWVIDEO is already cleared by resetSoftSwitches() above.
    iigsRegisters[0x35] = 0x08
    iigsRegisters[0x29] = 0x01
    iigsRegisters[0x68] &= ~0x02
    // The IWM's logic state sequencer runs on wall-clock cycles. A reset can
    // follow a long pause (breakpoint, menu), so restart its timing rather
    // than letting it shift thousands of idle bits into the data register.
    iwmResetTiming()
    // The Programmer's Guide warm-start signature lives at $03F2-$03F4:
    //   $03F2/$03F3 = little-endian warm target, $03F4 = checksum ($03F3 ^ $A5)
    // A warm Ctrl-Reset must preserve it; only power-on/cold start invalidates it
    // (gssquared's computer_t::reset(cold_start) clears $03F2-$03F4 only for a
    // cold start). Zeroing it on Ctrl-Reset turned every reset with media into
    // the cold device-scan path.
    // A hardware reset clears SLTROMSEL; the machine then re-applies the
    // Control Panel assignment.
    applyIigsSlotConfig()
    // The ADB micro-controller repeat-rate table follows the installed ROM:
    // ROM 03's table is the reverse order plus two extra-slow slots.
    iigsADB.setRom03(isIigsRom03())
  }
  resetMachine()
  let iigsWarmStarted = false
  if (gsWarmSignature) {
    const [sigLow, sigHigh, sigChecksum] = gsWarmSignature
    const signatureValid = ((sigHigh ^ 0xa5) & 0xff) === sigChecksum
    // $00/$E0/$45 and the $03/$E0/$45 tail the ROM writes on its provisional
    // warm path (the startup slot lands in the low byte) are the device-scan
    // marker family. Their target is not the guide's generic JMP ($03F2) entry
    // unless the ROM's provisional path (FF:FADB LDY #3 / JMP FEE6) decides so;
    // leave the whole family to the ROM instead of jumping the classic vector.
    const provisionalSignature = sigHigh === 0xe0 && sigChecksum === 0x45
    if (signatureValid && !provisionalSignature) {
      // A valid Programmer's Guide signature is a warm start: the ROM's reset
      // handler jumps through $03F2/$03F3. The target is always read from the
      // signature ($03F3<<8 | $03F2), never a fixed address, so every OS's own
      // warm entry works: DOS 3.3 uses $9DBF ($03F2=$BF,$03F3=$9D,$03F4=$38),
      // ProDOS uses $BE00 ($03F2=$00,$03F3=$BE,$03F4=$1B), and others differ.
      // This ROM's reset path never takes that branch (its code invalidates the
      // signature at FF:8055/59), so honour the book's warm start here.
      const warmStart = (sigHigh << 8) | sigLow
      ;(cpu as CPU65816).PC = warmStart & 0xffff
      // The ROM beeps from the same handler we skipped to get here; sound it
      // after the audio-reset signal below so the tone reaches the worklet that
      // reset rebuilds.
      iigsWarmStarted = true
    }
  }
  // Boot and Ctrl-Reset must silence transports that hold already-scheduled
  // audio (Mockingboard oscillators/envelopes, MIDI notes, the VERA PSG/FM/PCM
  // queue, and DOC buffers). resetMachine() clears the worker-side sound-chip
  // state; this companion signal clears the UI-side scheduling graphs.
  passAudioReset()
  if (iigsWarmStarted) playIigsResetBeep()
  // Otherwise Heat Map data survives a reset/reboot indefinitely (it was
  // previously cleared only by doSetCycleCount, a time-travel-only path),
  // so PC/memory activity from before this reboot stays mixed in with the
  // new run.
  resetHeatMapCounts()
  cyclesSinceLastSnapshot = s6502.cycleCount
  // Force the help text panel back to default on reset/reboot paths.
  handleGameSetup(true)
}

// The theoretical maximum speed is about 66 MHz if we completely disable
// the 6502 cpu and just do screen refreshes.
// If we enable the 6502, and just play with the cpuCyclesPerRefresh,
// then for the Choplifter demo screen the results look something like:
//  17030:     5.5 MHz
//  17030 * 2: 9.2 MHz
//  17030 * 3: 12.9 MHz
//  17030 * 4: 15.4 MHz
//  17030 * 5: 17.4 MHz
//  17030 * 10: 23.8 MHz
//  17030 * 20: 29.1 MHz
//
// If we also change the GUI iRefresh interval (see down below) to 10,
// then we get:
//  17030:     17.5 MHz
//  17030 * 2: 24.4 MHz
//  17030 * 3: 27.3 MHz
//  17030 * 4: 29.2 MHz
//  17030 * 5: 30.8 MHz
//  17030 * 10: 33.2 MHz
//
// Note that making the cyclesPerRefresh too large can cause games to be
// less responsive to keyboard input, since we're checking the keyboard
// less often.
export const doSetSpeedMode = (speedModeIn: number, operationId?: number) => {
  setSpeedModeState(speedModeIn)
  // Profiles own the refresh budget, so a machine switch cannot pair a GS
  // cycle table with a classic refresh interval. Warp yields to the timer.
  const profile = getMachineProfile(machineName)
  refreshTime = speedModeIn === 4 ? 0 : profile.speed.refreshTime
  cpuCyclesPerRefresh = getProfileCyclesPerRefresh(profile, speedModeIn)
  setJoystickCyclesPerRefresh(cpuCyclesPerRefresh)
  // The new CPU rate changes frame length, so restart the clock in the new
  // frame Ã¢â‚¬â€ but not the captured-row boundary: the guest is still painting
  // the frame the beam is halfway through, and -1 here would make the next run
  // loop call beginShrFrame() mid-refresh and drop those late draws.
  resetIigsVideoClock(true)
  resetRefreshCounter()
  updateExternalMachineState()
  if (operationId !== undefined) passWorkerOperationResult(operationId)
}

export const doSetAppMode = (mode: string) => {
  appMode = mode
}

export const runOnlyMode = () => {
  return appMode === "game" || appMode === "embed"
}

export const doSetIsDebugging = (enable: boolean) => {
  isDebugging = enable
  updateExternalMachineState()
}

export const doSetAutoSnapshot = (autoSnapshotIn: AUTO_SNAPSHOT) => {
  autoSnapshot = autoSnapshotIn
  cyclesSinceLastSnapshot = s6502.cycleCount
  switch (autoSnapshot) {
    case AUTO_SNAPSHOT.AUTO_OFF:  // fall through
    case AUTO_SNAPSHOT.AUTO_100K:
      autoSnapshotThreshold = 100000
      break
    case AUTO_SNAPSHOT.AUTO_1M:
      autoSnapshotThreshold = 1000000
      break
    default:
      console.error(`Unknown auto snapshot mode: ${autoSnapshot}`)
      autoSnapshotThreshold = 100000
      break
  }
}

export const doSetMemory = (addr: number, value: number) => {
  if (addr >> 8 === 0xC0) {
    memSet(addr, value)
  } else {
    memory[addr] = value
  }
  // If we have set an HGR memory location (for example) be sure to
  // pass our updated data to the main thread.
  if (addr >= 0x2000 && addr <= 0x5FFF && cpuRunMode === RUN_MODE.PAUSED) {
    exportMemoryToHiresLine(hiresAddressToLine(addr))
  }
  updateExternalMachineState()
}

export const doWriteMemory = (addr: number, data: Uint8Array, operationId?: number) => {
  let bytesProcessed = 0
  try {
    for (const value of data) {
      memSet(addr + bytesProcessed, value)
      bytesProcessed += 1
    }
    refreshMemoryBlock(addr, data.length)
    if (operationId !== undefined) passWorkerOperationResult(operationId)
  } catch (error) {
    if (operationId === undefined) throw error
    passWorkerOperationResult(
      operationId,
      `Memory write processed ${bytesProcessed} of ${data.length} bytes; the next byte and earlier writes may have taken effect. ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

const refreshMemoryBlock = (addr: number, length: number) => {
  if (cpuRunMode === RUN_MODE.PAUSED) {
    const hiresLines = new Set<number>()
    for (let offset = 0; offset < length; offset++) {
      const address = addr + offset
      if (address >= 0x2000 && address <= 0x5FFF) {
        hiresLines.add(hiresAddressToLine(address))
      }
    }
    hiresLines.forEach(exportMemoryToHiresLine)
  }
  updateExternalMachineState()
}

export const doLoadBinary = (
  addr: number,
  data: Uint8Array,
  operationId?: number,
) => {
  try {
    configureMachine()
    loadMainMemoryBlock(addr, data)
    refreshMemoryBlock(addr, data.length)
    if (operationId !== undefined) passWorkerOperationResult(operationId)
  } catch (error) {
    if (operationId === undefined) throw error
    passWorkerOperationResult(operationId, error instanceof Error ? error.message : String(error))
  }
}

export const doSetMachineName = (name: MACHINE_NAME, reset = true, publishState = true) => {
  machineName = name
  // The paddle hardware times out in wall-clock time, but the guest measures it
  // in raw CPU cycles and a classic title on the IIgs can calibrate its own loop
  // against the 1.020484 MHz slow clock ($C036 bit 7 clear). Normalise the
  // measured cycles against that execution-rate request, not the Settings budget,
  // or a centred stick reads as full deflection when the user selected 2.8 MHz
  // for a title that runs its paddle code at 1.02 MHz. Registration must happen
  // here, not at module load: motherboard.ts is imported back through the
  // joystick's game_mappings -> keyboard -> memory cycle, so the joystick export
  // is only fully bound once the worker modules have all loaded.
  setJoystickClockSource(() => ({
    cyclesPerRefresh: cpuCyclesPerRefresh,
    slowMode: isGSMachine(machineName) && isIigsSlowMode(),
  }))
  // The 3.5" drive's seek/motor settle timers are video-cycle counts
  // (gssquared Floppy35_woz::update_timers) while this model counts CPU
  // cycles, so the drive needs the live conversion factor for the current
  // speed. Register it here for the same reason as the paddle source: memory.ts
  // is loaded *from* devices/diskdata.ts, so pushing the setter during module
  // initialisation reaches an export that diskdata has not bound yet.
  setIigs35TimerScale(() => getIigsCpuCyclesPerRefresh() / VIDEO_CYCLES_PER_FRAME)

  if (isGSMachine(machineName)) {
    cpu = new CPU65816(memGet24, memSet24)
    ;(cpu as CPU65816).setVectorReadCallback((address: number) => {
      // 65816 vector pull (VP) always reads from Bank $FF ROM on Apple IIgs
      return memGet24(0xFF0000 | (address & 0xFFFF))
    })
  } else {
    cpu = new CPU6502Wrapper()
  }
  // Let debugging instrumentation (iigs_adb etc., which cannot import this
  // module without a cycle) see where in the guest a softswitch read happened.
  setCpuPcGetter(() => {
    const c = cpu as unknown as { PB?: number; PC?: number }
    return c.PB !== undefined && c.PC !== undefined ? (c.PB << 16) | c.PC : -1
  })

  const profile = getMachineProfile(name)
  if (profile.family === "gs") {
    currentSlotConfig = getProfileDefaultSlotConfig(profile, name)
  } else {
    // Switching between classic models keeps the user's card layout; only slot
    // 3 has to change family (Videoterm on the II+, RAMWorks on the IIe).
    const slot3Cards = getProfileSlotChoices(profile, name, 3).map(choice => choice.card)
    if (!slot3Cards.includes(currentSlotConfig[3])) {
      currentSlotConfig[3] = getProfileDefaultSlotConfig(profile, name)[3]
    }
  }
  didConfiguration = false
  doSetRom(machineName)
  configureMachine()
  const defaultSpeedMode = setSpeedModeDefault(getProfileDefaultSpeedMode(profile))
  refreshTime = defaultSpeedMode === 4 ? 0 : profile.speed.refreshTime
  cpuCyclesPerRefresh = getProfileCyclesPerRefresh(profile, defaultSpeedMode)
  setJoystickCyclesPerRefresh(cpuCyclesPerRefresh)
  if (isGSMachine(machineName)) {
    iigsInitInterrupts()
    applyIigsSlotConfig()
  }
  if (reset) doReset()
  if (publishState) updateExternalMachineState()
}

// The IIgs ROM revision is a machine-wide choice (machine menu "ROM 01" /
// "ROM 03"). Swapping the system ROM is a hardware change, so it cold-boots:
// doBoot() reloads the ROM, clears memory and runs the reset path.
export const doSetIigsRomVersion = (version: IigsRomVersion, reset = true, publishState = true) => {
  if (!setIigsRomVersion(version)) return
  if (isGSMachine(machineName)) {
    if (reset) {
      doBoot()
    } else {
      doSetRom(machineName)
      didConfiguration = false
      configureMachine()
      iigsInitInterrupts()
    }
  }
  if (publishState) updateExternalMachineState()
}

export const doSetVeraSlot = (slot: VERA_SLOT) => {
  if (slot !== 0 && slot !== 2 && slot !== 4) return
  if (!getMachineCapabilities(machineName).hasVeraCard) {
    // Preferences keep a classic VERA slot across machine switches, but the
    // IIgs has no slot card bus position for it. Clearing it here must not
    // mutate the GS Control Panel's built-in slot assignments.
    if (veraSlot !== 0) {
      veraSlot = 0
      didConfiguration = false
      configureMachine()
      updateExternalMachineState()
    }
    return
  }
  if (veraSlot === slot) return
  veraSlot = slot
  if (slot === 2) {
    currentSlotConfig[2] = "vera"
    if (currentSlotConfig[4] === "vera") currentSlotConfig[4] = "none"
  } else if (slot === 4) {
    currentSlotConfig[4] = "vera"
    if (currentSlotConfig[2] === "vera") currentSlotConfig[2] = "none"
  } else {
    if (currentSlotConfig[2] === "vera") currentSlotConfig[2] = "none"
    if (currentSlotConfig[4] === "vera") currentSlotConfig[4] = "none"
  }
  didConfiguration = false
  configureMachine()
  updateExternalMachineState()
}

// Temporarily hijack the CPU to change the string variable value.
// Put the string `name="value"` into the $200 input buffer and then call
// the Applesoft routine to parse it and set the new value.
export const doExecuteBasicCommand = (command: string) => {
  const prevState = {...s6502}
  const stackPlusBuffer = getDataBlock(0x100)
  const code = `
       JSR   $D82A
LOOP   JMP   LOOP
`
  const addr = 0x100
  const pcode = parseAssembly(addr, code.split("\n"))
  for (let i = 0; i < command.length; i++) {
    memory[0x200 + i] = command.charCodeAt(i)
  }
  memory[0x200 + command.length] = 0  // null terminate the command
  memory.set(pcode, addr)
  // Applesoft expects to find the input buffer address at $B8, $B9.
  memory[0xB8] = 0x00
  memory[0xB9] = 0x02
  // Accumulator is expected to contain the first character of the variable name.
  s6502.Accum = command.charCodeAt(0)
  s6502.PC = addr
  // Applesoft takes about 1100 cycles + 39 cycles per character to process a string,
  // and about 20,000 cycles to process a float.
  // So just wait a bit longer than that before restoring our previous state.
  setTimeout(() => {
    setMemoryBlock(0x100, stackPlusBuffer)
    setState6502(prevState)
  }, 30)
}

export const doSetRamWorks = (size: number) => {
  setRamWorks(size)
  updateExternalMachineState()
}

// Snapshots are requested from several directions - auto-repeat keystrokes, breakpoint
// "snapshot" actions, and the Time Travel button - and each one needs to land at the end
// of a display cycle rather than mid-instruction, so requests are collapsed into a single
// trailing timeout.
const SNAPSHOT_COLLAPSE_MS = 90
// A trailing timeout with no floor can be starved: a caller that keeps firing more often
// than SNAPSHOT_COLLAPSE_MS would reset the timer forever and the snapshot would never be
// taken, silently. Once a burst has run this long, stop collapsing and take it anyway.
const SNAPSHOT_MAX_WAIT_MS = 200

let timeout: NodeJS.Timeout | null = null
let firstRequestTime: number | null = null

// Set a flag and save our slice at the end of the next 6502 display cycle.
// Otherwise we risk saving in the middle of a keystroke.
export const requestSnapshot = () => {
  if (timeout) {
    clearTimeout(timeout)
    timeout = null
  }
  const now = performance.now()
  if (firstRequestTime === null) firstRequestTime = now
  // Have we waited too long?
  if ((now - firstRequestTime) >= SNAPSHOT_MAX_WAIT_MS) {
    firstRequestTime = null
    takeSnapshot = true
  } else {
    timeout = setTimeout(() => {
      takeSnapshot = true
      timeout = null
      firstRequestTime = null
    }, SNAPSHOT_COLLAPSE_MS)
  }
}

export const doStepInto = () => {
  doSetBreakpointSkipOnce()
  if (cpuRunMode === RUN_MODE.IDLE) {
    doBoot()
    cpuRunMode = RUN_MODE.PAUSED
  }
  // Remove all tracelog values if we are no longer tracing.
  if (!tracing) clearTracelog()
  if (cpu.processInstruction(tracing ? updateTrace : null) !== -1) {
    doSetRunMode(RUN_MODE.PAUSED, true, undefined, {reason: "step"})
  }
}

export const doStepOver = () => {
  doSetBreakpointSkipOnce()
  if (cpuRunMode === RUN_MODE.IDLE) {
    doBoot()
    cpuRunMode = RUN_MODE.PAUSED
  }
  if (memGet(s6502.PC, false) === 0x20) {
    // Remove all tracelog values if we are no longer tracing.
    if (!tracing) clearTracelog()
    // If we're at a JSR then briefly step in, then step out.
    if (cpu.processInstruction(tracing ? updateTrace : null) !== -1) doStepOut()
  } else {
    // Otherwise just do a single step.
    doStepInto()
  }
}

export const doStepOut = () => {
  doSetBreakpointSkipOnce()
  if (cpuRunMode === RUN_MODE.IDLE) {
    doBoot()
    cpuRunMode = RUN_MODE.PAUSED
  }
  setStepOut()
  doSetRunMode(RUN_MODE.RUNNING)
}


export const doSetRunMode = (
  cpuRunModeIn: RUN_MODE,
  doShowDebugTab = true,
  operationId?: number,
  stop?: ExecutionStopDescriptor,
) => {
  if (cpuRunModeIn !== RUN_MODE.RUNNING) {
    requestConditionalInputTermination("unexpected_stop")
    interruptKeySequence()
  }
  if (pendingRunModeOperation !== undefined && pendingRunModeOperation !== operationId) {
    passWorkerOperationResult(pendingRunModeOperation, "Worker operation was superseded")
  }
  const isTransitional = cpuRunModeIn === RUN_MODE.NEED_BOOT || cpuRunModeIn === RUN_MODE.NEED_RESET
  pendingRunModeOperation = isTransitional ? operationId : undefined
  configureMachine()
  if (doShowDebugTab && cpuRunMode === RUN_MODE.RUNNING && cpuRunModeIn === RUN_MODE.PAUSED) {
    showDebugTab = true
  }
  cpuRunMode = cpuRunModeIn
  if (cpuRunMode === RUN_MODE.RUNNING && executionState !== "running") {
    executionSequence++
    executionState = "running"
    executionPauseReason = null
    executionBreakpointAddress = null
    executionMemoryWrite = null
    if (cyclesToRun > 0) {
      cycleToRunStart = s6502.cycleCount
    }
  } else if (cpuRunMode === RUN_MODE.PAUSED && (executionState !== "paused" || stop !== undefined)) {
    executionSequence++
    executionState = "paused"
    executionPauseReason = stop?.reason ?? "explicit"
    executionBreakpointAddress = stop?.breakpointAddress ?? null
    executionMemoryWrite = stop?.memoryWrite ?? null
  } else if (
    cpuRunMode === RUN_MODE.IDLE
    && (executionState !== "paused" || executionPauseReason !== "idle")
  ) {
    executionSequence++
    executionState = "paused"
    executionPauseReason = "idle"
    executionBreakpointAddress = null
    executionMemoryWrite = null
  }
  if (cpuRunMode === RUN_MODE.PAUSED) {
    syncSoftSwitchStatusFlags()
    if (gameSetupTimerID) {
      clearInterval(gameSetupTimerID)
      gameSetupTimerID = 0
    }
    doPauseDrive()
  } else if (cpuRunMode === RUN_MODE.RUNNING) {
    doPauseDrive(true)
    doSetBreakpointSkipOnce()
    // If we go back in time and then resume running, remove all future states.
    fixSaveStates()
    if (!gameSetupTimerID) {
      gameSetupTimerID = setInterval(handleGameSetup, 1000)
    }  
  }
  // Remove all tracelog values if we are no longer tracing.
  if (!tracing) clearTracelog()
  updateExternalMachineState()
  if (cpuRunModeIn !== RUN_MODE.RUNNING && !isTransitional) {
    finishConditionalInputSequence(s6502.cycleCount)
  }
  resetRefreshCounter()
  // Jump start the emulator if we have never executed anything.
  if (getCpuSpeed() === 0) {
    setCpuSpeed(1)
    doAdvance6502Timer()
  }
  if (operationId !== undefined && !isTransitional) passWorkerOperationResult(operationId)
}

export const doSetCyclesToRun = (cycles: number) => {
  if (isNaN(cycles) || cycles < 1) {
    cyclesToRun = 0
  } else {
    cyclesToRun = cycles
  }
}

const doAutoboot = (fn: () => void) => {
  if (cpuRunMode === RUN_MODE.IDLE) {
    doSetRunMode(RUN_MODE.NEED_BOOT)
    // Wait a bit for the cpu to boot and then do reset.
    setTimeout(() => {
      doSetRunMode(RUN_MODE.NEED_RESET)
      // After giving the reset some time, load the binary block.
      setTimeout(() => { fn() }, 200)
    }, 200)
  } else {
    fn()
  }
}

export const doSetBinaryBlock = (addr: number, data: Uint8Array, run: boolean) => {
  const loadBlock = () => {
    setMemoryBlock(addr, data)
    if (run) {
      setPC(addr)
    }
  }
  doAutoboot(loadBlock)
}

export const doRunBinary = (addr: number, data: Uint8Array, entryAddress = addr) => {
  // A direct run starts from reset hardware state before execution resumes.
  configureMachine()
  doReset()
  setMemoryBlock(addr, data)
  setPC(entryAddress)
  doSetRunMode(RUN_MODE.RUNNING, false)
}

export const doSetPastedText = (text: string) => {
  const doPaste = () => {
    sendPastedText(text)
  }
  doAutoboot(doPaste)
}

const getMemoryDump = () => {
  if (cpuRunMode === RUN_MODE.IDLE || !isDebugging) {
    return new Uint8Array()
  }
  // Only get the memory relevant to the current memory dump state.
  switch (memoryDumpState) {
    case MEMORY_DUMP_STATE.CURRENT:
      return getCurrentMemory()
    case MEMORY_DUMP_STATE.MAIN:
      return getMainMemory()
    case MEMORY_DUMP_STATE.AUX:
      return getAuxMemory()
    case MEMORY_DUMP_STATE.HGR1:
      return getHgr1Memory()
    case MEMORY_DUMP_STATE.HGR2:
      return getHgr2Memory()
    case MEMORY_DUMP_STATE.NONE:
    default:
      return new Uint8Array()
  }
}

const getCurrentMemoryIfNeeded = () => {
  if (cpuRunMode === RUN_MODE.IDLE || !isDebugging || memoryDumpState === MEMORY_DUMP_STATE.CURRENT) {
    return new Uint8Array()
  }
  return getCurrentMemory()
}

const getBasicMemory = () => {
  const zp = getZeroPage()
  const varStart = zp[0x69] | (zp[0x6A] << 8)
  const arrStart = zp[0x6B] | (zp[0x6C] << 8)
  let basicVars = memory.slice(varStart, arrStart + 1)
  const nvarLength = basicVars.length - 1
  // Make sure there's a zero byte at the end of the variables.
  basicVars[nvarLength] = 0
  // For strings, extract the string, append them to the end of basicVars,
  // and then update the pointer to point to the new location.
  for (let addr = 0; addr < nvarLength; addr += 7) {
    const vardata = basicVars.slice(addr, addr + 7)
    const nameByte1 = vardata[0]
    if (nameByte1 === 0) break // No more variables
    const nameByte2 = vardata[1]
    const isString = (nameByte1 & 0x80) === 0 && (nameByte2 & 0x80)
    if (isString) {
      const strAddr = vardata[3] | (vardata[4] << 8)
      const strLen = vardata[2]
      const value = memory.slice(strAddr, strAddr + strLen)
      basicVars[addr + 3] = basicVars.length & 0xFF
      basicVars[addr + 4] = (basicVars.length >> 8) & 0xFF
      basicVars = new Uint8Array([...basicVars, ...value])
    }
  }
  return basicVars
}

const doGetStackString = () => {
  return (cpuRunMode !== RUN_MODE.IDLE) ? getStackString() : ""
}

let didPassSoftSwitchDescriptions = false

export const getExternalMachineState = () => {
  // Make sure the push button values are up to date, since they can
  // be modifed by other softswitches (like for the Sirius Joyport).
  memGet(SWITCHES.PB0.isSetAddr, false)
  memGet(SWITCHES.PB1.isSetAddr, false)
  const state: MachineState = {
    addressGetTable: addressGetTable,
    altChar: SWITCHES.ALTCHARSET.isSet,
    basicMemory: getBasicMemory(),
    breakpoints: breakpointMap,
    button0: SWITCHES.PB0.isSet,
    button1: SWITCHES.PB1.isSet,
    canGoBackward: getGoBackwardIndex() >= 0,
    canGoForward: getGoForwardIndex() >= 0,
    c800Slot: C800SlotGet(),
    cout: memGet(0x0039, false) << 8 | memGet(0x0038, false),
    cpuSpeed: getCpuSpeed(),
    currentMemory: getCurrentMemoryIfNeeded(),
    extraRamSize: 64 * (RamWorksMaxBank + 1),
    execution: {
      executionSequence,
      state: executionState,
      pauseReason: executionPauseReason,
      breakpoint: executionBreakpointAddress === null ? null : {
        breakpointId: `bp:${executionBreakpointAddress}`,
        address: executionBreakpointAddress,
      },
      memoryWrite: executionMemoryWrite,
      PC: s6502.PC,
      A: s6502.Accum,
      X: s6502.XReg,
      Y: s6502.YReg,
      S: s6502.StackPtr,
      PStatus: s6502.PStatus,
      machineName,
      memoryConfiguration: {
        slot3Card: currentSlotConfig[3],
        ramWorksKb: 64 * (RamWorksMaxBank + 1),
      },
    },
    heatMapCPU: getHeatMapCPU(),
    heatMapCPUMax: getHeatMapCPUMax(),
    heatMapGetMem: getHeatMapMemGet(),
    heatMapGetMemMax: getHeatMapMemGetMax(),
    heatMapSetMem: getHeatMapMemSet(),
    heatMapSetMemMax: getHeatMapMemSetMax(),
    hires: getHires(),
    iTempState: getTempStateIndex(),
    isDebugging: isDebugging,
    isTracing: tracing,
    lores: getTextPage(true),
    machineName: machineName,
    memoryDump: getMemoryDump(),
    noDelayMode: !SWITCHES.COLUMN80.isSet && SWITCHES.DHIRES.isSet && machineName !== "APPLE2P",
    ramWorksBank: RamWorksBankGet(),
    runMode: cpuRunMode,
    s6502: s6502,
    showDebugTab: showDebugTab,
    shr: getShrCompletedDisplay(),
    shrRowMode: getShrRowMode(),
    shrPalettes: getShrLinePalettes(),
    // The IIgs border is painted by software writing $C034 at dot-timed positions,
    // so a demo's marquee is a raster pattern that only exists in these samples.
    border: getBorderDisplay(),
    slotConfig: currentSlotConfig,
    softSwitches: getSoftSwitches(),
    speedMode: getSpeedMode(),
    stackString: doGetStackString(),
    textPage: getTextPage(),
    timeTravelThumbnails: getTimeTravelThumbnails(),
    tracelog: cpuRunMode === RUN_MODE.PAUSED ? getTracelog() : [],
    veraSlot: veraSlot,
    // Latched per refresh, not sampled from $C029: a IIgs raster program races
    // that switch inside VBL (XMAS Demo drops SHR under its classic marquee), so
    // reading it when the state is handed over flips the window geometry between
    // the SHR and IIe pictures every frame.
    vidhdActive: vidhd.active || ((gsROM && gsROM.length > 0) ? isIigsShrFrameActive() : false),
    zeroPage: getZeroPage(),
  }
  return state
}

export const updateExternalMachineState = () => {
  const state = getExternalMachineState()
  passMachineState(state)
  // We need to pass this just once to the UI thread, so it can display
  // the list of soft switches in the breakpoint dialog. Crossing my fingers
  // that this will _always_ get called before someone displays the dialog.
  if (!didPassSoftSwitchDescriptions) {
    didPassSoftSwitchDescriptions = true
    passSoftSwitchDescriptions(getSoftSwitchDescriptions())
  }

}


export const forceSoftSwitches = (addresses: Array<number> | null) => {
  if (addresses) {
    for (let i = 0; i < addresses.length; i++) {
      overrideSoftSwitch(addresses[i])
    }
  } else {
    restoreSoftSwitches()
  }
  if (addresses && (addresses[0] <= 0xC00F || addresses[0] >= 0xC050)) {
    updateAddressTables()
  }
  updateExternalMachineState()
}

export const forceVideo7Override = (override: Video7Override) => {
  setVideo7Override(override.mode, override.enabled)
  updateAddressTables()
  updateExternalMachineState()
}




