export const DEFAULT_QUICK_ADD_SHORTCUT = 'CommandOrControl+Shift+Space'

type ShortcutEvent = {
  key: string
  code?: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

const keyNames = new Map(Object.entries({
  ' ': 'Space', Spacebar: 'Space', Space: 'Space',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  '+': 'Plus', '-': 'Minus', NumpadAdd: 'Plus', NumpadSubtract: 'Minus', NumpadEnter: 'Enter',
  Minus: 'Minus', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
  BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backquote: '`',
}))

export function keyboardEventToAccelerator(event: ShortcutEvent): string | null {
  const { key, code = '', ctrlKey, metaKey, altKey, shiftKey } = event
  if (/^(Control|Shift|Alt|AltGraph|Meta|OS|Escape|Tab|Dead|Process)$/.test(key)) return null
  const functionKey = /^F(?:[1-9]|1[0-2])$/.test(key)
  if (!ctrlKey && !metaKey && !altKey && !functionKey) return null

  let primary = keyNames.get(key)
  if (!primary) {
    if (functionKey || /^(Home|End|PageUp|PageDown|Insert|Delete|Backspace|Enter)$/.test(key)) primary = key
    else if (/^[a-z]$/i.test(key)) primary = key.toUpperCase()
    else if (/^(?:Digit|Numpad)[0-9]$/.test(code)) primary = code.slice(-1)
    else if (/^Key[A-Z]$/.test(code)) primary = code.slice(3)
    else primary = keyNames.get(code) ?? (/^[0-9=,./\\;'\[\]`]$/.test(key) ? key : undefined)
  }
  if (!primary) return null
  return [ctrlKey || metaKey ? 'CommandOrControl' : '', altKey ? 'Alt' : '', shiftKey ? 'Shift' : '', primary]
    .filter(Boolean).join('+')
}

export function formatAcceleratorLabel(accelerator: string): string {
  return accelerator.split('+').map(part => part.trim().replace(/^(?:CommandOrControl|CmdOrCtrl|Control)$/i, 'Ctrl'))
    .filter(Boolean).join(' + ')
}
