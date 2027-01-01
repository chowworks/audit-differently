import type { PGlite } from '@electric-sql/pglite'
import { appRoleGrantsSql } from './app-role-grants'
import { dbTestsEnabled, insert, migratedDb } from './testing/tenant-db'

// The daily AI budgets (migration 20261231001400, #254) on real Postgres, as the restricted role.
const suite = dbTestsEnabled ? describe : describe.skip

suite('AiReadDay', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await migratedDb()
    await db.exec(`CREATE ROLE ad_app NOLOGIN;\n${appRoleGrantsSql('ad_app').join(';\n')};`)
    for (const id of ['W1', 'W2']) await insert(db, 'Workspace', { id, name: id })
    for (const [id, role] of [
      ['bk', 'bookkeeper'],
      ['aud', 'auditor'],
    ] as const) {
      await insert(db, 'User', { id, email: `${id}@example.org` })
      for (const workspaceId of ['W1', 'W2'])
        await insert(db, 'Membership', {
          id: `${id}-${workspaceId}`,
          userId: id,
          workspaceId,
          role,
        })
    }
  })
  beforeEach(() => db.exec(`DELETE FROM "AiReadDay"`))
  afterAll(() => db.close())

  /** One transaction as the API's role in `workspace`, kept (so the next one sees its counts). */
  async function as<T>(
    workspace: string,
    fn: () => Promise<T>,
    { user = 'bk', sharedLink = '' } = {}
  ): Promise<T> {
    await db.exec('BEGIN')
    try {
      await db.exec('SET LOCAL ROLE ad_app')
      await db.query(
        `SELECT set_config('app.workspace_ids', $1, true), set_config('app.shared_link', $2, true),
           set_config('app.user_id', $3, true)`,
        [workspace, sharedLink, user]
      )
      const out = await fn()
      await db.exec('COMMIT')
      return out
    } catch (e) {
      await db.exec('ROLLBACK')
      throw e
    }
  }
  const take = async (w: string, own: number | null = null, app: number | null = null) =>
    (await db.query(`SELECT * FROM "ai_read_take"($1, $2, $3)`, [w, own, app])).rows[0]

  it('counts for the workspace and the whole app, and with no limit never refuses', async () => {
    await as('W1', () => take('W1'))
    await as('W1', () => take('W1'))
    expect(await as('W2', () => take('W2'))).toEqual({
      taken: true,
      workspaceReads: 1,
      appReads: 3,
    })
  })

  it("refuses past a workspace's budget without using up the app's", async () => {
    expect(await as('W1', () => take('W1', 1, 2))).toMatchObject({ taken: true })
    for (let i = 0; i < 3; i++)
      expect(await as('W1', () => take('W1', 1, 2))).toEqual({
        taken: false,
        workspaceReads: 1,
        appReads: 1,
      })
    expect(await as('W2', () => take('W2', 1, 2))).toMatchObject({ taken: true, appReads: 2 })
  })

  it("refuses every workspace past the app's budget", async () => {
    await as('W1', () => take('W1', null, 1))
    expect(await as('W2', () => take('W2', null, 1))).toEqual({
      taken: false,
      workspaceReads: 0,
      appReads: 1,
    })
  })

  it('counts on the day it is in US Eastern time', async () => {
    await as('W1', () => take('W1'))
    const r = await db.query<{ same: boolean }>(
      `SELECT "day" = (now() AT TIME ZONE 'America/New_York')::date AS "same" FROM "AiReadDay"`
    )
    expect(r.rows).toEqual([{ same: true }])
  })

  it('starts again each day', async () => {
    await insert(db, 'AiReadDay', { workspaceId: 'W1', day: '2026-01-01', reads: 99 })
    expect(await as('W1', () => take('W1', 1, 1))).toMatchObject({ taken: true, workspaceReads: 1 })
  })

  it('counts only for an owner or bookkeeper of the workspace, never for a shared link', async () => {
    const refused = /writes to only/
    await expect(as('W1', () => take('W2'))).rejects.toThrow(refused)
    await expect(as('', () => take('W1'))).rejects.toThrow(refused)
    await expect(as('W1', () => take('W1'), { user: 'aud' })).rejects.toThrow(refused)
    await expect(as('W1', () => take('W1'), { user: '' })).rejects.toThrow(refused)
    await expect(as('W1', () => take('W1'), { user: '', sharedLink: 'SL-1' })).rejects.toThrow(
      refused
    )
  })

  it('is read by owners and bookkeepers of its workspace, and written by nobody directly', async () => {
    await as('W2', () => take('W2'))
    for (const who of [{ user: 'aud' }, { user: '', sharedLink: 'SL-1' }])
      await as(
        'W2',
        async () => expect((await db.query(`SELECT * FROM "AiReadDay"`)).rows).toEqual([]),
        who
      )
    await as('W1', async () => {
      expect((await db.query(`SELECT * FROM "AiReadDay"`)).rows).toEqual([])
    })
    await as('W2', async () => {
      expect((await db.query(`SELECT * FROM "AiReadDay"`)).rows).toHaveLength(1)
      expect((await db.query(`UPDATE "AiReadDay" SET "reads" = 0`)).affectedRows).toBe(0)
      expect((await db.query(`DELETE FROM "AiReadDay"`)).affectedRows).toBe(0)
    })
    await expect(
      as('W1', () => db.query(`INSERT INTO "AiReadDay" VALUES ('W1', '2026-01-02', 1)`))
    ).rejects.toThrow(/row-level security/)
  })
})
