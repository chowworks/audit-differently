import { Link, useLocation } from 'react-router-dom'

/**
 * Review only (CLAUDE.md "Design experiments"): a pill fixed at the bottom left that flips a page between design
 * options behind one query parameter. Never leave it in a finished screen.
 */
export function ReviewSwitch({
  param,
  options,
}: {
  param: string
  options: { value: string; label: string }[]
}) {
  const { pathname, search } = useLocation()
  const current = new URLSearchParams(search).get(param) ?? options[0].value
  const to = (value: string) => {
    const p = new URLSearchParams(search)
    p.set(param, value)
    return `${pathname}?${p.toString()}`
  }
  return (
    <nav
      aria-label="Design options"
      style={{
        position: 'fixed',
        left: 16,
        bottom: 16,
        zIndex: 9000,
        display: 'flex',
        gap: 4,
        padding: 4,
        borderRadius: 999,
        background: '#0b1f2e',
        boxShadow: '0 8px 24px rgba(0,0,0,.25)',
      }}
    >
      {options.map((o) => (
        <Link
          key={o.value}
          to={to(o.value)}
          style={{
            padding: '6px 12px',
            borderRadius: 999,
            fontSize: 12,
            fontWeight: 700,
            color: current === o.value ? '#0b1f2e' : '#fff',
            background: current === o.value ? '#fff' : 'transparent',
          }}
        >
          {o.label}
        </Link>
      ))}
    </nav>
  )
}
