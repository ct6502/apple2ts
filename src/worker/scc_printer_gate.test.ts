import { doBoot, doSetMachineName, doSetRunMode, resetCpuSpeedForTesting } from "./motherboard"
import { iigsClearInterrupts, memSet } from "./memory"
import { RUN_MODE } from "../common/utility"
import { setIsTesting } from "./worker2main"
import * as w2m from "./worker2main"

// IIgs MIDI software (Music Construction Set, The Music Studio) sends its note
// messages to the SCC modem port (channel B, $C03A). Before the printer gate,
// every one of those bytes was handed to the built-in ImageWriter II, which
// printed the MIDI stream as text/graphics and played its print sound over the
// music. A real machine has one device per port, so channel B must only feed
// the printer while a GS/OS print job owns it: the job opens the port (clock
// configuration), identifies the printer with ESC 'H' / ESC '?', and the game
// ends when the port is reprogrammed for MIDI.
const pump = (frames: number) => {
  for (let f = 0; f < frames; f++) jest.advanceTimersByTime(17)
}

const selectWR = (value: number) => memSet(0xC038, value)

const setup = () => {
  doSetMachineName("APPLE2GS")
  doBoot()
  doSetRunMode(RUN_MODE.RUNNING, false)
  pump(300)
  doSetRunMode(RUN_MODE.PAUSED, false)
  iigsClearInterrupts()
}

// capture what the SCC hands to the printer stream
const withTx = (run: (tx: number[]) => void) => {
  const tx: number[] = []
  const origTx = w2m.passTxCommData
  ;(w2m as any).passTxCommData = (data: Uint8Array) => {
    for (const b of data) tx.push(b)
  }
  try {
    run(tx)
  } finally {
    ;(w2m as any).passTxCommData = origTx
  }
}

test("IIgs modem-port MIDI bytes never reach the built-in ImageWriter", () => {
  jest.useFakeTimers()
  setIsTesting()
  try {
    setup()
    withTx((tx) => {
      // The opening of every MCS song: All Notes Off then note on/off traffic.
      for (const b of [0xB0, 0x7B, 0x00, 0x90, 0x4A, 0x3F, 0x80, 0x4A, 0x00]) {
        memSet(0xC03A, b)
      }
      expect(tx).toEqual([])

      // A lone ESC from a non-printer stream is held and dropped.
      memSet(0xC03A, 0x1B)
      memSet(0xC03A, 0x90)
      expect(tx).toEqual([])
    })
  } finally {
    doSetRunMode(RUN_MODE.PAUSED, false)
    resetCpuSpeedForTesting()
    jest.useRealTimers()
  }
}, 120000)

test("IIgs print job on channel B still reaches the printer, and MIDI taking the port over stops it", () => {
  jest.useFakeTimers()
  setIsTesting()
  try {
    setup()
    withTx((tx) => {
      // GS/OS's ImageWriter driver programs the port first (async, BRG divisor
      // for 9600 baud), then identifies the printer: ESC 'H' reset, ESC '?'.
      selectWR(0x04)
      memSet(0xC038, 0x44) // WR4: x16 clock, async
      selectWR(0x0C)
      memSet(0xC038, 0x18) // WR12: baud-rate divisor low byte (9600)
      selectWR(0x0D)
      memSet(0xC038, 0x00) // WR13: divisor high byte

      memSet(0xC03A, 0x1B)
      memSet(0xC03A, 0x48)
      memSet(0xC03A, 0x1B)
      memSet(0xC03A, 0x3F)
      expect(tx).toEqual([0x1B, 0x48, 0x1B, 0x3F])

      // The job's own stream now flows; rewriting the same configuration does
      // not end it.
      for (const b of [0x1B, 0x4B, 0x41, 0x42, 0x43, 0x0D, 0x0C]) memSet(0xC03A, b)
      selectWR(0x04)
      memSet(0xC038, 0x44)
      selectWR(0x0C)
      memSet(0xC038, 0x18)
      memSet(0xC03A, 0x44)
      expect(tx.slice(-8)).toEqual([0x1B, 0x4B, 0x41, 0x42, 0x43, 0x0D, 0x0C, 0x44])

      // MIDI software reprograms the port (external clock, no BRG divisor):
      // the printer no longer owns channel B, so notes stay out of it.
      selectWR(0x04)
      memSet(0xC038, 0x84)
      selectWR(0x0C)
      memSet(0xC038, 0x00)
      selectWR(0x0D)
      memSet(0xC038, 0x00)
      const before = tx.length
      for (const b of [0x90, 0x4A, 0x3F, 0x90, 0x45, 0x3F]) memSet(0xC03A, b)
      expect(tx.length).toBe(before)
    })
  } finally {
    doSetRunMode(RUN_MODE.PAUSED, false)
    resetCpuSpeedForTesting()
    jest.useRealTimers()
  }
}, 120000)

test("IIgs channel A printer data is unaffected by the modem-port gate", () => {
  jest.useFakeTimers()
  setIsTesting()
  try {
    setup()
    withTx((tx) => {
      memSet(0xC03B, 0x1B)
      memSet(0xC03B, 0x48)
      memSet(0xC03B, 0x41)
      expect(tx).toEqual([0x1B, 0x48, 0x41])
    })
  } finally {
    doSetRunMode(RUN_MODE.PAUSED, false)
    resetCpuSpeedForTesting()
    jest.useRealTimers()
  }
}, 120000)
