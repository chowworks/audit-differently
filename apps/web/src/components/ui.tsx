import {
  Fragment,
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from '@/components/icons'
import { type CheckSeverity } from '@ad/types'
import { Link } from 'react-router-dom'

export type Tone = 'ok' | 'warn' | 'danger' | 'info' | 'muted' | 'accent'

/** Outlined, upper-case label in the tone's colour; `fill` for the state that must be seen first. */
export function Chip({
  tone,
  fill,
  children,
  title,
  className = '',
}: {
  tone: Tone
  fill?: boolean
  children: React.ReactNode
  title?: string
  className?: string
}) {
  return (
    <span
      title={title}
      className={`aud-chip aud-chip-${tone} ${fill ? 'aud-chip-fill' : ''} ${className}`}
    >
      {children}
    </span>
  )
}

export const severityTone: Record<CheckSeverity, Tone> = {
  blocker: 'danger',
  attention: 'warn',
  info: 'info',
}

export function Button({
  kind = 'secondary',
  size,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: 'primary' | 'secondary' | 'navy' | 'danger' | 'ghost'
  size?: 'sm'
}) {
  const kinds = {
    primary: 'aud-btn',
    secondary: 'aud-btn-secondary',
    navy: 'aud-btn aud-btn-navy',
    danger: 'aud-btn-secondary aud-btn-danger',
    ghost: 'aud-btn-quiet',
  }
  return (
    <button
      type="button"
      {...props}
      className={`${kinds[kind]} ${size === 'sm' ? 'aud-btn-sm' : ''} ${className}`}
    />
  )
}

export function Field({
  label,
  children,
  hint,
  error,
  required,
  className = '',
}: {
  label: string
  children: React.ReactNode
  hint?: string
  /** What is wrong with this field, in red under it (replaces the hint while it shows). */
  error?: string | null
  /** Marks the label with the usual asterisk. */
  required?: boolean
  className?: string
}) {
  return (
    <label className={`aud-field ${className}`}>
      <span>
        {label}
        {required && (
          <i className="aud-req" aria-label="required">
            *
          </i>
        )}
      </span>
      {children}
      {error ? (
        <small className="aud-field-error" role="alert">
          {error}
        </small>
      ) : (
        hint && <small>{hint}</small>
      )}
    </label>
  )
}

/** The tick an owner gives before someone outside the team may see records: what they confirm, and what is missing. */
export function ConfirmTick({
  checked,
  onChange,
  error,
  className = '',
  children,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  error?: string | null
  className?: string
  children: React.ReactNode
}) {
  return (
    <label className={`flex items-start gap-2 text-sm ${className}`}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1"
      />
      <span>
        <b>{children}</b>
        {error && (
          <small className="aud-field-error block" role="alert">
            {error}
          </small>
        )}
      </span>
    </label>
  )
}

export const inputClass = 'aud-input'

const fmtMoney = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** A dollar amount typed as people write it ("12,500" or "12500.5") and shown with separators and cents. */
export function MoneyInput({
  value,
  onChange,
  className = '',
  ...rest
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: number | null
  onChange: (v: number | null) => void
}) {
  const [text, setText] = useState(value == null ? '' : fmtMoney(value))
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused) setText(value == null ? '' : fmtMoney(value))
  }, [value, focused])
  const parse = (t: string) => {
    const n = Number(t.replace(/[^0-9.]/g, ''))
    return t.trim() === '' || !Number.isFinite(n) ? null : n
  }
  return (
    <span className="aud-money">
      <span aria-hidden="true">$</span>
      <input
        {...rest}
        inputMode="decimal"
        className={`aud-input ${className}`}
        value={text}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          setText(e.target.value)
          onChange(parse(e.target.value))
        }}
        onBlur={() => {
          setFocused(false)
          const n = parse(text)
          setText(n == null ? '' : fmtMoney(n))
          onChange(n)
        }}
      />
    </span>
  )
}

export function Card({
  id,
  icon,
  eyebrow,
  title,
  aside,
  children,
  className = '',
}: {
  /** An anchor a link can open the page at (`#id`). */
  id?: string
  /** A line icon before the title, on a page of cards that do different jobs (People). */
  icon?: IconName
  /** A small line over the title, e.g. "Don't miss a date". */
  eyebrow?: string
  title?: React.ReactNode
  aside?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section id={id} className={`aud-card ${className}`}>
      {(title || aside) && (
        <header className="aud-card-head">
          <div className={icon && 'aud-card-named'}>
            {icon && (
              <span className="aud-card-icon">
                <Icon name={icon} />
              </span>
            )}
            <div>
              {eyebrow && <p className="aud-eyebrow !mb-1">{eyebrow}</p>}
              <h2 className="aud-card-title">{title}</h2>
            </div>
          </div>
          {aside && <div className="aud-card-aside">{aside}</div>}
        </header>
      )}
      <div className="aud-card-body">{children}</div>
    </section>
  )
}

/** One of the numbers that matter, Learn Differently style: label, big value, a note. */
export function Tile({
  label,
  value,
  note,
  warn,
  progress,
  to,
}: {
  label: string
  value: React.ReactNode
  note?: React.ReactNode
  warn?: boolean
  /** 0 to 100: a bar under the value. */
  progress?: number
  /** Where the tile opens: the list behind its number. */
  to?: string
}) {
  const body = (
    <>
      <span className="aud-tile-label">
        {label}
        {to && (
          <span className="aud-tile-go" aria-hidden="true">
            ›
          </span>
        )}
      </span>
      <span className="aud-tile-value">{value}</span>
      {progress != null && (
        <span className="aud-progress my-1">
          <i style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} />
        </span>
      )}
      {note && <span className="aud-tile-note">{note}</span>}
    </>
  )
  const cls = `aud-tile ${warn ? 'aud-tile-warn' : ''}`
  return to ? (
    <Link to={to} className={`${cls} aud-tile-link`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  )
}

/**
 * Where a dialog opened inside this one shows itself: in its panel, in place of what opened it, never as a second
 * dialog on top (owner's rule, 2026-12-28; Workspace Settings). Null: a dialog opens over the page.
 */
export const DialogPanel = createContext<HTMLElement | null>(null)

/** What Tab can reach inside a dialog, in order. */
const TABBABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  'iframe',
  '[tabindex]',
]
  .map((s) => `${s}:not([tabindex="-1"])`)
  .join(', ')

/** The stops Tab makes inside a box: shown ones only, and a radio group once (at its chosen radio, else its first). */
function tabStops(box: HTMLElement) {
  const all = [...box.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    // A field a disabled fieldset holds (while it saves) matches no [disabled] of its own, but takes no focus.
    (el) => el.getClientRects().length > 0 && !el.closest('[inert]') && !el.matches(':disabled')
  )
  const groups = new Map<string, HTMLInputElement>()
  for (const el of all)
    if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
      const was = groups.get(el.name)
      if (!was || (!was.checked && el.checked)) groups.set(el.name, el)
    }
  return all.filter(
    (el) =>
      !(el instanceof HTMLInputElement && el.type === 'radio' && el.name) ||
      groups.get(el.name) === el
  )
}

/**
 * Tab and Shift+Tab go round inside the dialog on top instead of leaving it for the page behind (#118), and bring the
 * focus back into it if it was lost (the focused button removed its own row, or a field went disabled while saving).
 */
function trapTab(e: KeyboardEvent, box: HTMLElement) {
  const stops = tabStops(box)
  const at = document.activeElement as HTMLElement | null
  const go = (el: HTMLElement) => {
    e.preventDefault()
    el.focus()
  }
  if (!stops.length) return go(box)
  const first = stops[0]
  const last = stops[stops.length - 1]
  if (!at || !box.contains(at)) return go(e.shiftKey ? last : first)
  const inGroup = (el: HTMLElement) =>
    el === at ||
    (at instanceof HTMLInputElement &&
      at.type === 'radio' &&
      el instanceof HTMLInputElement &&
      el.name === at.name)
  if (e.shiftKey && (at === box || inGroup(first))) go(last)
  else if (!e.shiftKey && inGroup(last)) go(first)
}

/** The dialogs drawn over the page (not in a panel), the last on top: the one that keeps Tab inside it. */
const openOverlays: HTMLElement[] = []

/** The dialogs open now, the last on top: the one Escape closes. */
const openDialogs: object[] = []

export function Modal({
  title,
  onClose,
  children,
  wide,
  full,
  className = '',
}: {
  title: string
  /** Left out when the dialog must only be closed by its own button (e.g. a one-time link to copy). */
  onClose?: () => void
  children: React.ReactNode
  wide?: boolean
  /** As wide as the screen allows, for a grid with several columns to fill in. */
  full?: boolean
  /** One dialog's own look (the verification model's navy header). */
  className?: string
}) {
  // Escape closes the top dialog only: one opened over another (a modification's detail over Manage Budget) goes back
  // to the one below, keeping its search and filters.
  const close = useRef(onClose)
  close.current = onClose
  const panel = useContext(DialogPanel)
  const box = useRef<HTMLElement>(null)
  const titleId = useId()
  // What had the focus as it opened, read while it is first drawn: a field inside it may take the focus before any
  // effect runs (autoFocus).
  const [opener] = useState(() => document.activeElement as HTMLElement | null)
  useEffect(() => {
    const me = {}
    openDialogs.push(me)
    const onKey = (e: KeyboardEvent) =>
      e.key === 'Escape' && openDialogs[openDialogs.length - 1] === me && close.current?.()
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      openDialogs.splice(openDialogs.indexOf(me), 1)
    }
  }, [])
  // The keyboard goes with it (#118): focus moves into the dialog as it opens (to a field it puts the cursor in, else
  // the dialog itself, so a screen reader reads its title), and back to what opened it as it closes, or to the dialog
  // it was opened from when that is gone.
  useEffect(() => {
    const el = box.current
    if (!el) return
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true })
    const below = el.parentElement?.closest<HTMLElement>('.aud-modal, .aud-panel') ?? null
    const overlay = !panel
    if (overlay) openOverlays.push(el)
    const onKey = (e: KeyboardEvent) =>
      e.key === 'Tab' && openOverlays[openOverlays.length - 1] === el && trapTab(e, el)
    // Tab inside a page frame (a Word file's pages) never reaches the listener above, so focus that lands on the page
    // behind, past the frame, is brought back to the dialog's first stop. Another dialog (a tip over it) keeps it.
    const onFocus = (e: FocusEvent) => {
      const to = e.target
      if (openOverlays[openOverlays.length - 1] !== el || !(to instanceof Element)) return
      if (el.contains(to)) return
      const other = to.closest<HTMLElement>('[role="dialog"]')
      if (other && !openOverlays.includes(other)) return
      ;(tabStops(el)[0] ?? el).focus({ preventScroll: true })
    }
    if (overlay) {
      window.addEventListener('keydown', onKey, true)
      document.addEventListener('focusin', onFocus, true)
    }
    return () => {
      if (overlay) {
        window.removeEventListener('keydown', onKey, true)
        document.removeEventListener('focusin', onFocus, true)
        openOverlays.splice(openOverlays.indexOf(el), 1)
      }
      const back =
        opener?.isConnected && !el.contains(opener) && !opener.closest('[inert]') ? opener : below
      back?.focus({ preventScroll: true })
    }
  }, [opener, panel])
  // It starts at its top, and closing it goes back to where the person was.
  useLayoutEffect(() => {
    const scroller = panel?.closest('.aud-modal-body')
    if (!scroller) return
    const was = scroller.scrollTop
    scroller.scrollTop = 0
    return () => void requestAnimationFrame(() => (scroller.scrollTop = was))
  }, [panel])
  if (panel)
    return createPortal(
      <section
        ref={box}
        tabIndex={-1}
        className={`aud-panel ${wide || full ? '' : 'aud-panel-form'} ${className}`}
        aria-labelledby={titleId}
      >
        {onClose && (
          <button type="button" className="aud-linkbtn" onClick={onClose}>
            ← Back
          </button>
        )}
        <h3 id={titleId} className="aud-modal-title">
          {title}
        </h3>
        {children}
      </section>,
      panel
    )
  return (
    // A click on the dimmed page closes it, as Escape and the ✕ do for the keyboard.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div className="aud-backdrop" onClick={() => onClose?.()}>
      {/* A click inside stays inside; the keyboard's Tab is kept inside by trapTab. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
      <div
        ref={box as React.RefObject<HTMLDivElement>}
        tabIndex={-1}
        className={`aud-modal ${wide ? 'aud-modal-wide' : ''} ${full ? 'aud-modal-full' : ''} ${className}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        {/* Not a <header>: inside a dialog that would be a second banner for the page. */}
        <div className="aud-modal-head">
          <h2 id={titleId} className="aud-modal-title">
            {title}
          </h2>
          {onClose && (
            <button type="button" className="aud-modal-close" onClick={onClose} aria-label="Close">
              ✕
            </button>
          )}
        </div>
        <div className="aud-modal-body">{children}</div>
      </div>
    </div>
  )
}

export function Notice({
  tone = 'info',
  fade = false,
  children,
}: {
  tone?: 'ok' | 'danger' | 'warn' | 'info'
  /** A "that worked" message: it fades after a few seconds. A warning or a standing state stays. */
  fade?: boolean
  children: React.ReactNode
}) {
  const [shown, setShown] = useState(true)
  const text = typeof children === 'string' ? children : null
  useEffect(() => {
    setShown(true)
    if (!fade) return
    const t = setTimeout(() => setShown(false), 4000)
    return () => clearTimeout(t)
  }, [fade, text])
  return (
    <p className={`aud-quiet aud-quiet-${tone} ${shown ? '' : 'aud-quiet-gone'}`} role="status">
      {tone === 'ok' && <span aria-hidden="true">✓ </span>}
      {children}
    </p>
  )
}

/**
 * A short confirmation beside the button that did it ("Renamed", "List saved"): a green check that fades after a
 * few seconds. `at` changes on every save (a timestamp), so saving twice shows it again.
 */
export function SavedMark({ at, children }: { at: number | null; children: React.ReactNode }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!at) return
    setShown(true)
    const t = setTimeout(() => setShown(false), 4000)
    return () => clearTimeout(t)
  }, [at])
  return (
    <span className={`aud-saved${shown ? ' aud-saved-on' : ''}`} role="status" aria-live="polite">
      {shown && (
        <>
          <span className="aud-saved-check" aria-hidden="true">
            ✓
          </span>
          {children}
        </>
      )}
    </span>
  )
}

/**
 * What went wrong, as the one red line at the top of a form, a dialog or a section (docs/ui-design-rules.md, "Messages, tips and
 * notes on screen"): never a box. A problem with one field goes beside that field instead (`Field`'s `error`).
 */
export function ErrorNote({
  message,
  items,
}: {
  message: string | null
  /** Every problem, listed under the message in the same band: what is wrong and where (a file's rows). */
  items?: string[]
}) {
  if (!message) return null
  if (!items?.length)
    return (
      <p className="aud-error" role="alert">
        <span aria-hidden="true">⚠️</span>
        <span>{message}</span>
      </p>
    )
  return (
    <div className="aud-error" role="alert">
      <span aria-hidden="true">⚠️</span>
      <div>
        <p className="m-0">{message}</p>
        <ul className="m-0 mt-1 grid list-disc gap-0.5 pl-5">
          {items.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/**
 * An email address that wraps where it reads well, before the @ and after each dot (a hyphen already allows it), so a
 * narrow table column never breaks it mid-word or widens past its card.
 */
export function EmailText({ value }: { value: string }) {
  return (
    <>
      {value.split(/(?=@)|(?<=\.)/).map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          {part}
        </Fragment>
      ))}
    </>
  )
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="aud-empty">{children}</p>
}

/**
 * A flow's steps, as the month page's stepper: each done step green with its number and a ✓ before its name, the
 * current one outlined in navy, the rest grey. The last step counts as done once reached, unless it is work still to do
 * (`lastDone` false: the workspace payroll's Expenses step).
 */
export function Stepper<S extends string>({
  steps,
  current,
  lastDone = true,
}: {
  steps: readonly S[]
  current: S
  lastDone?: boolean
}) {
  const at = steps.indexOf(current)
  const last = lastDone && at === steps.length - 1
  return (
    <ol className="aud-stepper" aria-label="Steps">
      {steps.map((s, i) => {
        const state = i < at || last ? 'done' : i === at ? 'current' : 'todo'
        return (
          <li
            key={s}
            className={`aud-stepper-${state}`}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span className="aud-stepper-mark" aria-hidden="true">
              {i + 1}
            </span>
            <span className="aud-stepper-label">
              {state === 'done' && (
                <span className="aud-stepper-check" aria-hidden="true">
                  ✓{' '}
                </span>
              )}
              {s}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** The full demo workspace's mark (as Learn Differently's): fictional data that shows every feature. */
export function FullDemoChip() {
  return (
    <span className="aud-demo" title="Full demo: fictional data that shows every feature">
      <span aria-hidden="true">⭐ </span>Full demo
    </span>
  )
}

/**
 * "Skip to main content" (#118): the first stop for Tab on every page, so a keyboard or screen reader user can pass
 * the header's links in one key. Hidden until it has the focus; it moves the focus to the page's `<main id="main">`.
 */
export function SkipLink({ to = 'main' }: { to?: string }) {
  return (
    <a
      href={`#${to}`}
      className="aud-skip"
      onClick={(e) => {
        const main = document.getElementById(to)
        if (!main) return
        e.preventDefault()
        main.focus()
        main.scrollIntoView()
      }}
    >
      Skip to main content
    </a>
  )
}
