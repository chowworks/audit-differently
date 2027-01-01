// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { PlanTour } from './PlanTour'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => vi.restoreAllMocks())

it('starts on the first step when the first frame is timed a moment before it started', () => {
  // A browser's frame time is when the frame began, which can be just before the tour's own start.
  vi.spyOn(performance, 'now').mockReturnValue(1000)
  let frames = 0
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    if (frames++ === 0) cb(990)
    return frames
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  const host = document.createElement('div')
  const root = createRoot(host)
  act(() => root.render(<PlanTour onDone={() => {}} />))
  expect(host.querySelector('.pt-h')?.textContent).toBe('1. Drag a remaining month up or down')
  act(() => root.unmount())
})
