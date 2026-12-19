/**
 * Machine run loop: the FrameClock-paced doAdvance6502() scheduler, the
 * IIgs scanner state it owns (video clock / beam position / SHR frame
 * boundaries), the CPU speed tracker, and the slot-5 3.5" turbo pacer.
 *
 * Extracted from motherboard.ts (phase 2 of the motherboard split). Per-
 * instruction code lives here unchanged; the few motherboard-owned values it
 * reads (speed mode, frame budget, run mode, snapshots) go through getters
 * exported there, so this module never imports a mutable binding it cannot
 * write.
 */
import { AUTO_SNAPSHOT, RUN_MODE } from "../common/utility"
import { isGSMachine } from "../common/machine_profile"
import { FrameClock } from "./frameclock"
import { s6502 } from "./instructions"
import { CPU65816 } from "./cpu65816"
import { SWITCHES } from "./softswitches"
import { processCycleCountCallbacks } from "./cpu6502"
import {
  beginShrFrame,
  captureShrLinePalettePair,
  captureShrLinePixels,
  captureShrLineStart,
  exportMemoryToHiresLine,
  iigsInterruptPending,
  iigsIrqLevelChanged,
  iigsIrqMarkDirty,
  iigsShrScanlineAtBeam,
  iigsSignalScanline,
  iigsSlot5TransferActive,
  IIGS_28_CYCLES_PER_REFRESH,
} from "./memory"
import { processFloppyMotorTimeout } from "./devices/diskdata"
import { iigsMouseStep } from "./devices/mouse"
import { advanceKeySequence, pollKeyboardRepeat } from "./devices/keyboard"
import { advanceConditionalInputSequence, checkConditionalInputStop } from "./conditional_input"
import { handleGamepads } from "./devices/joystick"
import { passWorkerOperationResult } from "./worker2main"
import { doSnapshot } from "./save_restore_worker"
import { iigsADB } from "./iigs_adb"
import {
  ensoniqCatchUp,
  ensoniqCatchUpIfDue,
  resetEnsoniqCatchUp,
} from "./motherboard_ensoniq"
import {
  advanceGsAztecDelay,
  GS_LOADER_DELAY_PC_LOW,
  GS_SLOT5_ENBL_POLL_PC_LOW,
  GS_SLOT5_SETTLE_PC_LOW,
  isGsDiskLoadAccelerationEnabled,
  releaseGsSlot5EnblHoldover,
  skipGsSlot5SettleDelay,
} from "./motherboard_gs_load"
import {
  getIigsCpuCyclesPerRefresh,
  getSpeedMode,
  isIigsSlowMode,
  SHR_FETCH_PASS_HC,
  tickIigsVbl,
  VBL_VIDEO_CYCLES,
  VIDEO_CYCLES_PER_FRAME,
  VIDEO_CYCLES_PER_LINE,
} from "./motherboard_iigs"
import {
  doBoot,
  doReset,
  doSetRunMode,
  getAutoSnapshot,
  getAutoSnapshotThreshold,
  getCPU,
  getCpuCyclesPerRefresh,
  getCpuRunMode,
  getCycleToRunStart,
  getCyclesSinceLastSnapshot,
  getCyclesToRun,
  getMachineName,
  getPendingRunModeOperation,
  getRefreshTime,
  getTakeSnapshot,
  getTraceCallback,
  endVBL,
  requestSnapshot,
  setCyclesSinceLastSnapshot,
  setCyclesToRunValue,
  setPendingRunModeOperation,
  setTakeSnapshot,
  softCard,
  startVBL,
  updateExternalMachineState,
} from "./motherboard"


// The video scanner runs off the fixed 14 MHz master clock. The Settings speed
// preference decides how many CPU cycles fit into one refresh. The ROM's
// interrupt manager toggles $C036 on every interrupt entry and exit, so deriving
// the frame phase from `cycleCount % frameCycles` let a divisor change step the
// beam backwards: $C02E/$C02F could then never present the scanline a game waits
// for (the `LDA $C02E / CMP #$E8 / BNE -6` spin of section 52), and the DOC
// catch-up and mouse-stepper anchors inherited the jump. `iigsVideoClock`
// accumulates machine time in refresh-relative units. The host speed preference
// is authoritative, so a guest slow-mode toggle no longer rescales a CPU cycle.
// gssquared does the same by anchoring its scanner to the 14M rail.
let iigsVideoClock = 0

// The video scanner itself, anchored to the 14 MHz master clock exactly like
// gssquared's `VideoScannerII` (65 video cycles per line, 262 lines per
// refresh). $C02E and $C02F are two views of ONE scan index there, so they can
// never disagree about where the beam is. Our counters used to be rederived per
// read from the CPU-cycle frame: the vertical rows used the VBL length while
// the horizontal counter used the visible-line length (178.0 vs 178.5 video
// cycles at 2.8 MHz), so their phases drifted and at a VBL row start the
// horizontal counter sat nearly a whole line behind. Software that beam-races
// - waits for `$C02E == $F0`, then reads $C02F and branches on the result -
// needs a consistent line start, and this is that consistent index.
let iigsBeamPos = 0 // video cycles into the current refresh, 0 <= pos < 17030
let iigsBeamFrames = 0 // refreshes the beam has finished (frame numbering)
export const getIigsBeamPos = () => iigsBeamPos
export const getIigsBeamFrameCount = () => iigsBeamFrames

export const getIigsVideoClock = () => iigsVideoClock

// Test-only readback of the SHR captured-row boundary. Production code only
// compares it inside doAdvance6502; a speed-mode switch must leave it at frame
// 0 so the next timer callback does not fake a mid-refresh beginShrFrame().
export const getLastShrFrameForTesting = () => lastShrFrame

// Last refresh boundary at which the captured SHR rows were cleared. This is
// machine state, not per-call state: doAdvance6502 is entered once per timer
// callback, and a callback can run while the machine is already *inside* the
// new refresh. Declaring it in the run loop made every invocation start with
// lastShrFrame = -1 and therefore call beginShrFrame immediately, mid-refresh;
// that cleared the row-captured flags while the beam had already passed them,
// so a sprite draw landing behind the beam was no longer folded into the
// displayed picture. The symptom is a missing/partial top-row character or a
// flickering aircraft under heavy timer jitter. Keep it at module scope and
// reset it only when the machine's video clock (and frame numbering) resets.
let lastShrFrame = -1

// Last refresh at which the per-frame IIgs devices ran: the ADB micro-controller
// (keyboard auto-repeat) and the mouse stepper. Like lastShrFrame this is machine
// state, not per-call state: doAdvance6502 is entered once per timer callback,
// and while the 65816 waits in WAI (an idle prompt, the Finder's event loop) a
// call returns after part of a refresh, so two or three calls can fall inside one
// emulated frame. A per-call sentinel then ticked the micro-controller more than
// once per frame and halved the ADB repeat delay: the ROM's configured 45-frame
// delay fired after ~21 frames (0.36 s instead of 0.75 s) and the configured
// 4-frame rate repeated every 2 frames, so a short key hold produced extra
// characters. The ADB micro is a 60 Hz device; one tick per emulated frame is the
// contract (gssquared ADB_Micro::frame_handler).
let lastIigsFrameTick = -1

export const resetCpuSpeedForTesting = () => {
  cpuSpeed = 0
}

// A speed-mode switch resets the video clock without clearing the SHR display:
// the beam-captured rows are still the last ones the guest painted, and a late
// top-row sprite store arriving after the switch should still fold into them.
// A reset at boot calls resetShrBeamFrame() for the picture itself, so there
// -1 (no boundary yet) is correct; the speed switch keeps frame 0 as current.
export const resetIigsVideoClock = (preserveShrFrame = false) => {
  iigsVideoClock = 0
  iigsBeamPos = 0
  iigsBeamFrames = 0
  lastShrFrame = preserveShrFrame ? 0 : -1
  // Frame numbering restarts with the clock, so the next run-loop call must tick
  // the per-frame devices again even if it lands inside refresh 0.
  lastIigsFrameTick = -1
  // The DOC catch-up is phased against this clock, so its anchor restarts with it.
  resetEnsoniqCatchUp()
}
// $C02E/$C02F are a pure function of the beam position inside a refresh, so
// pinning the frame layout the CPU sees means being able to place the beam at a
// chosen position in a refresh. The setter takes the clock's CPU-cycle units and
// maps them onto the scan index, so existing tests keep their geometry.
export const setIigsVideoClockForTesting = (value: number) => {
  iigsVideoClock = value
  const units = Math.max(1, getCpuCyclesPerRefresh())
  const inFrame = ((value % units) + units) % units
  iigsBeamPos = (inFrame * VIDEO_CYCLES_PER_FRAME / units) % VIDEO_CYCLES_PER_FRAME
  // The refresh id has to follow the clock too: the DOC's catch-up state keys on
  // the finished-refresh count, and a suite that jumps the clock to a boundary
  // must look like a finished refresh, not a rewind inside the same one.
  iigsBeamFrames = Math.floor(value / units)
}
// Test-only: place the scanner at an exact video cycle inside the refresh, so a
// suite can walk the 262 rows the counters report without running the machine.
export const setIigsBeamPosForTesting = (value: number) => { iigsBeamPos = value }

let cpuSpeed = 0
export const getCpuSpeed = () => cpuSpeed
export const setCpuSpeed = (speed: number) => { cpuSpeed = speed }
const frameClock = new FrameClock()
let speedTracker: Array<{time: number, cycles: number}> = []

export const resetRefreshCounter = () => {
  speedTracker = [{time: performance.now(), cycles: s6502.cycleCount}]
  frameClock.reset(performance.now())
}

const doAdvance6502 = () => {
  if (getCpuRunMode() === RUN_MODE.IDLE || getCpuRunMode() === RUN_MODE.PAUSED) {
    return
  }
  if (getCpuRunMode() === RUN_MODE.NEED_BOOT) {
    const operationId = getPendingRunModeOperation()
    setPendingRunModeOperation(undefined)
    doBoot()
    doSetRunMode(RUN_MODE.RUNNING)
    if (operationId !== undefined) passWorkerOperationResult(operationId)
  } else if (getCpuRunMode() === RUN_MODE.NEED_RESET) {
    const operationId = getPendingRunModeOperation()
    setPendingRunModeOperation(undefined)
    doReset()
    doSetRunMode(RUN_MODE.RUNNING)
    if (operationId !== undefined) passWorkerOperationResult(operationId)
  }
  let cycleTotal = 0
  let currentLine = -1
  // IIgs SHR row whose bytes the beam is about to fetch, the video cycle where
  // its scanline starts, and which fetch pass has been taken for it (see
  // SHR_FETCH_PASS_HC).
  let pendingShrRow = -1
  let pendingShrRowAt = 0
  let pendingShrStage = 0
  let currentVblLine = -1
  let cachedSpeedMode = -999
  // Fetch-pass driver for the IIgs SHR capture: pass 0 latches the SCB, passes
  // 1..8 latch the palette pairs the SCB's slot selects, and pass 9 takes the
  // pixel bytes. Each runs when the beam reaches its hc (see SHR_FETCH_PASS_HC),
  // which is the schedule the real VGC uses - not one snapshot for the whole row.
  const runPendingShrPass = () => {
    const pass = pendingShrStage++
    if (pass === 0) {
      captureShrLineStart(pendingShrRow)
    } else if (pass < SHR_FETCH_PASS_HC.length - 1) {
      captureShrLinePalettePair(pendingShrRow, pass - 1)
    } else {
      captureShrLinePixels(pendingShrRow)
      pendingShrRow = -1
    }
  }
  // Finish the passes of a row the beam has already left. Only reachable if a
  // whole line passed between two checks (a clock change mid-frame); reading it
  // late is the same picture the old one-shot capture produced.
  const flushPendingShrRow = () => {
    while (pendingShrRow >= 0 && pendingShrStage < SHR_FETCH_PASS_HC.length) runPendingShrPass()
  }

  // ---- Ensoniq DOC catch-up (interleaved sample generation) ----
  // gssquared's ensoniq_catch_up ties ES5503 sample generation (and therefore
  // oscillator halt IRQ delivery) to emulated machine time and runs it on every
  // register access and periodic handler, so the driver's re-key happens
  // between halts. Our old per-video-frame single block ran the march once per
  // refresh; a halt past sample 0 stayed halted until the next refresh's
  // generateSamples ran, so the timer-oscillator tick (Apple TN #23) was
  // capped at 60/s and every sequencer running off it played at half tempo Ã¢â‚¬â€
  // Tass Times title music measured exactly 2.0x slower than real hardware
  // (bassline motif cycle 4.0s vs 2.0s) while every pitch stayed correct.
  //
  // The DOC catch-up state and implementation are module-scoped (see
  // ensoniqCatchUp near the state declaration). A DOC access inside an
  // instruction can use the same state to catch up before applying its register
  // change, matching gssquared's access-time catch-up.


  // Hoisted invariants: machineName, speedMode and tracing do not change while
  // this loop runs (mode changes arrive as worker messages, which can only be
  // delivered between invocations of doAdvance6502). Everything below used to
  // be recomputed per instruction Ã¢â‚¬â€ hoisting them is 11% of CPU time in the
  // V8 profile.
  const isIIgs = isGSMachine(getMachineName())
  const traceCb = getTraceCallback()
  // Refresh length in CPU cycles, from the effective clock (see
  // getIigsCpuCyclesPerRefresh): $C036 bit 7 = 0 runs the CPU at exactly
  // VIDEO_CYCLES_PER_FRAME (17030) cycles per refresh, bit 7 = 1 spends the
  // Settings fast budget. beamStep maps CPU cycles onto the scanner, so the CPU
  // rate decides how much machine time a cycle buys while iigsBeamPos keeps the
  // beam on its own 14 MHz anchor. Both are recomputed below when the guest
  // flips the latch mid-refresh.
  let frameCycles = isIIgs ? getIigsCpuCyclesPerRefresh() : 17030
  let beamStep = isIIgs ? VIDEO_CYCLES_PER_FRAME / Math.max(1, frameCycles) : 0
  // Classic-only geometry: the IIgs reads the scanner through iigsBeamPos.
  let vblCycles = Math.round((4550 / 17030) * frameCycles)
  let cyclesPerLine = ((frameCycles - vblCycles) / 192) || 1
  let cachedSlowMode = isIigsSlowMode()
  // CPU cycles since the host/device housekeeping calls last ran. Those calls
  // only read cycleCount when they execute, so running them once per few dozen
  // cycles keeps their state identical while removing five calls per instruction.
  // The instruction itself, cycleCount, the beam position and the SHR fetch schedule
  // all stay per-instruction, so guest-visible timing is unchanged.
  // 32 CPU cycles is ~11 microseconds of guest time at 2.8 MHz and ~2.2 at
  // 14.3 MHz - well under a scanline at either setting.
  const housekeepingCycles = 32
  // Instruction batching (see the 65816 block below). MAX_BATCH_BEAM_SKEW is how
  // far the guest-visible beam may run ahead of the CPU inside one batch, in
  // video cycles; batching only pays off once a video cycle is worth enough CPU
  // cycles, so slower clocks keep the exact single-instruction path. Four video
  // cycles (0.19 us) is the widest skew that still reproduces DreamGrafix
  // per-line palettes byte for byte: wider batches start moving the SHR fetch
  // passes and the VGC scanline interrupt off their hardware time.
  const MAX_BATCH_BEAM_SKEW = 4
  const MAX_INSTRUCTION_BATCH = 16
  // Below this CPU clock a video cycle buys fewer than MIN_BATCH_CPU_CYCLES
  // instruction cycles, so a batch could not even hold one instruction.
  const MIN_BATCH_CPU_CYCLES = 12
  // Longest 65816 instruction plus interrupt entry; the batch cap subtracts this
  // so the last instruction cannot carry the beam across a hardware boundary.
  const MAX_INSTRUCTION_CYCLES = 12
  let batchingEnabled = false
  let sinceHousekeeping = housekeepingCycles
  batchingEnabled = isIIgs && 1 / Math.max(beamStep, 1e-9) >= MIN_BATCH_CPU_CYCLES
  // Machine time this call has run, in video cycles. The refresh budget is
  // counted here rather than on iigsVideoClock so it is independent of how the
  // guest drives the speed latch mid-frame.
  let beamElapsed = 0
  // The per-frame IIgs devices are gated on lastIigsFrameTick at module scope
  // (see the declaration): the old local sentinel re-armed on every call, which
  // ticked the ADB repeat and mouse stepper more than once per emulated frame.

  // The SHR captured-row state is cleared at the refresh boundary, not at beam
  // line 0: the guest may store to the previous frame's rows during VBL, and
  // only a boundary crossing makes those stores belong to the new frame (see
  // beginShrFrame). lastShrFrame is module-scoped so a timer callback entering
  // this loop mid-refresh does not fake a boundary and clear the flags early.

  for (;;) {
    let cycles = 0
    let delaySkipped = false
    let housekeepingDue = false
    // The 5.25" loader timer: fast-forward the pure CPU delay instead of
    // executing its nested counter loops. Recognised by PC low byte here and
    // matched byte-for-byte against live RAM inside advanceGsAztecDelay(), so
    // boot1's $3D9E copy (DOS 3.3) and the relocated $BD9E copies (DOS RWTS,
    // Aztec) are all covered. The same elapsed cycles then reach the IWM's
    // $C0EC read path (iwmPrevCycleCount), so the disk position is exactly
    // where it would have been after the delay; the guest resumes at the
    // caller's continuation with $46/$47 already wrapped to zero.
    if (isIIgs && (getCPU() as CPU65816).PB === 0 && (((getCPU() as CPU65816).PC & 0xFF) === GS_LOADER_DELAY_PC_LOW)) {
      cycles = advanceGsAztecDelay()
      if (cycles > 0) {
        delaySkipped = true
        s6502.cycleCount += cycles
        cycleTotal += cycles
        processCycleCountCallbacks()
      }
    }
    if (!delaySkipped && isIIgs && (((getCPU() as CPU65816).PC & 0xFF) === GS_SLOT5_ENBL_POLL_PC_LOW)) {
      // The slot-5 /ENBL poll loop costs no guest state of its own: retiring the
      // holdover timer here lets the very next status read answer "released",
      // so the ROM leaves the loop as it would have after the one-second tail.
      releaseGsSlot5EnblHoldover()
    }
    if (!delaySkipped && isIIgs && (((getCPU() as CPU65816).PC & 0xFF) === GS_SLOT5_SETTLE_PC_LOW)) {
      // Six-byte check only runs on a PC hit, so unrelated code costs one
      // compare. The skip leaves the CPU in the routine's documented exit state
      // (PC past the RTS, counters zeroed, $C036 already restored) and charges
      // no cycles: the drive advances from cycleCount on the next IWM access.
      skipGsSlot5SettleDelay()
    }
    if (!delaySkipped && softCard.activeCpu === "Z80") {
      const stepT = softCard.stepZ80() || 4
      cycles = Math.max(1, Math.round(stepT / 2))
      s6502.cycleCount += cycles
      cycleTotal += cycles
    } else if (!delaySkipped) {
      // Run the 65816 in a small batch of instructions per pass instead of one:
      // the per-pass tail below (beam bookkeeping, IRQ line, DOC catch-up, frame
      // hooks) does not have to run for every instruction. The batch is capped in
      // *video cycles* so the guest never observes a beam more than
      // MAX_BATCH_BEAM_SKEW cycles ahead of the CPU, and it stops just short of
      // the next line boundary or pending SHR fetch pass so those still land on
      // their exact hardware time. Every instruction still advances
      // s6502.cycleCount, so device I/O inside the batch reads the exact cycle
      // count. Slower clocks keep one instruction per pass: there the video-cycle
      // budget is under a single instruction's worth of CPU cycles.
      if (batchingEnabled) {
        const hcToLine = VIDEO_CYCLES_PER_LINE - (iigsBeamPos % VIDEO_CYCLES_PER_LINE)
        let hcBudget = Math.min(hcToLine, MAX_BATCH_BEAM_SKEW)
        if (pendingShrRow >= 0) {
          const passHc = pendingShrRowAt + SHR_FETCH_PASS_HC[pendingShrStage] - iigsBeamPos
          if (passHc >= 0 && passHc < hcBudget) hcBudget = passHc
        }
        let batchCapCycles = hcBudget / Math.max(beamStep, 1e-9) - MAX_INSTRUCTION_CYCLES
        if (batchCapCycles < 1) batchCapCycles = 1
        if (getCyclesToRun() > 0) {
          const remaining = getCyclesToRun() - (s6502.cycleCount - getCycleToRunStart())
          if (remaining < batchCapCycles) batchCapCycles = Math.max(1, remaining)
        }
        let batchCycles = 0
        let batchStopped = false
        for (let bi = 0; bi < MAX_INSTRUCTION_BATCH && batchCycles < batchCapCycles; bi++) {
          cycles = getCPU().processInstruction(traceCb)
          if (cycles < 0) { batchStopped = true; break }
          // The classic CPU writes s6502.cycleCount inside processInstruction(),
          // so advancing it again here doubled the Apple II clock (~2.03 MHz at
          // the Normal setting). The 65816 returns cycles without writing them,
          // so the run loop advances it per instruction.
          if (isIIgs) s6502.cycleCount += cycles
          cycleTotal += cycles
          batchCycles += cycles
        }
        cycles = batchStopped ? -1 : batchCycles
        sinceHousekeeping += cycles > 0 ? cycles : 0
      } else {
        // One instruction per pass (slow clocks). The host/device housekeeping
        // below runs on the housekeeping cadence instead of on every instruction:
        // those checks only need sub-scanline resolution.
        for (let bi = 0; bi < 1; bi++) {
          cycles = getCPU().processInstruction(traceCb)
          if (cycles < 0) break
          if (isIIgs) s6502.cycleCount += cycles
          cycleTotal += cycles
        }
        sinceHousekeeping += cycles
      }
      housekeepingDue = sinceHousekeeping >= housekeepingCycles
      if (housekeepingDue) sinceHousekeeping = 0
      if (isIIgs && housekeepingDue) processCycleCountCallbacks()
      if (cycles < 0) break
    }
    // Advance the machine timeline by the CPU cycles this instruction consumed.
    // iigsVideoClock stays in CPU cycles (the disk and joystick timing use it);
    // iigsBeamPos is the scanner, which runs off the 14 MHz rail, so it advances
    // by however much *machine* time those CPU cycles took at the current clock.
    if (isIIgs) {
      iigsVideoClock += cycles
      beamElapsed += cycles * beamStep
      iigsBeamPos += cycles * beamStep
      while (iigsBeamPos >= VIDEO_CYCLES_PER_FRAME) {
        iigsBeamPos -= VIDEO_CYCLES_PER_FRAME
        iigsBeamFrames++
      }
    }
    // Floppy motor-off delay, measured in CPU cycles so it stays locked to the
    // emulated machine's clock rather than to wall time. See stopMotor() in
    // devices/diskdata.ts.
    if (housekeepingDue) {
      processFloppyMotorTimeout()
      if (!checkConditionalInputStop()) advanceKeySequence()
    }
    if (housekeepingDue && advanceConditionalInputSequence()) {
      doSetRunMode(RUN_MODE.PAUSED, false, undefined, {reason: "input-sequence"})
      break
    }
    if (cycles < 0) break
    if (cachedSpeedMode !== getSpeedMode() ||
        (housekeepingDue && cachedSlowMode !== isIigsSlowMode())) {
      cachedSpeedMode = getSpeedMode()
      cachedSlowMode = isIigsSlowMode()
      frameCycles = isIIgs ? getIigsCpuCyclesPerRefresh() : 17030
      beamStep = isIIgs ? VIDEO_CYCLES_PER_FRAME / Math.max(1, frameCycles) : 0
      batchingEnabled = isIIgs && 1 / Math.max(beamStep, 1e-9) >= MIN_BATCH_CPU_CYCLES
      vblCycles = Math.round((4550 / 17030) * frameCycles)
      cyclesPerLine = ((frameCycles - vblCycles) / 192) || 1
    }
    // The IIgs reads its scanner through iigsBeamPos (65 video cycles per line,
    // 262 lines, VBL rows first); the classic machine keeps its CPU-cycle frame.
    const videoPos = isIIgs ? iigsVideoClock : s6502.cycleCount
    const cycleInFrame = isIIgs ? iigsBeamPos : videoPos % frameCycles
    const nowFrame = isIIgs
      ? iigsBeamFrames
      : (frameCycles > 0 ? Math.floor(videoPos / frameCycles) : 0)
    if (isIIgs && nowFrame !== lastShrFrame) {
      lastShrFrame = nowFrame
      beginShrFrame()
    }
    const vblEnd = isIIgs ? VBL_VIDEO_CYCLES : vblCycles
    const lineLength = isIIgs ? VIDEO_CYCLES_PER_LINE : cyclesPerLine
    if (cycleInFrame < vblEnd) {
      // Return "low" for 70 scan lines out of 262 (70 * 65 cycles = 4550)
      // Note that VBLINV is the inverse of the vertical blanking status,
      // so if it's set then vertical blanking needs to be activated.
      if (SWITCHES.VBLINV.isSet) {
        startVBL()
        // IIgs: VBL is a hardware interrupt Ã¢â‚¬â€ signal it and raise the IRQ line if enabled.
        if (isIIgs) {
          tickIigsVbl()
        }
      }
      // The VGC scans SHR rows 192-199 right after row 191, i.e. while $C02E reads
      // $E0-$E3 - inside our VBL window (VBL line i reads $1C0+i, so line i's
      // counter is the counter of hardware row 192+i). A raster-syncing guest
      // writes those rows when it sees that counter, so capture them here rather
      // than stretching 200 rows over the 192 visible lines.
      if (isIIgs) {
        const tailLine = Math.floor(cycleInFrame / lineLength)
        if (tailLine !== currentVblLine && tailLine < 8) {
          currentVblLine = tailLine
          const row = 192 + tailLine
          if (SWITCHES.NEWVIDEO.isSet && iigsShrScanlineAtBeam(row)) {
            iigsSignalScanline()
          }
          flushPendingShrRow()
          pendingShrRow = row
          pendingShrRowAt = tailLine * lineLength
          pendingShrStage = 0
        }
      }
    } else {
      endVBL()
      // 192 visible lines fill the frame after the VBL window. On the IIgs the
      // scanner gives every line exactly 65 video cycles (gssquared
      // VideoScannerII); the classic machine keeps its CPU-cycle frame.
      const line = Math.floor((cycleInFrame - vblEnd) / lineLength)
      if (line !== currentLine && line < 192) {
        currentLine = line
        exportMemoryToHiresLine(line)
        // IIgs: patch the displayed SHR picture for this line, so what the screen
        // shows is what the guest had drawn as the beam got there - not whatever
        // memory looks like at one instant. The line's bytes (pixels, SCB and the
        // palette slot it selects) are sampled together once it starts.
        if (isIIgs) {
          flushPendingShrRow()
          pendingShrRow = line
          pendingShrRowAt = vblEnd + line * lineLength
          pendingShrStage = 0
        }
        // IIgs SHR scanline interrupt: gssquared's VideoScannerIIgs raises the
        // VGC scanline IRQ while scanning a line whose SCB has bit 6 set. GS/OS
        // uses it to time its cursor draw/erase to the cursor's row, so without
        // it the Event Manager never repaints the pointer and the factory
        // cursor stays parked wherever it was first shown.
        if (isIIgs && SWITCHES.NEWVIDEO.isSet && iigsShrScanlineAtBeam(line)) {
          iigsSignalScanline()
        }
      }
    }
    // The VGC fetches a scanline in passes: SCB, then the palette pairs, then the
    // pixels (SHR_FETCH_PASS_HC). Run whichever pass the beam has reached; an
    // instruction can straddle several passes at the slow clock, so catch up.
    if (isIIgs && pendingShrRow >= 0) {
      while (pendingShrStage < SHR_FETCH_PASS_HC.length &&
             cycleInFrame - pendingShrRowAt >= SHR_FETCH_PASS_HC[pendingShrStage]) {
        runPendingShrPass()
      }
    }
    // The IIgs IRQ line is level-driven by the enabled pending sources (the
    // value $C046 reports as bit0 IRQASSERTED), not latched. Re-evaluate it
    // every instruction rather than
    // only inside the VBL window: as soon as the handler acknowledges via
    // $C047 the line drops. Sampling it only during VBL let a stale
    // cpu.irqPending survive across VBL windows and fire a spurious IRQ the
    // next time the I flag was cleared, which derailed the GS/OS boot.
    //
    // The batch/housekeeping loop only gets here every 32 CPU cycles, which is
    // 11.4 us at 2.8 MHz - 18% of a scanline. The VGC's own sources (VBL and
    // the SCB bit 6 scanline interrupt) and the guest's $C023/$C041/$C047/
    // $C02E writes flag their changes through iigsIrqLevelChanged(), so a
    // raster program that times its palette sweep off the scanline interrupt
    // sees the line on the scanline, not up to a line and a half late.
    if (isIIgs && (housekeepingDue || iigsIrqLevelChanged())) {
      if (iigsInterruptPending()) {
        getCPU().irq?.()
      } else {
        getCPU().clearIrq?.()
      }
    }
    // Ensoniq: catch the DOC march up to the elapsed emulated time so halt
    // IRQs fire mid-refresh and the driver can re-key the timer oscillator
    // before the next catch-up (see the block comment at ensoniqCatchUp).
    if (isIIgs && ensoniqCatchUpIfDue()) {
      iigsIrqMarkDirty()
    }
    // Apple IIgs mouse: converge the guest's cursor on the host pointer once
    // per emulated frame (gssquared does the same from its frame hook). Doing
    // it per instruction would hammer the ADB; per frame is plenty because the
    // guest only polls the mouse a handful of times inside a frame.
    if (isIIgs && nowFrame !== lastIigsFrameTick) {
      lastIigsFrameTick = nowFrame
      iigsMouseStep()
      // The ADB micro-controller's keyboard auto-repeat runs from its own
      // 60 Hz frame handler (gssquared ADB_Micro::frame_handler); tick it once
      // per emulated refresh so a held key repeats without host e.repeat events.
      iigsADB.repeatTick()
    }
    if (getCyclesToRun() > 0 && (s6502.cycleCount - getCycleToRunStart()) >= getCyclesToRun()) {
      setCyclesToRunValue(0)
      doSetRunMode(RUN_MODE.PAUSED, true, undefined, {reason: "cycle-limit"})
      break
    }
    if (isIIgs ? beamElapsed >= VIDEO_CYCLES_PER_FRAME
               : cycleTotal >= getCpuCyclesPerRefresh()) {
      break
    }
  }
  if (speedTracker.length > 120) {
    speedTracker.shift()
  }
  speedTracker.push({time: performance.now(), cycles: s6502.cycleCount})
  const speedInCyclesPerMS = speedTracker.length > 1 ? (speedTracker[speedTracker.length - 1].cycles - speedTracker[0].cycles) / (speedTracker[speedTracker.length - 1].time - speedTracker[0].time) : 0
  // The / 10 gets rid of the ones digit, which turns into the thousandths digit.
  cpuSpeed = (speedInCyclesPerMS < 10000) ? Math.round(speedInCyclesPerMS / 10) / 100 :
    Math.round(speedInCyclesPerMS / 100) / 10
  
  // Apple IIgs Ensoniq ES5503: the run loop generates the DOC output in
  // cycle-anchored chunks (see ensoniqCatchUp above). Block delivery is gated on
  // refresh rollover Ã¢â‚¬â€ the next catch-up call completes the elapsed refresh and
  // posts the whole outRate/60 block, so the UI transport still sees 439-frame
  // per-refresh posts while halts can re-key mid-refresh. This trailing call
  // only catches up to the *elapsed* time (the loop can break without having run
  // its own catch-up, e.g. on `cycles < 0`); it must not generate ahead of the
  // machine clock, or the DOC march outruns the audio we post and tempo rises.
  if (isIIgs) {
    try {
      ensoniqCatchUp()
    } catch (e) {
      console.error("ensoniq frame gen error", e)
    }
  }

  handleGamepads()
  pollKeyboardRepeat()
  updateExternalMachineState()
  if (getAutoSnapshot() !== AUTO_SNAPSHOT.AUTO_OFF) {
    if ((s6502.cycleCount - getCyclesSinceLastSnapshot()) >= getAutoSnapshotThreshold()) {
      setCyclesSinceLastSnapshot(s6502.cycleCount)
      requestSnapshot()
    }
  }
  if (getTakeSnapshot()) {
    setTakeSnapshot(false)
    doSnapshot()
  }
}

let audioClockPort: MessagePort | null = null
// ---- IIgs slot 5: 3.5" disk turbo pacer ----
// The media turbo in memory.ts (iigs35MediaTurbo) keeps the drive's bit cell a
// fixed span of *CPU cycles*, so a slot-5 load is never slower than the machine
// is set to be. At the faithful 2.8 MHz setting that changes nothing in guest
// time - a full 3.5" copy is still ~63 s of emulated machine time because the
// media really is 500 kbit/s of wall time - so the machine is advanced at up to
// the emulator's own throughput for as long as the drive is streaming. Only the
// pacing changes: every turbo frame is an ordinary doAdvance6502() refresh, so
// the guest timeline, media position, DOC march and every register read are
// exactly the frames they would have been; wall time and nothing else shrinks.
//
// How many extra refreshes fit in one refresh interval is measured, not assumed:
// the pacer keeps an EMA of the last frame's wall cost and packs frames while
// the next one still fits, up to a cap. At 2.8 MHz the run loop costs ~7 ms per
// frame, so two refreshes land per 16.7 ms tick; at 14.3 MHz a frame already
// costs more than a tick, so the turbo simply declines and the disk keeps the
// honest pacing. Capped so the page still receives a frame per tick to paint,
// and enabled only with the browser disk-load accelerations.
const GS_SLOT5_TURBO_MAX_FRAMES = 4
let gsSlot5FrameCostMs = 0
let gsSlot5TurboFrameCount = 0
let gsSlot5TurboPacerEnabled = true
export const setGsSlot5TurboPacerForTesting = (enabled: boolean) => {
  gsSlot5TurboPacerEnabled = enabled
}
export const resetGsSlot5TurboForTesting = () => {
  gsSlot5TurboFrameCount = 0
  gsSlot5FrameCostMs = 0
}
export const gsSlot5TurboFrameCountForTesting = () => gsSlot5TurboFrameCount
const slot5TurboWanted = () =>
  gsSlot5TurboPacerEnabled && isGsDiskLoadAccelerationEnabled() &&
  // Below the 2.8 MHz reference the Settings speed is the point (Snail, Slow,
  // Normal IIe): fast-forwarding there would silently undo the user's choice, so
  // those loads rely on the media turbo alone.
  getCpuCyclesPerRefresh() >= IIGS_28_CYCLES_PER_REFRESH &&
  iigsSlot5TransferActive(Math.max(1, getIigsCpuCyclesPerRefresh() * 0.5))
const bumpFrameCost = (tickStart: number) => {
  const cost = performance.now() - tickStart
  gsSlot5FrameCostMs = gsSlot5FrameCostMs === 0 ? cost : gsSlot5FrameCostMs * 0.75 + cost * 0.25
}

const advanceScheduledFrame = () => {
  const tickStart = performance.now()
  const ran = frameClock.advance(tickStart, getRefreshTime(), doAdvance6502, () => performance.now())
  if (!ran) return
  bumpFrameCost(tickStart)
  // Warp (refreshTime 0) is already unthrottled, and a paused/idle machine has
  // nothing to advance.
  if (getRefreshTime() <= 0 || getCpuRunMode() !== RUN_MODE.RUNNING) return
  if (!slot5TurboWanted()) return
  const budgetEnd = tickStart + getRefreshTime()
  for (let frames = 1; frames < GS_SLOT5_TURBO_MAX_FRAMES; frames++) {
    if (performance.now() + gsSlot5FrameCostMs > budgetEnd) break
    if (getCpuRunMode() !== RUN_MODE.RUNNING || !slot5TurboWanted()) break
    gsSlot5TurboFrameCount++
    doAdvance6502()
  }
}

export const attachAudioClockPort = (port: MessagePort) => {
  audioClockPort?.close()
  audioClockPort = port
  port.onmessage = () => {
    // Audio wakes the worker if background timer throttling made it late.
    // The shared deadline prevents duplicate frames and catch-up bursts.
    try {
      advanceScheduledFrame()
    } finally {
      port.postMessage({ type: "ack" })
    }
  }
}

// Exported so gs_timer_catchup.test.ts keeps covering the arithmetic. The
// production timer uses FrameClock instead of recomputing a plan per callback.
export const iigsRefreshCatchUpPlan = (
  now: number, nextFrameTime: number, refreshTime: number,
): { overdueFrames: number, framesDue: number } => {
  if (refreshTime <= 0) return { overdueFrames: 0, framesDue: 1 }
  if (now < nextFrameTime) return { overdueFrames: 0, framesDue: 0 }
  const overdueFrames = 1 + Math.floor((now - nextFrameTime) / refreshTime)
  return { overdueFrames, framesDue: overdueFrames }
}

export const doAdvance6502Timer = () => {
  advanceScheduledFrame()
  const delay = getCpuRunMode() === RUN_MODE.PAUSED ? 20 : frameClock.delay(performance.now())
  setTimeout(doAdvance6502Timer, delay)
}

