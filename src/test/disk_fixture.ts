import * as fs from "node:fs"
import { unzipSingleFile } from "../common/zip_utils"

/**
 * Reads a disk-image fixture out of `public/disks`.
 *
 * Bundled disk images ship compressed (`<name>.<ext>.zip`) so the deployed
 * bundle stays small; the archive contains the uncompressed image under its
 * original name. Tests still want the image bytes, so a path ending in `.zip`
 * is unzipped here, while a plain path (e.g. an environment-variable override
 * pointing at an uncompressed test image) is read as-is.
 */
export const readDiskFixture = (filePath: string): Uint8Array => {
  const raw = fs.readFileSync(filePath)
  if (!filePath.toLowerCase().endsWith(".zip")) {
    return new Uint8Array(raw)
  }
  const unzipped = unzipSingleFile(new Uint8Array(raw), filePath)
  if (!unzipped) {
    throw new Error(`Could not unzip disk fixture: ${filePath}`)
  }
  return unzipped.data
}

/**
 * The on-disk name the emulator should see for a fixture: archives report the
 * inner image name, which is what a browser receives after decompressing the
 * zip URL (see driveprops.ts). Keeps drive/bay classification on the real image
 * extension instead of `.zip`.
 */
export const getDiskFixtureFilename = (filePath: string) =>
  (filePath.replace(/^.*[\\/]/, "") || filePath).replace(/\.zip$/i, "")
