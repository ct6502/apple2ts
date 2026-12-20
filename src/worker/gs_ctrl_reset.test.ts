import { doSetMachineName, doSetRunMode, doBoot, doReset, resetCpuSpeedForTesting } from "./motherboard"
import { getTextPageAsString, memGet24, iigsRegisters, isIigsIolcShadowed } from "./memory"
import { SWITCHES } from "./softswitches"
import { iigsADB } from "./iigs_adb"
import { RUN_MODE } from "../common/utility"
import { setIsTesting } from "./worker2main"

// Ctrl-Reset at the ROM's "Check startup device" screen must drop the machine
// into the Applesoft prompt instead of restarting the startup-device scan.
//
// The ROM asks the ADB micro-controller for uC RAM $51 and copies that byte to
// Mega II RAM $E1:0168 as its warm-boot marker. The boot sequence writes $A5
// there, and if the reset path reads anything else it clears $03F2-$03F4 and
// takes the cold path (FF:85A1 CMP #$A5 / BEQ warm; the cold branch does
// STZ $0003F3). A system reset therefore must not wipe the micro-controller's
// internal RAM: gssquared only zeroes uC RAM $51 on a cold start
// (keygloo.cpp zero_0x51), and iigsADB.reset(coldStart) mirrors that.
test("test Ctrl-Reset from Check startup device screen", () => {
  jest.useFakeTimers()
  setIsTesting()
  try {
    doSetMachineName("APPLE2GS")
    doBoot()
    doSetRunMode(RUN_MODE.RUNNING, false)
    // Run 600 frames to reach Check startup device
    for (let f = 0; f < 600; f++) {
      jest.advanceTimersByTime(17)
    }
    expect(getTextPageAsString()).toContain("Check startup device")
    // The boot leaves the warm-boot marker in the ADB micro's RAM.
    expect((iigsADB as unknown as { ucMemory: Uint8Array }).ucMemory[0x51]).toBe(0xa5)

    doReset()

    // Advance 600 frames: the warm path scans the slots, finds no startup
    // device and falls into IIe mode instead of re-entering the cold scan.
    for (let f = 0; f < 600; f++) {
      jest.advanceTimersByTime(17)
    }

    // Warm signature ($03F3=$E0, $03F4=$45) proves the ROM did not clear it.
    expect(memGet24(0x03f3)).toBe(0xe0)
    expect(memGet24(0x03f4)).toBe(0x45)
    expect(getTextPageAsString()).toContain("]")
  } finally {
    doSetRunMode(RUN_MODE.PAUSED, false)
    resetCpuSpeedForTesting()
    jest.useRealTimers()
  }
}, 900000)

// Doom and Wolfenstein 3D run on GS/OS with $C035 = 0x7F (all shadowing
// inhibits, including IOLC) and $C029 = 0xC1 (SHR on, aux linear). Rebooting
// out of them with the Boot button (cold boot) or Ctrl-Reset (warm reset) used
// to leave those registers stale, so bank $00/$01 $C000-$FFFF exposed fast RAM:
// the CPU fetched the reset vector and boot code as 0xFF bytes (cold boot showed
// a garbage character grid) or warm-started back into Doom's init and stalled at
// its status-bar step. gssquared MMU_IIgs::reset sets shadow=0x08 and
// new_video=0x01 on every reset; the ROMBANK bit in $C068 must clear too.
test("a GS reset restores the shadow/NEWVIDEO/ROMBANK registers", () => {
  jest.useFakeTimers()
  setIsTesting()
  try {
    doSetMachineName("APPLE2GS")
    doBoot()

    // Simulate the state those titles leave behind.
    iigsRegisters[0x35] = 0x7f
    iigsRegisters[0x29] = 0xc1
    iigsRegisters[0x68] |= 0x02
    SWITCHES.NEWVIDEO.isSet = true

    // With IOLC shadowing inhibited, bank $00 $FFFC is the fast-RAM fill (0xFF),
    // not the ROM reset vector.
    expect(isIigsIolcShadowed()).toBe(false)
    expect(memGet24(0x00fffc)).toBe(0xff)

    doReset()

    expect(iigsRegisters[0x35]).toBe(0x08)
    expect(iigsRegisters[0x29]).toBe(0x01)
    expect(iigsRegisters[0x68] & 0x02).toBe(0)
    expect(SWITCHES.NEWVIDEO.isSet).toBe(false)
    expect(isIigsIolcShadowed()).toBe(true)
    // The bank-$00 reset vector is back on the ROM image, matching bank $FF.
    expect(memGet24(0x00fffc)).toBe(memGet24(0xfffffc))
    expect(memGet24(0x00fffc)).not.toBe(0xff)

    // A cold power-on (Boot) must clear them too, not just Ctrl-Reset.
    iigsRegisters[0x35] = 0x7f
    iigsRegisters[0x29] = 0xc1
    iigsRegisters[0x68] |= 0x02
    doBoot()
    expect(iigsRegisters[0x35]).toBe(0x08)
    expect(iigsRegisters[0x29]).toBe(0x01)
    expect(iigsRegisters[0x68] & 0x02).toBe(0)
    expect(isIigsIolcShadowed()).toBe(true)
  } finally {
    doSetRunMode(RUN_MODE.PAUSED, false)
    resetCpuSpeedForTesting()
    jest.useRealTimers()
  }
}, 900000)
