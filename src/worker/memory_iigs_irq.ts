/**
 * IIgs interrupt and serial state: the VBL / quarter-second / scanline
 * sources, the VGC interrupt register ($C023/$C046/$C047), the Z85C30 SCC
 * model that carries the printer port, and the level-triggered IRQ line the
 * 65816 samples.
 *
 * Extracted from memory.ts (phase 3 of the refactor). The IRQ flags live in
 * `iigsIrqState` so the softswitch handlers still in memory.ts can write them,
 * and the SCC register arrays are exported for the $C038-$C03F handlers.
 */
import { iigsADB } from "./iigs_adb"
import { iigsEnsoniq } from "./devices/iigs_ensoniq"
import { iigsRegisters } from "./memory"

export const iigsIrqState = { vblPending: false, quarterSecondPending: false, vgcIntReg: 0 }

// IIgs interrupt state, following the Apple IIgs Hardware Reference / MAME's
// apple2gs model: $C046 INTFLAG reports the VBL and quarter-second status
// flags (bit3/bit4, latched even when the source is disabled and cleared only
// by $C047), bit0 = IRQ line asserted (some enabled source pending), bit5 = AN3
// input, and bit7 = mouse button 0 down. Bit7 is not the interrupt level; the
// live IRQ line is iigsInterruptPending() below.
export const sccRegSelect = [0, 0] // [Channel B ($C038), Channel A ($C039)]
// SCC channel A is the IIgs built-in printer port. Only the pieces the ROM's
// printer firmware actually drives are modelled: an always-idle transmitter
// with the handshake lines asserted, and data writes handed to the printer
// stream. RR0 bit 2 = Tx buffer empty, bit 3 = DCD, bit 5 = CTS. The slot-1
// firmware reads RR0 through FF:C17A (`LDA $BFFD,Y`, where the slot table at
// FF:4DDE,X gives Y = $3C so the access lands on $C039) while it emits each
// byte; with only bit 2 set the firmware never leaves that loop, which is the
// machine freeze a PR#1 followed by PRINT produced before this.
export const SCC_CHANNEL_A_RR0_IDLE = 0x04 | 0x08 | 0x20
export const SCC_CHANNEL_A_RR0_RX_READY = 0x01 // "receive character available"
// RR1: bit 0 "all sent" plus the residue bits GSport reports (0x07). A driver
// that waits here after writing a command must see the transmitter idle.
export const SCC_CHANNEL_A_RR1_ALL_SENT = 0x07
let sccPrinterSink: ((value: number) => void) | undefined
// Bytes the printer sends back to the computer. Index 0 = SCC channel B (the
// modem port), 1 = channel A (the printer port). GS/OS's native print stack
// reaches the printer through channel B: the ROM serial firmware at FF:4A4E
// waits on that channel's RR0 and then writes each byte to $C03A, so the reply
// to the ImageWriter II driver's ESC '?' identity query has to come back on
// channel B there, while the IIe-compatible slot-1 firmware PR#1 path uses
// channel A. Both queues advertise their first byte in RR0 bit 0 and hand each
// byte to the matching data port read.
export const sccRxQueue: number[][] = [[], []]
// The ImageWriter II answers ESC '?' with its identity string: 0x00 "IW10CF"
// and a CR that terminates the line. GS/OS's ImageWriter driver reads it with
// the serial "read line" helper (max 8 bytes into an 8-byte buffer, see the
// driver's PEA $0008 / JSL $E10000) and only completes on the CR terminator --
// the same layout GSport uses for the ImageWriter LQ ("0x0D //CR terminates
// string"). Without the CR the read waits forever for another byte, which is
// the GS/OS print hang: the guest spin at ROM FF:4AE6 is exactly that wait.
// A real printer replies while the byte is still on the wire, so the string is
// queued from inside the transmit-data write; the driver polls the port
// immediately after the query and a worker -> UI -> worker round trip is far
// too slow for that.
const IWII_ID_STRING = [0x00, 0x49, 0x57, 0x31, 0x30, 0x43, 0x46, 0x0d]
// Last transmitted byte per channel, so an ESC '?' split over two writes is
// still recognised (index matches sccRxQueue).
const sccPrevTxByte = [-1, -1]
export const setIigsSccPrinterSink = (sink: ((value: number) => void) | undefined) => {
  sccPrinterSink = sink
  for (const queue of sccRxQueue) queue.length = 0
}

// The ImageWriter II device model answers its own identity query, so the reply
// is generated at the hardware level instead of being queued from the UI
// printer (which would arrive after the driver had already given up, and would
// duplicate this string). ESC '?' is what GS/OS's ImageWriter driver sends
// right after ESC 'H' when it opens the printer.
const answerPrinterIdentityQuery = (channel: number, value: number) => {
  if (sccPrevTxByte[channel] !== 0x1B || (value & 0xFF) !== 0x3F) return
  sccPrevTxByte[channel] = -1
  for (const byte of IWII_ID_STRING) {
    if (sccRxQueue[channel].length >= 256) break
    sccRxQueue[channel].push(byte)
  }
}

// Z85C30 SCC interrupt state. GS/OS's ImageWriter driver never polls the
// receive register: the port is serviced from the ROM's serial firmware IRQ
// handler, which selects RR3 on $C039 to see which source is pending, takes the
// byte from $C03B and hands it to GS/OS. With RR3 always reading 0 the printer's
// ESC '?' identity reply sits in the FIFO forever and the job stays at
// "Printing in progress". Register numbers follow the Z8530: RR3 read from the
// channel-A control port carries channel A's pending bits in bits 3-5 (bit 3 =
// receive) and channel B's in bits 0-2 (GSport scc_read_reg), and WR9 bit 3 is
// the master interrupt enable (GSport scc_evaluate_ints reads it from channel A).
export const sccWr = [new Uint8Array(16), new Uint8Array(16)] // [Channel B, Channel A]
const sccRxIntMode = (channel: number) => (sccWr[channel][1] >> 3) & 0x3
// A receive interrupt is pending while data is waiting and WR1 enables Rx
// interrupts (mode 2 = "interrupt on all characters", mode 1 = on the first).
// Deriving it from the FIFO keeps the handler's "reset Rx int" command from
// losing bytes: the line drops by itself once the last byte is read, exactly
// like the RR0 bit-0 condition the same handler tests.
export const sccRxIntPending = (channel: number) =>
  sccRxQueue[channel].length > 0 && sccRxIntMode(channel) !== 0
// Transmit interrupt pending. The Z85C30 latches it when the transmitter goes
// from full to empty while WR1 bit 1 enables it, and it stays latched until the
// next character is written to the transmit buffer or software issues WR0
// command 5 ("reset Tx int pending"); reading RR0/RR3 does not clear it.
//
// This is the one that gates the printer port under GS/OS. GS/OS's print stack
// does not write $C03B from its own code: it queues the job and relies on the
// ROM serial ISR, which loops on RR3 and moves each byte out of the queue after
// acknowledging a transmit interrupt. With no Tx IP bit in RR3 the ISR never
// runs, no byte ever reaches $C03B, and the job sits forever at "Printing in
// progress" - the same hang gssquared documents in Docs/SCC8530_Serial.md.
// RR3 carries channel A's bits in 3-5 (bit 5 Rx, bit 4 Tx, bit 3 ext/status)
// and channel B's in 0-2, per the Z85C30 register map.
export const sccTxIrqCondition = [false, false] // [Channel B, Channel A] transmitter went full -> empty
export const sccTxIntPending = (channel: number) =>
  (sccWr[channel][1] & 0x02) !== 0 && sccTxIrqCondition[channel]
// WR9 bit 3 is the master interrupt enable. WR9 is a global register on the
// Z85C30 and either channel's control port can write it, so both copies count.
const sccMie = () => (((sccWr[1][9] | sccWr[0][9]) & 0x08) !== 0)
export const sccInterruptPending = () =>
  sccMie() && (sccRxIntPending(0) || sccRxIntPending(1) ||
    sccTxIntPending(0) || sccTxIntPending(1))

// One byte handed to an SCC transmitter. The data port ($C03B for channel A,
// $C03A for channel B) and WR8 written through the matching control port are
// the same transmit buffer on the Z85C30 and GS/OS's serial drivers use the
// control-port form as well, so both paths have to reach the printer sink and
// the identity query decoder. The transmitter completes instantly here, so
// every byte relatches the transmit interrupt condition - that is what keeps
// the ROM serial ISR pulling the next byte out of GS/OS's output queue.
// Both SCC channels can drive a printer here: channel A is the IIgs built-in
// printer port (PR#1 and the IIe slot-1 firmware) and channel B is the modem
// port, which GS/OS's ImageWriter driver opens for a print job. IIgs MIDI
// software (Music Construction Set, The Music Studio) also streams note
// messages to the modem port: measured 4000 and 2633 transmitted bytes while
// those programs booted, all on channel B and all valid MIDI. When the printer
// window was open, every one of those notes reached the ImageWriter II decoder
// and its print sound. A real machine has one device per port, so channel B
// only feeds the built-in printer while a print job owns it: the job starts at
// the ImageWriter ESC '?' identity query (GS/OS sends ESC 'H' reset first) and
// ends when the port's clock configuration changes, which is what a MIDI
// program does when it takes the port over (measured MIDI configs: WR4 = $84
// with the baud-rate divisor WR12/WR13 left at 0, i.e. external clock - no
// async printer can run from that).
let sccPrinterArmedB = false // a GS/OS print job owns SCC channel B
let sccPrinterEscPendingB = false // saw ESC, waiting to see if 'H' / '?' follows
const sccPrinterArmConfig = new Uint8Array(16) // WR file at the moment the job was opened
// WR4/WR11/WR12/WR13: clock mode, Tx/Rx clock sources and baud-rate divisor.
const SCC_PRINTER_CONFIG_REGS = [4, 11, 12, 13]
// A print job's own programming of the port happens before it identifies the
// printer, so only a *changed* value means another device owns the channel now.
export const notifySccConfigWrite = (channel: number, reg: number, value: number) => {
  if (channel !== 0 || !sccPrinterArmedB) return
  if (!SCC_PRINTER_CONFIG_REGS.includes(reg)) return
  if (sccPrinterArmConfig[reg] !== (value & 0xFF)) sccPrinterArmedB = false
}
export const sccChannelTxByte = (channel: number, value: number) => {
  const byte = value & 0xFF
  // The printer's identity reply is part of the device, not the UI: queue it
  // before the driver's next status poll.
  answerPrinterIdentityQuery(channel, byte)
  if (channel === 1 || sccPrinterArmedB) {
    sccPrinterSink?.(byte)
  } else if (byte === 0x1B) {
    // Hold a lone ESC until the next byte says whether this is the printer's
    // ESC 'H' / ESC '?' opening sequence; MIDI traffic normally never emits one.
    sccPrinterEscPendingB = true
  } else if (sccPrinterEscPendingB && (byte === 0x48 || byte === 0x3F)) {
    sccPrinterSink?.(0x1B)
    sccPrinterSink?.(byte)
    sccPrinterEscPendingB = false
    if (byte === 0x3F) {
      sccPrinterArmedB = true
      sccPrinterArmConfig.set(sccWr[0])
    }
  } else {
    sccPrinterEscPendingB = false
  }
  sccPrevTxByte[channel] = byte
  sccTxIrqCondition[channel] = true
}
// Take the next received character. The Z85C30 shows the receive buffer in two
// places: the channel's data port ($C03A for channel B, $C03B for channel A) and
// RR8, read through the channel's control port. Both read the same FIFO, and the
// Apple IIgs serial firmware's interrupt handler uses the RR8 form, so returning
// a constant 0 there left received bytes queued forever and kept RR0's "receive
// character available" bit (and, before the RR3 gating fix, RR3's Rx IP bit)
// stuck at its asserted state.
export const sccRxDequeue = (channel: number) => {
  if (sccRxQueue[channel].length === 0) return 0x00
  const byte = sccRxQueue[channel].shift()!
  return byte
}

// $C023: bit 0: ext int en, bit 1: scanline en, bit 2: 1-sec en, bit 5: scanline asserted, bit 6: 1-sec asserted, bit 7: vgc irq asserted

// Latency of a raised/acknowledged IIgs IRQ source. The run loop used to
// re-evaluate the level-driven IRQ line (reported as $C046 bit0 IRQASSERTED)
// after every instruction; the batch
// loop only re-evaluates it on its 32-CPU-cycle housekeeping tick, which is
// 11.4 us at 2.8 MHz - 18% of a scanline. Raster-synced software (DreamGrafix
// 3200-colour writes each line's palette inside that line's own budget) needs
// the scanline IRQ to arrive on the scanline, so the sources themselves flag
// their changes and the loop resyncs the line immediately after them.
let iigsIrqLevelDirty = true
export const iigsIrqMarkDirty = (): void => { iigsIrqLevelDirty = true }
export const iigsIrqLevelChanged = (): boolean => {
  if (!iigsIrqLevelDirty) return false
  iigsIrqLevelDirty = false
  return true
}

export const iigsSignalVbl = () => { iigsIrqState.vblPending = true; iigsIrqLevelDirty = true }
export const iigsSignalQuarterSecond = () => { iigsIrqState.quarterSecondPending = true; iigsIrqLevelDirty = true }
export const iigsSignalOneSecond = () => {
  iigsIrqState.vgcIntReg |= 0x40 // Bit 6 = 1-sec asserted
  if (iigsIrqState.vgcIntReg & 0x04) { // Bit 2 = 1-sec enable
    iigsIrqState.vgcIntReg |= 0x80
  }
  iigsRegisters[0x23] = iigsIrqState.vgcIntReg
  iigsIrqLevelDirty = true
}
export const iigsSignalScanline = () => {
  iigsIrqState.vgcIntReg |= 0x20 // Bit 5 = scanline asserted
  if (iigsIrqState.vgcIntReg & 0x02) { // Bit 1 = scanline enable
    iigsIrqState.vgcIntReg |= 0x80
  }
  iigsRegisters[0x23] = iigsIrqState.vgcIntReg
  iigsIrqLevelDirty = true
}
export const iigsGetVblPending = () => iigsIrqState.vblPending
export const iigsClearInterrupts = () => {
  iigsIrqState.vblPending = false
  iigsIrqState.quarterSecondPending = false
  sccRegSelect[0] = 0
  sccRegSelect[1] = 0
  sccWr[0].fill(0)
  sccWr[1].fill(0)
  sccTxIrqCondition[0] = false
  sccTxIrqCondition[1] = false
  for (const queue of sccRxQueue) queue.length = 0
  sccPrevTxByte[0] = -1
  sccPrevTxByte[1] = -1
  sccPrinterArmedB = false
  sccPrinterEscPendingB = false
  iigsIrqState.vgcIntReg = 0
  iigsIrqLevelDirty = true
  iigsRegisters[0x23] = 0;
  (globalThis as any).cpu?.clearIrq?.()
}

// The VGC interrupt register has latched enable bits that are not rebuilt by
// resetting the $C020-$C04F bytes in `iigsRegisters`: the register itself is a
// module variable, and after a restore it stays at zero while the RAM byte reads
// back the enables GS/OS wrote. The scanline enable in particular is what makes
// the Event Manager erase and redraw its cursor - without it a restored desktop
// keeps the factory cursor in the top-left corner even though ADB motion reaches
// the guest. Save the register and its pending flags as their own block.
export const iigsGetVgcSaveState = (): IIGSVGCSaveState => ({
  vgcIntReg: iigsIrqState.vgcIntReg,
  vblPending: iigsIrqState.vblPending,
  quarterSecondPending: iigsIrqState.quarterSecondPending,
})

export const iigsRestoreVgcSaveState = (state: IIGSVGCSaveState | undefined) => {
  iigsIrqLevelDirty = true
  if (state) {
    iigsIrqState.vgcIntReg = state.vgcIntReg
    iigsIrqState.vblPending = state.vblPending
    iigsIrqState.quarterSecondPending = state.quarterSecondPending
    iigsRegisters[0x23] = state.vgcIntReg
    return
  }
  // Older save states only carry the $C023 byte through `iigsRegisters`. Its
  // asserted bits describe the moment of the save, not the restored machine, so
  // keep only the enables; the next VGC line can assert the interrupt again.
  iigsIrqState.vgcIntReg = iigsRegisters[0x23] & 0x07
  iigsRegisters[0x23] = iigsIrqState.vgcIntReg
  iigsIrqState.vblPending = false
  iigsIrqState.quarterSecondPending = false
}

export const iigsInterruptPending = (): boolean => {
  if (iigsADB.interruptPending()) return true
  // SCC channel A (printer port) receive interrupt: the ROM's serial firmware
  // takes the reply bytes from the FIFO, so the line has to be visible to the
  // 65816 before the guest sees $C039.
  if (sccInterruptPending()) return true
  if (iigsIrqState.vblPending && (iigsRegisters[0x41] & 0x08)) return true
  if (iigsIrqState.quarterSecondPending && (iigsRegisters[0x41] & 0x10)) return true
  if (iigsIrqState.vgcIntReg & 0x80) return true
  // Ensoniq ES5503 sound interrupt pending
  if (iigsEnsoniq.irqPending()) return true
  return false
}
