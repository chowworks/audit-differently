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

/** A platform admin in no workspace: no path and no tabs, Admin tools is all there is. */
export function AdminShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  return (
    <>
      <SkipLink />
      <div className="nv-host">
        <header className="nv-hdr" key={pathname}>
          <div className="nv-row">
            <Link to="/admin" className="nv-brand" aria-label="Audit Differently, Admin tools">
              <Mark size={32} />
              <span className="nv-word">
                audit<i>/</i>differently
              </span>
            </Link>
            <div className="nv-right">
              <AccountButton
                adminOnly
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
