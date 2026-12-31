import { useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Mark } from '@/components/Mark'
import { SiteFooter } from '@/components/SiteFooter'
import { AccountButton, Header } from '@/nav/Header'
import { ZoomProvider } from '@/nav/zoom'
import { SettingsSheet } from '@/pages/SettingsSheet'
import { SkipLink } from '@/components/ui'
import '@/nav/header.css'

/** The app's frame: the header with its path, tabs and Zoom out (nav/Header.tsx), over the page. */
export function Shell({ children }: { children: React.ReactNode }) {
  const main = useRef<HTMLElement>(null)
  const header = useRef<HTMLElement>(null)
  return (
    <ZoomProvider main={main} header={header}>
      <SkipLink />
      <div className="nv-host">
        <Header hdr={header} />
      </div>
      <main id="main" tabIndex={-1} className="nv-main" ref={main}>
        {children}
      </main>
      <SettingsSheet />
      <SiteFooter />
    </ZoomProvider>
  )
}

/**
 * A person in no workspace: no path and no tabs, only the one place they have. A platform admin's is Admin tools, a
 * funder's monitor's (#237) the engagements they monitor.
 */
export function PlainShell({
  home,
  name,
  children,
}: {
  home: string
  name: string
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  return (
    <>
      <SkipLink />
      <div className="nv-host">
        <header className="nv-hdr" key={pathname}>
          <div className="nv-row">
            <Link to={home} className="nv-brand" aria-label={`Audit Differently, ${name}`}>
              <Mark size={32} />
              <span className="nv-word">
                audit<i>/</i>differently
              </span>
            </Link>
            <div className="nv-right">
              <AccountButton
                open={open}
                toggle={() => setOpen(!open)}
                onClose={() => setOpen(false)}
              />
            </div>
          </div>
        </header>
      </div>
      <main id="main" tabIndex={-1} className="nv-main">
        {children}
      </main>
      <SiteFooter />
    </>
  )
}
