import { Link, useLocation } from 'react-router-dom'

/**
 * Review only (CLAUDE.md, "Design experiments"): a pill at the bottom left that flips `param` between options on the
 * real page, keeping the other parameters. Never left in a finished screen.
 */
export function ReviewSwitch({ param, options }: { param: string; options: [string, string][] }) {
  const { pathname, search } = useLocation()
  const q = new URLSearchParams(search)
  const now = q.get(param) ?? options[0]![0]
  return (
    <div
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
        boxShadow: '0 6px 20px rgba(0,0,0,.25)',
        fontSize: 13,
      }}
    >
      {options.map(([key, words]) => {
        const to = new URLSearchParams(search)
        to.set(param, key)
        return (
          <Link
            key={key}
            to={`${pathname}?${to}`}
            style={{
              padding: '6px 12px',
              borderRadius: 999,
              color: key === now ? '#0b1f2e' : '#fff',
              background: key === now ? '#fff' : 'transparent',
              fontWeight: 600,
              textDecoration: 'none',
            }}
          >
            {words}
          </Link>
        )
      })}
    </div>
  )
}
