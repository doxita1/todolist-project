import type { Locator } from '@playwright/test'

// Give each preview interaction its own clipboard payload across parallel workers.
export async function dispatchPaste(input: Locator, raw: string) {
  await input.focus()
  return input.evaluate((el, text) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    return el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  }, raw)
}
