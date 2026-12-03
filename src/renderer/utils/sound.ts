import type { AppSettings, SoundStyle } from '../../shared/types'
import { isMikuTheme } from '../theme'

let context: AudioContext | undefined

function triad(audio: AudioContext, notes: readonly number[], step: number, decay: number, overtone: number) {
  const start = audio.currentTime
  for (const [index, hz] of notes.entries()) {
    const at = start + index * step
    for (const [wave, frequency, level] of [
      ['sine', hz, 0.032], ['triangle', hz * 2, overtone],
    ] as const) {
      const tone = audio.createOscillator()
      const envelope = audio.createGain()
      tone.type = wave
      tone.frequency.setValueAtTime(frequency, at)
      envelope.gain.setValueAtTime(0, at)
      envelope.gain.linearRampToValueAtTime(level, at + 0.008)
      envelope.gain.exponentialRampToValueAtTime(0.0001, at + decay)
      tone.connect(envelope)
      envelope.connect(audio.destination)
      tone.start(at)
      tone.stop(at + decay + 0.01)
    }
  }
}

function crystalChime(audio: AudioContext) {
  triad(audio, [1046.5, 1318.51, 1567.98], 0.09, 0.32, 0.004)
}

function marimbaChime(audio: AudioContext) {
  triad(audio, [392, 493.88, 587.33], 0.105, 0.24, 0.008)
}

function softChime(audio: AudioContext) {
  const tone = audio.createOscillator(), gain = audio.createGain(), now = audio.currentTime
  tone.frequency.setValueAtTime(660, now)
  tone.frequency.setValueAtTime(880, now + 0.09)
  gain.gain.setValueAtTime(0.035, now)
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26)
  tone.connect(gain)
  gain.connect(audio.destination)
  tone.start(now)
  tone.stop(now + 0.27)
}

export function chime(theme: AppSettings['theme'], style: SoundStyle = 'auto') {
  try {
    context ??= new AudioContext()
    const audio = context
    void audio
      .resume()
      .then(() => {
        if (style === 'marimba') return marimbaChime(audio)
        if (style === 'crystal' || (style === 'auto' && isMikuTheme(theme))) return crystalChime(audio)
        softChime(audio)
      })
      .catch(() => {})
  } catch {
    return
  }
}
