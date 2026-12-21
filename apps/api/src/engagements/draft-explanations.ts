import Anthropic from '@anthropic-ai/sdk'
import { Logger } from '@nestjs/common'
import { EXPLANATION_MAX } from '@ad/types'
import { aiFailure } from '../imports/ai-guess'

const logger = new Logger('DraftExplanations')
const MODEL = 'claude-haiku-5-5'

/** What is sent for one budget line: its figures and what its spending was for. Never a file, a name or anyone's pay. */
export interface ExplainInput {
  id: string
  name: string
  budget: number
  spent: number
  evenPace: number
  /** Spent a month, and where that leads by the award's end; null with no spending. */
  rate: number | null
  projected: number | null
  /** The largest non-payroll transactions to date: the books' description and the amount. */
  spending: { description: string; amount: number }[]
  /** Payroll and participants' pay on the line to date, as one total each: never a person's. */
  payroll: number
}

const dollars = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`

/**
 * Asks Claude for a first draft of each line's explanation, from the figures and the books' descriptions alone (#115).
 * Only when the person pressed the button and ANTHROPIC_API_KEY is set; an empty map on any failure. Every draft is
 * marked as one until a person confirms or edits it.
 */
export async function aiDraftExplanations(
  month: string,
  monthsCounted: number,
  monthsTotal: number,
  lines: ExplainInput[],
  env: NodeJS.ProcessEnv = process.env
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const apiKey = env.ANTHROPIC_API_KEY
  if (!apiKey || !lines.length) return out
  const facts = lines.map((l) => ({
    id: l.id,
    line: l.name,
    approved: dollars(l.budget),
    spentToDate: dollars(l.spent),
    evenPaceToDate: dollars(l.evenPace),
    aheadOfPace: dollars(l.spent - l.evenPace),
    perMonth: l.rate == null ? null : dollars(l.rate),
    projectedAtEnd: l.projected == null ? null : dollars(l.projected),
    payrollToDate: l.payroll ? dollars(l.payroll) : undefined,
    largestSpending: l.spending.map((s) => `${s.description}: ${dollars(s.amount)}`),
  }))
  const prompt = `A grant-funded program reports its spending to its funder every month. For ${month} (month ${monthsCounted} of ${monthsTotal} of the award), explain each budget line's spending to date against an even pace (the approved amount spread evenly over the award's months). A negative "aheadOfPace" means behind pace.

${JSON.stringify(facts, null, 1)}

For each line write one to three plain sentences for the funder: whether it is ahead of, behind or on pace, by how much, and why, using only the spending descriptions above. Do not invent a reason the descriptions do not show; when they do not show one, say what the spending was for and end with "Reason to be added." No greeting, no headings.

Answer with one JSON object only: each key a line's id above, each value its explanation.`
  try {
    const client = new Anthropic({ apiKey, timeout: 30_000, maxRetries: 1 })
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 300 * lines.length + 200,
      thinking: { type: 'disabled' },
      messages: [{ role: 'user', content: prompt }],
    })
    const text =
      res.stop_reason === 'end_turn'
        ? res.content.find((c): c is Anthropic.TextBlock => c.type === 'text')?.text
        : undefined
    if (!text) throw new Error(`the answer stopped with ${res.stop_reason}`)
    const json = /\{[\s\S]*\}/.exec(text)?.[0]
    if (!json) throw new Error('no JSON in the answer')
    const raw = JSON.parse(json) as Record<string, unknown>
    for (const l of lines) {
      const v = raw[l.id]
      if (typeof v === 'string' && v.trim()) out.set(l.id, v.trim().slice(0, EXPLANATION_MAX))
    }
  } catch (e) {
    logger.warn(`Drafting the explanations with AI failed: ${aiFailure(e)}`)
  }
  return out
}
