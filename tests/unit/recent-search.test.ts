import { expect, it } from 'vitest'
import { addRecentSearch, clearRecentSearches, loadRecentSearches, RECENT_SEARCH_KEY, saveRecentSearches } from '../../src/shared/recentSearch'

it('trims, moves case-insensitive matches to the front and keeps five searches', () => {
  const recent = Object.freeze(['A', 'B', 'C', 'D', 'E'])
  expect(addRecentSearch(recent, '  f ')).toEqual(['f', 'A', 'B', 'C', 'D'])
  expect(addRecentSearch(recent, ' b ')).toEqual(['b', 'A', 'C', 'D', 'E'])
  for (const query of ['  ', '  > action']) expect(addRecentSearch(recent, query)).toEqual(recent)
})

it('saves, loads and clears only the recent-search key', () => {
  const values = new Map<string, string>([['unrelated', 'keep']])
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  }
  expect(loadRecentSearches(storage)).toEqual([])
  saveRecentSearches(['明天', '#工作'], storage)
  expect(values.get(RECENT_SEARCH_KEY)).toBe('["明天","#工作"]')
  expect(loadRecentSearches(storage)).toEqual(['明天', '#工作'])
  clearRecentSearches(storage)
  expect(loadRecentSearches(storage)).toEqual([])
  expect([...values.keys()]).toEqual(['unrelated'])
})

it('recovers from malformed history and denied storage access', () => {
  for (const raw of ['{', '{}', 'null', '42']) expect(loadRecentSearches({ getItem: () => raw })).toEqual([])
  expect(loadRecentSearches({ getItem: () => '[" A ",null,3,"a","",">ignore","B"]' })).toEqual(['A', 'B'])
  const denied = () => { throw new Error('Storage unavailable') }
  expect(loadRecentSearches({ getItem: denied })).toEqual([])
  expect(() => saveRecentSearches(['hi'], { setItem: denied })).not.toThrow()
  expect(() => clearRecentSearches({ removeItem: denied })).not.toThrow()
})
