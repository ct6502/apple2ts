import { constructAudio, DRIVE, playAudio } from "../../../common/utility"
import { isAudioEnabled, registerAudioContext } from "../audio/speaker"
import "./diskinterface.css"

let motorAudio: AudioDevice
let trackSeekAudio: AudioDevice
let trackOffEndAudio: AudioDevice
let motorIsRunning = false
let doorContext: AudioContext | undefined

export const playDiskDoorSound = (inserted: boolean) => {
  if (!isAudioEnabled() || typeof AudioContext === "undefined") return
  if (!doorContext) {
    doorContext = new AudioContext()
    const context = doorContext
    registerAudioContext(enable => {
      if (!enable) void context.suspend().catch(error => {
        console.error("Unable to mute the disk door sound", error)
      })
    })
  }
  const context = doorContext
  const play = () => {
    if (!isAudioEnabled()) return
    const duration = inserted ? 0.12 : 0.16
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate)
    const samples = buffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
    const source = context.createBufferSource()
    source.buffer = buffer
    const filter = context.createBiquadFilter()
    filter.type = "lowpass"
    filter.frequency.value = inserted ? 1800 : 1200
    const gain = context.createGain()
    const now = context.currentTime
    gain.gain.setValueAtTime(0.001, now)
    gain.gain.linearRampToValueAtTime(0.2, now + 0.003)
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration)
    source.connect(filter).connect(gain).connect(context.destination)
    source.onended = () => {
      source.disconnect()
      filter.disconnect()
      gain.disconnect()
    }
    source.start(now)
  }
  if (context.state === "suspended") {
    void context.resume().then(play).catch(error => {
      console.error("Unable to play the disk door sound", error)
    })
  } else {
    play()
  }
}

const playTrackOffEnd = () => {
  if (!trackOffEndAudio) {
    trackOffEndAudio = constructAudio(window.assetRegistry.driveTrackOffEnd)
    registerAudioContext((enable: boolean) => {
      // Just turn off audio if disabled, don't bother to turn it
      // back on because this sound is so short.
      if (!enable) trackOffEndAudio.context.suspend()
    })
  }
  if (isAudioEnabled()) playAudio(trackOffEndAudio, 309)
}

const playTrackSeek = () => {
  if (!trackSeekAudio) {
    trackSeekAudio = constructAudio(window.assetRegistry.driveTrackSeekLong)
    registerAudioContext((enable: boolean) => {
      // Just turn off audio if disabled, don't bother to turn it
      // back on because this sound is so short.
      if (!enable) trackSeekAudio.context.suspend()
    })
  }
  if (isAudioEnabled()) playAudio(trackSeekAudio, 50)
}

const playMotorOn = () => {
  motorIsRunning = true
  if (!motorAudio) {
    motorAudio = constructAudio(window.assetRegistry.driveMotor)
    motorAudio.element.loop = true
    registerAudioContext((enable: boolean) => {
      if (enable && motorIsRunning && isAudioEnabled()) {
        motorAudio.context.resume()
      } else {
        motorAudio.context.suspend()
      }
    })
  }
  // Motor should stay on forever, but 10 minutes is plenty long.
  if (isAudioEnabled()) playAudio(motorAudio, 600000)
}

const playMotorOff = () => {
  if (motorIsRunning) {
    motorIsRunning = false
    motorAudio.context.suspend()
  }
}

export const doPlayDriveSound = (sound: DRIVE) => {
  switch (sound) {
    case DRIVE.MOTOR_OFF:
      playMotorOff()
      break
    case DRIVE.MOTOR_ON:
      playMotorOn()
      break
    case DRIVE.TRACK_END:
      playTrackOffEnd()
      break
    case DRIVE.TRACK_SEEK:
      playTrackSeek()
      break
  }
}

