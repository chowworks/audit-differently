import { Link, useLocation, useSearchParams } from 'react-router-dom'

/**
 * REVIEW ONLY: a pill fixed at the bottom left that flips a design experiment's `?<param>=` between its options,
 * keeping the page's other parameters. Never leave it in a finished screen (CLAUDE.md, "Design experiments").
 */
export function ReviewSwitch({
  param,
  options,
}: {
  param: string
  options: { value: string; label: string }[]
}) {
  const [params] = useSearchParams()
  const { pathname } = useLocation()
  const current = params.get(param) ?? options[0]?.value
  const href = (value: string) => {
    const next = new URLSearchParams(params)
    next.set(param, value)
    return `${pathname}?${next.toString()}`
  }
  return (
    <nav
      aria-label="Design options (review only)"
      style={{
        position: 'fixed',
        left: 16,
        bottom: 16,
        zIndex: 60,
        display: 'flex',
        gap: 4,
        padding: 4,
        borderRadius: 999,
        background: '#0b1f2e',
        boxShadow: '0 4px 16px rgba(0,0,0,.25)',
        fontSize: 13,
        fontWeight: 700,
      }}
    >
      {options.map((o) => (
        <Link
          key={o.value}
          to={href(o.value)}
          replace
          preventScrollReset
          style={{
            padding: '6px 12px',
            borderRadius: 999,
            textDecoration: 'none',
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
