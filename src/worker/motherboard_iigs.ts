/**
 * IIgs video/clock model: the 14 MHz scanner constants, the $C036 fast/slow
 * latch, the Settings speed mode, and the VBL / quarter-second / one-second
 * interrupts derived from the refresh counter.
 *
 * Extracted from motherboard.ts (phase 2 of the motherboard split). The hot
 * beam state (`iigsBeamPos`/`iigsBeamFrames`/`iigsVideoClock`) stays in
 * motherboard.ts because doAdvance6502 mutates it per instruction; this module
 * only owns the slow-changing parts and receives the current machine via
 * setIigsMachineView() so it never imports the motherboard back.
 */

import { iigsSignalOneSecond, iigsSignalQuarterSecond, iigsSignalVbl } from "./memory"

export interface IigsMachineView {
  isGS: () => boolean
  cyclesPerRefresh: () => number
}

// Defaults keep this module callable before the machine wiring runs (no module
// initialization order hazard); motherboard.ts replaces them at load time.
let machineView: IigsMachineView = {
  isGS: () => false,
  cyclesPerRefresh: () => 17030,
}
export const setIigsMachineView = (view: IigsMachineView) => {
  machineView = view
}

// $C036 reset value: bit 7 set = fast. gssquared resets the IIgs MMU to fast
// mode, and the ROM keeps it there while its slot-5 3.5" driver runs. The
// emulated clock has to agree with what the guest reads, or software that
// relies on fast mode (the disk driver needs ~45 CPU cycles per byte at
// 500 kbit/s) is silently throttled while $C036 reports fast.
export let iigsSpeedRegister = 0x80
export const setIigsSpeedRegister = (v: number) => { iigsSpeedRegister = v }
// $C036 bit 7 = fast (1) / slow (0). gssquared's physical clock model forces
// the slow pin to 1.024 MHz regardless of UI speed, but this emulator treats
// the Settings speed preference as authoritative: a classic title that drops
// the CPU clock for copy-protected disk I/O runs at the rate the user asked for
// instead of collapsing to 1 MHz. The bit still gates the speed-shadow latch.
export const isIigsSlowMode = () => !(iigsSpeedRegister & 0x80)

export const VIDEO_CYCLES_PER_LINE = 65
export const VIDEO_CYCLES_PER_FRAME = VIDEO_CYCLES_PER_LINE * 262 // 17030, one NTSC refresh
// The VBL rows (192-261) open our refresh, exactly 70 scanlines long.
export const VBL_VIDEO_CYCLES = VIDEO_CYCLES_PER_LINE * 70
// The VGC fetches an SHR scanline in three passes (gssquared VideoScannerIIgs):
// the SCB at hc 6, the 16 palette words as four-byte pairs across hc 7..14, and
// the pixels from hc 25 on. The capture follows that schedule instead of
// sampling the whole line at one instant: a 3200-colour program rewrites a
// band's palette table while the beam is inside the field, so a sample taken at
// the end of the fetch window still reads entries the real VGC had already
// latched (and pixels a whole pass early), which showed DreamGrafix's 3200
// pictures with wrong-coloured bands at 14.3 MHz.
export const SHR_SCB_FETCH_VIDEO_CYCLES = 6
// One entry per fetch pass: SCB first, then palette pairs 0..7 (hc 7..14), then
// the pixel bytes at hc 25. The pass number indexes this table.
export const SHR_FETCH_PASS_HC = [6, 7, 8, 9, 10, 11, 12, 13, 14, 25] as const

// How many CPU cycles fit in one refresh: the effective clock. $C036 bit 7 = 0
// asks for the machine's 1.020484 MHz slow clock, which gssquared implements as
// "1 CPU cycle == 1 video cycle" (MMU_IIgs::set_slow_mode: value & 0x80 ? fast :
// slow), so a slow refresh is exactly the scanner's 17030 video cycles. Bit 7 =
// 1 (and the power-on default on ROM 03) runs the fast clock, whose rate comes
// from the Settings speed preference. Every real-time <-> CPU-cycle conversion
// must use this function, not cpuCyclesPerRefresh: the IWM bit cell, the ADB
// repeat cadence and the DOC block cadence all have to follow the clock the
// guest actually selected, or the media outruns the CPU during a 1 MHz phase.
export const getIigsCpuCyclesPerRefresh = () =>
  machineView.isGS() && isIigsSlowMode() ? VIDEO_CYCLES_PER_FRAME : machineView.cyclesPerRefresh()

// ---- Settings speed mode ----
// The GS speed ladder lives in machine_profile.ts; this is just the selected
// mode plus whether the UI/test chose it explicitly.
let speedMode = 0
// True once the UI or a test has chosen a speed. The IIgs defaults to 2.8 MHz
// (hardware fast mode) only while nobody has picked one: the 3.5" driver
// cannot clock 500 kbit/s media at a 1.02 MHz budget.
let speedModeExplicit = false
export const getSpeedMode = () => speedMode
export const isSpeedModeExplicit = () => speedModeExplicit
export const setSpeedModeState = (mode: number) => {
  speedMode = mode
  speedModeExplicit = true
}
// A machine switch re-derives the default only while nobody has chosen a speed;
// returns the effective mode so the caller can apply the matching refresh rate.
export const setSpeedModeDefault = (mode: number): number => {
  if (!speedModeExplicit) speedMode = mode
  return speedMode
}

// ---- VBL / quarter-second / one-second interrupts ----
// Debug-only: count VBL interrupts so the browser can verify the 60 Hz rate.
let iigsVblCount = 0
let iigsQuarterSecCounter = 0
let iigsOneSecCounter = 0
export const getIigsVblCount = () => iigsVblCount
export const resetIigsVblCount = () => { iigsVblCount = 0 }
// One call at the start of every in-refresh VBL window: raise the VBL source and
// advance the RTC-derived interrupt cadence (15 VBLs = 1/4 s, 60 = 1 s).
export const tickIigsVbl = () => {
  iigsSignalVbl()
  iigsVblCount++
  iigsQuarterSecCounter++
  if (iigsQuarterSecCounter >= 15) {
    iigsQuarterSecCounter = 0
    iigsSignalQuarterSecond()
  }
  iigsOneSecCounter++
  if (iigsOneSecCounter >= 60) {
    iigsOneSecCounter = 0
    iigsSignalOneSecond()
  }
}
