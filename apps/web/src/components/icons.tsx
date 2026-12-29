/** Small line icons, drawn once, in the current text colour. */
export type IconName =
  | 'briefcase'
  | 'people'
  | 'sliders'
  | 'gear'
  | 'key'
  | 'pencil'
  | 'shield'
  | 'mail'
  | 'calendar'
  | 'building'
  | 'file'
  | 'check'
  | 'chart'
  | 'info'
  | 'clipboard'
  | 'search'
  | 'plus'

const PATHS: Record<IconName, React.ReactNode> = {
  briefcase: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 12h18" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.5a3 3 0 0 1 0 6M21 20c0-2.6-1.6-4.8-4-5.6" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M9.86 4.92L10.23 2.16L13.77 2.16L14.14 4.92A7.4 7.4 0 0 1 17.07 6.61L17.07 6.61L19.64 5.55L21.41 8.61L19.20 10.31A7.4 7.4 0 0 1 19.20 13.69L19.20 13.69L21.41 15.39L19.64 18.45L17.07 17.39A7.4 7.4 0 0 1 14.14 19.08L14.14 19.08L13.77 21.84L10.23 21.84L9.86 19.08A7.4 7.4 0 0 1 6.93 17.39L6.93 17.39L4.36 18.45L2.59 15.39L4.80 13.69A7.4 7.4 0 0 1 4.80 10.31L4.80 10.31L2.59 8.61L4.36 5.55L6.93 6.61A7.4 7.4 0 0 1 9.86 4.92z" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="14" r="4" />
      <path d="M11 11l9-7M16 6l2 2M13 9l2 2" />
    </>
  ),
  pencil: (
    <>
      <path d="M4 20l4-1 11-11-3-3L5 16l-1 4z" />
      <path d="M13 7l3 3" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  building: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="1.5" />
      <path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2M10 21v-3h4v3" />
    </>
  ),
  file: (
    <>
      <path d="M7 3h7l5 5v13H7z" />
      <path d="M14 3v5h5M10 13h5M10 17h5" />
    </>
  ),
  check: <path d="M5 12l4 4 10-10" />,
  plus: <path d="M12 5v14M5 12h14" />,
  chart: (
    <>
      <path d="M4 4v16h16" />
      <path d="M7 15l4-5 3 3 5-6" />
    </>
  ),
  info: <path d="M12 10.5v7M12 6.5v.01" />,
  clipboard: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M9 3h6v3H9zM9 11h6M9 15h6" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l5 5" />
    </>
  ),
}

export function Icon({
  name,
  size = 18,
  className = '',
}: {
  name: IconName
  size?: number
  className?: string
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {PATHS[name]}
    </svg>
  )
}
