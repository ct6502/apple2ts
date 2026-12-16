// Global asset registry for preloaded assets
declare global {
  interface Window {
    assetRegistry: {
      // Images
      bgImage: string;
      bgImgApple2Plus: string;
      monitorOpeningMask: string;
      disk2off: string;
      disk2on: string;
      disk2offEmpty: string;
      disk2onEmpty: string;
      floppy35off: string;
      floppy35on: string;
      floppy35offEmpty: string;
      floppy35onEmpty: string;
      hardDriveOff: string;
      hardDriveOn: string;
      diskicons: string;
      runningGuy: string;
      dotCursor: string;
      // Models
      apple2Model: string;
      // Audio
      driveMotor: string;
      driveTrackOffEnd: string;
      driveTrackSeekLong: string;
      imagewriterPrint: string;
      imagewriterLinefeed: string;
      imagewriterTurnOn: string;
    };
  }
}

export {}