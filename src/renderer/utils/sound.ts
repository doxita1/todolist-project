let context: AudioContext | undefined
export function chime() {
  try {
    context ??= new AudioContext()
    const audio = context
    void audio
      .resume()
      .then(() => {
        const tone = audio.createOscillator(),
          gain = audio.createGain(),
          now = audio.currentTime
        tone.frequency.setValueAtTime(660, now)
        tone.frequency.setValueAtTime(880, now + 0.09)
        gain.gain.setValueAtTime(0.035, now)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26)
        tone.connect(gain)
        gain.connect(audio.destination)
        tone.start(now)
        tone.stop(now + 0.27)
      })
      .catch(() => {})
  } catch {
    return
  }
}
