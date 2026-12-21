/**
 * IIgs Super Hi-Res video: the $C02E/$C02F video counters, the border
 * raster, the beam-time SHR scanline/palette capture (with the 3200-colour
 * band fold), the displayed/completed frame getters, and the debug write
 * census.
 *
 * Extracted from memory.ts (phase 3 of the refactor). The SHR window lives in
 * the Mega II aux array, so this module reads it through memory.ts; the
 * remaining softswitch handlers call back in via the re-exported API.
 */
import { RamWorksMemoryStart } from "../common/utility"
import { SWITCHES } from "./softswitches"
import { vidhd } from "./devices/vidhd"
import {
  getIigsBeamFrameCount, getIigsBeamPos, getIigsCpuCyclesPerRefresh,
  getIigsVideoClock, VIDEO_CYCLES_PER_FRAME, VIDEO_CYCLES_PER_LINE,
} from "./motherboard"
import { gsROM, iigsRegisters, megaIIAux, megaIIMain, memGet24, memory } from "./memory"


// The Mega II video scanner counters, exposed to the CPU at $C02E/$C02F.
// Format per the Apple IIgs Hardware Reference and gssquared
// `VideoScannerII.hpp::get_vcounter()`, which counts scanlines as
//   vert < 192  -> $100 + vert      (visible)
//   vert < 256  -> $1C0 + vert-192  (VBL)
//   else        -> $0FA + vert-256  (the last six rows)
// The wrap is the part that is easy to get wrong: the counter is 9 bits, so
// $1FF + 1 is $000, and gssquared then forces it to $0FA - the final six rows
// are $0FA-$0FF, *not* $1FA-$1FF. So $C02E (`vcounter >> 1`) is $80-$DF visible,
// $E0-$FF for the first 64 VBL rows and $7D-$7F for the last six, and $C02F
// carries bit 0 of the counter in bit 7 plus the 7-bit horizontal counter.
// Software polls these inside a tight `LDA $C02E / CMP #$E8 / BNE` to catch a
// spot in VBL for flicker-free drawing (Tass Times cursor refresh froze forever
// because this register read a static 0), so it must track the frame clock.
// Reading $C02E *and* $C02F as one 16-bit access and reassembling the 9-bit
// counter is the same wait in the other direction, and real GS/OS code does it:
// Stars & Planets spins on the reconstructed counter `== $00FA`, which only the
// $0FA-$0FF wrap produces, so with the wrap modelled as $1FA-$1FF its title
// screen paints and then the program never starts - the screen freezes on the
// keystroke (gs_stars.test.ts).
// The frame layout mirrors motherboard.ts: the first vblCycles of every frame
// are the VBL rows (that is what $C019/VBLIRQ are keyed to), then 192 visible
// rows.
function noteVcountRead(v: number): void {
  shrDbg.vcountReads++
  if (shrDbg.trace && shrDbg.vcountVals.size < 512) shrDbg.vcountVals.add(v)
}

export const readIigsVideoCounter = (wantHorz: boolean): number => {
  // One scan index for both counters, exactly like gssquared's VideoScannerII:
  // 65 video cycles per line, 262 lines per refresh, so $C02E and $C02F are two
  // views of the same beam position and can never drift out of phase. The old
  // model rederived them from the CPU-cycle frame with the vertical rows on the
  // VBL length (178.0 video cycles) and the horizontal counter on the visible
  // length (178.5): at a VBL row start the hcounter sat nearly a whole line
  // behind, and beam-racing code (XMAS Demo waits for `$C02E == $F0`, then
  // branches on $C02F) never saw its window.
  const scan = Math.max(0, Math.min(VIDEO_CYCLES_PER_FRAME - 1, Math.floor(getIigsBeamPos())))
  const line = Math.floor(scan / VIDEO_CYCLES_PER_LINE)
  const hstep = scan - line * VIDEO_CYCLES_PER_LINE // 0..64
  // Our refresh opens with the 70 VBL rows (see motherboard.ts): rows 192-261,
  // i.e. $1C0-$1FF for the first 64 and the $0FA wrap for the last six, then the
  // 192 visible rows ($100-$1BF). gssquared `get_vcounter()` counts the same way.
  let vert: number
  if (line < 70) {
    vert = line < 64 ? 0x1c0 + line : 0xfa + (line - 64)
  } else {
    vert = 0x100 + (line - 70)
  }
  if (wantHorz) {
    // Horizontal counter: 65 values per row, $00 then $40-$7F (hbl first), and
    // bit 7 carries bit 0 of the vertical counter.
    const horz = hstep === 0 ? 0 : 0x40 + hstep - 1
    const v = (((vert & 1) << 7) | horz) & 0xff
    noteVcountRead(v)
    return v
  }
  const v = (vert >> 1) & 0xff
  noteVcountRead(v)
  return v
}


// The IIgs border is part of the raster, not a decoration: $C034's low nibble is
// the border colour, and software paints it by writing that register at dot-timed
// positions while the beam is inside the border rows. One refresh of writes is
// therefore the whole picture, and nothing else in the machine can paint it. The
// XMAS Demo draws its scrolling message under the X-MAS logo exactly this way
// (bank-0 routine $43BC: wait for `$C02E == $DF`, drop SHR, then ~300 STX/STZ $34
// at three-cycle spacing across the bottom border rows), so an emulator that only
// stores $C034 loses the message: apple2ts did, and the menu marquee never showed.
//
// The whole refresh is kept, not just the rows that carry the top and bottom
// bands: the visible picture rows have their own border colour in the left and
// right margins (the 48/56 pixels beside the 640-pixel SHR window), and the demo's
// first screen paints those too - a grey picture inside a black frame means the
// side borders were never sampled. gssquared's border texture is one sample per
// video cycle, and our refresh runs the 70 border/VBL rows first (gssquared's
// 192-261: bottom border 1-21, blanking, then top border 51-69) followed by the
// 192 visible picture rows 70-261, so the raster rows line up one to one.
const BORDER_ROWS = 262
// 65 video cycles per line, spelled out instead of read from motherboard: the two
// modules import each other, so that constant is still undefined while this module
// initializes and the buffer below would come out empty.
const BORDER_CYCLES_PER_ROW = 65
const BORDER_RASTER_SIZE = BORDER_ROWS * BORDER_CYCLES_PER_ROW
const borderRaster = new Uint8Array(BORDER_RASTER_SIZE) // refresh being scanned
const borderDisplay = new Uint8Array(BORDER_RASTER_SIZE) // last complete refresh
let borderLastCycle = 0
let borderLastColor = 0

const paintBorderSpan = (from: number, to: number, color: number) => {
  if (to <= from) return
  borderRaster.fill(color, Math.max(0, from), Math.min(BORDER_RASTER_SIZE, to))
}

// Seal one refresh of border writes and hand it to the renderer. The colour still
// on the wire runs to the end of the refresh; finish it there, publish the
// completed raster, then start the new refresh already carrying that colour (the
// register did not reset).
const sealBorderRaster = () => {
  paintBorderSpan(borderLastCycle, BORDER_RASTER_SIZE, borderLastColor)
  borderDisplay.set(borderRaster)
  borderRaster.fill(borderLastColor)
  borderLastCycle = 0
}

// Every $C034 write on a IIgs: the colour goes on the wire at the beam position of
// the write and stays there until the next one, so paint span (previous write, this
// write) with the previous colour before recording the new one. The beam position
// is passed in rather than read here so the capture can be exercised directly.
//
// Publishing is NOT done here. A refresh is one picture, and the only point where
// every write of that picture is in the buffer is the video refresh boundary (see
// beginShrFrame), exactly like the SHR seal. Sealing at "the first write of the
// next refresh", which this used to do by assuming that write lands behind the
// previous one, publishes whatever happens to be painted so far: the X-MAS Demo's
// split-demo card paints its bottom-border bars from a routine whose first write
// moves with the animation, so some refreshes had no behind-the-last-write and
// republished the previous picture, and the five red bars stuttered between
// consecutive frames (visible at every CPU speed, including $C036 slow mode).
// A write that goes backwards inside a refresh now just repaints from the lower
// scan so the later write wins; the frame is sealed once, at the boundary.
export const noteBorderColorWrite = (nibble: number, beamCycle: number) => {
  const scan = Math.max(0, Math.min(VIDEO_CYCLES_PER_FRAME - 1, Math.floor(beamCycle)))
  if (scan < borderLastCycle) borderLastCycle = scan
  paintBorderSpan(borderLastCycle, scan, borderLastColor)
  borderLastColor = nibble
  borderLastCycle = scan
}

export const getBorderDisplay = (): Uint8Array => borderDisplay
export const resetBorderRaster = () => {
  borderRaster.fill(0)
  borderDisplay.fill(0)
  borderLastCycle = 0
  borderLastColor = 0
}

// $C029 NEWVIDEO bit 7 turns on the Super Hi-Res display, and doing so
// linearizes the Mega II aux window $2000-$9FFF. The physical Mega II aux
// interleave is $2000/$6000 halves, so a linear CPU address has to be folded:
//
//   x   = linear - $2000
//   phys = $2000 + ((x & 1) << 14) | (x >> 1)
//
// Without this, getShr() reads the two halves in the wrong order and the screen
// comes out as a repeating garbage tile over correct 80-column text - which is
// exactly what Music Construction Set's main screen did. See
// gssquared/src/mmus/iigs_aux_linear.hpp and mmu_iigs.hpp is_aux_linear(),
// where enabling SHR linearizes aux just as the explicit $C029 bit 6 does.
export const iigsAuxLinearToPhys = (linear: number): number => {
  if (linear < 0x2000 || linear > 0x9fff) return linear
  const x = linear - 0x2000
  return 0x2000 + (((x & 1) << 14) | (x >> 1))
}

// True when the aux $2000-$9FFF window is linearized: either $C029 bit 6 was
// set explicitly, or SHR is on (bit 7). gssquared: is_aux_linear() returns
// g_aux_linear || g_shr_enabled, with the comment that GS/OS draws its boot
// screen with $41 (linear, display off) and then switches to $81, expecting the
// mapping to persist.
export const isIigsAuxLinear = (): boolean => (iigsRegisters[0x29] & 0xc0) !== 0

// $C035 bit 6 (SHADOW_INH_IOLC) turns off I/O and language-card shadowing for
// banks $00/$01: while it is set those banks see plain fast RAM across
// $C000-$CFFF instead of the Mega II soft switches. gssquared:
// is_iolc_shadowed() == !(reg_shadow & SHADOW_INH_IOLC), bank_shadow_read/write.
export const isIigsIolcShadowed = (): boolean => (iigsRegisters[0x35] & 0x40) === 0

// Copy the SHR window out of the Mega II aux array, undoing the interleave when
// the window is linearized. vidhd.extractShrBuffer() expects the linear layout.
export const extractShrFromAux = (aux: Uint8Array): Uint8Array => {
  if (!isIigsAuxLinear()) {
    return vidhd.extractShrBuffer(aux, 0)
  }
  // linear[] is indexed by the linear CPU address, so it has to reach $9FFF:
  // 0xA000 bytes, of which $2000-$9FFF is the SHR window handed on below.
  const linear = new Uint8Array(0xa000)
  for (let a = 0x2000; a <= 0x9fff; a++) {
    linear[a] = aux[iigsAuxLinearToPhys(a)]
  }
  // auxMemoryStart is the offset of the aux block, and extractShrBuffer adds
  // $2000 to it itself. `linear` already *is* the linearized $2000-$9FFF window,
  // so it must be passed as 0. Passing 0x2000 here reads linear[0x4000..0xC000],
  // which clamps to 16384 bytes, and processSuperHiRes then rejects the buffer
  // with "shrData.length < 0x8000" and never draws anything - a black screen.
  return vidhd.extractShrBuffer(linear, 0)
}

// Super Hi-Res display on ($C029 bit 7). Same bit the renderer gates on via
// SWITCHES.NEWVIDEO, exposed here so the ADB cursor sync can choose between
// closed-loop (SHR, pixel coordinates) and dead-reckoned relative deltas.
export const isIigsShrActive = (): boolean => SWITCHES.NEWVIDEO.isSet

// SCB (scan line control byte) for an SHR line. Bit 6 is the scanline
// interrupt enable: the VGC raises the scanline IRQ while it scans a line
// whose SCB has that bit set (gssquared VideoScannerIIgs.cpp
// `current_scb & 0x40`). GS/OS's Event Manager uses it to time its cursor
// draw/erase to the cursor's own scanline.
export const iigsShrScb = (line: number): number => memGet24(0xE19D00 + line)

// Super Hi-Res in 320-pixel mode: the line-0 scan control byte has bit 7 clear.
// The IIgs mouse reports its position in screen pixels, so a 320-mode program
// addresses half the horizontal counts a 640-mode one does. gssquared does the
// same `ax >>= 1` in keygloo_mouse_sync.hpp host_to_a2().
export const isIigsShr320 = (): boolean => {
  if (!SWITCHES.NEWVIDEO.isSet) return false
  const physical = isIigsAuxLinear() ? iigsAuxLinearToPhys(0x9d00) : 0x9d00
  return (megaIIAux[physical] & 0x80) === 0
}

// ---- The displayed SHR picture, captured as the beam advances -------------------
//
// getShr() is the window as of *one instant*, and a whole refresh's snapshot taken
// at the frame boundary lands wherever the beam happens to be. Raster-scheduled
// games erase and redraw band by band behind the beam (TimePilot GS's
// gameProcessThings erases everything above zScanLine, then redraws it), so an
// end-of-refresh snapshot can catch the guest mid-pass with a layer erased and not
// yet drawn - cloud bands that vanish on a quarter of the frames, i.e. flicker no
// real IIgs shows. gssquared's scanner never does that: it fetches each scanline's
// 160 bytes as it reaches them, the line's SCB at `hc == 6` and its palette right
// after (VideoScannerIIgs.cpp: linear $2000 + vc*160, `hc >= 7 && hc <= 14`).
// Reproduce that here: patch the display one line at a time as our beam crosses it.
// Same 32 KB of traffic per frame as the snapshot it replaces, just in 200 pieces.
const SHR_LINES = 200
const SHR_LINE_BYTES = 160

// The row index is the SHR row now, not the 192-line beam grid: the run loop hands
// us rows 0-191 for the visible lines and rows 192-199 for the tail lines the VGC
// scans while $C02E reads $E0-$E3 (motherboard.ts). So the scanline interrupt is
// keyed straight to the row whose SCB the VGC is fetching - Modulae puts its timer
// interrupt on row 199's SCB and waits for it at $FF6.
export const iigsShrScanlineAtBeam = (row: number): boolean => {
  if (row < 0 || row >= SHR_LINES) return false
  return (iigsShrScb(row) & 0x40) !== 0
}

const shrBeamFrame = new Uint8Array(0x8000)
// Bytes in shrBeamFrame that a late non-zero store painted. A later late zero
// may only erase one of those; a zero landing on a byte the beam captured as
// background is an erase behind the beam and must leave the captured picture
// alone. Otherwise a raster animation that erases its top band behind the beam
// loses that band in our displayed frame - Kernkompetenz's cube loses its apex.
const shrLatePainted = new Uint8Array(0x8000)
// The last *finished* refresh. A timer callback can begin inside one refresh
// and end inside the next, so the working frame above can hold the end of one
// refresh with the start of another. Sealing the working frame at the boundary
// and posting that completed picture keeps the torn capture out of the UI.
// Nothing is dropped: every boundary seals the frame just finished.
const shrCompleteFrame = new Uint8Array(0x8000)
let shrBeamValid = false
let shrCompleteValid = false
// Rows already captured for this frame. A store reaching one of these rows
// happens behind the beam: the capture will never see it again this frame.
const shrCapturedRows = new Uint8Array(SHR_LINES)
// Which rows of the refresh are drawn by the VGC's SHR scanner (1) and which by
// the Mega II's IIe scanner (0). A IIgs raster program can drop $C029 bit 7 for
// part of the field - the XMAS Demo hides SHR for the bottom scanlines so its
// classic text marquee shows through - so the displayed picture is a mix and the
// UI needs the map to know which half of a row it is looking at.
const shrFrameRowShr = new Uint8Array(SHR_LINES)
const shrCompleteRowShr = new Uint8Array(SHR_LINES)
// Did the refresh just ending / in progress draw any SHR row at all? This is
// latched at the refresh boundary rather than sampled at post time: the beam
// races $C029 inside VBL, so reading the switch when the state is handed to the
// UI says "SHR off" half the time and makes the window resize every frame.
let shrFrameHadShr = false
let shrCompleteHadShr = false
// Did any visible line of this refresh get looked at, SHR or not? Needed so a
// refresh that is entirely IIe (the demo's setup pass, where $C029 bit 7 stays
// clear for the whole field) can flip the display back to the Mega II picture
// instead of leaving the last SHR frame on screen.
let shrFrameHadAny = false

// The 3200-colour "SBC" mode DreamGrafix paints in rewrites the palette slot a
// line's SCB selects while the beam is inside the field (gssquared's
// cycle-accurate scanner fetches the palette per line right after the SCB for
// this reason). Sampling the palette table once per frame - what the renderer
// used to do - shows each line through whichever 16 colours happened to be in
// VRAM at that instant, which is the striping DreamGrafix's 3200 pictures had.
// Keep the palette that belongs to each line's SCB slot as the beam crosses that
// line instead.
const SHR_LINE_PAL_BYTES = 32
const shrBeamLinePal = new Uint8Array(SHR_LINES * SHR_LINE_PAL_BYTES)
const shrCompleteLinePal = new Uint8Array(SHR_LINES * SHR_LINE_PAL_BYTES)
// Complete palette stores folded since the last seal: a refresh that folds fewer
// than SHR_LINES of them never finished the 200-line sweep (see beginShrFrame).
let shrFramePalChunks = 0
// What the last seal actually did, for the ?romtrace=1 recording: how many
// (line, slot) entries the sweep completed inside that refresh, and which source
// the sealed per-line palettes came from. The gate below is the difference
// between a correct and a striped 3200-colour frame, so a live recording has to
// say which side of it the editor is on at each clock instead of leaving it to
// inference from counts.
let shrSealPalChunks = 0
let shrSealPalSource = "none"
// Last few seals, so a recording can tell a stable gate from one that flips
// between "latch" and "cache" frame to frame (a striping picture that only shows
// on some refreshes looks static in a screenshot and cannot be told from a
// permanently wrong palette without this history).
const shrSealLog: { f: number; c: number; s: string; p: string; x: string }[] = []
// FNV-1a over a sealed frame buffer, for the per-seal fingerprints in the log.
const sealedFrameHash = (buf: Uint8Array): string => {
  let h = 0x811c9dc5
  for (let i = 0; i < buf.length; i++) {
    h ^= buf[i]
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, "0")
}

// Called from doReset(): the next SHR frame must start from a full window rather
// than from whatever the previous machine or session left behind.
export const resetShrBeamFrame = () => {
  shrBeamValid = false
  shrCompleteValid = false
  shrCapturedRows.fill(0)
  shrLatePainted.fill(0)
  shrBeamLinePal.fill(0)
  shrCompleteLinePal.fill(0)
  shrRowSlotPal.fill(0)
  shrRowSlotPalMask.fill(0)
  shrRowSlotFresh.fill(0)
  shrBandsReady = false
  shrBandCount = 0
  shrRowBand.fill(-1)
  shrBandSlotRow.fill(-1)
  shrFramePalChunks = 0
  shrFrameRowShr.fill(0)
  shrCompleteRowShr.fill(0)
  shrFrameHadShr = false
  shrCompleteHadShr = false
  resetBorderRaster()
}

// Called at the video refresh boundary, before VBL: the rows captured for the
// new frame start empty there. Resetting at beam line 0 instead is too late -
// the guest writes during VBL after the refresh boundary but before the beam
// reaches line 0, and those stores would still see the old frame's rows marked
// captured and be folded as late draws. That falsely folded TimePilot's mask
// pass over the plane and erased it from the picture.
export const beginShrFrame = () => {
  // The border refresh that just ended is sealed here for the same reason the SHR
  // frame is: the boundary is the only point where the whole picture is in the
  // buffer. See noteBorderColorWrite.
  sealBorderRaster()
  // Seal the refresh that just ended before clearing its row flags. The run
  // loop can start inside one refresh and stop inside the next, so the working
  // buffer can hold the tail of one picture and the head of another; posting the
  // sealed frame is what keeps that torn half-picture off the screen.
  //
  // The seal is gated on "the refresh drew SHR rows", not on shrBeamValid: a
  // raster program that drops SHR for the tail of the field (XMAS Demo's classic
  // text marquee under the logo) leaves the last line captured as IIe, so
  // shrBeamValid is false at every boundary and the seal never runs - the UI
  // then keeps re-showing one frozen refresh and every moving part of the demo
  // (scrolling marquee, snow, stars, the mouse-selected band) stands still.
  if (shrFrameHadShr) {
    // Record which palette source this seal used before the counters are cleared
    // for the next refresh (exposed through getShrDbg for ?romtrace=1 captures).
    shrSealPalChunks = shrFramePalChunks
    shrSealPalSource = "latch"
    shrCompleteFrame.set(shrBeamFrame)
    shrCompleteRowShr.set(shrFrameRowShr)
    shrCompleteLinePal.set(shrBeamLinePal)
    // A row whose slot the guest had already completely rewritten for this band
    // takes its colours from the store capture instead of the beam-time latch.
    // That is the tearing case: DreamGrafix reloads the shared 16-slot table band
    // by band while the beam runs, and above 2.8 MHz its reload can beat the beam
    // to a row - or, at 14.3 MHz and warp, place two bands' tables per window so
    // band k+1 overwrites band k before the beam reaches it. The latch then shows
    // the neighbouring band's colours (the stripes) while the store capture holds
    // exactly the table the guest wrote for that row's own slot.
    //
    // Only rows that differ are replaced, so a frame where the latch already has
    // the right colours is untouched, and rows the guest never wrote keep the
    // latch. 640-mode rows keep the latch too: there the low SCB nibble is a pixel
    // index, not a palette slot, so the (row, slot) cache does not describe them.
    // Rows outside a 16-line band (DreamGrafix's palette strip rows at the top and
    // bottom of the editor's screen share slots with picture rows) are skipped as
    // well, so the cache can never paint chrome with a picture band's colours.
    //
    // The 2.8 MHz path is left byte-identical on purpose: at the reference clock
    // the sweep is raster-locked, the latch already holds the correct per-line
    // palette (measured over every picture row), and this cache must not be able
    // to change what that path displays.
    if (shrFramePalChunks > 0 && shrBandCount > 0 &&
        getIigsCpuCyclesPerRefresh() > 46727) {
      let folded = 0
      for (let y = 0; y < SHR_LINES; y++) {
        if (shrRowBand[y] < 0 || !shrCompleteRowShr[y]) continue
        const scbByte = shrCompleteFrame[0x7d00 + y]
        if ((scbByte & 0x80) !== 0) continue
        const slot = scbByte & 0x0f
        const key = y * 16 + slot
        if (shrRowSlotFresh[key] !== 0xffffffff) continue
        const base = key * SHR_LINE_PAL_BYTES
        const latchBase = y * SHR_LINE_PAL_BYTES
        let same = true
        for (let i = 0; i < SHR_LINE_PAL_BYTES; i++) {
          if (shrRowSlotPal[base + i] !== shrCompleteLinePal[latchBase + i]) {
            same = false
            break
          }
        }
        if (same) continue
        shrCompleteLinePal.set(
          shrRowSlotPal.subarray(base, base + SHR_LINE_PAL_BYTES), latchBase)
        folded++
      }
      if (folded > 0) shrSealPalSource = "cache"
    }

    if (shrDbg.trace) {
      // One entry per sealed refresh (the last twelve are kept): the palette and
      // pixel fingerprints of what actually went to the screen, so a picture that
      // flickers between two states, or a gate decision that flips frame to frame,
      // shows up as alternating hashes instead of being averaged away by the 1 Hz
      // poll. Both hashes are of the sealed buffers, after any cache fold.
      shrSealLog.push({
        f: getIigsBeamFrameCount(),
        c: shrSealPalChunks,
        s: shrSealPalSource,
        p: sealedFrameHash(shrCompleteLinePal),
        x: sealedFrameHash(shrCompleteFrame),
      })
      if (shrSealLog.length > 12) shrSealLog.shift()
    }

    shrCompleteHadShr = true
    shrCompleteValid = true
    shrBeamFrame.set(shrCompleteFrame)
    shrBeamLinePal.set(shrCompleteLinePal)
  } else if (shrFrameHadAny) {
    // A refresh that showed no SHR at all: the display is the IIe picture.
    shrCompleteHadShr = false
  }
  shrBandsReady = false
  shrBandCount = 0
  shrRowBand.fill(-1)
  shrBandSlotRow.fill(-1)
  shrFramePalChunks = 0
  shrRowSlotFresh.fill(0)
  shrFrameHadShr = false
  shrFrameHadAny = false
  shrCapturedRows.fill(0)
  shrFrameRowShr.fill(0)
}

// Fold one linear run of the window into the frame. A run always starts on an
// even offset, so under linearization it splits into two contiguous halves $4000
// apart that interleave byte by byte - the same fold iigsAuxLinearToPhys() does
// per address, without the call.
const captureShrBytes = (aux: Uint8Array, off: number, len: number, linear: boolean,
  dest: Uint8Array, destOff: number) => {
  if (!linear) {
    dest.set(aux.subarray(0x2000 + off, 0x2000 + off + len), destOff)
    return
  }
  let a = 0x2000 + (off >> 1)
  let b = 0x6000 + (off >> 1)
  for (let i = 0; i < len; i += 2) {
    dest[destOff + i] = aux[a++]
    dest[destOff + i + 1] = aux[b++]
  }
}

const captureShrRun = (aux: Uint8Array, off: number, len: number, linear: boolean) => {
  captureShrBytes(aux, off, len, linear, shrBeamFrame, off)
}

// The VGC latches a scanline in three passes (gssquared VideoScannerIIgs takes
// the SCB at hc 6, the 16 palette words as four-byte pairs across hc 7..14, and
// the pixels from hc 25 on). Sampling all three at one instant - the old single
// snapshot at hc 14 - reads the palette words at the *end* of their fetch window
// and the pixels a whole pass early. A 3200-colour program rewrites a band's
// table while the beam is inside the field, so the end-of-window sample catches
// a table that is still being written: the rows a band-table write lands in show
// colours from two different bands, which is exactly the banding DreamGrafix's
// 3200-colour splash showed at 14.3 MHz. Fetching on the VGC's own schedule
// makes every row show what the real scanner latched for it.
//
// row is the SHR row being scanned, not the 192-line beam grid. A guest that
// raster-syncs off $C02E writes row r while that counter reads r, so the memory
// the beam sees on our content line r is row r's state - stretching 200 rows over
// 192 lines (the old 200/192 mapping) put a row's SCB and palette on the next
// row instead, which is the faint band-edge line DreamGrafix's 3200 pictures kept.
// Rows 192-199 never see a content line: the VGC scans them after row 191 while
// $C02E reads $E0-$E3, inside our VBL window, and the run loop stages them there.
let shrLineRow = -1
let shrLineSlot = -1

const shrLineRowFor = (row: number): number => Math.max(0, Math.min(SHR_LINES - 1, row))

// Pass 1, hc 6: the scanline control byte. The row map and the SHR/IIe switch
// land with it, and the slot it selects decides which palette entries pass 2
// latches.
export const captureShrLineStart = (row: number): void => {
  const y = shrLineRowFor(row)
  shrLineRow = y
  shrLineSlot = -1
  if (!isIigsShrActive()) {
    // The VGC is in IIe mode for this line: the picture on it comes from the
    // Mega II scanner, not the SHR window. Only the row map changes - the SHR
    // frame keeps the content it captured while the switch was high, and
    // shrBeamValid stays set so the next SHR line resumes the capture instead of
    // re-snapshotting the whole window from live memory mid-frame.
    shrFrameHadAny = true
    shrFrameRowShr[y] = 0
    return
  }
  shrFrameHadAny = true
  shrFrameHadShr = true
  if (!shrBeamValid) {
    // First SHR line since power-on / $C029 going high: take the whole window
    // once so no row keeps the previous session's content.
    shrBeamFrame.set(getShr())
    shrBeamValid = true
  }
  const aux = megaIIAux
  const linear = isIigsAuxLinear()
  const scbByte = aux[linear ? iigsAuxLinearToPhys(0x9d00 + y) : 0x9d00 + y]
  shrBeamFrame[0x7d00 + y] = scbByte
  shrLineSlot = scbByte & 0x0f
  shrFrameRowShr[y] = 1
}

// Pass 2, hc 7..14: entry pair k is latched at hc 7 + k. Reading the slot's 32
// bytes in eight four-byte steps is what keeps a row's colours on whatever the
// table held at the instant the real VGC took them; the table has to be sampled
// per line because a 3200-colour program rewrites the slot a line's SCB selects
// while the beam is inside the field.
export const captureShrLinePalettePair = (row: number, pair: number): void => {
  if (shrLineSlot < 0 || shrLineRow !== shrLineRowFor(row) || !isIigsShrActive()) return
  const y = shrLineRow
  const off = pair * 4
  const palOff = 0x7e00 + shrLineSlot * SHR_LINE_PAL_BYTES + off
  captureShrBytes(megaIIAux, palOff, 4, isIigsAuxLinear(), shrBeamLinePal, y * SHR_LINE_PAL_BYTES + off)
}

// Pass 3, hc 25: the pixels. The beam is taking this row from memory, so the
// pixels before and after it are no longer late paint and a following late erase
// applies to them; stores that land after this point fold into the displayed
// frame through noteLateShrStore instead.
export const captureShrLinePixels = (row: number): void => {
  if (shrLineSlot < 0 || shrLineRow !== shrLineRowFor(row) || !isIigsShrActive()) return
  const y = shrLineRow
  const aux = megaIIAux
  const linear = isIigsAuxLinear()
  shrLatePainted.fill(0, y * SHR_LINE_BYTES, (y + 1) * SHR_LINE_BYTES)
  captureShrRun(aux, y * SHR_LINE_BYTES, SHR_LINE_BYTES, linear)
  shrCapturedRows[y] = 1
  // The raw window's palette table is a per-frame copy for readers that want the
  // whole 16-slot table (the per-line palettes above cover what a line's SCB
  // selects): refresh it once per frame where the beam is earliest, the same
  // place the old whole-window snapshot sampled it.
  if (y === 0) {
    captureShrRun(aux, 0x7e00, 0x200, linear)
  }
}

// Whole line at once, in the same order the VGC takes it. Kept for callers that
// do not model the beam themselves (tests and the one-shot helpers above).
export const captureShrBeamLine = (row: number): void => {
  captureShrLineStart(row)
  for (let pair = 0; pair < 8; pair++) captureShrLinePalettePair(row, pair)
  captureShrLinePixels(row)
}

// A nonzero store landing on a row that the beam has already captured for this
// frame is a late sprite draw: fold it into the displayed frame immediately.
// The next real refresh would show it, but painting every frame means the
// picture should be complete now, not torn between the capture and the memory.
//
// The destination is deliberately not tested for zero: a transparent sprite's
// pixels land on whatever background the beam already captured, and requiring
// an empty byte there is exactly what dropped Pitfall's player over the green
// foreground and the top of MsPacMan's maze.
//
// There is one exception. TimePilot GS's cloud layer uses palette entries 1 and
// 9, which it erases and redraws behind the beam. A late erase byte (zero) or
// opaque mask (0xFF) landing on a cloud byte would wipe the band the beam
// already captured and bring back the flicker the per-line capture removed.
// Coloured bytes still paint: the plane sprites are opaque pixels drawn over
// the already-captured clouds, and holding them back is exactly what made the
// aircraft flicker and lose body pixels. This exception is only meaningful in
// 320 mode, where a byte holds two palette nibbles; in 640 mode the nibbles are
// not palette indices.
//
// The exception is deliberately scoped to the game that needs it. MSpacMan's
// maze background also uses palette 1 - the same nibbles as the clouds - so a
// blanket rule would drop every sprite pixel drawn over the maze border and
// leave the top-row characters half painted. The active cloud-layer media is
// recorded when a disk mounts (drivestate.ts) rather than guessed from bytes.
let shrCloudLayerFilename = ""
export const setIigsCloudLayerFilename = (filename: string): void => {
  shrCloudLayerFilename = filename
}
const isIigsCloudLayerActive = (): boolean =>
  /time[\s\-_]*pilot/i.test(shrCloudLayerFilename)
const hasTimepilotCloudPixel = (byte: number): boolean => {
  const low = byte & 0x0f
  const high = byte >> 4
  return low === 1 || low === 9 || high === 1 || high === 9
}
// Per-line palettes as the guest defines them, not as the beam happens to find
// the table. A 3200-colour program keeps a different 16-colour set per line, and
// the table has only sixteen slots, so it reloads a slot with the colours of the
// band the beam is about to enter and then reloads it again for the next band
// sixteen lines later (DreamGrafix writes each line's palette into the slot that
// line's SCB selects). The beam-time latch shows whatever the table held at the
// instant it read the slot, so when the guest's reload falls behind the beam -
// the same program at a slower clock spends proportionally longer in its own
// per-frame work - whole bands latch the previous band's colours (or the reset
// table's default ramp), and the picture breaks into stripes that never settle.
//
// The colours the guest wrote are still in its store stream, and the pair
// (line, slot) names them unambiguously: the line is the first picture-band row
// at or after the beam whose SCB selects that slot and that has not already been
// given its colours in this refresh. Cache them per pair, keyed by the
// slot, and keep the cache across refreshes - a 200-line picture needs 6400 bytes
// while the table holds only 512, so a band's colours have to survive the eleven
// other bands' reloads for the picture to be stable at all. The sealed frame then
// takes each line's colours from the cache when the guest has written that line's
// slot completely (see beginShrFrame), and from the latch when it has not, so a
// program that only touches a few entries mid-frame is unaffected. Cleared on a
// video reset / $C029 off; a line whose SCB selects a different slot simply keeps
// using the latch until its new slot is written.
const shrRowSlotPal = new Uint8Array(SHR_LINES * 16 * SHR_LINE_PAL_BYTES)
const shrRowSlotPalMask = new Uint32Array(SHR_LINES * 16)
// Bytes of this refresh's writes, so a line still takes a new palette every frame
// (colour cycling) while a duplicate write inside one refresh is ignored.
const shrRowSlotFresh = new Uint32Array(SHR_LINES * 16)

// Which rows form the picture's sixteen-line colour bands. An SBC 3200-colour
// picture lays its scan-line control bytes out so that a 16-row stretch covers
// all sixteen palette slots exactly once: that stretch is a band, and the row a
// band uses for a slot is unique. Reading the staircases back from the SCB makes
// the geometry work for ascending and descending staircases alike, and it keeps
// DreamGrafix's palette-strip rows (which share slot 14/15 with picture rows but
// do not form a band) out of the cache. A band can be truncated by the bottom
// chrome rows (DreamGrafix's picture stops six rows into its last band); its
// remaining rows still give their slots a row. -1 means "not a band row": those
// rows keep the beam latch. Bit 7 of the SCB marks a 640-mode line, where the low
// nibble is a pixel index instead of a palette slot, so those rows never join a
// band.
const shrRowBand = new Int8Array(SHR_LINES)
const shrBandSlotRow = new Int16Array(16 * 13)
let shrBandCount = 0
let shrBandsReady = false

const buildShrBands = (): void => {
  shrBandsReady = true
  shrRowBand.fill(-1)
  shrBandSlotRow.fill(-1)
  shrBandCount = 0
  const aux = megaIIAux
  const linear = isIigsAuxLinear()
  const slots = new Int8Array(SHR_LINES)
  for (let y = 0; y < SHR_LINES; y++) {
    const scbByte = aux[linear ? iigsAuxLinearToPhys(0x9d00 + y) : 0x9d00 + y]
    slots[y] = (scbByte & 0x80) !== 0 ? -1 : scbByte & 0x0f
  }
  let start = -1
  for (let y = 0; y + 16 <= SHR_LINES && start < 0; y++) {
    let seen = 0
    for (let i = 0; i < 16; i++) {
      const s = slots[y + i]
      if (s < 0) { seen = 0; break }
      seen |= 1 << s
    }
    if (seen === 0xffff) start = y
  }
  if (start < 0) return
  // The first window that covers all sixteen slots is the band boundary, not the
  // first row of the staircase. On a DreamGrafix editor screen rows 1-13 all
  // select slot 15 (top chrome) and the picture's staircase starts at row 14, so
  // the first qualifying window is 13-28: row 13 is that band's slot-15 row and
  // rows 14-28 take slots 14..0. That is the alignment the guest itself uses (the
  // block that fills rows 13-28 starts the row before row 13), and it is what the
  // 2.8 MHz beam latch shows: every slot-15 row carries the table of the block
  // that starts one row earlier, i.e. the next band's slot-15 table. Taking the
  // window one row later instead makes each band's last row use its own band's
  // slot-15 table, which is the one-colour line at every sixteen-line boundary
  // seen above 2.8 MHz.
  //
  // A band is then a run of sixteen rows whose slots walk one step per line in the
  // same direction (DreamGrafix steps slot-1 per row, wrapping 0 -> 15), so the
  // band's last step also names the truncated last band: the editor's bottom
  // chrome rows break the walk after the picture's last seven rows, and those
  // rows still name every slot they use, which is enough to keep the picture's
  // bottom lines out of the neighbouring band's colours.
  if (start + 1 >= SHR_LINES) return
  const step = (slots[start + 1] - slots[start]) & 15
  if (step === 0) return
  let y = start
  for (let b = 0; b < 13 && y < SHR_LINES; b++) {
    let rows = 0
    for (let i = 0; i < 16 && y < SHR_LINES; i++, y++) {
      const s = slots[y]
      if (s < 0) break
      if (i > 0 && ((s - slots[y - 1]) & 15) !== step) break
      const at = b * 16 + s
      if (shrBandSlotRow[at] >= 0) break
      shrRowBand[y] = b
      shrBandSlotRow[at] = y
      rows++
    }
    if (rows === 0) break
    shrBandCount = b + 1
    if (rows < 16) break
  }
}

// The content row the beam is scanning right now; before the field it clamps to
// the first row, so a VBL palette write is measured against the top of the frame.
const shrPaletteBeamRow = (): number => Math.max(0, Math.min(SHR_LINES - 1,
  Math.floor(getIigsBeamPos() / VIDEO_CYCLES_PER_LINE) - 70))

export const noteShrPaletteWrite = (screenOff: number, data: number): void => {
  if (!isIigsShrActive()) return
  const rel = screenOff - 0x7e00
  if (rel < 0) return
  const slot = rel >> 5
  if (slot > 15) return
  const bit = rel & 0x1f
  if (!shrBandsReady) buildShrBands()
  if (shrBandCount === 0) return
  // Which line this write is for: the first picture-band row at or after the beam
  // that selects this slot and has not been completed yet this refresh. A band's
  // sixteen slots are reloaded once, band by band, so the next not-yet-written row
  // ahead of the beam is the row the guest is preparing - whether the guest is
  // raster-locked to the beam (2.8/7.1) or writing two bands per poll window
  // (14.3) or four (warp). A write with no such row is behind the beam or a
  // duplicate of a band already written, and is dropped so the latch keeps what
  // the real scanner saw.
  const beamRow = shrPaletteBeamRow()
  let target = -1
  for (let b = 0; b < shrBandCount; b++) {
    const y = shrBandSlotRow[b * 16 + slot]
    if (y < beamRow) continue
    if (shrRowSlotFresh[y * 16 + slot] === 0xffffffff) continue
    target = y
    break
  }
  if (target < 0) return
  // The first complete write per (line, slot) wins inside one refresh, so a
  // second pass over the same line does not blend the next refresh's palette into
  // this one. The cache itself survives refreshes (only a video reset clears it),
  // so a line keeps the colours the guest last wrote for the slot its SCB selects,
  // while colour cycling that rewrites the slot every frame still updates it.
  const key = target * 16 + slot
  const base = key * SHR_LINE_PAL_BYTES
  shrRowSlotPal[base + bit] = data
  shrRowSlotPalMask[key] |= 1 << bit
  shrRowSlotFresh[key] |= 1 << bit
  if (shrRowSlotFresh[key] === 0xffffffff) shrFramePalChunks++
}
export const noteLateShrStore = (cpuOffset: number, data: number): void => {
  const screenOff = cpuOffset - 0x2000
  if (screenOff < 0 || screenOff >= 0x8000) return
  if (!isIigsShrActive()) return
  // Every store that reaches the displayed window funnels through here (the four
  // memSet24 paths above), so the raster census belongs here and not in
  // noteShrWrite: that one only sees the bank-$E1/$01/$00-aux sites, and a
  // 3200-colour program's in-field palette reload - the thing the census is for -
  // was missing from the count while the same stores were already feeding the
  // per-(row, slot) cache below.
  if (shrDbg.trace) {
    // The beam position at store time, not at the next instruction boundary: one
    // call is at most a few CPU cycles of staleness, far below one video line.
    noteShrLineCensus(cpuOffset,
      Math.max(0, Math.min(261, Math.floor(getIigsBeamPos() / VIDEO_CYCLES_PER_LINE))))
  }
  // The SCB table and the palette table are latched along with the picture
  // (SCB per line, palette at the start of the frame), so a late write there is
  // not a late pixel draw and has no captured-row flag to consult. Leaving these
  // bytes unfolded kept the displayed frame on a stale palette or fill bit: a
  // guest that updates its palette or SCB dynamically under load could make a
  // captured sprite invisible even though the pixel bytes were folded. Fold the
  // whole table; only pixel bytes take part in the TimePilot cloud exception.
  if (screenOff >= 0x7d00) {
    shrBeamFrame[screenOff] = data
    if (screenOff >= 0x7e00) noteShrPaletteWrite(screenOff, data)
    return
  }
  const row = (screenOff / SHR_LINE_BYTES) | 0
  if (shrCapturedRows[row]) {
    const captured = shrBeamFrame[screenOff]
    // A late zero is the sprite's erase. It has to reach the displayed frame
    // too, or the previous frame's character trails behind the new one. Only
    // the cloud-layer game keeps zero erasures out, and only on cloud bytes:
    // its cloud layer erases behind the beam, and a zero there would wipe the
    // band the beam already captured. Plane erasures land on the old plane
    // pixels, never on cloud bytes, so they still clear as usual.
    //
    // Opaque mask bytes (0xFF) are different. TimePilot GS redraws the next
    // frame's clouds and aircraft during VBL (before the beam reaches their
    // rows), and then its mask pass runs late in the field behind the beam,
    // writing 0xFF over the old cloud/sprite pixels for the next refresh. A
    // real VGC has already latched the current line at scan time, so this
    // behind-beam mask cannot retroactively erase what the current frame shows:
    // the old pixels stay until the next refresh, which scans the erased bytes.
    // Folding the late 0xFF into shrBeamFrame wiped the captured clouds AND the
    // enemy planes for a frame, which is the flicker; keeping the late mask out
    // of the displayed frame keeps both stable. This stays scoped to the
    // cloud-layer game: elsewhere opaque bytes are ordinary sprite pixels or
    // erasers and still fold, and zero erases keep their cloud-byte exception.
    if (isIigsCloudLayerActive() &&
        !(shrBeamFrame[0x7d00 + row] & 0x80) &&
        (data === 0xff || (data === 0 && hasTimepilotCloudPixel(captured)))) {
      return
    }
    // A zero clears only a byte that a late nonzero painted; a zero landing on
    // a background byte the beam already captured stays behind the beam.
    if (data === 0) {
      if (shrLatePainted[screenOff]) {
        shrLatePainted[screenOff] = 0
        shrBeamFrame[screenOff] = 0
      }
      return
    }
    shrLatePainted[screenOff] = 1
    shrBeamFrame[screenOff] = data
  }
}

// Does the picture on screen come from the VGC's SHR scanner at all? Latched per
// refresh so it does not follow the mid-VBL $C029 race: querying the switch when
// the state is handed to the UI made the window flip between the 640x400 SHR
// geometry and the 560x384 IIe one every frame.
export const isIigsShrFrameActive = (): boolean => shrFrameHadShr || shrCompleteHadShr

// Per-row picture source of the sealed refresh (see shrCompleteRowShr). The UI
// draws the 0 rows from the IIe text page so a mixed field composites the way
// the real VGC does - the XMAS Demo hides SHR under its scrolling marquee.
export const getShrRowMode = (): Uint8Array => shrCompleteRowShr.slice()

// Per-line palettes of the sealed refresh, 32 bytes per SHR line: the 16 0x0RGB
// words that the line's SCB palette slot held while the beam scanned it. Programs
// in the 3200-colour "SBC" mode (DreamGrafix) rewrite that slot per line, so the
// UI has to colour each line from its own copy instead of one table per frame.
//
// Empty when the sealed refresh was not an SHR one: a classic machine driving a
// VidHD card shows SHR artwork but no VGC scanline was ever latched there, so the
// array is all zeros and colouring the picture from it turned the //e screen black.
// Only rows the VGC actually scanned have a per-line colour (see getShrRowMode).
export const getShrLinePalettes = (): Uint8Array =>
  shrCompleteHadShr ? shrCompleteLinePal.slice() : new Uint8Array()

// What the screen shows. Falls back to the raw window while SHR is off, so the
// legacy Mega II display and classic machines are untouched - and so a frame
// captured by a previous IIgs session cannot outlive the machine switch.
export const getShrDisplayed = (): Uint8Array =>
  shrBeamValid && isIigsShrActive() ? shrBeamFrame.slice() : getShr()

// What the run loop posts to the UI. Unlike the working capture above, this is
// only replaced when a refresh ends, so it never mixes the tail of one refresh
// with the head of the next. The working frame is still what tests and probes
// inspect while a refresh is in progress; getShrDisplayed() keeps that meaning.
export const getShrCompletedDisplay = (): Uint8Array =>
  shrCompleteValid && isIigsShrFrameActive() ? shrCompleteFrame.slice() : getShrDisplayed()

// ---- Debug-only SHR write census -------------------------------------------------
//
// A game that leaves stale sprites on screen is in one of two states, and they look
// identical from the canvas: either the emulator is displaying a buffer the game is
// not redrawing, or the game *is* redrawing the buffer we show and its own erase
// never runs. The only way to tell them apart is where the writes actually land, so
// count them. Four integers and a bounded log; polled through the existing
// ?romtrace=1 request/response path rather than pushed (AGENTS.md §26b).
export const shrDbg = {
  e1: 0,   // direct bank $E1 writes into the displayed $2000-$9FFF window
  e0: 0,   // direct bank $E0 (Mega II main) writes into that window
  b01: 0,  // bank $01 fast-RAM writes that shadowed into the SHR window
  b00: 0,  // bank $00 writes whose effective bank was main (Mega II main)
  b00aux: 0, // bank $00 writes whose effective bank was aux (Mega II aux)
  voc: [] as number[],   // $C0B0-$C0BF writes as addr,value pairs (VOC interlace)
  newvideo: [] as number[], // every $C029 write, oldest first
  // A sprite that never gets erased is often a sprite whose erase is scheduled
  // against the raster and never reaches its slot. $C02E/$C02F are the only way
  // software can see the beam, so the read count says whether a program is
  // raster-syncing at all and the value set says whether it ever gets the
  // scanline it is waiting for.
  vcountReads: 0,
  vcountVals: new Set<number>(),
  // Which instruction is storing into the displayed window, and over what
  // address range. A stale sprite is either "the erase never runs" or "the
  // erase runs somewhere else", and only the caller plus its destination span
  // separates those two. Off unless setShrDbgTrace(true) is asked for, because
  // the map lookup costs more than the four integer counters above.
  trace: false,
  writers: new Map<number, { id: number; n: number; lo: number; hi: number }>(),
  // Per-byte write count within the displayed window, saturating at 255, so a
  // pixel can be classified by how often it was stored to: 1 means the sprite
  // was drawn and never written again (no erase), 2 means something did come
  // back and wrote it (so an erase exists and either targets the wrong bytes or
  // carries the wrong data), and many means it is part of a repeatedly redrawn
  // background. The writer census cannot separate those: it only says which
  // instruction stored, summed over the whole window.
  hits: new Uint8Array(0x8000),
  // Which site stored into a byte *last*. The write count says a byte was drawn
  // and never restored; only attribution says by what. Two bytes that both end
  // up wrong can be "draw site, no erase" or "erase site, wrong data", and the
  // fix is different for each, so record the site id of the final store per byte.
  last: new Uint16Array(0x8000),
  // ... and the site that stored into it *first*. The last writer alone cannot
  // tell a redrawn pixel from a restored one; the (first, last) pair can, and it
  // is the only way to name the erase routine instead of guessing at it.
  first: new Uint16Array(0x8000),
  nextSiteId: 1,
  // The displayed window as it looked at the first dump since the last reset, so
  // "still wrong" has a fixed meaning: the picture before the sprite started
  // moving, not the previous frame.
  ref: null as Uint8Array | null,
  // Chronological trace of the last stores into the SHR window: PC, CPU-window
  // offset and video-clock position. Sparse and bounded; used only by probes that
  // need to know *when* a raster-scanned guest wrote each byte.
  events: [] as { pc: number, offset: number, clock: number, data?: number }[],
  // Raster position of the stores that rewrite the control byte / palette table
  // ($9D00-$9FFF), and of the pixel stores ($2000-$9CFF), indexed by video line
  // (0..261, VBL rows first; visible SHR row = line - 70). A 3200-colour program
  // rewrites a band's palette from inside the field, so the *line* each store
  // lands on decides which rows see that band - and the writer census cannot say
  // it, because a sweep that is one line late is the same instruction storing the
  // same bytes. Only filled while the trace is on.
  palLineN: new Uint16Array(262),     // stores into the palette table $9E00-$9FFF per video line
  palLineLo: new Uint16Array(262),    // lowest such offset that line
  palLineHi: new Uint16Array(262),    // highest such offset that line
  palLineSlots: new Uint16Array(262), // bit s set = palette slot s written that line
  scbLineN: new Uint16Array(262),     // stores into the scan-line control area $9D00-$9DFF per line
  pixLineN: new Uint16Array(262),     // stores into the pixel window per video line
}

export const setShrDbgTrace = (on: boolean) => {
  shrDbg.trace = on
  if (!on) {
    shrDbg.writers.clear()
    shrDbg.events.length = 0
    shrDbg.nextSiteId = 1
    shrDbg.last.fill(0)
    shrDbg.first.fill(0)
    shrDbg.hits.fill(0)
    shrDbg.ref = null
    shrDbg.palLineN.fill(0)
    shrDbg.palLineLo.fill(0)
    shrDbg.palLineHi.fill(0)
    shrDbg.palLineSlots.fill(0)
    shrDbg.scbLineN.fill(0)
    shrDbg.pixLineN.fill(0)
  }
}

const PAL_WINDOW_LO = 0x9e00 // CPU $9E00-$9FFF: the sixteen 32-byte palette slots
const SCB_WINDOW_LO = 0x9d00 // CPU $9D00-$9DFF: the 200 scan-line control bytes
export const noteShrLineCensus = (offset: number, line: number) => {
  if (offset >= PAL_WINDOW_LO) {
    const n = shrDbg.palLineN[line]
    if (n < 0xffff) shrDbg.palLineN[line] = n + 1
    if (n === 0) {
      shrDbg.palLineLo[line] = offset
      shrDbg.palLineHi[line] = offset
    } else {
      if (offset < shrDbg.palLineLo[line]) shrDbg.palLineLo[line] = offset
      if (offset > shrDbg.palLineHi[line]) shrDbg.palLineHi[line] = offset
    }
    shrDbg.palLineSlots[line] |= 1 << ((offset - PAL_WINDOW_LO) >> 5)
  } else if (offset >= SCB_WINDOW_LO) {
    const n = shrDbg.scbLineN[line]
    if (n < 0xffff) shrDbg.scbLineN[line] = n + 1
  } else {
    const n = shrDbg.pixLineN[line]
    if (n < 0xffff) shrDbg.pixLineN[line] = n + 1
  }
}

export const noteShrWrite = (pc: number, offset: number, data?: number) => {
  const index = offset - 0x2000
  const h = shrDbg.hits[index]
  let w = shrDbg.writers.get(pc)
  if (!w) {
    if (shrDbg.writers.size > 512) return
    w = { id: shrDbg.nextSiteId++, n: 0, lo: offset, hi: offset }
    shrDbg.writers.set(pc, w)
  }
  if (h === 0) shrDbg.first[index] = w.id
  if (h < 255) shrDbg.hits[index] = h + 1
  shrDbg.last[index] = w.id
  w.n++
  if (offset < w.lo) w.lo = offset
  if (offset > w.hi) w.hi = offset
  if (shrDbg.events.length < 8192) {
    shrDbg.events.push({ pc, offset, clock: getIigsVideoClock(), data })
  }
}

const shrWindowHash = (arr: Uint8Array): number => {
  let h = 0x811c9dc5
  for (let i = 0x2000; i < 0xa000; i++) {
    h ^= arr[i]
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

// Row-by-row fingerprints, so two recordings (2.8 vs 7.1 MHz) of the same static
// picture can be diffed without shipping the 8K window through the 1 Hz poll:
// the sealed per-line palette the UI colours each SHR row with, and the displayed
// pixel row. Diffing them says which rows differ, and whether the difference is
// in the colours (the band's palette arrived on the wrong line) or in the pixels
// themselves (the guest left a different picture in the window).
const rowSignature = (buf: Uint8Array, base: number, len: number): string => {
  let h = 0x811c9dc5
  for (let i = 0; i < len; i++) {
    h ^= buf[base + i] ?? 0
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, "0")
}

// $2000-$9CFF is 200 SHR rows of 160 bytes: the 3200-colour mode stores 4 bits
// per pixel, so a row is 320 px, and the SCB picks which 16-colour slot to use.
const SHR_ROW_BYTES = 160

export const getShrDbg = () => {
  const displayed = getShrCompletedDisplay()
  const sealedLinePal = getShrLinePalettes()
  const palSig: string[] = []
  const pixSig: string[] = []
  for (let row = 0; row < SHR_LINES; row++) {
    palSig.push(sealedLinePal.length
      ? rowSignature(sealedLinePal, row * SHR_LINE_PAL_BYTES, SHR_LINE_PAL_BYTES)
      : "")
    pixSig.push(rowSignature(displayed, row * SHR_ROW_BYTES, SHR_ROW_BYTES))
  }
  // What the per-(row, slot) store cache holds for each row's current slot - the
  // source the seal only trusts once a whole sweep finished inside one refresh
  // (DreamGrafix never reaches that gate, so live captures always say "latch").
  // This is the field that answers "would a cache-based 3200-colour fallback show
  // the intended band colours?", so it must be recorded where the latch is, row by
  // row. cacheRows counts picture rows whose slot entry is fully written;
  // cacheMis counts those whose cached bytes differ from the sealed latch.
  const cacheSig: string[] = []
  let cacheRows = 0
  let cacheMis = 0
  for (let row = 0; row < SHR_LINES; row++) {
    const scbByte = displayed[0x7d00 + row] ?? 0
    const slot = scbByte & 0x0f
    if ((scbByte & 0x80) !== 0 || shrRowSlotPalMask[row * 16 + slot] !== 0xffffffff) {
      cacheSig.push("00000000")
      continue
    }
    cacheRows++
    const sig = rowSignature(shrRowSlotPal, (row * 16 + slot) * SHR_LINE_PAL_BYTES, SHR_LINE_PAL_BYTES)
    cacheSig.push(sig)
    if (sig !== palSig[row]) cacheMis++
  }
  let scb = ""
  for (let y = 0; y < 200; y++) scb += (displayed[0x7d00 + y] ?? 0).toString(16).padStart(2, "0")
  return {
    e1: shrDbg.e1,
    e0: shrDbg.e0,
    b01: shrDbg.b01,
    b00: shrDbg.b00,
    b00aux: shrDbg.b00aux,
    voc: shrDbg.voc.slice(),
    newvideo: shrDbg.newvideo.slice(),
    auxHash: shrWindowHash(megaIIAux),
    mainHash: shrWindowHash(megaIIMain),
    c029: iigsRegisters[0x29],
    c035: iigsRegisters[0x35],
    linear: isIigsAuxLinear(),
    shrOn: SWITCHES.NEWVIDEO.isSet,
    // Raster-sync evidence: how often the beam was read, and (with the trace on)
    // which scanline values the reader actually saw.
    vcountReads: shrDbg.vcountReads,
    vcountVals: shrDbg.trace ? Array.from(shrDbg.vcountVals).sort((a, b) => a - b) : undefined,
    // Hottest storing instructions: {pc, writes, low/high offset within the window}
    // 64 sites because at 24 the census covered barely half of a busy game's
    // window writes, and the sprite draw/erase pair sits in the tail.
    writerTotal: shrDbg.e1,
    writerSites: shrDbg.writers.size,
    writers: shrDbg.trace
      ? Array.from(shrDbg.writers.entries())
          .sort((a, b) => b[1].n - a[1].n)
          .slice(0, 64)
          .map(([pc, w]) => ({ id: w.id, pc: pc.toString(16), n: w.n, lo: w.lo.toString(16), hi: w.hi.toString(16) }))
      : undefined,
    // Raster census of the last recording (trace on): which video line each store
    // into the palette table, the scan-line control area and the pixel window
    // landed on. Compact tuples [line, paletteTableStores, slotBits, scbStores,
    // pixelStores] because a full 3200-colour field fills most lines: visible SHR
    // row is line - 70, so a sweep paced like DreamGrafix's own engine shows up
    // as palette stores on lines 68,69,84,85,... (rows -2,-1,14,15,...) with
    // slotBits walking 0x8000 -> 0x0001 across each band.
    storeLines: shrDbg.trace
      ? Array.from({ length: 262 }, (_, line) => line)
          .filter((line) => shrDbg.palLineN[line] > 0 || shrDbg.scbLineN[line] > 0 || shrDbg.pixLineN[line] > 0)
          .map((line) => [
            line,
            shrDbg.palLineN[line],
            shrDbg.palLineN[line] ? shrDbg.palLineSlots[line] : 0,
            shrDbg.palLineN[line] ? shrDbg.palLineLo[line] : 0,
            shrDbg.palLineN[line] ? shrDbg.palLineHi[line] : 0,
            shrDbg.scbLineN[line],
            shrDbg.pixLineN[line],
          ])
      : undefined,
    // The last sealed refresh's palette sweep: how many (line, slot) palette
    // entries it completed, and whether the seal took the per-(row, slot) store
    // cache ("cache", a finished sweep) or the beam-time latch ("latch", an
    // incomplete one). These two fields say directly what the gate chose, so a
    // 2.8 vs 7.1 capture no longer has to be inferred from chunk counts.
    palChunks: shrSealPalChunks,
    palSource: shrSealPalSource,
    // Cache coverage of the live SCB staircase (see cacheSig above): rows with a
    // fully-written (row, slot) entry, and how many of those disagree with the
    // sealed latch. cacheSig is 200 fixed 8-hex row hashes ("00000000" = not
    // covered), so a 2.8 capture's palSig can be diffed against another clock's
    // cacheSig directly in the console.
    cacheSig: cacheSig.join(""),
    cacheRows,
    cacheMis,
    sealLog: shrDbg.trace ? shrSealLog.slice() : undefined,
    // Refresh count at sample time, so a recording's store counts can be turned
    // into per-frame rates (two samples a second apart bound the elapsed time).
    frames: getIigsBeamFrameCount(),
    // What the UI is colouring each SHR row with, and what pixels sit there: 200
    // 8-hex row hashes each, so two recordings (2.8 vs 7.1 MHz) diff row by row
    // without shipping the 8K window - which says whether the bands shift because
    // the sealed palette differs (colours) or because the pixels differ (picture).
    palSig: palSig.join(""),
    pixSig: pixSig.join(""),
    scb,
  }
}


export const resetShrDbg = () => {
  shrDbg.e1 = 0
  shrDbg.e0 = 0
  shrDbg.b01 = 0
  shrDbg.b00 = 0
  shrDbg.voc.length = 0
  shrDbg.newvideo.length = 0
  shrDbg.writers.clear()
  shrDbg.vcountReads = 0
  shrDbg.vcountVals.clear()
  shrDbg.hits.fill(0)
  shrDbg.last.fill(0)
  shrDbg.first.fill(0)
  shrDbg.nextSiteId = 1
  shrDbg.ref = null
  shrDbg.palLineN.fill(0)
  shrDbg.palLineLo.fill(0)
  shrDbg.palLineHi.fill(0)
  shrDbg.palLineSlots.fill(0)
  shrDbg.scbLineN.fill(0)
  shrDbg.pixLineN.fill(0)
  shrSealPalChunks = 0
  shrSealPalSource = "none"
  shrSealLog.length = 0
}

// One-shot raw dump of the buffer the renderer actually displays. The counters
// above say whether writes arrive; this says what the displayed pixels really
// are, so a stale sprite can be blamed on the guest or on us without anyone
// having to look at a screenshot.
export const getShrDump = () => {
  const shr = getShr()
  const scb: number[] = []
  // getShr() is the $2000-$9FFF window, so index 0 is $2000: the scan-line
  // control bytes at CPU $9D00 are at index $7D00 and the palettes at $9E00
  // are at $7E00 (gssquared generate/AppleII.cpp:452).
  for (let y = 0; y < 200; y++) scb.push(shr[0x7d00 + y])
  let bin = ""
  for (let i = 0; i < shr.length; i += 8192) {
    bin += String.fromCharCode.apply(null, Array.from(shr.subarray(i, i + 8192)))
  }
  // The per-byte write census since the trace was armed, alongside the picture
  // it describes: comparing two dumps says which bytes changed, and this says
  // how often each was stored to, which is what separates "never erased" from
  // "erased with the wrong data".
  let hits = ""
  if (shrDbg.trace) {
    for (let i = 0; i < shrDbg.hits.length; i += 8192) {
      hits += String.fromCharCode.apply(null, Array.from(shrDbg.hits.subarray(i, i + 8192)))
    }
  }
  // Per-site attribution of the bytes that are still wrong relative to the first
  // dump taken since the census was reset. "This byte changed and was written
  // once" is only half the diagnosis: the fix differs between a draw instruction
  // whose erase never runs and an erase instruction that restores the wrong data,
  // and only the identity of the *last* storing site separates them. Computed
  // here rather than shipped as a per-byte table because the answer is ~40 rows
  // and the table would be 64KB.
  let attrib: Array<{ id: number; pc: string; from: number; n: number; lo: string; hi: string; ch1: number; ch2: number; chN: number; same: number; code: number[] }> | undefined
  let pairs: Array<{ a: string; b: string; n: number }> | undefined
  if (shrDbg.trace) {
    if (!shrDbg.ref) shrDbg.ref = shr.slice(0, 0x7d00)
    const tally = new Map<number, { ch1: number; ch2: number; chN: number; same: number }>()
    // A byte written more than once and still wrong has an *other* writer, and
    // naming it is the whole point: the first writer is the draw, the last is
    // whatever came back over it. If the second one is a restore, its code is
    // the bug; if it is the same sprite drawn again at the same place, no erase
    // exists and the game is waiting on an event that never arrives.
    const pairTally = new Map<string, number>()
    for (let i = 0; i < 0x7d00; i++) {
      if (shr[i] === shrDbg.ref[i]) continue
      const id = shrDbg.last[i]
      if (!id) continue
      let t = tally.get(id)
      if (!t) {
        t = { ch1: 0, ch2: 0, chN: 0, same: 0 }
        tally.set(id, t)
      }
      const h = shrDbg.hits[i]
      if (h <= 1) t.ch1++
      else {
        if (h === 2) t.ch2++
        else t.chN++
        const f = shrDbg.first[i]
        // "same" is the accumulation proof: this site wrote the byte at least
        // twice and nothing else ever came back over it, so the byte is not a
        // live sprite under the current drawing position but a stale image that
        // the site's own erase should have reclaimed. ch1 alone cannot say that,
        // because the byte under the sprite right now also looks like ch1.
        if (f === id) t.same++
        else {
          const key = f + ":" + id
          pairTally.set(key, (pairTally.get(key) ?? 0) + 1)
        }
      }
    }
    const pcOf = new Map<number, number>()
    for (const [pc, w] of shrDbg.writers) pcOf.set(w.id, pc)
    const hex = (id: number) => {
      const pc = pcOf.get(id)
      return pc === undefined ? "?" : (pc >>> 16).toString(16) + ":" + (pc & 0xffff).toString(16)
    }
    pairs = Array.from(pairTally.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 32)
      .map(([key, n]) => {
        const [f, l] = key.split(":")
        return { a: hex(Number(f)), b: hex(Number(l)), n }
      })
    // Every site that owns a still-wrong byte, ranked by ghost weight rather than
    // total writes: the .slice(0, 12) on the summed sort covered only 112 of the
    // 394 single-write bytes, i.e. the actual ghost owners were in the tail. Code
    // windows ship for the top 40 only, because that is what has to be read.
    attrib = Array.from(shrDbg.writers.entries())
      .filter(([, w]) => tally.has(w.id))
      .map(([pc, w]) => {
        const t = tally.get(w.id)!
        return { id: w.id, pc: pc.toString(16), from: (pc - 96) & 0xffff, n: w.n, lo: w.lo.toString(16), hi: w.hi.toString(16), ch1: t.ch1, ch2: t.ch2, chN: t.chN, same: t.same, code: [] as number[] }
      })
      // Ghost weight, not write count: a site that owns never-erased bytes is the
      // suspect even when it writes far less than the field refresh does.
      .sort((a, b) => ((b.ch1 + b.same) * 2 + b.ch2) - ((a.ch1 + a.same) * 2 + a.ch2) || (b.ch1 + b.ch2 + b.chN) - (a.ch1 + a.ch2 + a.chN))
      .slice(0, 64)
    attrib.slice(0, 40).forEach((row) => {
      // The census PC is the address *after* the operand fetch (AGENTS.md §46), so
      // the bytes of the storing instruction sit before it. A window straddling it
      // is enough to find the instruction boundary and the loop around it offline,
      // and shipping it here saves a whole browser round trip.
      const pc = parseInt(row.pc, 16)
      const bank = (pc >>> 16) & 0xff
      for (let k = 0; k < 256; k++) row.code.push(memGet24((bank << 16) | ((pc - 96 + k) & 0xffff)))
    })
  }
  return {
    len: shr.length,
    scb,
    b64: btoa(bin),
    hitsB64: shrDbg.trace ? btoa(hits) : undefined,
    attrib,
    pairs,
  }
}

export const getShr = (): Uint8Array => {
  if (gsROM && gsROM.length > 0) {
    return extractShrFromAux(megaIIAux)
  }
  if (!vidhd.enabled || !vidhd.active) {
    return new Uint8Array()
  }
  return vidhd.extractShrBuffer(memory, RamWorksMemoryStart)
}
