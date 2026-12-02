import { describe, expect, it } from 'vitest'
import { DEFAULT_QUICK_ADD_SHORTCUT, formatAcceleratorLabel, keyboardEventToAccelerator } from '../../src/shared/shortcut'

const plain = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }
describe('shortcut recording', () => {
  it.each(['Control', 'Shift', 'Alt', 'Meta', 'OS', 'Escape', 'Tab', 'Dead', 'F13', 'Unidentified'])(
    'ignores %s even with modifiers', key => {
      expect(keyboardEventToAccelerator({ ...plain, ctrlKey: true, key })).toBeNull()
    })
  it.each(['a', ' ', '!', 'ArrowUp', 'Enter'])('rejects plain and shift-only %s', key => {
    for (const shiftKey of [true, false])
      expect(keyboardEventToAccelerator({ ...plain, shiftKey, key })).toBeNull()
  })
  it.each([
    ['k', 'KeyK', 'K'], ['œ', 'KeyQ', 'Q'], ['!', 'Digit1', '1'], ['4', 'Numpad4', '4'],
    ['ArrowDown', '', 'Down'], ['ArrowLeft', '', 'Left'], ['ArrowUp', '', 'Up'], ['ArrowRight', '', 'Right'],
    [' ', 'Space', 'Space'], ['End', '', 'End'], ['Home', '', 'Home'], ['Insert', '', 'Insert'],
    ['Delete', '', 'Delete'], ['Enter', '', 'Enter'], ['Backspace', '', 'Backspace'], ['PageDown', '', 'PageDown'],
    ['PageUp', '', 'PageUp'], ['+', 'Equal', 'Plus'], ['_', 'Minus', 'Minus'], ['?', 'Slash', '/'],
  ])('normalizes %s and deduplicates platform modifiers', (key, code, expected) => {
    expect(keyboardEventToAccelerator({ key, code, ctrlKey: true, metaKey: true, altKey: true, shiftKey: true }))
      .toBe('CommandOrControl+Alt+Shift+' + expected)
  })
  it('accepts function keys alone, with Shift or Alt, and maps Meta on its own', () => {
    expect(keyboardEventToAccelerator({ ...plain, key: 'F1' })).toBe('F1')
    expect(keyboardEventToAccelerator({ ...plain, key: 'F12', shiftKey: true })).toBe('Shift+F12')
    expect(keyboardEventToAccelerator({ ...plain, key: 'F5', altKey: true })).toBe('Alt+F5')
    expect(keyboardEventToAccelerator({ ...plain, key: 'k', metaKey: true })).toBe('CommandOrControl+K')
  })
  it('formats recorded and manually edited labels', () => {
    expect(formatAcceleratorLabel(DEFAULT_QUICK_ADD_SHORTCUT)).toBe('Ctrl + Shift + Space')
    expect(formatAcceleratorLabel(' CmdOrCtrl + Alt + K ')).toBe('Ctrl + Alt + K')
    expect(formatAcceleratorLabel('F1')).toBe('F1')
    expect(formatAcceleratorLabel('')).toBe('')
  })
})
