export const RECENT_SEARCH_KEY = 'dayclear.recent-searches.v1'
export const MAX_RECENT_SEARCHES = 5

function cleanRecentSearches(items: readonly unknown[]): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    if (typeof item !== 'string') continue
    const query = item.trim()
    const key = query.toLowerCase()
    if (!query || query.startsWith('>') || seen.has(key)) continue
    result.push(query)
    seen.add(key)
    if (result.length === MAX_RECENT_SEARCHES) break
  }
  return result
}

export function addRecentSearch(existing: readonly string[], query: string): string[] {
  return cleanRecentSearches([query, ...existing])
}

export function loadRecentSearches(storage?: Pick<Storage, 'getItem'>): string[] {
  try {
    const raw = (storage ?? globalThis.localStorage).getItem(RECENT_SEARCH_KEY)
    const items: unknown = raw && JSON.parse(raw)
    return Array.isArray(items) ? cleanRecentSearches(items) : []
  } catch {
    return []
  }
}

export function saveRecentSearches(items: readonly string[], storage?: Pick<Storage, 'setItem'>): void {
  try {
    const target = storage ?? globalThis.localStorage
    target.setItem(RECENT_SEARCH_KEY, JSON.stringify(cleanRecentSearches(items)))
  } catch {
    // Storage can be unavailable or full. Search still works in memory.
  }
}

export function clearRecentSearches(storage?: Pick<Storage, 'removeItem'>): void {
  try {
    const target = storage ?? globalThis.localStorage
    target.removeItem(RECENT_SEARCH_KEY)
  } catch {
    // Keep the current palette usable when storage is unavailable.
  }
}
