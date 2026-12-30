import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { FIND_MIN_LENGTH, ROLE_LABELS, type FindResult, type Role } from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { useMemberships } from '@/auth/memberships'
import { findable, recordsOf, search, type Found } from './find'
import { Icon } from '@/components/icons'
import { Pop } from './Header'
import { useNav } from './NavData'
import { useZoom } from './zoom'

/**
 * Find anything (⌘K): exact words, only what this person's role can open here, with the arrow keys and Enter. The
 * places come from what the header already has; the records of the workspace (#258) from the server, a moment after
 * the typing stops.
 */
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
  const records = useRecords(workspace?.id ?? null, role, typed)
  const hits = [...search(all, typed), ...recordsOf(records.result, workspace?.id ?? '')]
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
          <div key={`${i}:${f.to ?? f.settings}:${f.title}`}>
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
            {f.more ? (
              <p className="nv-more">
                {f.more} more {f.group.toLowerCase()}. Add a word to narrow it.
              </p>
            ) : null}
          </div>
        ))}
        {records.looking && <p className="nv-none">Looking through the records…</p>}
        {records.error && <p className="nv-none">{records.error}</p>}
        {hits.length === 0 && !records.looking && !records.error && (
          <p className="nv-none">Nothing here has those words.</p>
        )}
      </div>
      {/* Read out by a screen reader: how many were found, then the one the arrow keys are on. */}
      <p className="sr-only" role="status">
        {!records.looking
          ? `${hits.length} found.${hits[at] ? ` ${at + 1} of ${hits.length}: ${hits[at]!.title}${hits[at]!.sub ? `, ${hits[at]!.sub}` : ''}. Press Enter to open.` : ''}`
          : ''}
      </p>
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

/**
 * The records of the workspace with these words, asked a moment after the typing stops; the words go in the request's
 * body, never its address. Owners and bookkeepers only: there is nothing to ask outside a workspace.
 */
function useRecords(workspaceId: string | null, role: Role | null, typed: string) {
  const api = useApi()
  const q = typed.trim()
  const asks =
    !!workspaceId && (role === 'owner' || role === 'bookkeeper') && q.length >= FIND_MIN_LENGTH
  const [state, setState] = useState<{
    q: string
    result: FindResult | null
    error: string | null
  }>({
    q: '',
    result: null,
    error: null,
  })
  useEffect(() => {
    if (!asks) return
    let gone = false
    const wait = setTimeout(() => {
      api
        .post<FindResult>(`/workspaces/${workspaceId}/find`, { q })
        .then((result) => !gone && setState({ q, result, error: null }))
        .catch(
          () =>
            !gone &&
            setState({ q, result: null, error: "The records couldn't be searched just now." })
        )
    }, 300)
    return () => {
      gone = true
      clearTimeout(wait)
    }
  }, [api, asks, workspaceId, q])
  const current = asks && state.q === q
  return {
    result: current ? state.result : null,
    error: current ? state.error : null,
    looking: asks && !current,
  }
}

/** The words typed, marked where they were found. */
function marked(text: string, words: string[]): ReactNode {
  if (!words.length) return text
  const any = new RegExp(`(${words.map((w) => w.replace(/[^\w\s]/g, '\\$&')).join('|')})`, 'i')
  return text.split(any).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))
}
