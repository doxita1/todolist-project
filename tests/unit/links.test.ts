import { describe, expect, it } from 'vitest'
import { extractSafeLinks, isSafeExternalUrl } from '../../src/shared/domain'

describe('safe links in notes', () => {
  it('separates Chinese prose and removes trailing punctuation without breaking balanced paths', () => {
    const repo = 'https://github.com/doxita1/todolist-project'
    expect(extractSafeLinks('参考 ' + repo + '。）再读《http://docs.example.com/spec》')).toEqual([
      { url: repo, label: 'github.com/doxita1/todolist-project' },
      { url: 'http://docs.example.com/spec', label: 'docs.example.com/spec' },
    ])
    for (const suffix of ['.,;:!?)', '】）」》。，；！？']) {
      expect(extractSafeLinks('https://example.org/wiki/Foo_(bar)' + suffix)[0].url).toBe('https://example.org/wiki/Foo_(bar)')
    }
  })

  it('deduplicates equivalent destinations in first-seen order and stops at six distinct links', () => {
    const urls = Array.from({ length: 8 }, (_, i) => 'https://example.com/' + i)
    const links = extractSafeLinks(['https://EXAMPLE.COM:443/0', ...urls].join('\n'))
    expect(links.map(link => link.url)).toEqual(['https://EXAMPLE.COM:443/0', ...urls.slice(1, 6)])
  })

  it('keeps the full destination while abbreviating the visible path and hiding the query', () => {
    const url = 'https://docs.example.com/' + 'chapter-'.repeat(12) + '?page=2#first'
    const [link] = extractSafeLinks(url)
    expect(link.url).toBe(url)
    expect(link.label).toMatch(/^docs\.example\.com\/chapter-.+…$/u)
    expect(link.label.length).toBeLessThan(50)
    expect(extractSafeLinks('https://example.com/?page=2')[0].label).toBe('example.com')
  })

  it('rejects non-web schemes, malformed authorities, controls and relative URLs', () => {
    expect(extractSafeLinks()).toEqual([])
    for (const raw of ['javascript:alert(1)', 'file:///C:/Windows', 'data:text/html,<b>abc</b>',
      'vbscript:msgbox(1)', '//example.com', 'https:example.com', 'https:///example.com', 'http://[bad',
      'https://', 'https://?q=x', 'https://example.com:99999', 'https://exa\nmple.com', 'https:\\\\example.com']) {
      expect(isSafeExternalUrl(raw)).toBe(false)
    }
    expect(extractSafeLinks('javascript:alert(1) file:///C:/Windows data:text/html,... vbscript:msgbox(1) https://[bad')).toEqual([])
    expect(isSafeExternalUrl('HTTP://localhost:5173/a?q=1#b')).toBe(true)
    expect(isSafeExternalUrl('https://[::1]/')).toBe(true)
  })
})
