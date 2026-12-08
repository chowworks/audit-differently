/*
 * Review only (CLAUDE.md, "Design experiments"): a pill fixed at the bottom left that switches a page between the
 * options of one experiment, keeping the address's other parameters. Never leave it in a finished screen.
 */
import { Link, useLocation } from 'react-router-dom'

export function ReviewSwitch({
  param,
  options,
  current,
}: {
  param: string
  options: { key: string; label: string }[]
  current: string
}) {
  const { pathname, search, hash } = useLocation()
  const to = (key: string) => {
    const p = new URLSearchParams(search)
    p.set(param, key)
    return `${pathname}?${p.toString()}${hash}`
  }
  return (
    <nav
      aria-label="Review options"
      style={{
        position: 'fixed',
        left: 16,
        bottom: 16,
        zIndex: 60,
        display: 'flex',
        gap: 4,
        alignItems: 'center',
        padding: '6px 8px',
        borderRadius: 999,
        background: '#1f2a44',
        color: '#fff',
        fontSize: 13,
        boxShadow: '0 4px 14px rgba(0,0,0,.25)',
      }}
    >
      <span style={{ opacity: 0.7, padding: '0 6px' }}>{param}</span>
      {options.map((o) => (
        <Link
          key={o.key}
          to={to(o.key)}
          title={o.label}
          style={{
            padding: '3px 10px',
            borderRadius: 999,
            color: o.key === current ? '#1f2a44' : '#fff',
            background: o.key === current ? '#ffd166' : 'transparent',
            fontWeight: 600,
            textDecoration: 'none',
          }}
        >
          {o.key.toUpperCase()} · {o.label}
        </Link>
      ))}
    </nav>
  )
}
