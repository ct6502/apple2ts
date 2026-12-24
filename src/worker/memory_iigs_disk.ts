/**
 * IIgs slot-5 disk media: the Sony 3.5" LSS bit-cell pacing (the faithful
 * video-clock cell and the CPU-clock media turbo), the slot-5 streaming pacer
 * the run loop reads, and the IWM register/latch state the slot-5 soft
 * switches drive.
 *
 * Extracted from memory.ts (phase 3 of the refactor). The register latches are
 * exported because the $C0E0-$C0EF softswitch handlers still live in
 * memory.ts; everything else is internal to this module.
 */
import { getIigsCpuCyclesPerRefresh, VIDEO_CYCLES_PER_FRAME } from "./motherboard"
import { getDriveBitstreamByIndex, getDriveDataByIndex, getDriveStateByIndex } from "./devices/drivestate"
import { s6502 } from "./instructions"
import { iwmAdvance35, iwmFloppySpinning, iwmFlushWrites35, iwmReset35Lines, iwmResetTiming, iwmSettleWriteBurst35 } from "./devices/diskdata"

// The Sony 3.5" LSS runs off the machine's video clock, not the CPU clock:
// gssquared Floppy35_woz::head_advance_per_cycle() advances
// (4 * POSITION_ADV_PER_CYCLE * 16) / optimal_bit_timing = 1024/opt sixty-fourths
// of a bit cell per *video* cycle, which is 8/opt bit cells per video cycle
// (0.5 for the 2 us cell every 3.5" image declares). Converting through the
// effective CPU clock keeps the media rate exact in every speed mode, including
// $C036 slow mode where a bit cell really is two CPU cycles.
// A 2.8 MHz IIgs is the machine every slot-5 title was written against: the
// ROM's 3.5" reader needs ~45 CPU cycles per byte (8 bit cells of the 2 us cell)
// and 46727 cycles per refresh is exactly what it gets. That reference span is
// what the slot-5 media turbo below ties the bit cell to.
export const IIGS_28_CYCLES_PER_REFRESH = 46727
// Slot-5 3.5" media turbo. The faithful cell above is a span of *wall* time (2
// us, the video clock the LSS runs from), and that makes the disk's wall time
// independent of the Settings speed - the reported symptom. Real GS software is
// written against a fixed CPU budget per byte, not against a wall clock, so
// clocking the same number of bit cells per *CPU cycle* keeps the guest's
// cycles-per-byte budget exactly as on a 2.8 MHz IIgs while the disk's wall time
// scales with the selected speed:
//   1.02 MHz (Normal IIe): media slows to a 2.7x longer byte, which is the only
//     way the 3.5" reader can keep up at all - it cannot at 1986 speed.
//   2.8 MHz  (Normal GS):  identical to the faithful model, 2 us per cell.
//   7.1/14.3 MHz: the disk data rate rises with the CPU, so a load is not 2.5x
//     or 5x slower in wall time than the same load at 2.8 MHz.
// Gated by the browser's disk-load acceleration (motherboard.ts owns the flag);
// tests leave it off so the faithful cell stays pinned.
let iigs35MediaTurbo = false
export const setIigs35MediaTurboForTesting = (turbo: boolean) => {
  iigs35MediaTurbo = turbo
}
export const getIigs35MediaTurboForTesting = () => iigs35MediaTurbo
export const iigsDiskBitCellCycles35 = (driveIndex: number) => {
  const optimalTiming = getDriveStateByIndex(driveIndex).optimalTiming || 16
  if (iigs35MediaTurbo) {
    return (IIGS_28_CYCLES_PER_REFRESH / VIDEO_CYCLES_PER_FRAME) * (optimalTiming / 8)
  }
  return (getIigsCpuCyclesPerRefresh() / VIDEO_CYCLES_PER_FRAME) * (optimalTiming / 8)
}
export const iigsDiskBitCellCycles35ForTesting = (driveIndex: number) =>
  iigsDiskBitCellCycles35(driveIndex)
// How recent a slot-5 data/handshake access has to be for the turbo pacer in the
// run loop to consider the machine media-bound (see motherboard.ts). A streaming
// sector is polled every few cycles, so a frame's worth of slack is plenty.
// The accesses must also be dense: GS/OS checks the slot-5 handshake now and
// then to look for a disk (at the desktop, once a second), and a lone poke is
// not a transfer - only back-to-back register traffic is.
const IIGS_35_STREAM_GAP_CYCLES = 256
let iigs35LastTransferCycle = -1
let iigs35Streaming = false
export const iigs35MarkTransfer = () => {
  const gap = iigs35LastTransferCycle < 0 ? Infinity : s6502.cycleCount - iigs35LastTransferCycle
  iigs35Streaming = gap >= 0 && gap <= IIGS_35_STREAM_GAP_CYCLES
  iigs35LastTransferCycle = s6502.cycleCount
}
export const iigsSlot5TransferActive = (windowCycles: number) => {
  if (!iigs35Streaming || iigs35LastTransferCycle < 0) return false
  return s6502.cycleCount - iigs35LastTransferCycle <= windowCycles
}
export const resetIigsSlot5TransferForTesting = () => {
  iigs35LastTransferCycle = -1
  iigs35Streaming = false
}

// The Sony 3.5" mechanism coasts for ~0.5 s of machine time after /ENBL drops
// (gssquared Floppy35_woz::schedule_motor_off, half a second of the 14.318 MHz
// clock). Machine time, not CPU cycles, so it is spelled in frames of the
// effective clock like the IWM's own one-second /ENBL holdover.
export const iigsCoastCycles = () => getIigsCpuCyclesPerRefresh() * 30

// The Sony mechanism's own timers (seek settle, spindle spin-up) are spelled in
// 1.023 MHz video cycles in gssquared (Floppy35_woz::update_timers compares
// against clock->get_vid_cycles()), while the drive model latches them in CPU
// cycles. Do not install the conversion factor from here: devices/diskdata.ts
// imports this module, so when a caller loads diskdata first (jest's
// fluxdrive/fluxseek suites do) the exported setter is still unbound while this
// module's top level runs. motherboard.ts doSetMachineName registers the live
// ratio instead, next to the paddle clock source.

// IWM (Integrated Woz Machine) state for Apple IIgs ($C0E0-$C0EF)
export let iwmQ6 = false
export let iwmQ7 = false
export let iwmMotorOn = false
export let iwmDriveSelect = 0
export let iwmMode = 0
// EN35: 0 = the 5.25" drive pair in slot 6, 1 = the 3.5" pair in slot 5.
// On the IIgs this is a bit of the Disk Control Port ($C031), not an IWM
// register - the IWM simply reroutes /ENBL to the selected family.
export let iwmEnable35 = false
// Disk Control Port ($C031) state. Only EN35 (bit 6) is wired up so far; HDSEL
// (bit 7) selects the side/track on a 3.5" drive and is passed through.
export let iwmDiskRegister = 0
// First drive-state index of each IIgs floppy slot: 2 = slot 6 (5.25"),
// 4 = slot 5 (3.5"). Mirrors FLOPPY_BASE_INDEX in devices/drivestate.ts, which
// we cannot import from here without a new module-level cycle.
export const IWM_FLOPPY_BASE = { 5: 4, 6: 2 }
export const iigsGetIwmDriveSelect = () => iwmDriveSelect
export const iigsGetIwmMotorOn = () => iwmMotorOn
// The $C0E0-$C0EF soft switches still live in memory.ts, and an imported
// binding cannot be written, so their latch updates go through setters.
export const iigsSetIwmDriveSelect = (drive: number) => { iwmDriveSelect = drive }
export const iigsSetIwmQ6 = (on: boolean) => { iwmQ6 = on }
export const iigsSetIwmQ7 = (on: boolean) => { iwmQ7 = on }
export const iigsSetIwmMode = (mode: number) => { iwmMode = mode }
// MC14536 motor-off holdover. The IIgs IWM does not drop /ENBL the instant the
// ENABLE softswitch is released: as long as MODE.M (bit 2) is clear it keeps the
// selected drive asserted for one more second so the media can spin down under
// its own timer. gssquared models exactly this (IWM2::mark_cycles_turnoff, one
// second of the 14.318 MHz clock) and records why it is mandatory: the
// firmware's SELIWM sequence and the ROM 03 POST self-test both poll status bit
// 5 (which is this line, not the ENABLE latch) waiting for it to drop, so
// without the holdover they spin forever on a bit that can never change, and a
// read in flight is cut off the moment the driver releases ENABLE.
let iwmEnblHoldoverEnd = 0
export const iwmEnblAsserted = () => {
  if (iwmMotorOn) return true
  if (iwmEnblHoldoverEnd === 0) return false
  // Measured in CPU cycles, so it follows the effective clock: a $C036 slow
  // phase has to hold /ENBL for the same wall time, not the same cycle count.
  if (s6502.cycleCount < iwmEnblHoldoverEnd) return true
  iwmEnblHoldoverEnd = 0
  return false
}
// ENABLE ($C0E8/$C0E9) edge. Only a real 1->0 transition arms the timer, and
// MODE.M=1 means "no holdover"; anything that asserts ENABLE cancels it.
export const iwmSetEnableSwitch = (on: boolean) => {
  if (iwmMotorOn === on) return
  if (on) {
    iwmEnblHoldoverEnd = 0
  } else if ((iwmMode & 0x04) === 0) {
    iwmEnblHoldoverEnd = s6502.cycleCount + getIigsCpuCyclesPerRefresh() * 60
  } else {
    iwmEnblHoldoverEnd = 0
  }
  iwmMotorOn = on
}
// True while the MC14536 holdover is the only thing holding /ENBL: ENABLE is
// released and the one-second tail from the last 5.25" release is still running.
// The IIgs 3.5" driver polls status bit 5 until exactly this ends (see the
// SELIWM sequence at $6A6E in the ROM's 3.5" nibble reader), so the tail is dead
// time in the middle of a slot-5 boot; motherboard.ts retires it there when the
// disk-load acceleration is on.
export const iigsEnblHoldoverPending = () => !iwmMotorOn && iwmEnblHoldoverEnd !== 0
export const iigsRetireEnblHoldover = () => {
  iwmEnblHoldoverEnd = 0
}
// Spindle/LSS gate. The MC14536 holdover keeps a drive clocked, as it does in
// gssquared (IWM2::sync_drive_enables pushes the /ENBL line into the drive's
// enable latch), so both drive families honour it: one second of machine time
// after the driver releases ENABLE the media is still turning and the data
// register still returns live bits instead of the idle 0x80. PRODOS' own "is the
// drive still spinning?" probe ($D4DA, read the data register twice and compare)
// depends on exactly that: the idle 0x80 reads made every disk burst start with
// a ~0.55 s spin-up timeout, which is why IIgs disk work was far slower than the
// classic II's (regression: prodos_gs_speed.test.ts). The holdover stays inert
// for an empty bay and before the first enable, because iwmEnblAsserted() is
// only true while ENABLE was driven or its one-second tail is running.
export const iwmSpindleEnable = () => iwmEnblAsserted()
// True when the given drive-state index holds decodable floppy media.
export const iigsFloppyHasMedia = (index: number) => {
  const ds = getDriveStateByIndex(index)
  return !ds.hardDrive && getDriveDataByIndex(index).length > 0
}
// The 3.5" drive consumes the synthesized bit stream, not the block image, so a
// mounted 800K disk is "media present" here and not in getDriveDataByIndex().
export const iigs35FloppyHasMedia = (index: number) => {
  const ds = getDriveStateByIndex(index)
  return !ds.hardDrive && getDriveBitstreamByIndex(index).length > 0
}
export const iigsGetIwmEnable35 = () => iwmEnable35
export const iigsSetIwmEnable35 = (enable35: boolean) => {
  if (iwmEnable35 === enable35) return
  // Leaving the 3.5" family ends any write session on the selected drive.
  if (iwmEnable35) iwmFlushWrites35(IWM_FLOPPY_BASE[5] + iwmDriveSelect)
  iwmEnable35 = enable35
  iwmDiskRegister = enable35 ? (iwmDiskRegister | 0x40) : (iwmDiskRegister & ~0x40)
  // Switching families moves /ENBL, so restart the sequencer for the newly
  // selected drive rather than letting it shift a stale partial nibble.
  iwmResetTiming()
}
// $C031 write: the Disk Control Port drives the IIgs floppy drives.
export const iigsWriteDiskControlPort = (value: number) => {
  // gssquared IWM2::write() fast-forwards before decoding the write, so a 3.5"
  // byte still shifting finishes on the track of the bay that queued it before
  // EN35/HDSEL change which drive the LSS is looking at.
  if (iwmEnable35) {
    const drive = IWM_FLOPPY_BASE[5] + iwmDriveSelect
    const cycles = iigsDiskBitCellCycles35(drive)
    iwmAdvance35(drive, iwmFloppySpinning(drive, iwmEnblAsserted()), cycles,
      (iwmMode & 1) !== 0)
    iwmSettleWriteBurst35(cycles)
  }
  iwmDiskRegister = value
  iigsSetIwmEnable35((value & 0x40) !== 0)
}
export const iigsResetIwm = () => {
  if (iwmEnable35) iwmFlushWrites35(IWM_FLOPPY_BASE[5] + iwmDriveSelect)
  iwmQ6 = false
  iwmQ7 = false
  iwmMotorOn = false
  iwmEnblHoldoverEnd = 0
  iwmDriveSelect = 0
  iwmMode = 0
  iwmEnable35 = false
  iwmDiskRegister = 0
  iwmResetTiming()
  iwmReset35Lines()
}

// ROM 03's slot-5 block driver saves/restores only direct page $40-$62 around
// a block access (four MVN copies of #$0022 at FF:6031/$6063/$6089/$609C),
// while ROM 01 and the IIe firmware preserve $40-$6E. Diversi-Cache (an 8-bit
// ProDOS 8 accelerator) keeps its sync-byte compare buffer in DP $65-$67, so
// the short window lets its scratch leak into the caller's direct page and
// stomp TXTTAB ($0801 -> $0840) => `?SYNTAX ERROR` when BASIC.SYSTEM loads.
// Widen the copies to #$002F, which matches ROM 01; the two $E1 save buffers
// still fit end-to-end ($14E2 + $30 = $1512) without overlapping.
export const patchIigsRom03Slot5DirectPage = (rom: Uint8Array) => {
  if (rom.length < 0x40000) return
  const bankFF = rom.length - 0x10000
  const sites = [0x6034, 0x6066, 0x608C, 0x609F]
  for (const s of sites) {
    if (rom[bankFF + s] !== 0xA9 || rom[bankFF + s + 1] !== 0x22 ||
      rom[bankFF + s + 2] !== 0x00) return
  }
  for (const s of sites) rom[bankFF + s + 1] = 0x2F
}
