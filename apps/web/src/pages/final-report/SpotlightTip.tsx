import { useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'

/**
 * A one-time spotlight (#236, Chow, 2026-12-22): the page dims except the element `target` names, which glows, and a
 * bubble beside it, with a pointer to it, says what happened there. It follows the element as the page scrolls or
 * resizes. Escape, a click on the dimmed page or the button closes it.
 */
export function SpotlightTip({
  target,
  title,
  children,
  action = 'Got it',
  onDone,
}: {
  /** A CSS selector for the element to light up. */
  target: string
  title: string
  children: React.ReactNode
  action?: string
  onDone: () => void
}) {
  const [box, setBox] = useState<DOMRect | null>(null)

  useLayoutEffect(() => {
    let frame = 0
    const measure = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const el = document.querySelector(target)
        setBox(el ? el.getBoundingClientRect() : null)
      })
    }
    measure()
    window.addEventListener('scroll', measure, true)
    window.addEventListener('resize', measure)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', measure, true)
      window.removeEventListener('resize', measure)
    }
  }, [target])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onDone()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onDone])

  if (!box) return null
  const pad = 10
  const hole = {
    top: box.top - pad,
    left: box.left - pad,
    width: box.width + 2 * pad,
    height: box.height + 2 * pad,
  }
  // The bubble goes above the lit element when there is room, else below it; its pointer sits near the left.
  const above = hole.top > 240
  const left = Math.max(16, Math.min(hole.left + 24, window.innerWidth - 400))
  const bubble: React.CSSProperties = above
    ? { left, bottom: window.innerHeight - hole.top + 18 }
    : // Kept on screen when the lit element runs past the bottom of the window.
      { left, top: Math.max(16, Math.min(hole.top + hole.height + 18, window.innerHeight - 240)) }

  // Drawn on the body: a parent with a transform (the page's entrance) would hold a fixed layer inside itself.
  return createPortal(
    <div className="sp-layer" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="sp-catch" aria-label="Close" onClick={onDone} />
      {/* Four dimmed panes around the lit element (a huge box-shadow is not drawn by every browser). */}
      <div
        className="sp-dim"
        style={{ top: 0, left: 0, right: 0, height: Math.max(0, hole.top) }}
      />
      <div
        className="sp-dim"
        style={{ top: hole.top + hole.height, left: 0, right: 0, bottom: 0 }}
      />
      <div
        className="sp-dim"
        style={{ top: hole.top, left: 0, width: Math.max(0, hole.left), height: hole.height }}
      />
      <div
        className="sp-dim"
        style={{ top: hole.top, left: hole.left + hole.width, right: 0, height: hole.height }}
      />
      <div className="sp-hole" style={hole} aria-hidden="true" />
      <div className={`sp-bubble ${above ? 'sp-above' : 'sp-below'}`} style={bubble}>
        <span className="sp-pointer" aria-hidden="true" />
        <p className="sp-title">{title}</p>
        <div className="sp-text">{children}</div>
        <div className="sp-foot">
          <button type="button" className="sp-done" onClick={onDone} autoFocus>
            {action}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
