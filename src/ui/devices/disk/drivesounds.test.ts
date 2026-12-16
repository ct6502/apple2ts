const mockIsAudioEnabled = jest.fn(() => true)
const mockRegisterAudioContext = jest.fn()
jest.mock("../audio/speaker", () => ({
  isAudioEnabled: () => mockIsAudioEnabled(),
  registerAudioContext: (callback: (enable: boolean) => void) => mockRegisterAudioContext(callback),
}))

test("disk door audio plays distinct insert/eject bursts, disconnects, and respects mute", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "AudioContext")
  const sources: { start: jest.Mock, disconnect: jest.Mock, onended?: () => void }[] = []
  const gains: number[] = []
  const filters: number[] = []
  const context = {
    state: "running",
    currentTime: 1,
    sampleRate: 1000,
    destination: {},
    suspend: jest.fn().mockResolvedValue(undefined),
    createBuffer: jest.fn((_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    })),
    createBufferSource: jest.fn(() => {
      const source = { start: jest.fn(), disconnect: jest.fn(), connect: jest.fn(), onended: undefined }
      source.connect.mockImplementation(node => node)
      sources.push(source)
      return source
    }),
    createBiquadFilter: jest.fn(() => {
      const filter = { frequency: { value: 0 }, connect: jest.fn(), disconnect: jest.fn() }
      filter.connect.mockImplementation(node => { filters.push(filter.frequency.value); return node })
      return filter
    }),
    createGain: jest.fn(() => {
      const gain = {
        gain: {
          setValueAtTime: jest.fn(),
          linearRampToValueAtTime: jest.fn(),
          exponentialRampToValueAtTime: jest.fn((_value: number, time: number) => gains.push(time)),
        },
        connect: jest.fn(),
        disconnect: jest.fn(),
      }
      return gain
    }),
  }
  const constructor = jest.fn(() => context)
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: constructor })
  try {
    const { playDiskDoorSound } = await import("./drivesounds")
    mockIsAudioEnabled.mockReturnValue(false)
    playDiskDoorSound(true)
    expect(constructor).not.toHaveBeenCalled()
    mockIsAudioEnabled.mockReturnValue(true)
    playDiskDoorSound(true)
    playDiskDoorSound(false)
    expect(constructor).toHaveBeenCalledTimes(1)
    expect(sources.map(source => source.start.mock.calls)).toEqual([[[1]], [[1]]])
    expect(filters).toEqual([1800, 1200])
    expect(gains).toEqual([1.12, 1.16])
    sources.forEach(source => source.onended!())
    expect(sources.every(source => source.disconnect.mock.calls.length === 1)).toBe(true)
    mockRegisterAudioContext.mock.calls[0][0](false)
    expect(context.suspend).toHaveBeenCalledTimes(1)
    mockIsAudioEnabled.mockReturnValue(false)
    playDiskDoorSound(false)
    expect(sources).toHaveLength(2)
  } finally {
    if (original) Object.defineProperty(globalThis, "AudioContext", original)
    else Reflect.deleteProperty(globalThis, "AudioContext")
  }
})
