import { useMemo, useState, type ReactNode } from 'react'
import { ROLE_LABELS, type Role } from '@ad/types'
import { useMemberships } from '@/auth/memberships'
import { findable, search, type Found } from './find'
import { Icon } from '@/components/icons'
import { Pop } from './Header'
import { useNav } from './NavData'
import { useZoom } from './zoom'

/** Find anything (⌘K): exact words, only what this person's role can open here, with the arrow keys and Enter. */
export function FindAnything({
  onClose,
  onSettings,
  workspace,
  role,
}: {
  onClose: () => void
  onSettings: (key: string) => void
  workspace: { id: string; name: string } | null
  role: Role | null
}) {
  const { engagements, toFile } = useNav()
  const memberships = useMemberships()
  const zoom = useZoom()
  const [typed, setTyped] = useState('')
  const [at, setAt] = useState(0)
  const all = useMemo(
    () =>
      findable(
        workspace,
        role,
        engagements ?? [],
        memberships.map((m) => ({
          id: m.workspaceId,
          name: m.workspaceName,
          role: ROLE_LABELS[m.role],
        })),
        toFile
      ),
    [workspace, role, engagements, memberships, toFile]
  )
  const hits = search(all, typed)
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
  const open = (f: Found, el: Element | null) => {
    onClose()
    if (f.settings) onSettings(f.settings)
    else if (f.to) zoom.go(f.to, el)
  }
  return (
    <Pop onClose={onClose} label="Find anything" className="nv-pop-right nv-finder">
      <label className="nv-ff">
        <span aria-hidden="true">🔍</span>
        <input
          autoFocus
          aria-label="Find anything"
          placeholder="Find anything"
          autoComplete="off"
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value)
            setAt(0)
          }}
          onKeyDown={(e) => {
            if (!hits.length) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setAt((at + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              open(hits[at]!, document.querySelector('.nv-finder .nv-sel'))
            }
          }}
        />
      </label>
      <div className="nv-list">
        {hits.map((f, i) => (
          <div key={`${f.to ?? f.settings}:${f.title}`}>
            {(i === 0 || hits[i - 1]!.group !== f.group) && <h4>{f.group}</h4>}
            <button
              type="button"
              className={`nv-it ${i === at ? 'nv-sel' : ''}`}
              onClick={(e) => open(f, e.currentTarget)}
              onMouseMove={() => i !== at && setAt(i)}
            >
              <span className="nv-fic" aria-hidden="true">
                {f.settings ? <Icon name="gear" /> : f.icon}
              </span>
              <span>
                <b>{marked(f.title, words)}</b>
                <small>{marked(f.sub, words)}</small>
              </span>
              <span className="nv-goo">↵ Open</span>
            </button>
          </div>
        ))}
        {hits.length === 0 && <p className="nv-none">Nothing here has those words.</p>}
      </div>
      <div className="nv-foot">
        <span>↑ ↓ to move · ↵ to open · Esc to close</span>
        {role && (
          <span>
            Shows only what {role === 'bookkeeper' ? 'a' : 'an'} {ROLE_LABELS[role].toLowerCase()}{' '}
            can open
          </span>
        )}
      </div>
    </Pop>
  )
}

/** The words typed, marked where they were found. */
function marked(text: string, words: string[]): ReactNode {
  if (!words.length) return text
  const any = new RegExp(`(${words.map((w) => w.replace(/[^\w\s]/g, '\\$&')).join('|')})`, 'i')
  return text.split(any).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))
}
