import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { createEmptyAppData, parseStoredAppData, validateAndNormalizeAppData } from '../../shared/validation'
import type { AppData } from '../../shared/types'
import { nativeStorage } from './nativeCommit'

type Slot = 'data' | 'bak'
const files = { data: 'dayclear-data.json', bak: 'dayclear-data.bak.json' }
const directory = Directory.Data
const encoding = Encoding.UTF8

export function mobileStorage(native: boolean) {
  async function read(slot: Slot) {
    if (!native) return localStorage.getItem('dayclear:v1:' + slot)
    try {
      const { data } = await Filesystem.readFile({ directory, encoding, path: files[slot] })
      if (typeof data !== 'string') throw Error('Expected UTF-8 file')
      return data
    } catch (error) {
      if ((error as { code?: string }).code === 'OS-PLUG-FILE-0008') return null
      throw error
    }
  }
  function parse(text: string | null) {
    if (text === null) return null
    const parsed = parseStoredAppData(text)
    if (parsed.ok) return parsed.data
    if (parsed.reason === 'unsupported_version') throw Error(parsed.error)
    return null
  }
  async function replace(data: AppData, previous: string | null) {
    const text = JSON.stringify(data, null, 2) + '\n'
    if (native) {
      const temp = 'dayclear-data.tmp.json'
      await Filesystem.writeFile({ directory, encoding, path: temp, data: text })
      if (previous !== null) await Filesystem.writeFile({ directory, encoding, path: files.bak, data: previous })
      await nativeStorage.commit()
    } else {
      if (previous !== null) localStorage.setItem('dayclear:v1:bak', previous)
      localStorage.setItem('dayclear:v1:data', text)
    }
    return data
  }
  return {
    async load() {
      const primary = await read('data'), current = parse(primary)
      if (current) return current
      const backup = parse(await read('bak'))
      if (!backup && primary === null) return createEmptyAppData()
      if (primary !== null) {
        const path = 'dayclear-data.corrupt.' + Date.now() + '.json'
        if (native) await Filesystem.writeFile({ directory, encoding, path, data: primary })
        else localStorage.setItem(path, primary)
      }
      return replace(backup ?? createEmptyAppData(), null)
    },
    async save(data: AppData) {
      const primary = await read('data')
      return replace(validateAndNormalizeAppData(data), parse(primary) ? primary : null)
    },
  }
}
