export interface SafeNoteLink {
  url: string
  label: string
}

function parseExternalUrl(raw: string): URL | null {
  // URL accepts and repairs missing slashes, backslashes and embedded control characters.
  if (typeof raw !== 'string' || !/^https?:\/\/[^/?#]/i.test(raw) || /[\s\\\u0000-\u001f\u007f]/u.test(raw)) return null
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

export function isSafeExternalUrl(raw: string): boolean {
  return parseExternalUrl(raw) !== null
}

function trimProse(raw: string): string {
  let end = raw.length
  let surplus = (raw.match(/\)/g)?.length ?? 0) - (raw.match(/\(/g)?.length ?? 0)
  while (end > 0) {
    const char = raw[end - 1]
    if (char === ')' && surplus > 0) surplus--
    else if (!'.,;:!?'.includes(char)) break
    end--
  }
  return raw.slice(0, end)
}

export function extractSafeLinks(text = ''): SafeNoteLink[] {
  const links: SafeNoteLink[] = []
  const seen = new Set<string>()
  for (const match of text.matchAll(/\bhttps?:\/\/[^\s<>"'“”‘’【】（）「」《》。，；：！？]+/gi)) {
    const url = trimProse(match[0])
    const parsed = parseExternalUrl(url)
    if (!parsed || seen.has(parsed.href)) continue
    seen.add(parsed.href)
    const path = parsed.pathname.replace(/\/$/, '')
    const label = parsed.host + (path.length > 32 ? path.slice(0, 31) + '…' : path)
    links.push({ url, label })
    if (links.length === 6) break
  }
  return links
}
