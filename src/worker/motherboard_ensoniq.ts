/**
 * IIgs Ensoniq DOC catch-up and per-refresh audio segmentation.
 *
 * Extracted from motherboard.ts (phase 1 of the motherboard split). The DOC's
 * sample clock is anchored to machine time rather than to the run-loop call, so
 * this state lives at module scope and must survive between doAdvance6502()
 * invocations. motherboard.ts injects the current clock/beam position through
 * setEnsoniqMachineView() instead of this module importing the motherboard,
 * which keeps the import graph acyclic; the DOC device calls the exported
 * functions through iigsEnsoniq.docAccessCatchUp / docRateRebase.
 */
import { s6502 } from "./instructions"
import { iigsEnsoniq } from "./devices/iigs_ensoniq"
import { passEnsoniqSound } from "./worker2main"

export interface EnsoniqMachineView {
  // Video cycles into the current refresh and refreshes finished so far.
  beamPos: () => number
  beamFrames: () => number
  // CPU cycles per refresh (the effective clock) and the Settings speed mode.
  cyclesPerRefresh: () => number
  speedMode: () => number
  // 65 video cycles per line x 262 lines.
  videoCyclesPerFrame: number
}

let machineView: EnsoniqMachineView | null = null
export const setEnsoniqMachineView = (view: EnsoniqMachineView) => {
  machineView = view
}
const view = (): EnsoniqMachineView => {
  if (!machineView) throw new Error("Ensoniq machine view has not been initialized")
  return machineView
}

// ---- Ensoniq DOC catch-up state ----
// This lives at module scope on purpose. The run loop (doAdvance6502) is entered
// once per refresh, but the DOC's sample clock is anchored to machine time, not
// to the loop call: its refresh phase, its cursor inside the current refresh's
// output block and that block's length must persist between calls. They used to
// be declared inside doAdvance6502, so every call started with `refreshId = -1`
// and immediately re-ran the rollover: it generated a look-ahead block at the
// end of the call, then threw it away at the start of the next, advancing the
// DOC march ~1.5 refreshes per refresh. Posted audio stayed 1x (439 frames per
// block), so SenseiPlay's NTP player ran its timer oscillator at ~76 Hz instead
// of 50 Hz — everything 1.5x too fast with correct pitch.
let ensoniqRefreshId = -1
// Total DOC frames generated for the current refresh block. A rate change
// ($E1 write) starts a new segment at this cursor, so the block is posted as a
// sequence of rate-labelled segments rather than relabelled at the wrong rate.
let ensoniqOutCursor = 0
// DOC frames at the start of the current rate segment, plus the refresh
// fraction at which that segment began. `rate` is frames per DOC second.
interface DocRateSegment {
  startCursor: number
  endCursor: number
  rate: number
}
interface DocActiveSegment {
  startCursor: number
  startFraction: number
  rate: number
}
let ensoniqSegments: DocRateSegment[] = []
let ensoniqActiveSegment: DocActiveSegment | null = null
let ensoniqScratch = new Int16Array(2048 * 2)
// Catch-up may be entered recursively from a DOC access made inside a halt IRQ
// callback (that callback may program registers from the run loop's generate
// call). Guard it, and defer an $E1 rate re-base until generation finishes.
let ensoniqCatchUpBusy = false
let ensoniqRebasePending = false
// Beam position (video cycles into the refresh) of the last periodic DOC
// catch-up. The DOC's sample clock is the 14 MHz beam, so one catch-up per a
// few video cycles is the same march as one per instruction: a video cycle is
// ~1 us, and a single 44.1 kHz sample spans ~23 of them. See ensoniqCatchUp.
let ensoniqCatchUpBeam = -1
const ENSONIQ_CATCHUP_BEAM_STEP = 16

export const resetEnsoniqCatchUp = () => {
  ensoniqRefreshId = -1
  ensoniqOutCursor = 0
  ensoniqSegments = []
  ensoniqActiveSegment = null
  ensoniqScratch.fill(0)
  ensoniqCatchUpBusy = false
  ensoniqRebasePending = false
  ensoniqCatchUpBeam = -1
}

// ---- Ensoniq DOC catch-up (shared by the run loop and every DOC access) ----
// gssquared calls ensoniq_catch_up() before applying any $C03C-$C03F access,
// on its periodic cycle handler and at frame end. A DOC write therefore has
// all earlier samples rendered with the old register state. Our old run-loop
// call ran only after the instruction that performed the write, so those
// samples were generated with the new state instead.
//
// Each refresh block is posted as one or more rate-labelled segments. A rate
// change ($E1 write) ends the active segment and starts a new one at the
// current refresh fraction, so the frames already generated are never relabelled
// at the new output rate. gssquared drops the fractional catch-up remainder on
// $E1 and re-anchors time at the new rate; this is the same re-base, with the
// already-rendered samples kept for the frame block.
const ensoniqEnsureScratch = (frames: number) => {
  const needed = frames * 2
  if (needed <= ensoniqScratch.length) return
  const next = new Int16Array(needed)
  const copySamples = Math.min(ensoniqOutCursor * 2, ensoniqScratch.length)
  next.set(ensoniqScratch.subarray(0, copySamples))
  ensoniqScratch = next
}

const ensoniqGenChunk = (endSample: number) => {
  const n = endSample - ensoniqOutCursor
  if (n <= 0) return
  ensoniqEnsureScratch(endSample)
  iigsEnsoniq.lastCyc = s6502.cycleCount
  iigsEnsoniq.lastCyclesPerRefresh = view().cyclesPerRefresh()
  iigsEnsoniq.lastSpeedMode = view().speedMode()
  iigsEnsoniq.generateSamples(n, ensoniqScratch.subarray(ensoniqOutCursor * 2, endSample * 2))
  ensoniqOutCursor = endSample
}

const ensoniqPostSegments = () => {
  for (const segment of ensoniqSegments) {
    if (segment.endCursor <= segment.startCursor) continue
    // Never relabel a segment with whatever rate happens to be current now:
    // the segment was generated at segment.rate and its duration is frames/rate.
    passEnsoniqSound(
      ensoniqScratch.subarray(segment.startCursor * 2, segment.endCursor * 2),
      segment.rate,
    )
  }
  ensoniqSegments = []
}

const ensoniqFinishRefreshBlock = () => {
  if (ensoniqRefreshId < 0 || !ensoniqActiveSegment) return
  const active = ensoniqActiveSegment
  // Finish the active segment at the refresh boundary (fraction 1). Intermediate
  // catch-ups used floor() per elapsed fraction; the boundary uses round() so
  // a stable-rate refresh posts exactly round(rate / 60) frames, 439 at osce=32.
  const endCursor = active.startCursor +
    Math.round(active.rate * (1 - active.startFraction) / 60)
  ensoniqGenChunk(endCursor)
  ensoniqSegments.push({
    startCursor: active.startCursor,
    endCursor: ensoniqOutCursor,
    rate: active.rate,
  })
  ensoniqPostSegments()
}

const ensoniqStartRefreshBlock = () => {
  const rate = iigsEnsoniq.outputRate()
  ensoniqActiveSegment = { startCursor: 0, startFraction: 0, rate }
  ensoniqEnsureScratch(Math.max(1, Math.round(rate / 60)))
  ensoniqScratch.fill(0)
}

const ensoniqRebaseRateNow = () => {
  if (!ensoniqActiveSegment) return
  // Machine time inside the refresh, from the video scanner: the DOC's sample
  // clock is hardware time, so neither a $C036 slow-mode flip nor a Settings
  // speed change may move it.
  const fraction = view().beamPos() / view().videoCyclesPerFrame
  const active = ensoniqActiveSegment
  // End the old-rate segment at the frames already rendered. This keeps the
  // pre-$E1 samples at their old rate; the new segment starts here with the new
  // rate and runs to the refresh boundary.
  if (ensoniqOutCursor > active.startCursor) {
    ensoniqSegments.push({
      startCursor: active.startCursor,
      endCursor: ensoniqOutCursor,
      rate: active.rate,
    })
  }
  const nextActive = {
    startCursor: ensoniqOutCursor,
    startFraction: fraction,
    rate: iigsEnsoniq.outputRate(),
  }
  ensoniqActiveSegment = nextActive
  const expectedEnd = ensoniqOutCursor +
    Math.round(nextActive.rate * (1 - fraction) / 60)
  ensoniqEnsureScratch(expectedEnd)
}

export function ensoniqCatchUp() {
  if (ensoniqCatchUpBusy) return
  ensoniqCatchUpBusy = true
  try {
    // Video-clock position, not cycleCount: the DOC's sample clock is hardware
    // time, so a $C036 slow-mode flip must not move it.
    const refreshId = view().beamFrames()
    if (refreshId !== ensoniqRefreshId) {
      // Complete the elapsed refresh, post its rate-labelled segments, then
      // start the new block at the new boundary.
      if (ensoniqRefreshId >= 0) ensoniqFinishRefreshBlock()
      ensoniqRefreshId = refreshId
      ensoniqOutCursor = 0
      ensoniqSegments = []
      ensoniqStartRefreshBlock()
    }
    if (!ensoniqActiveSegment) {
      ensoniqActiveSegment = { startCursor: 0, startFraction: 0, rate: iigsEnsoniq.outputRate() }
    }
    const fraction = view().beamPos() / view().videoCyclesPerFrame
    const active = ensoniqActiveSegment
    const due = active.startCursor +
      Math.floor(active.rate * (fraction - active.startFraction) / 60)
    if (due > ensoniqOutCursor) ensoniqGenChunk(due)
  } finally {
    ensoniqCatchUpBusy = false
    if (ensoniqRebasePending) {
      ensoniqRebasePending = false
      ensoniqRebaseRateNow()
    }
  }
}

export function ensoniqRebaseAfterRateChange() {
  if (ensoniqCatchUpBusy) {
    ensoniqRebasePending = true
    return
  }
  ensoniqRebaseRateNow()
}

// Run-loop cadence: catch the DOC march up to machine time once per a few video
// cycles (never on every instruction). The beam wraps at the refresh boundary,
// so a wrap also triggers a catch-up.
export function ensoniqCatchUpIfDue(): boolean {
  const beamPos = view().beamPos()
  if (beamPos < ensoniqCatchUpBeam || beamPos - ensoniqCatchUpBeam >= ENSONIQ_CATCHUP_BEAM_STEP) {
    ensoniqCatchUpBeam = beamPos
    ensoniqCatchUp()
    return true
  }
  return false
}

// Module-level registration: DOC device methods call these before applying a
// write and after a register-mode $E1 write.
iigsEnsoniq.docAccessCatchUp = ensoniqCatchUp
iigsEnsoniq.docRateRebase = ensoniqRebaseAfterRateChange
