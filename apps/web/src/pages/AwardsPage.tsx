import { useMemo, useState } from 'react'
import './awards.css'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AWARD_STATE_LABELS,
  type AwardListSettings,
  type EngagementSummary,
  type SavedAwardView,
} from '@ad/types'
import { useMemberships } from '@/auth/memberships'
import { useSession } from '@/auth/session'
import { useApi, useLoad } from '@/hooks/useApi'
import { auditsIn } from '@/lib/auditor'
import { money, shortDate } from '@/lib/format'
import {
  COLUMNS,
  COLUMN_LABELS,
  TILES,
  TILE_LABELS,
  amountOf,
  applyList,
  cellText,
  filterPortfolio,
  missingOf,
  onTile,
  stateOf,
  type ColumnKey,
  type TileKey,
} from '@/lib/portfolio'
import { Button, Card, Empty, ErrorNote, Modal } from '@/components/ui'

/** A saved view's starting rows (#89): its tab, and a tile's tile, award and Accountant; a tile no longer known is every award. */
function baseOf(s: AwardListSettings): {
  tab: 'all' | 'active' | 'tile'
  tile: TileKey | null
  award: string
  accountant: string
} {
  const tile = (TILES as readonly string[]).includes(s.tile ?? '') ? (s.tile as TileKey) : null
  const tab = s.tab === 'active' ? 'active' : s.tab === 'tile' && tile ? 'tile' : 'all'
  return { tab, tile, award: s.award ?? '', accountant: s.accountant ?? '' }
}

/**
 * The award list (#89, D-03): every award of the team's workspaces, with tabs (all, active, the tile it was opened
 * from, the person's saved views), a search, a sort and a filter on every column, and an Excel export of what shows.
 */
export function AwardsPage() {
  const api = useApi()
  const { email } = useSession()
  const memberships = useMemberships()
  const [params, setParams] = useSearchParams()
  const { data, error, loading } = useLoad<EngagementSummary[]>('/engagements')
  const views = useLoad<SavedAwardView[]>('/award-views')
  const today = useMemo(() => new Date(), [])

  const tile = (TILES as readonly string[]).includes(params.get('tile') ?? '')
    ? (params.get('tile') as TileKey)
    : null
  const fromTile = { award: params.get('award') ?? '', accountant: params.get('accountant') ?? '' }
  const [tab, setTab] = useState<string>(tile ? 'tile' : 'all')
  const [settings, setSettings] = useState<AwardListSettings>({})
  const [openMenu, setOpenMenu] = useState<ColumnKey | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const working = (data ?? []).filter((c) => !auditsIn(memberships, c.workspaceId))
  const current = views.data?.find((v) => v.id === tab)
  // The rows the list starts from: a saved view's own, kept with it, else the tab's (#89).
  const sel = current
    ? baseOf(current.settings)
    : tab === 'tile' && tile
      ? { tab: 'tile' as const, tile, ...fromTile }
      : {
          tab: tab === 'active' ? ('active' as const) : ('all' as const),
          tile: null,
          award: '',
          accountant: '',
        }
  const ctx = { today, me: email, accountant: sel.accountant }
  const base =
    sel.tab === 'tile' && sel.tile
      ? filterPortfolio(working, sel).filter((c) => onTile(sel.tile!, c, ctx))
      : sel.tab === 'active'
        ? working.filter((c) => stateOf(c, today) === 'active')
        : working
  const rows = applyList(base, settings, today)
  const showMissing = sel.tab === 'tile' && sel.tile === 'missing'
  const activeCount = working.filter((c) => stateOf(c, today) === 'active').length

  const pick = (t: string) => {
    setTab(t)
    setOpenMenu(null)
    const v = views.data?.find((x) => x.id === t)
    setSettings(v ? v.settings : {})
    if (t !== 'tile' && tile) setParams({}, { replace: true })
  }
  const sortBy = (key: ColumnKey) =>
    setSettings((s) => ({
      ...s,
      sort: { key, desc: s.sort?.key === key ? !s.sort.desc : key === 'amount' },
    }))
  const toggle = (key: ColumnKey, value: string) =>
    setSettings((s) => {
      const now = s.filters?.[key] ?? []
      const next = now.includes(value) ? now.filter((x) => x !== value) : [...now, value]
      return { ...s, filters: { ...s.filters, [key]: next } }
    })

  const save = async () => {
    setProblem(null)
    try {
      // The view keeps where its rows come from, so it opens on the same awards.
      const v = await api.post<SavedAwardView>('/award-views', {
        name: naming,
        settings: {
          ...settings,
          tab: sel.tab,
          ...(sel.tab === 'tile' && sel.tile
            ? { tile: sel.tile, award: sel.award, accountant: sel.accountant }
            : { tile: undefined, award: undefined, accountant: undefined }),
        },
      })
      views.setData((list) => [...(list ?? []).filter((x) => x.name !== v.name), v])
      setNaming(null)
      setTab(v.id)
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'That view could not be saved.')
    }
  }
  const remove = async (v: SavedAwardView) => {
    await api.del(`/award-views/${v.id}`)
    views.setData((list) => (list ?? []).filter((x) => x.id !== v.id))
    pick('all')
  }
  const exportRows = () =>
    api.download(
      `/award-list/export?${new URLSearchParams({
        ids: rows.map((c) => c.id).join(','),
        today: today.toISOString().slice(0, 10),
        // The Missing column the list shows, with its counts: the export is the list as shown.
        ...(showMissing && { missing: rows.map((c) => missingOf(c, today)).join(',') }),
      })}`,
      `Awards ${today.toISOString().slice(0, 10)}.xlsx`
    )

  const filtersOn = Object.entries(settings.filters ?? {}).filter(([, v]) => v.length)

  return (
    <>
      <div className="ad-head">
        <div>
          <nav className="ad-crumbs" aria-label="Breadcrumb">
            <Link to="/">Overview</Link> / Award list
          </nav>
          <h1 className="ad-h1">Award list</h1>
          <p className="ad-sub">Every award across your workspaces. Pick a row to open it.</p>
        </div>
        <div className="ad-actions">
          <Button kind="navy" onClick={exportRows} disabled={!rows.length}>
            Export to Excel
          </Button>
        </div>
      </div>
      <ErrorNote message={error ?? views.error} />

      <div className="aw-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'all'} onClick={() => pick('all')}>
          All records <span className="aw-count">{working.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'active'}
          onClick={() => pick('active')}
        >
          Active <span className="aw-count">{activeCount}</span>
        </button>
        {tile && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'tile'}
            onClick={() => pick('tile')}
          >
            {TILE_LABELS[tile]}
          </button>
        )}
        {(views.data ?? []).map((v) => (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={tab === v.id}
            onClick={() => pick(v.id)}
          >
            {v.name}
          </button>
        ))}
        <button type="button" className="aw-save" onClick={() => setNaming(current?.name ?? '')}>
          + Save this view
        </button>
      </div>

      <Card>
        <div className="aw-tools">
          <input
            className="ad-input"
            type="search"
            placeholder="Search ID, title, funder or Accountant"
            value={settings.search ?? ''}
            onChange={(e) => setSettings({ ...settings, search: e.target.value })}
            aria-label="Search the awards"
          />
          {tab === 'tile' && tile && (
            <span className="aw-chip">
              {TILE_LABELS[tile]}
              <button type="button" aria-label="Show every award" onClick={() => pick('all')}>
                ×
              </button>
            </span>
          )}
          {filtersOn.map(([k, v]) => (
            <span key={k} className="aw-chip">
              {COLUMN_LABELS[k as ColumnKey]}: {v.join(', ')}
              <button
                type="button"
                aria-label={`Clear the ${COLUMN_LABELS[k as ColumnKey]} filter`}
                onClick={() =>
                  setSettings({ ...settings, filters: { ...settings.filters, [k]: [] } })
                }
              >
                ×
              </button>
            </span>
          ))}
          <span className="aw-shown">
            {rows.length} award{rows.length === 1 ? '' : 's'}
          </span>
          {current && (
            <Button kind="ghost" className="text-danger" onClick={() => remove(current)}>
              Remove this view
            </Button>
          )}
        </div>

        {loading && !data ? (
          <Empty>Loading…</Empty>
        ) : (
          <div className="ad-tablewrap">
            <table className="ad-table aw-table">
              <thead>
                <tr>
                  {COLUMNS.map((k) => {
                    const values = [...new Set(base.map((c) => cellText(c, k, today)))]
                      .filter((v) => v !== '')
                      .sort()
                    const chosen = settings.filters?.[k] ?? []
                    const sorted = settings.sort?.key === k
                    return (
                      <th
                        key={k}
                        className={k === 'amount' ? 'text-right' : ''}
                        aria-sort={
                          sorted ? (settings.sort!.desc ? 'descending' : 'ascending') : 'none'
                        }
                      >
                        <span className="aw-th">
                          <button type="button" className="aw-sort" onClick={() => sortBy(k)}>
                            {COLUMN_LABELS[k]}
                            <span aria-hidden="true">
                              {sorted ? (settings.sort!.desc ? ' ↓' : ' ↑') : ''}
                            </span>
                          </button>
                          {k !== 'amount' && (
                            <button
                              type="button"
                              className={`aw-filter ${chosen.length ? 'on' : ''}`}
                              aria-label={`Filter by ${COLUMN_LABELS[k]}`}
                              aria-expanded={openMenu === k}
                              onClick={() => setOpenMenu(openMenu === k ? null : k)}
                            >
                              ▾
                            </button>
                          )}
                        </span>
                        {openMenu === k && (
                          <div className="aw-menu" role="group" aria-label={COLUMN_LABELS[k]}>
                            {values.length === 0 && <p className="aw-none">Nothing to filter</p>}
                            {values.map((v) => (
                              <label key={v}>
                                <input
                                  type="checkbox"
                                  checked={chosen.includes(v)}
                                  onChange={() => toggle(k, v)}
                                />
                                {v}
                              </label>
                            ))}
                            <button
                              type="button"
                              className="aw-done"
                              onClick={() => setOpenMenu(null)}
                            >
                              Done
                            </button>
                          </div>
                        )}
                      </th>
                    )
                  })}
                  {showMissing && <th className="text-right">Missing</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const amount = amountOf(c)
                  return (
                    <tr key={c.id}>
                      <td>
                        <Link to={`/engagements/${c.id}`} className="aw-id">
                          {c.number ?? '(no ID)'}
                        </Link>
                      </td>
                      <td>{AWARD_STATE_LABELS[stateOf(c, today)]}</td>
                      <td>
                        <Link to={`/engagements/${c.id}`} className="aw-title">
                          {c.name}
                        </Link>
                      </td>
                      <td>{cellText(c, 'kind', today)}</td>
                      <td>{c.funder ?? '—'}</td>
                      <td>
                        {c.accountant?.email ?? <span className="text-soft">Unassigned</span>}
                      </td>
                      <td>{c.periodStart ? shortDate(c.periodStart) : '—'}</td>
                      <td>{c.periodEnd ? shortDate(c.periodEnd) : '—'}</td>
                      <td className="text-right tabular-nums">
                        {amount == null ? '—' : money(amount)}
                        {c.awardAmount == null && amount != null && (
                          <small className="block text-soft">requested</small>
                        )}
                      </td>
                      {showMissing && (
                        <td className="text-right tabular-nums">{missingOf(c, today)}</td>
                      )}
                    </tr>
                  )
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={COLUMNS.length + (showMissing ? 1 : 0)}>
                      <Empty>No award matches.</Empty>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {naming !== null && (
        <Modal title="Save this view" onClose={() => setNaming(null)}>
          <ErrorNote message={problem} />
          <label className="grid gap-1">
            <span className="font-bold">Name</span>
            <input
              className="ad-input"
              value={naming}
              maxLength={60}
              autoFocus
              onChange={(e) => setNaming(e.target.value)}
            />
            <small className="text-soft">
              Keeps the search, the filters and the sort. Only you see your views; one of the same
              name is replaced.
            </small>
          </label>
          <div className="mt-4 flex justify-end gap-2">
            <Button kind="ghost" onClick={() => setNaming(null)}>
              Cancel
            </Button>
            <Button kind="navy" onClick={save} disabled={!naming.trim()}>
              Save view
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}
