import { describe, expect, it } from 'vitest'
import { clampMenuPosition } from '../../src/renderer/TaskContextMenu'

describe('clampMenuPosition', () => {
  it('keeps the pointer position inside the padded viewport', () => {
    expect(clampMenuPosition(100, 80, 200, 320, 800, 600)).toEqual({ x: 100, y: 80 })
    expect(clampMenuPosition(-5, 2, 200, 320, 800, 600)).toEqual({ x: 12, y: 12 })
  })
  it('leaves room at the right and bottom edges', () => {
    expect(clampMenuPosition(798, 597, 200, 320, 800, 600)).toEqual({ x: 588, y: 268 })
  })
  it('anchors oversized menus at the leading padding for scrolling', () => {
    expect(clampMenuPosition(42, 60, 200, 320, 96, 100)).toEqual({ x: 12, y: 12 })
  })
})
