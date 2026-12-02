import type { UiDensity } from '../shared/types'

export const densityOptions = [
  ['compact', '紧凑'], ['comfortable', '标准'], ['spacious', '舒展'],
] as const satisfies readonly (readonly [UiDensity, string])[]
