import { beginShrFrame, captureShrBeamLine, getShrDisplayed, iigsAuxLinearToPhys, iigsRegisters, megaIIAux, memSet24, resetShrBeamFrame, setIigsCloudLayerFilename } from "./memory"
import { doSetSpeedMode, getLastShrFrameForTesting } from "./motherboard"
import { SWITCHES } from "./softswitches"
import { setIsTesting } from "./worker2main"

const resetShr = () => {
  megaIIAux.fill(0)
  iigsRegisters[0x29] = 0x80
  iigsRegisters[0x35] = 0
  SWITCHES.NEWVIDEO.isSet = true
  resetShrBeamFrame()
  setIigsCloudLayerFilename("")
}

test("a late nonzero SHR store over a non-zero captured byte still paints", () => {
  resetShr()

  // The beam captured this row with a non-zero background byte already there.
  megaIIAux[0x2000] = 0xaa
  captureShrBeamLine(0)
  expect(getShrDisplayed()[0]).toBe(0xaa)

  // A sprite pixel lands after the capture. It must replace the background
  // (the old code only painted when the destination byte was zero).
  memSet24(0x012000, 0x55)
  expect(getShrDisplayed()[0]).toBe(0x55)
})

test("a late zero SHR store leaves the beam-captured background alone", () => {
  resetShr()

  megaIIAux[0x2000] = 0xaa
  captureShrBeamLine(0)
  expect(getShrDisplayed()[0]).toBe(0xaa)

  // An erase lands after the capture. The beam already took the background
  // byte, and the real screen keeps that captured pixel until the next refresh;
  // folding the zero would wipe the captured layer (Kernkompetenz's cube apex).
  memSet24(0x012000, 0)
  expect(getShrDisplayed()[0]).toBe(0xaa)
})

test("a late zero SHR store erases the late-painted sprite pixel", () => {
  resetShr()

  megaIIAux[0x2000] = 0xaa
  captureShrBeamLine(0)
  expect(getShrDisplayed()[0]).toBe(0xaa)

  // A sprite pixel is painted behind the beam, replacing the captured
  // background. An erase that follows has to clear that sprite pixel, or the
  // character trails behind its new position on the next frame.
  memSet24(0x012000, 0x55)
  expect(getShrDisplayed()[0]).toBe(0x55)
  memSet24(0x012000, 0)
  expect(getShrDisplayed()[0]).toBe(0)
})

test("a late nonzero sprite paints over a captured TimePilot cloud", () => {
  resetShr()
  setIigsCloudLayerFilename("timepilot_gs_v1.6.po")

  // Palette entry 1 is TimePilot GS's cloud layer; the beam captured it.
  megaIIAux[0x2000] = 0x01
  captureShrBeamLine(0)
  expect(getShrDisplayed()[0]).toBe(0x01)

  // A late plane pixel over that byte is opaque and has to replace it.
  memSet24(0x012000, 0x55)
  expect(getShrDisplayed()[0]).toBe(0x55)

  // A later erase lands on the plane pixel the display already holds, not on
  // the cloud byte underneath it, so it clears like any sprite erase.
  memSet24(0x012000, 0)
  expect(getShrDisplayed()[0]).toBe(0)
})

test("a store before beam line 0 is not late after the refresh boundary reset", () => {
  resetShr()

  megaIIAux[0x2000] = 0xaa
  captureShrBeamLine(0)
  expect(getShrDisplayed()[0]).toBe(0xaa)

  // The refresh boundary is before VBL, and the guest writes the next frame's
  // picture during VBL before the beam reaches line 0. Clearing the old frame's
  // captured rows there keeps that store early, so the next capture picks it up
  // instead of folding it as a late draw.
  beginShrFrame()
  memSet24(0x012000, 0x55)
  expect(getShrDisplayed()[0]).toBe(0xaa)

  captureShrBeamLine(1)
  expect(getShrDisplayed()[0]).toBe(0xaa)
  captureShrBeamLine(0)
  expect(getShrDisplayed()[0]).toBe(0x55)
})

test("a late zero over an untouched TimePilot cloud is the cloud erase", () => {
  resetShr()
  setIigsCloudLayerFilename("timepilot_gs_v1.6.po")

  // Palette entry 1 is TimePilot GS's cloud layer; the beam captured it. The
  // cloud layer itself erases behind the beam with a zero, which must not wipe
  // the band the beam already captured.
  megaIIAux[0x2000] = 0x01
  captureShrBeamLine(0)
  expect(getShrDisplayed()[0]).toBe(0x01)

  memSet24(0x012000, 0)
  expect(getShrDisplayed()[0]).toBe(0x01)
})

test("a late opaque mask leaves captured TimePilot cloud and plane pixels alone for this frame", () => {
  resetShr()
  setIigsCloudLayerFilename("timepilot_gs_v1.6.po")

  // TimePilot's mask pass runs behind the beam with opaque background bytes
  // (0xFF) to erase old clouds and aircraft for the *next* refresh. The VGC
  // already latched the current line, so a mask landing behind the beam must
  // not retroactively wipe either the captured cloud or the captured plane
  // pixel; folding it made the clouds and enemy planes flicker for one frame.
  megaIIAux[iigsAuxLinearToPhys(0x2000)] = 0x01
  megaIIAux[iigsAuxLinearToPhys(0x2001)] = 0x55
  captureShrBeamLine(0)
  expect(getShrDisplayed()[0]).toBe(0x01)
  expect(getShrDisplayed()[1]).toBe(0x55)
  memSet24(0x012000, 0xff)
  expect(getShrDisplayed()[0]).toBe(0x01)

  // The same mask byte over an old plane pixel belongs to the next refresh too.
  memSet24(0x012001, 0xff)
  expect(getShrDisplayed()[0]).toBe(0x01)
  expect(getShrDisplayed()[1]).toBe(0x55)

  // Its coloured redraw still paints over the captured cloud.
  memSet24(0x012000, 0x66)
  expect(getShrDisplayed()[0]).toBe(0x66)
})

test("the cloud exception does not apply outside the cloud-layer game", () => {
  resetShr()
  setIigsCloudLayerFilename("MsPacMan.2mg")

  // The maze background happens to use the same palette nibble as TimePilot's
  // clouds. A sprite drawn after the beam still has to replace it, or the top
  // row of the character comes out half painted.
  megaIIAux[0x2000] = 0x01
  captureShrBeamLine(0)
  expect(getShrDisplayed()[0]).toBe(0x01)

  memSet24(0x012000, 0x33)
  expect(getShrDisplayed()[0]).toBe(0x33)

  memSet24(0x012000, 0)
  expect(getShrDisplayed()[0]).toBe(0)
})

test("the cloud exception ignores late zero erasures in 640-mode pixels", () => {
  resetShr()
  setIigsCloudLayerFilename("timepilot_gs_v1.6.po")

  // Row 0's SCB bit 7 selects 640 mode, where the palette bytes are not the
  // 320-mode nibbles TimePilot's clouds use. SHR linearizes the aux window, so
  // the SCB is stored at its physical fold.
  megaIIAux[iigsAuxLinearToPhys(0x9d00)] = 0x80
  megaIIAux[0x2000] = 0x01
  captureShrBeamLine(0)
  expect(getShrDisplayed()[0]).toBe(0x01)

  memSet24(0x012000, 0x55)
  expect(getShrDisplayed()[0]).toBe(0x55)

  memSet24(0x012000, 0)
  expect(getShrDisplayed()[0]).toBe(0)
})

test("a late SCB table store replaces the displayed line's control byte", () => {
  resetShr()

  captureShrBeamLine(0)
  expect(getShrDisplayed()[0x7d00]).toBe(0)

  // The guest changes a line's SCB after the beam captured that row. The table
  // byte belongs to the displayed frame at once, so the fold must reach it even
  // though the line's pixel bytes are behind the beam too.
  memSet24(0x019d00, 0x80)
  expect(getShrDisplayed()[0x7d00]).toBe(0x80)

  memSet24(0x019d01, 0x40)
  expect(getShrDisplayed()[0x7d01]).toBe(0x40)
})

test("a late palette table store replaces the displayed palette byte", () => {
  resetShr()

  captureShrBeamLine(0)
  expect(getShrDisplayed()[0x7e00]).toBe(0)

  // The palette is latched at the start of the frame, but a guest can still
  // rewrite it after the beam has taken every line. Folding the table keeps the
  // displayed colours on the guest's current palette rather than a stale one.
  memSet24(0x019e00, 0x55)
  expect(getShrDisplayed()[0x7e00]).toBe(0x55)

  memSet24(0x019e01, 0x2a)
  expect(getShrDisplayed()[0x7e01]).toBe(0x2a)
})

test("a speed-mode switch keeps the captured rows in the current boundary", () => {
  setIsTesting()
  resetShr()

  megaIIAux[0x2000] = 0x01
  captureShrBeamLine(0)
  expect(getShrDisplayed()[0]).toBe(0x01)

  // Ctrl+4 / any speed switch restarts the video clock in the middle of a
  // refresh. It must set frame 0 as current instead of -1, or the next timer
  // callback would call beginShrFrame() and make the already-captured top-row
  // byte early again, dropping the sprite draw behind the beam.
  doSetSpeedMode(3)
  expect(getLastShrFrameForTesting()).toBe(0)

  memSet24(0x012000, 0x33)
  expect(getShrDisplayed()[0]).toBe(0x33)
})
