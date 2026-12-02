import type { AppSettings } from '../../shared/types'
import { isMikuTheme } from '../theme'

let context: AudioContext | undefined

function crystalChime(audio: AudioContext) {
  const start = audio.currentTime
  // C6, E6 and G6, with a quiet triangle overtone beneath each bell.
  for (const [index, hz] of [1046.5, 1318.51, 1567.98].entries()) {
    const at = start + index * 0.09
    for (const [wave, frequency, level] of [
      ['sine', hz, 0.032], ['triangle', hz * 2, 0.004],
    ] as const) {
      const tone = audio.createOscillator()
      const envelope = audio.createGain()
      tone.type = wave
      tone.frequency.setValueAtTime(frequency, at)
      envelope.gain.setValueAtTime(0, at)
      envelope.gain.linearRampToValueAtTime(level, at + 0.008)
      envelope.gain.exponentialRampToValueAtTime(0.0001, at + 0.32)
      tone.connect(envelope)
      envelope.connect(audio.destination)
      tone.start(at)
      tone.stop(at + 0.33)
    }
  }
}

export function chime(theme: AppSettings['theme']) {
  try {
    context ??= new AudioContext()
    const audio = context
    void audio
      .resume()
      .then(() => {
        if (isMikuTheme(theme)) return crystalChime(audio)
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
