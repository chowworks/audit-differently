import type { PGlite } from '@electric-sql/pglite'
import { Prisma } from '@prisma/client'
import type { CustomField } from '@ad/types'
import { applyMigration, dbTestsEnabled, insert, migratedDb } from '../core/testing/tenant-db'
import { clearCustomValue } from './workspaces.service'

// Migration 20261129000100_custom_fields on real Postgres (#95), then the SQL that clears a removed custom field, or a
// removed value of a list, from the workspace's engagements, as WorkspacesService runs it.
const suite = dbTestsEnabled ? describe : describe.skip
const MIGRATION = '20261129000100_custom_fields'

const field = (key: string, type: CustomField['type']): CustomField => ({
  key,
  label: key,
  type,
  kinds: ['grant'],
  required: false,
  options: [],
})

suite('Custom fields on engagements', () => {
  let db: PGlite
  const values = async (id: string) =>
    (
      await db.query<{ customValues: Record<string, unknown> }>(
        `SELECT "customValues" FROM "Engagement" WHERE "id" = $1`,
        [id]
      )
    ).rows[0]!.customValues
  const tx = {
    $executeRaw: async (parts: TemplateStringsArray, ...v: unknown[]) => {
      const q = Prisma.sql(parts, ...v)
      return (await db.query(q.text, q.values as never[])).affectedRows ?? 0
    },
  }

  beforeAll(async () => {
    db = await migratedDb(MIGRATION)
    await insert(db, 'Workspace', { id: 'W1', name: 'Riverbend Youth Services' })
    await insert(db, 'Workspace', { id: 'W2', name: 'Harbor Tech Partners' })
    await insert(db, 'Engagement', { id: 'E1', workspaceId: 'W1', name: 'Coding Pathway' })
    await insert(db, 'Engagement', { id: 'E2', workspaceId: 'W1', name: 'Youth Jobs' })
    await insert(db, 'Engagement', { id: 'E3', workspaceId: 'W2', name: 'Welding Basics' })
    await applyMigration(db, MIGRATION)
    const set = (id: string, v: unknown) =>
      db.query(`UPDATE "Engagement" SET "customValues" = $1 WHERE "id" = $2`, [
        JSON.stringify(v),
        id,
      ])
    await set('E1', { officer: 'Dana', region: 'north', counties: ['a', 'b'] })
    await set('E2', { region: 'south', counties: ['a'] })
    await set('E3', { officer: 'Lee', region: 'north' })
  })

  afterAll(async () => db?.close())

  it('starts every workspace with no fields and every engagement with no values', async () => {
    const w = await db.query<{ customFields: unknown }>(
      `SELECT "customFields" FROM "Workspace" WHERE "id" = 'W2'`
    )
    expect(w.rows[0]!.customFields).toEqual([])
  })

  it('clears a list value from the engagements that chose it, in that workspace only', async () => {
    const region = field('region', 'list')
    expect(
      await clearCustomValue(tx as never, 'W1', region, { key: 'north', label: 'North' })
    ).toBe(1)
    expect(await values('E1')).toEqual({ officer: 'Dana', counties: ['a', 'b'] })
    expect(await values('E2')).toMatchObject({ region: 'south' })
    expect(await values('E3')).toMatchObject({ region: 'north' })
  })

  it('takes one value out of a pick-several field, and the field once none is left', async () => {
    const counties = field('counties', 'multi')
    expect(await clearCustomValue(tx as never, 'W1', counties, { key: 'a', label: 'A' })).toBe(2)
    expect(await values('E1')).toMatchObject({ counties: ['b'] })
    expect(await values('E2')).toEqual({ region: 'south' })
  })

  it('clears a removed field from every engagement of the workspace that has it', async () => {
    expect(await clearCustomValue(tx as never, 'W1', field('officer', 'text'), null)).toBe(1)
    expect(await values('E1')).toEqual({ counties: ['b'] })
    expect(await values('E3')).toMatchObject({ officer: 'Lee' })
  })
})
