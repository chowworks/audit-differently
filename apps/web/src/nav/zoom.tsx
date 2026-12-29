import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { useMemberships } from '@/auth/memberships'
import { useNav } from './NavData'
import { outOf, placeOf, type Place } from './places'

/**
 * The zoom between levels: what you press grows into the page it opens, and Zoom out shrinks the page back into it.
 * The pages know nothing of it. Pressing a link is seen here first; if it leads a level deeper, its card (the nearest
 * `[data-zoom]`, table row, list item or card) is copied, and grows once the new address is on screen. A move to another
 * month or engagement at the same level only slides a little. Nothing moves with reduced motion on.
 */
const MS = 300
const EASE = 'cubic-bezier(.3,.7,.2,1)'
/** How long Zoom out waits for the page it goes back to, before it shows it without shrinking into anything. */
const WAIT = 900
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

interface Zoom {
  /** One level out; nothing at the top. */
  out: () => void
  /** Whether there is a level above this page. */
  canGoOut: boolean
  /** Goes to an address from a button, as a link would: `el` is what grows. */
  go: (to: string, el?: Element | null) => void
}
const ZoomContext = createContext<Zoom>({ out: () => {}, canGoOut: false, go: () => {} })
export const useZoom = () => useContext(ZoomContext)

/** What waits for the next address: the old page's picture, and where the press came from. */
interface Pending {
  kind: 'in' | 'side' | 'out'
  way: number
  old?: HTMLElement
  card?: HTMLElement
  from?: DOMRect
  /** Zoom out: what to shrink into, tried in order. */
  into?: string[]
  at: number
}

const cardOf = (el: Element) =>
  el.closest('[data-zoom]') ?? el.closest('tr, li, .ad-card, .ad-tile') ?? el

const sideWay = (a: Place, b: Place) =>
  a.engagementId === b.engagementId && a.workspaceId === b.workspaceId
    ? a.period && b.period
      ? Math.sign(b.period.localeCompare(a.period))
      : 0
    : 1

/** What on the page above opens this place, best first: its month's row, its engagement's, its workspace's card. */
const doorsTo = (p: Place): string[] =>
  [
    p.level === 3 && p.workspaceId && '[data-zoom="job"]',
    p.reportId && `[data-zoom~="report:${p.reportId}"]`,
    p.engagementId && `[data-zoom~="eng:${p.engagementId}"]`,
    p.engagementId && `a[href^="/engagements/${p.engagementId}"]`,
    p.workspaceId && p.level === 1 && `[data-zoom~="ws:${p.workspaceId}"]`,
  ].filter((x): x is string => !!x)

export function ZoomProvider({
  main,
  header,
  children,
}: {
  main: RefObject<HTMLElement>
  header: RefObject<HTMLElement>
  children: ReactNode
}) {
  const { place, engagements } = useNav()
  const memberships = useMemberships()
  const navigate = useNavigate()
  const location = useLocation()
  const type = useNavigationType()
  const pending = useRef<Pending | null>(null)
  const live = useRef<{ anims: Animation[]; bits: HTMLElement[] }>({ anims: [], bits: [] })
  /** Where each level was left, so Zoom out goes back to the same tab and the same height. */
  const kept = useRef(new Map<string, { to: string; y: number }>())
  const now = useRef({ place, engagements })
  now.current = { place, engagements }

  const settle = useCallback(() => {
    live.current.anims.forEach((a) => a.cancel())
    live.current.bits.forEach((b) => b.remove())
    live.current = { anims: [], bits: [] }
    if (main.current) main.current.style.zIndex = ''
  }, [main])
  const run = (el: Element, frames: Keyframe[], ms = MS) => {
    const a = el.animate(frames, { duration: ms, easing: EASE, fill: 'both' })
    live.current.anims.push(a)
    return a
  }
  const put = (el: HTMLElement) => {
    document.body.append(el)
    live.current.bits.push(el)
    return el
  }

  /** A picture of the page as it stands, fixed where it is. */
  const picture = useCallback(
    (z: number) => {
      const m = main.current!
      const q = m.getBoundingClientRect()
      const copy = m.cloneNode(true) as HTMLElement
      copy.removeAttribute('id')
      copy.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'))
      copy.querySelectorAll('.nv-was').forEach((x) => x.classList.remove('nv-was'))
      copy.querySelectorAll('.ad-backdrop').forEach((x) => x.remove())
      copy.inert = true
      copy.setAttribute('aria-hidden', 'true')
      copy.classList.add('nv-snap')
      Object.assign(copy.style, {
        left: `${q.left}px`,
        top: `${q.top}px`,
        width: `${q.width}px`,
        height: `${q.height}px`,
        zIndex: String(z),
        // Solid, so the page underneath (still loading, waiting to be zoomed into) never shows through it.
        backgroundColor: getComputedStyle(document.body).backgroundColor,
      })
      return copy
    },
    [main]
  )

  const keep = useCallback(() => {
    const p = now.current.place
    // A page outside the levels (Rule sets, Contact) is at level 0 too, but is never where a level was left: keeping it
    // would send Zoom out from a workspace back to it.
    if (p.other) return
    if (p.workspaceId || p.level === 0)
      kept.current.set(`${p.level}:${p.level === 0 ? '' : p.workspaceId}`, {
        to: window.location.pathname + window.location.search,
        y: window.scrollY,
      })
  }, [])

  /** Something at `to` is about to open from `el`: remember what the screen looks like, if the move is one to show. */
  const about = useCallback(
    (to: string, el?: Element | null) => {
      const url = new URL(to, window.location.origin)
      const from = now.current.place
      const next = placeOf(url.pathname, url.search, now.current.engagements ?? [])
      keep()
      settle()
      pending.current = null
      if (still() || !main.current) return
      if (next.other || from.other) return
      if (next.level > from.level && el) {
        const card = cardOf(el)
        const r = card.getBoundingClientRect()
        if (!r.width || !r.height) return
        const copy = card.cloneNode(true) as HTMLElement
        copy.inert = true
        copy.setAttribute('aria-hidden', 'true')
        copy.classList.add('nv-snap', 'nv-card')
        // A table row outside its table loses its columns; the box alone grows, then.
        const lone = card.tagName === 'TR'
        pending.current = {
          kind: 'in',
          way: 0,
          old: picture(5),
          card: lone ? undefined : copy,
          from: r,
          at: Date.now(),
        }
      } else if (next.level === from.level) {
        const way = sideWay(from, next)
        if (way) pending.current = { kind: 'side', way, at: Date.now() }
      }
    },
    [keep, main, picture, settle]
  )

  const go = useCallback(
    (to: string, el?: Element | null) => {
      about(to, el)
      navigate(to)
    },
    [about, navigate]
  )

  // Every link inside the app, seen before the router follows it.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return
      const url = new URL(a.href, window.location.origin)
      if (url.origin !== window.location.origin) return
      if (url.pathname === window.location.pathname && url.search === window.location.search) return
      about(url.pathname + url.search, a)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [about])

  const up = outOf(place, memberships, engagements ?? [])
  const out = useCallback(() => {
    if (!up) return
    const p = now.current.place
    const url = new URL(up, window.location.origin)
    const level = placeOf(url.pathname, url.search, now.current.engagements ?? []).level
    // A step opened over its own page (the match over Month End Close) goes back to that page, not to where the
    // workspace was last left.
    const over = url.pathname === window.location.pathname
    const was = over ? undefined : kept.current.get(`${level}:${level === 0 ? '' : p.workspaceId}`)
    settle()
    keep()
    const into = doorsTo(p)
    pending.current = {
      kind: 'out',
      way: 0,
      // With nothing above to shrink into (Rule sets, Contact), no picture: it would sit over the new page until the wait
      // runs out, both pages' words on top of each other.
      old: still() || !into.length ? undefined : picture(20),
      into,
      at: Date.now(),
    }
    // Back to the page it was opened from; with none (a link followed here), the level's own first page.
    navigate(was && level !== 2 ? was.to : up)
  }, [keep, navigate, picture, settle, up])

  const shown = useRef(location)
  useLayoutEffect(() => {
    if (shown.current === location) return
    const before = shown.current
    shown.current = location
    const p = pending.current
    pending.current = null
    const samePage = before.pathname === location.pathname
    const m = main.current
    if (!m) return
    const fresh = p && Date.now() - p.at < 4000 ? p : null
    if (!fresh) {
      if (type !== 'POP' && !samePage) window.scrollTo(0, 0)
      return
    }
    if (fresh.kind === 'side') {
      run(
        m,
        [
          { opacity: 0.15, transform: `translateX(${fresh.way * 26}px)` },
          { opacity: 1, transform: 'none' },
        ],
        180
      ).onfinish = settle
      return
    }
    if (fresh.kind === 'in') {
      window.scrollTo(0, 0)
      grow(m, fresh)
      return
    }
    shrink(m, fresh)

    /** The page's box and the card's, as the same shape at each end. */
    function shapes(q: DOMRect, r: DOMRect) {
      const top = header.current?.getBoundingClientRect().bottom ?? 0
      const t = Math.max(0, top - q.top)
      const vis = Math.max(0, Math.min(q.height, window.innerHeight - q.top))
      const k = r.width / q.width
      const paper = getComputedStyle(document.body).backgroundColor
      return {
        k,
        card: {
          transformOrigin: '0 0',
          transform: `translate(${r.left - q.left}px,${r.top - q.top - t * k}px) scale(${k})`,
          clipPath: `inset(${t}px 0px ${Math.max(0, q.height - t - r.height / k)}px 0px round ${12 / k}px)`,
          backgroundColor: '#fff',
        },
        full: {
          transformOrigin: '0 0',
          transform: 'none',
          clipPath: `inset(${t}px 0px ${Math.max(0, q.height - vis)}px 0px round 0px)`,
          backgroundColor: paper,
        },
        boxCard: {
          left: `${r.left}px`,
          top: `${r.top}px`,
          width: `${r.width}px`,
          height: `${r.height}px`,
        },
        boxFull: {
          left: `${q.left}px`,
          top: `${q.top + t}px`,
          width: `${q.width}px`,
          height: `${Math.max(0, vis - t)}px`,
        },
      }
    }
    function box() {
      const f = document.createElement('div')
      f.className = 'nv-box'
      return put(f)
    }
    function grow(page: HTMLElement, z: Pending) {
      const r = z.from!
      const q = page.getBoundingClientRect()
      const g = shapes(q, r)
      page.style.zIndex = '20'
      run(put(z.old!), [{ opacity: 1 }, { opacity: 0.25 }])
      run(box(), [g.boxCard, g.boxFull])
      if (z.card) {
        Object.assign(z.card.style, g.boxCard)
        run(put(z.card), [
          { transformOrigin: '0 0', transform: 'none', opacity: 1 },
          { opacity: 0, offset: 0.5 },
          {
            transformOrigin: '0 0',
            transform: `translate(${q.left - r.left}px,${q.top - r.top}px) scale(${1 / g.k})`,
            opacity: 0,
          },
        ])
      }
      run(page, [g.card, g.full]).onfinish = settle
    }
    function shrink(page: HTMLElement, z: Pending) {
      const p0 = placeOf(location.pathname, location.search, now.current.engagements ?? [])
      const y = kept.current.get(`${p0.level}:${p0.level === 0 ? '' : p0.workspaceId}`)?.y ?? 0
      const old = z.old && put(z.old)
      const until = Date.now() + WAIT
      const here = shown.current
      const find = () => {
        // The address moved on before the page came back (/overview sends you on to your workspace): drop the old
        // page's picture, or it stays drawn over the new page.
        if (shown.current !== here) {
          old?.remove()
          return
        }
        const el = z
          .into!.map((s) => main.current?.querySelector(s))
          .find((x): x is Element => !!x && x.getClientRects().length > 0)
        if (!el && Date.now() < until) {
          window.setTimeout(find, 40)
          return
        }
        window.scrollTo(0, y)
        if (!el) {
          settle()
          return
        }
        land(page, old, cardOf(el))
      }
      find()
    }
    function land(page: HTMLElement, old: HTMLElement | undefined, card: Element) {
      const low = card.getBoundingClientRect()
      const top = header.current?.getBoundingClientRect().bottom ?? 0
      if (low.top < top || low.bottom > window.innerHeight) card.scrollIntoView({ block: 'center' })
      const press = card.matches('a, button') ? card : card.querySelector('a, button')
      ;(press as HTMLElement | null)?.focus({ preventScroll: true })
      if (old && !still()) {
        const r = card.getBoundingClientRect()
        const q = old.getBoundingClientRect()
        const g = shapes(q, r)
        page.style.zIndex = '1'
        run(box(), [
          { ...g.boxFull, opacity: 1 },
          { opacity: 1, offset: 0.7 },
          { ...g.boxCard, opacity: 0 },
        ])
        run(page, [{ opacity: 0.25 }, { opacity: 1 }])
        run(old, [
          { ...g.full, opacity: 1 },
          { opacity: 1, offset: 0.45 },
          { ...g.card, opacity: 0 },
        ]).onfinish = settle
      }
      card.classList.add('nv-was')
      window.setTimeout(() => card.classList.add('nv-was-off'), 1800)
      window.setTimeout(() => card.classList.remove('nv-was', 'nv-was-off'), 2400)
    }
    // The helpers above read only refs and this location.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location])

  useEffect(() => settle, [settle])

  // Esc is Zoom out, unless something open on the page takes it first or a field is being typed in.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if ((e.target as Element | null)?.closest?.('input, select, textarea, [contenteditable]'))
        return
      if (document.querySelector('[role="dialog"], dialog[open], [role="menu"], .nv-pop')) return
      if (document.querySelector('main [aria-haspopup][aria-expanded="true"]')) return
      out()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [out])

  const value = useMemo(() => ({ out, canGoOut: !!up, go }), [go, out, up])
  return <ZoomContext.Provider value={value}>{children}</ZoomContext.Provider>
}
