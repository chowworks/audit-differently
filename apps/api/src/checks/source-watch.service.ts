import { ConflictException, Injectable } from '@nestjs/common'
import type { SourceFlag, SourceWatchDto } from '@ad/types'
import type { Caller } from '../core/caller'
import { runAsSystem } from '../core/tenant-context'
import { PrismaService } from '../prisma/prisma.service'
import { judge, type ReadSource } from './source-watch'
import { ecfrReader } from './source-watch-ecfr'
import { ALL_SOURCES, isEcfrUrl, type WatchedSource } from './source-watch-sources'
import { webReader } from './source-watch-web'

export const CHECK_EVERY_MS = 7 * 24 * 60 * 60_000
const AT_ONCE = 3

/** One reader per pass, so a page or a list of dates is downloaded once. */
function sourceReader(): ReadSource {
  const ecfr = ecfrReader()
  const web = webReader()
  return (url) => (isEcfrUrl(url) ? ecfr(url) : web(url))
}

/**
 * The official sources the rule sets cite (#228): the weekly check records whether each still matches its saved copy,
 * and a platform admin reviews the changes. It never edits a rule, and only a person replaces a saved copy (the
 * database refuses otherwise, migration 20261231000800).
 */
@Injectable()
export class SourceWatchService {
  constructor(private readonly prisma: PrismaService) {}

  /** Checks every source not checked for a week. Trusted work: no one is signed in. The number checked. */
  async checkDue(read: ReadSource = sourceReader(), now = new Date()): Promise<number> {
    const rows = await runAsSystem(async () => await this.prisma.sourceWatch.findMany())
    const byCitation = new Map(rows.map((r) => [r.citation, r]))
    const due = ALL_SOURCES.filter((s) => {
      const last = byCitation.get(s.citation)?.checkedAt
      return !last || now.getTime() - last.getTime() >= CHECK_EVERY_MS
    })
    let next = 0
    const worker = async () => {
      while (next < due.length) {
        const source = due[next++]
        await this.check(source, byCitation.get(source.citation), read, now)
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, worker))
    return due.length
  }

  private async check(
    source: WatchedSource,
    row: { savedHash: string | null } | undefined,
    read: ReadSource,
    now: Date
  ) {
    const savedHash = row?.savedHash ?? null
    const { text, reason } = await read(source.url)
    const found = judge(text, savedHash, reason)
    const data = {
      checkedAt: now,
      status: found.kind === 'first-run' ? 'unchanged' : found.kind,
      newHash: found.kind === 'changed' ? found.hash : null,
      reason: found.kind === 'could-not-check' ? found.reason.slice(0, 300) : null,
      // The first copy read is the one later checks compare with.
      ...(found.kind === 'first-run' ? { savedHash: found.hash, savedAt: now } : {}),
    }
    const { citation } = source
    await runAsSystem(async () => {
      if (!row) await this.prisma.sourceWatch.create({ data: { citation, ...data } })
      // Only over the copy it was compared with: if a person marked it reviewed during the download, this result is
      // stale and is dropped, and the source, still due, is checked again on the next pass.
      else await this.prisma.sourceWatch.updateMany({ where: { citation, savedHash }, data })
    })
  }

  async list(): Promise<SourceWatchDto> {
    const rows = await this.prisma.sourceWatch.findMany()
    const byCitation = new Map(rows.map((r) => [r.citation, r]))
    // In the sources' own order, and only those a rule still cites.
    const flags: SourceFlag[] = ALL_SOURCES.flatMap(({ citation, url }) => {
      const row = byCitation.get(citation)
      if (!row?.checkedAt || row.status === 'unchanged') return []
      return [
        {
          citation,
          url,
          status: row.status as SourceFlag['status'],
          hash: row.newHash,
          reason: row.reason,
          checkedAt: row.checkedAt.toISOString(),
        },
      ]
    })
    const latest = Math.max(0, ...rows.map((r) => r.checkedAt?.getTime() ?? 0))
    return {
      sources: ALL_SOURCES.length,
      checkedAt: latest ? new Date(latest).toISOString() : null,
      flags,
    }
  }

  /** A platform admin's word that a change is dealt with: the text they were shown becomes the saved copy. */
  async markReviewed(admin: Caller, citation: string, hash: string): Promise<SourceWatchDto> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.sourceWatch.updateMany({
        where: { citation, status: 'changed', newHash: hash },
        data: {
          savedHash: hash,
          savedAt: new Date(),
          status: 'unchanged',
          newHash: null,
        },
      })
      if (!count)
        throw new ConflictException(
          'This source changed again or was already marked reviewed. Reload the page.'
        )
      await tx.adminAction.create({
        data: {
          kind: 'source-reviewed',
          subject: citation,
          detail: 'Change marked reviewed',
          actorId: admin.userId,
          actorEmail: admin.email,
        },
      })
    })
    return this.list()
  }
}
