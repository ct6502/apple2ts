import { doSetEmuDriveNewData, getHardDriveData, getHardDriveState } from "./drivestate"
import { resetExtraSmartPortUnits, setExtraSmartPortUnits } from "./harddriveextra"
import { processInstruction } from "../cpu6502"
import { isCarry, setPC, s6502 } from "../instructions"
import { memGet, memorySetForTests, memSet } from "../memory"
import { setIsTesting } from "../worker2main"

const nblocks = 32  // images of 10000 bytes or less are rejected
const blockPattern = (block: number) =>
  Uint8Array.from({length: 512}, (_, i) => (block * 37 + i + (i >> 8) * 91) & 0xFF)

const mountTestDrive = () => {
  const diskData = new Uint8Array(512 * nblocks)
  for (let block = 0; block < nblocks; block++) {
    diskData.set(blockPattern(block), 512 * block)
  }
  const props: DriveProps = {
    index: 0,
    hardDrive: true,
    drive: 1,
    filename: "blocks.hdv",
    status: "",
    motorRunning: false,
    diskHasChanges: false,
    isWriteProtected: false,
    diskData,
    lastAppleWriteTime: 0,
    cloudData: null,
    writableFileHandle: null,
    lastLocalFileWriteTime: 0,
  }
  expect(doSetEmuDriveNewData(props)).toBe(true)
}

// Call the slot 7 ProDOS block driver the same way ProDOS (or ProRWTS) does.
const callBlockDriver = (command: number, block: number, buffer: number) => {
  memSet(0x42, command)
  memSet(0x43, 0x70)  // slot 7, drive 1
  memSet(0x44, buffer & 0xFF)
  memSet(0x45, buffer >>> 8)
  memSet(0x46, block & 0xFF)
  memSet(0x47, block >>> 8)
  setPC(0xC7C0)
  processInstruction()
}

const readAsCPU = (addr: number, length = 512) =>
  Uint8Array.from({length}, (_, i) => memGet((addr + i) & 0xFFFF, false))

beforeAll(() => {
  setIsTesting()
})

afterEach(() => {
  memGet(0xC082)  // ROM, bank-switched RAM write protected
})

// Drive a SmartPort call through the generated $C7C3 slot firmware and return
// the final PC. The stack frame mimics a caller's JSR: it stores the address
// the caller will resume at minus one. The slot firmware must consume the
// inline parameter bytes below that saved address before RTS.
const callSmartPortDriver = (extended: boolean, stale07F8?: number, unit = 1, setup?: () => void) => {
  memorySetForTests()
  mountTestDrive()
  setup?.()
  if (stale07F8 !== undefined) memSet(0x07F8, stale07F8)
  const inlineStart = 0x0F55
  const savedAddr = inlineStart - 1
  s6502.StackPtr = 0xEE  // stack frame at $1EE: scratch; $1EF/$1F0 saved address
  memSet(0x1EF, savedAddr & 0xFF)
  memSet(0x1F0, savedAddr >>> 8)
  // Inline command byte + parameter pointer. Standard is command + 2 bytes,
  // extended is command + 4 bytes.
  memSet(inlineStart, extended ? 0x41 : 0x01)
  memSet(inlineStart + 1, 0x70)
  memSet(inlineStart + 2, 0x0F)
  if (extended) {
    memSet(inlineStart + 3, 0)
    memSet(inlineStart + 4, 0)
  }
  // Parameter list: count, unit, buffer, block (extended uses 32-bit fields).
  memSet(0x0F70, 3)
  memSet(0x0F71, unit)
  memSet(0x0F72, 0x00)
  memSet(0x0F73, 0x1D)
  if (extended) {
    memSet(0x0F74, 0)
    memSet(0x0F75, 0)
    memSet(0x0F76, 3)
    memSet(0x0F77, 0)
    memSet(0x0F78, 0)
    memSet(0x0F79, 0)
  } else {
    memSet(0x0F74, 3)
    memSet(0x0F75, 0)
    memSet(0x0F76, 0)
  }
  const expectedPC = inlineStart + (extended ? 5 : 3)
  setPC(0xC7C3)
  for (let i = 0; i < 80 && s6502.PC !== expectedPC; i++) {
    processInstruction()
  }
  return {
    pc: s6502.PC,
    scratch: memGet(0x1EE),
    buffer: readAsCPU(0x1D00),
  }
}

// A SmartPort Status (command 0) call for an arbitrary unit.
const callSmartPortStatus = (unit: number, buffer: number, setup?: () => void) => {
  memorySetForTests()
  mountTestDrive()
  setup?.()
  const inlineStart = 0x0F55
  const savedAddr = inlineStart - 1
  s6502.StackPtr = 0xEE  // stack frame at $1EE: scratch; $1EF/$1F0 saved address
  memSet(0x1EF, savedAddr & 0xFF)
  memSet(0x1F0, savedAddr >>> 8)
  memSet(inlineStart, 0x00)   // command 0: Status
  memSet(inlineStart + 1, 0x70)
  memSet(inlineStart + 2, 0x0F)
  // Parameter list: count, unit, buffer, status code (0 = device status).
  memSet(0x0F70, 3)
  memSet(0x0F71, unit)
  memSet(0x0F72, buffer & 0xFF)
  memSet(0x0F73, buffer >>> 8)
  memSet(0x0F74, 0)
  setPC(0xC7C3)
  for (let i = 0; i < 80 && s6502.PC !== 0x0F58; i++) {
    processInstruction()
  }
  return readAsCPU(buffer, 4)
}

test("standard SmartPort inline call returns after 3 bytes", () => {
  const { pc, scratch, buffer } = callSmartPortDriver(false)
  expect(pc).toBe(0x0F58)  // $0F55 + 3
  expect(scratch).toBe(3)   // stack scratch tells the firmware to skip 3 bytes
  expect(isCarry()).toBe(false)
  expect(buffer).toEqual(blockPattern(3))
})

test("extended SmartPort inline call returns after 5 bytes", () => {
  const { pc, scratch, buffer } = callSmartPortDriver(true)
  expect(pc).toBe(0x0F5A)  // $0F55 + 5
  expect(scratch).toBe(5)   // stack scratch tells the firmware to skip 5 bytes
  expect(isCarry()).toBe(false)
  expect(buffer).toEqual(blockPattern(3))
})

// Slot firmware records its own ROM page high byte at $07F8 on entry (the
// PDBlock3 ROM does this in $C9CA). GS/OS's boot stub reads $07F8 to resolve
// the boot device's firmware entry; slot 3's 80-column firmware leaves $C3
// there, so the slot 7 drive firmware must restore $C7 when it runs.
test("slot 7 ProDOS-8 firmware entry restores the slot firmware page at $07F8", () => {
  memorySetForTests()
  mountTestDrive()
  memSet(0x07F8, 0xC3)
  callBlockDriver(1, 3, 0x1D00)
  expect(isCarry()).toBe(false)
  expect(readAsCPU(0x1D00)).toEqual(blockPattern(3))
  expect(memGet(0x07F8, false)).toBe(0xC7)
})

test("slot 7 SmartPort firmware entry restores the slot firmware page at $07F8", () => {
  const { pc, buffer } = callSmartPortDriver(false, 0xC3)
  expect(pc).toBe(0x0F58)
  expect(buffer).toEqual(blockPattern(3))
  expect(memGet(0x07F8, false)).toBe(0xC7)
})

// Extra volumes live on their own SmartPort units (3+), so GS/OS can read C..G
// directly without touching unit 2. Report those accesses on drive 2's state
// so the S7,D2 drive indicator (last block) follows the standby volume too.
test("SmartPort read on a standby extra unit updates drive 2's status", () => {
  const extra = Uint8Array.from({length: 512 * 24}, (_, i) => (i * 7 + 3) & 0xFF)
  const { pc, buffer } = callSmartPortDriver(false, undefined, 3, () =>
    setExtraSmartPortUnits([{unit: 3, filename: "C.hdv", data: extra}]))
  try {
    expect(pc).toBe(0x0F58)
    expect(buffer).toEqual(extra.slice(3 * 512, 4 * 512))
    expect(getHardDriveState(2).status.trim()).toBe("0003")
  } finally {
    resetExtraSmartPortUnits()
  }
})

// Standby volumes from drive 2 are published on units 3+, taking over unit 3
// from the built-in /A2TS volume so the launcher sees volumes A..G on units
// 1..7 (C included while B is active on unit 2).
test("SmartPort status on unit 3 reports a standby volume as online", () => {
  const extra = new Uint8Array(512 * 24)
  const status = callSmartPortStatus(3, 0x1D80, () =>
    setExtraSmartPortUnits([{unit: 3, filename: "C.hdv", data: extra}]))
  try {
    expect(status[0]).toBe(0xF0)   // online
    expect(status[1] + 256 * status[2]).toBe(24)
  } finally {
    resetExtraSmartPortUnits()
  }
  // On a IIgs, with no standby media, the built-in /A2TS volume is on unit 3.
  // Without standby media this test machine (//e) has no built-in /A2TS unit;
  // the IIgs built-in precedence is covered in harddrivenative.test.ts.
  const none = callSmartPortStatus(3, 0x1D80)
  expect(none[0]).toBe(0xE0)   // offline
})

test("SmartPort status on a mirror unit reports drive 2's live media", () => {
  const drive2 = new Uint8Array(512 * 24)
  const status = callSmartPortStatus(8, 0x1D80, () => {
    doSetEmuDriveNewData({
      index: 1, hardDrive: true, drive: 2, filename: "C.hdv", status: "",
      motorRunning: false, diskHasChanges: false, isWriteProtected: false,
      diskData: drive2, lastAppleWriteTime: 0, cloudData: null,
      writableFileHandle: null, lastLocalFileWriteTime: 0,
    }, true)
    setExtraSmartPortUnits([{unit: 8, filename: "C.hdv", data: new Uint8Array(0), mirrorOfUnit: 2}])
  })
  try {
    expect(status[0]).toBe(0xF0)   // online (drive 2 is writable)
    expect(status[1] + 256 * status[2]).toBe(24)
  } finally {
    resetExtraSmartPortUnits()
    doSetEmuDriveNewData({
      index: 1, hardDrive: true, drive: 2, filename: "", status: "",
      motorRunning: false, diskHasChanges: false, isWriteProtected: false,
      diskData: new Uint8Array(0), lastAppleWriteTime: 0, cloudData: null,
      writableFileHandle: null, lastLocalFileWriteTime: 0,
    }, true)
  }
})

test("hard drive block read into $DF00 in bank 1 continues at $E000", () => {
  memorySetForTests()
  mountTestDrive()
  memGet(0xC083)
  memGet(0xC083)  // read/write RAM, bank 2
  for (let i = 0; i < 256; i++) memSet(0xD000 + i, 0xA5)
  memGet(0xC08B)
  memGet(0xC08B)  // read/write RAM, bank 1
  callBlockDriver(1, 3, 0xDF00)
  expect(isCarry()).toBe(false)
  expect(readAsCPU(0xDF00)).toEqual(blockPattern(3))
  memGet(0xC083)  // bank 2 must be untouched
  expect(readAsCPU(0xD000, 256)).toEqual(new Uint8Array(256).fill(0xA5))
})

test("hard drive block write from $DF00 in bank 1 saves what the CPU sees", () => {
  memorySetForTests()
  mountTestDrive()
  memGet(0xC08B)
  memGet(0xC08B)  // read/write RAM, bank 1
  const data = blockPattern(99)
  for (let i = 0; i < 512; i++) memSet(0xDF00 + i, data[i])
  callBlockDriver(2, 5, 0xDF00)
  expect(isCarry()).toBe(false)
  const [diskData, offset] = getHardDriveData(1)
  expect(diskData.slice(offset + 512 * 5, offset + 512 * 6)).toEqual(data)
  // Neighboring blocks are unchanged.
  expect(diskData.slice(offset + 512 * 4, offset + 512 * 5)).toEqual(blockPattern(4))
  expect(diskData.slice(offset + 512 * 6, offset + 512 * 7)).toEqual(blockPattern(6))
})

test("hard drive block read into $BF00 leaves bank-switched RAM alone", () => {
  memorySetForTests()
  mountTestDrive()
  memGet(0xC08B)
  memGet(0xC08B)  // read/write RAM, bank 1
  for (let i = 0; i < 256; i++) memSet(0xD000 + i, 0xA5)
  callBlockDriver(1, 7, 0xBF00)
  expect(isCarry()).toBe(false)
  expect(readAsCPU(0xBF00, 256)).toEqual(blockPattern(7).slice(0, 256))
  expect(readAsCPU(0xD000, 256)).toEqual(new Uint8Array(256).fill(0xA5))
})
