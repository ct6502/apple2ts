// Extra SmartPort media units (3..8), used to expose the standby disks of the
// slot-7 drive-2 multi-disk changer as their own volumes. The What is the
// Apple IIGS? launcher expects its seven 32 MB volumes as separate SmartPort
// units; mapping the changer's standby list to units 3..N lets the existing
// "mount A, put B-G in drive 2's changer" workflow provide that layout.
//
// These units live only in the worker: the UI sends the standby images when the
// changer changes. A unit with mirrorOfUnit serves the live image of another
// unit (e.g. unit 2 after a quick swap) without copying it, so guest writes go
// through that drive's state and are saved normally.

export interface ExtraSmartPortUnit {
  unit: number
  filename: string
  data: Uint8Array
  readOnly?: boolean
  mirrorOfUnit?: number
}

const extraUnits = new Map<number, ExtraSmartPortUnit>()

// The card advertises units 1..32, but only the media handed over by the UI is
// on line. Unit 3 is normally the built-in /A2TS volume; when the changer has a
// standby volume it is exposed there instead, so the volumes line up as A=1,
// B=2, C=3 .. G=7 like the What is the Apple IIGS? launcher expects.
export const FIRST_EXTRA_UNIT = 3
export const LAST_EXTRA_UNIT = 8

export const setExtraSmartPortUnits = (units: ExtraSmartPortUnit[]) => {
  extraUnits.clear()
  for (const entry of units) {
    if (entry.unit >= FIRST_EXTRA_UNIT && entry.unit <= LAST_EXTRA_UNIT &&
        (entry.data.length > 0 || entry.mirrorOfUnit)) {
      extraUnits.set(entry.unit, entry)
    }
  }
}

export const getExtraSmartPortUnit = (unit: number): ExtraSmartPortUnit | undefined =>
  extraUnits.get(unit)

export const resetExtraSmartPortUnits = () => {
  extraUnits.clear()
}


