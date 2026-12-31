import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ENGAGEMENT_KINDS,
  ENGAGEMENT_KIND_LABELS,
  ENGAGEMENT_TRACKS,
  ENGAGEMENT_TRACK_LABELS,
  cleanAwardTerms,
  tagValueLabel,
  type AwardTerms,
  type DocumentDto,
  type DocumentKind,
  type EngagementDetail,
  type EngagementInput,
  type EngagementKind,
  type EngagementTrack,
  type WorkspaceDto,
  type AwardBudgetLine,
  type AwardBudgetUnplaced,
  type AwardPrefillRead,
  type AwardPrefillResult,
  type AwardField,
  type EngagementInUse,
  graceWords,
} from '@ad/types'
import { useNav } from '@/nav/NavData'
import { useApi, useLoad } from '@/hooks/useApi'
import { ApiError } from '@/services/api'
import { money, shortDate } from '@/lib/format'
import {
  Button,
  Card,
  Chip,
  Empty,
  ErrorNote,
  Field,
  MoneyInput,
  inputClass,
} from '@/components/ui'
import { HandCard } from '@/components/HandCard'
import { GraceFields, graceError } from '@/components/AwardWindowNote'
import { useSystemValues } from '@/hooks/useSystemValues'
// #113 prefill — the read-my-documents path's components.
import {
  ClassifyDocs,
  ProcessingDocs,
  ReviewDetails,
  ReviewBudget,
  type DocKind,
  NumberInUseNote,
} from '@/components/AwardPrefill'
import { TagPicker } from '@/components/Tags'
import { CustomFieldInputs, missingFieldNames, sendableValues } from '@/components/CustomFields'
import {
  RuleSetsField,
  awardTermsFieldNames,
  awardTermsSummary,
  ruleSetLabel,
} from '@/components/RuleSetsField'

// #113 prefill — placeholder document types until the AI classifier is wired; it will discern each file's
// type and pre-fill these (the person only corrects them). Cycled just so the demo shows distinct types.
const PLACEHOLDER_DOC_KINDS: DocKind[] = ['award-letter', 'contract', 'proposal']

const KIND_BLURB: Record<EngagementKind, string> = {
  grant: 'Money awarded to run a program. Reports by budget line, proof per expense.',
  contract: 'A signed agreement for services, paid against invoices or monthly reports.',
  other: 'Anything else you must account for to a funder.',
}

// #113 prefill — 'path'|'upload'|'classify'|'processing'|'details'|'budget' are the read-my-documents path's steps.
type StepKey =
  | 'path'
  | 'upload'
  | 'classify'
  | 'processing'
  | 'details'
  | 'review-docs'
  | 'budget'
  | 'what'
  | 'proposal'
  | 'award'
  | 'contract'
  | 'review'
const STEPS: { key: StepKey; title: string; blurb: string; help: string; later: string }[] = [
  // #113 prefill — the choose-a-path step and the read-my-documents path's steps.
  {
    key: 'path',
    title: 'Choose your path',
    blurb: 'Read your documents for you, or enter the details yourself.',
    help: 'Have the award letter, proposal or contract? The system can read them, fill in the award and draft the budget — you review everything before it is created. Or set it all up by hand.',
    later: '',
  },
  {
    key: 'upload',
    title: 'Upload your documents',
    blurb: 'The award letter, proposal and contract — add them together.',
    help: 'Add every document you have, in one go. You can remove any file before moving on. Nothing is read until the next steps.',
    later: '',
  },
  {
    key: 'classify',
    title: 'What is each file?',
    blurb: 'Say what each document is, so its details land on the right record.',
    help: 'We work out what each file is by reading it; correct any we got wrong. The award letter fills the award, the contract fills the contract and reporting, the proposal fills the proposal.',
    later: '',
  },
  {
    key: 'processing',
    title: 'Processing',
    blurb: 'We read the files and get your review ready.',
    help: 'This reads your documents and prefills what it can. When it is done, it explains how to read the review before you go on.',
    later: '',
  },
  {
    key: 'details',
    title: 'The engagement',
    blurb: 'The engagement and funder — prefilled for you to confirm.',
    help: 'Values prefilled from your documents sit on a purple background. Change anything that looks off, and fill the few that are blank. Nothing is created until the budget step.',
    later: '',
  },
  {
    key: 'review-docs',
    title: 'Award & contract',
    blurb: 'The proposal, the award, and the contract and reporting.',
    help: 'The proposal, the award and the contract, prefilled from your documents where we found the values. Change anything that looks off, and fill anything blank.',
    later: '',
  },
  {
    key: 'budget',
    title: 'Review the budget',
    blurb: 'The drafted budget by line. Create when it looks right.',
    help: 'The budget drafted from your documents, line by line, with the draft total against the award amount. Create the engagement when it looks right.',
    later: '',
  },
  {
    key: 'what',
    title: 'What are you tracking?',
    blurb: 'The kind of engagement, its name, which workspace keeps it, and what you keep for it.',
    help: 'Every engagement keeps its financials. Tick the other records you keep here; the steps you leave out show greyed out, and you can bring any of them back later.',
    later: '',
  },
  {
    key: 'proposal',
    title: 'The proposal',
    blurb: 'Who you sent it to, what you asked for, and when.',
    help: 'Keep the proposal exactly as you sent it. The auditor compares what you asked for with what was awarded and what you spent.',
    later: '',
  },
  {
    key: 'award',
    title: 'The award',
    blurb: 'What the award letter says: how much, dated when.',
    help: 'The letter names the amount and may state special conditions or waived approvals; the contract number usually comes later. If the letter came by email, save the email as a PDF too.',
    later: 'Later, when the award letter arrives.',
  },
  {
    key: 'contract',
    title: 'The contract and reporting',
    blurb: 'The contract number, dates, reporting schedule, and the rules that apply.',
    help: 'Nothing can be spent before the agreement is fully executed, so the start date is the date that matters. Pick the rule sets that apply and add any terms from the contract that override them.',
    later: 'Later, when the contract is signed.',
  },
  {
    key: 'review',
    title: 'Review',
    blurb: 'One look before it exists.',
    help: 'After this, the engagement opens at its first missing step. Nothing here is final: every field can be changed later from the engagement page.',
    later: '',
  },
]
/** The setup step that asks for each record kept besides the financials. */
const STEP_FOR: Partial<Record<EngagementTrack, StepKey>> = {
  proposal: 'proposal',
  'award-letter': 'award',
}
/** What the financials checkbox covers, in the words of the steps it keeps. */
const FINANCIALS_BLURB =
  'Budget narrative, contract dates and approved budget, participants, monthly reports. Always kept.'

// #113 prefill — the read-my-documents path's stepper, grouped: some steps are substeps under a
// parent section. The Review section's substeps follow what is tracked, so it is built per render (aiStepperOf).
type StepGroup = {
  num: number
  title: string
  blurb: string
  head?: StepKey
  subs: { key: StepKey; title: string }[]
}
function aiStepperOf(): StepGroup[] {
  return [
    {
      num: 1,
      title: 'Choose your path',
      blurb: 'Read your documents for you, or enter the details yourself.',
      head: 'path',
      subs: [],
    },
    {
      num: 2,
      title: 'Upload your documents',
      blurb: 'The award letter, proposal and contract — add them together.',
      head: 'upload',
      subs: [],
    },
    {
      num: 3,
      title: 'What is each file?',
      blurb: 'Say what each document is.',
      head: 'classify',
      subs: [],
    },
    {
      num: 4,
      title: 'Processing',
      blurb: 'We read the files and get your review ready.',
      head: 'processing',
      subs: [],
    },
    {
      num: 5,
      title: 'Review',
      blurb: 'Confirm each section, then the budget.',
      subs: [
        { key: 'details', title: 'The engagement' },
        { key: 'review-docs', title: 'Award & contract' },
        { key: 'budget', title: 'The budget' },
      ],
    },
  ]
}

type Files = Partial<Record<'proposal' | 'award-letter' | 'contract', File>>

/**
 * What is posted for a new engagement. A step the person left out sends none of its own fields (they may have typed
 * some before unticking it); the funder and the amount are asked on another step then, so they always go.
 */
export function engagementBody(
  form: EngagementInput,
  kind: EngagementKind | null,
  tracks: EngagementTrack[]
): EngagementInput {
  const body: EngagementInput = {
    ...form,
    kind: kind ?? 'grant',
    tracks,
    requestedAmount: form.requestedAmount || null,
    awardAmount: form.awardAmount || null,
    reportDueDay: Number(form.reportDueDay),
    ...(form.awardTerms !== undefined ? { awardTerms: cleanAwardTerms(form.awardTerms) } : {}),
  }
  if (!tracks.includes('proposal')) {
    delete body.solicitation
    delete body.requestedAmount
    delete body.proposalSubmittedOn
  }
  if (!tracks.includes('award-letter')) delete body.awardedOn
  return body
}

/** The setup flow for a new engagement: short steps, starting wherever the paperwork is. */

/** The workspace and contract number a check answered for. */
const numberKey = (workspaceId: string, number: string) => `${workspaceId}\n${number}`

export function NewEngagementPage() {
  const api = useApi()
  const navigate = useNavigate()
  const { refresh } = useNav()
  const [params] = useSearchParams()
  const { data: allWorkspaces } = useLoad<WorkspaceDto[]>('/workspaces')
  // Only the workspaces the person works in: an auditor adds nothing (#186).
  const workspaces = useMemo(
    () => allWorkspaces?.filter((w) => w.myRole !== 'auditor'),
    [allWorkspaces]
  )
  const [tracks, setTracks] = useState<EngagementTrack[]>([...ENGAGEMENT_TRACKS])
  const [kind, setKind] = useState<EngagementKind | null>(null)
  const [at, setAt] = useState(0) // index into the active steps
  const mostGrace = useSystemValues()['max-grace-days']
  const [form, setForm] = useState<EngagementInput>({
    workspaceId: params.get('workspace') ?? '',
    kind: 'grant',
    name: '',
    solicitation: '',
    funder: '',
    funderContact: '',
    tags: [],
    requestedAmount: null,
    proposalSubmittedOn: '',
    awardedOn: '',
    awardAmount: null,
    number: '',
    periodStart: '',
    periodEnd: '',
    graceBefore: 0,
    graceAfter: 0,
    reportDueDay: 12,
    reportTo: '',
    preparerName: '',
    authorizerName: '',
    customValues: {},
    // A new engagement follows the workspace's rule sets (#116) until someone gives it its own list.
    ownRuleSets: false,
    ruleSets: [],
    awardTerms: {},
  })
  const [files, setFiles] = useState<Files>({})
  // The workspace's budget items this engagement does not use; every item is ticked to start with.
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // The sidebar "Need a hand?" card is hidden behind a '?' so the page does not feel crowded.
  const [showHelp, setShowHelp] = useState(false)
  const set = <K extends keyof EngagementInput>(k: K, v: EngagementInput[K]) =>
    setForm((f) => ({ ...f, [k]: v }))
  // #113 prefill
  const [path, setPath] = useState<'ai' | 'manual' | null>(null)
  // The uploaded files (kept, to read on the classify step and attach on Create), each with the kind the
  // reader discerns and the person corrects — never guessed from the file name.
  const [docs, setDocs] = useState<{ file: File; kind: DocKind }[]>([])
  // The processing step runs its staged animation, then marks the documents processed (unlocks Continue).
  const [processed, setProcessed] = useState(false)
  // The reader's result: the merged header fields, applied to the form at the processing step.
  const [fields, setFields] = useState<AwardPrefillRead | null>(null)
  const [suggestedRules, setSuggestedRules] = useState<{
    ruleSets: string[]
    awardTerms: AwardTerms
  } | null>(null)
  // What the reader filled of the two, so only that is marked, and only that goes when the files change.
  const [aiSuggestedRules, setAiSuggestedRules] = useState<('ruleSets' | 'awardTerms')[]>([])
  // Where each prefilled value was read from (the ✨ sources beside the fields).
  const [sources, setSources] = useState<AwardPrefillResult['sources']>({})
  // The budget drafted from the documents (A-05), editable on the budget step and saved on Create.
  const [budgetLines, setBudgetLines] = useState<AwardBudgetLine[]>([])
  const [budgetUnplaced, setBudgetUnplaced] = useState<AwardBudgetUnplaced[]>([])
  // Fields the reader was unsure of (double-check), and ones it could not find (left blank, listed).
  const [unsure, setUnsure] = useState<AwardPrefillResult['unsure']>([])
  const [notFound, setNotFound] = useState<AwardPrefillResult['unsure']>([])
  // The fields the person changed on the review: theirs from then on, so reading the files again (after skipping
  // one) never puts the document's value back over them.
  const edited = useRef(new Set<string>())
  /** A value the person changes is theirs: its "double-check" note goes (#196). */
  const edit = <K extends keyof EngagementInput>(k: K, v: EngagementInput[K]) => {
    edited.current.add(k)
    set(k, v)
    if (k === 'ruleSets' || k === 'awardTerms') setAiSuggestedRules((a) => a.filter((x) => x !== k))
    setUnsure((u) => (u.includes(k as AwardField) ? u.filter((f) => f !== k) : u))
  }
  const editKind = (k: EngagementKind) => {
    edited.current.add('kind')
    setKind(k)
    setUnsure((u) => u.filter((f) => f !== 'kind'))
  }
  // The engagement of the workspace that already uses the contract number typed or read (#196), and the workspace and
  // number that answer is for: until it matches the form, the number is still being checked.
  const [inUse, setInUse] = useState<EngagementInUse | null>(null)
  const [checkedFor, setCheckedFor] = useState('')
  const [reading, setReading] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const [readError, setReadError] = useState<string | null>(null)
  // Which file set a read belongs to: adding or removing a file starts a new one, so an answer for the old set is
  // dropped and its fields, sources and budget are cleared (a citation indexes the files by position).
  const readRound = useRef(0)
  // The engagement Create made, kept when its documents or budget failed to save: pressing Create again finishes
  // those (the files not yet filed, then the budget) and never makes a second engagement.
  const [created, setCreated] = useState<{ id: string; workspaceId: string; filed: number } | null>(
    null
  )

  // The file set changed after a read: forget the read, so the next step reads the new set again.
  const changeDocs = (
    next: (ds: { file: File; kind: DocKind }[]) => { file: File; kind: DocKind }[]
  ) => {
    readRound.current++
    setDocs(next)
    setReading('idle')
    setReadError(null)
    setProcessed(false)
    setFields(null)
    setSuggestedRules(null)
    if (aiSuggestedRules.includes('ruleSets')) {
      set('ruleSets', [])
      set('ownRuleSets', false)
    }
    if (aiSuggestedRules.includes('awardTerms')) set('awardTerms', {})
    setAiSuggestedRules([])
    setSources({})
    setUnsure([])
    setNotFound([])
    setBudgetLines([])
    setBudgetUnplaced([])
  }

  // Send the uploaded documents to the reader: it fills each file's kind and returns the fields to confirm.
  const runPrefill = async () => {
    const round = readRound.current
    setReading('loading')
    setReadError(null)
    try {
      const body = new FormData()
      for (const d of docs) body.append('files', d.file)
      body.append('workspaceId', form.workspaceId)
      body.append('ai', 'true')
      const res = await api.upload<AwardPrefillResult>('/engagements/prefill', body)
      if (round !== readRound.current) return
      setDocs((ds) =>
        ds.map((d, i) => {
          const k = res.documents[i]?.kind
          // The dropdown offers only award-letter/contract/proposal; keep the placeholder for anything else.
          return {
            ...d,
            kind: k && PLACEHOLDER_DOC_KINDS.includes(k as DocKind) ? (k as DocKind) : d.kind,
          }
        })
      )
      setFields(res.fields)
      setSuggestedRules(
        res.suggestedRuleSets?.length || Object.keys(res.suggestedAwardTerms ?? {}).length
          ? {
              ruleSets: res.suggestedRuleSets ?? [],
              awardTerms: res.suggestedAwardTerms ?? {},
            }
          : null
      )
      setSources(res.sources)
      setUnsure(res.unsure)
      const ff = res.fields
      setNotFound((Object.keys(ff) as (keyof typeof ff)[]).filter((f) => ff[f] == null))
      setBudgetLines(res.budget?.lines ?? [])
      setBudgetUnplaced(res.budget?.unplaceable ?? [])
      setReading('done')
    } catch (e) {
      if (round !== readRound.current) return
      setReadError((e as Error).message)
      setReading('error')
    }
  }

  // Put the reader's fields on the form — only what it found; the rest stay blank for the person to fill.
  // A field the person changed on the review keeps their value (#196).
  const applyFields = (f: AwardPrefillRead) => {
    const fill = <K extends keyof EngagementInput>(
      k: K,
      v: EngagementInput[K] | null | undefined
    ) => {
      if (v != null && v !== '' && !edited.current.has(k)) set(k, v)
    }
    if (f.kind && !edited.current.has('kind')) setKind(f.kind)
    fill('name', f.name)
    fill('funder', f.funder)
    fill('funderContact', f.funderContact)
    fill('solicitation', f.solicitation)
    fill('requestedAmount', f.requestedAmount)
    fill('proposalSubmittedOn', f.proposalSubmittedOn)
    fill('awardAmount', f.awardAmount)
    fill('awardedOn', f.awardedOn)
    fill('number', f.number)
    fill('periodStart', f.periodStart)
    fill('periodEnd', f.periodEnd)
    fill('reportDueDay', f.reportDueDay)
    fill('indirectTerms', f.indirectTerms)
    fill('reportTo', f.reportTo)
    fill('preparerName', f.preparerName)
    fill('authorizerName', f.authorizerName)
    if (suggestedRules) {
      const filled: ('ruleSets' | 'awardTerms')[] = []
      // Rule sets the documents name fill "Its own list" only when they differ from the workspace's (#116), and never
      // over a person's own choice of list. Until the workspace's list has loaded there is nothing to compare: no fill.
      const differs =
        !!workspace &&
        [...suggestedRules.ruleSets].sort().join() !== [...workspace.ruleSets].sort().join()
      if (
        suggestedRules.ruleSets.length &&
        differs &&
        !edited.current.has('ruleSets') &&
        !edited.current.has('ownRuleSets')
      ) {
        set('ruleSets', suggestedRules.ruleSets)
        set('ownRuleSets', true)
        filled.push('ruleSets')
      }
      if (Object.keys(suggestedRules.awardTerms).length && !edited.current.has('awardTerms')) {
        set('awardTerms', suggestedRules.awardTerms)
        filled.push('awardTerms')
      }
      setAiSuggestedRules(filled)
    }
  }
  useEffect(() => {
    // One workspace: no choice to make. Several: the person picks, unless the link named one.
    if (workspaces?.length === 1 && form.workspaceId !== workspaces[0].id)
      set('workspaceId', workspaces[0].id)
    if (workspaces && workspaces.length > 1 && !workspaces.some((w) => w.id === form.workspaceId))
      set('workspaceId', '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaces])
  const workspace = workspaces?.find((w) => w.id === form.workspaceId)
  // Ask whether another engagement already uses the contract number, a moment after it stops changing (#196). Not once
  // Create made this one, which then uses it itself.
  useEffect(() => {
    const n = form.number?.trim()
    if (!n || !form.workspaceId || created) return setInUse(null)
    let live = true
    const t = setTimeout(() => {
      const q = new URLSearchParams({ workspaceId: form.workspaceId, number: n })
      const answered = (found: EngagementInUse | null) => {
        if (!live) return
        setInUse(found)
        setCheckedFor(numberKey(form.workspaceId, n))
      }
      // A failed check never holds the person up: Create's own refusal still says so.
      api.get<{ inUse: EngagementInUse | null }>(`/engagements/number-in-use?${q}`).then(
        (r) => answered(r.inUse),
        () => answered(null)
      )
    }, 400)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [api, form.number, form.workspaceId, created])
  // Someone in several workspaces who came from a link naming none (the overview's) picks one first: the AI path
  // is offered by the workspace's server, and the later steps show the workspace rather than ask for it.
  const [pickWorkspace] = useState(() => !params.get('workspace'))
  const askWorkspace = pickWorkspace && !!workspaces && workspaces.length > 1
  const detailSteps: StepKey[] = [
    'what',
    ...ENGAGEMENT_TRACKS.flatMap((t) => (tracks.includes(t) && STEP_FOR[t] ? [STEP_FOR[t]!] : [])),
    'contract',
    'review',
  ]
  // #113 prefill — the path step gates the wizard; the AI path has its own steps.
  const aiStepper = aiStepperOf()
  const active: StepKey[] =
    path === 'ai'
      ? ['path', 'upload', 'classify', 'processing', 'details', 'review-docs', 'budget']
      : path === 'manual'
        ? ['path', ...detailSteps]
        : ['path']
  // The proposal step asks for the funder and the award step for the amount: when a step is not kept, the
  // first step that is asks for them instead. (Computed on the manual steps, which start at 'what'.)
  const funderHere = detailSteps[1]
  const amountHere = detailSteps.includes('award') ? 'award' : 'contract'
  const toggle = (t: EngagementTrack) =>
    setTracks((ts) =>
      ts.includes(t)
        ? ts.filter((x) => x !== t)
        : ENGAGEMENT_TRACKS.filter((x) => x === t || ts.includes(x))
    )
  const kindWord =
    kind === 'other' || !kind ? 'engagement' : ENGAGEMENT_KIND_LABELS[kind].toLowerCase()
  const stepKey = active[Math.min(at, active.length - 1)]
  const step = STEPS.find((s) => s.key === stepKey)!
  // #113 prefill — read the uploaded documents once, when the person reaches the classify step.
  useEffect(() => {
    if (path === 'ai' && stepKey === 'classify' && reading === 'idle' && docs.length > 0)
      runPrefill()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, stepKey])
  // #113 prefill — with no path chosen only the path step exists; don't offer Create there.
  const isLast = path != null && at === active.length - 1
  // #113 prefill — a step's status for the grouped stepper, and the current section number.
  const stepStatus = (k: StepKey): 'done' | 'current' | 'later' => {
    const i = active.indexOf(k)
    if (i < 0 || i > at) return 'later'
    return i < at ? 'done' : 'current'
  }
  const aiGroupNum = aiStepper.find(
    (g) => g.head === stepKey || g.subs.some((s) => s.key === stepKey)
  )?.num
  const problems: string[] = []
  if (stepKey === 'path' && askWorkspace && !form.workspaceId) problems.push('a workspace')
  if (stepKey === 'path' && !path) problems.push('a path')
  if (stepKey === 'upload' && docs.length === 0) problems.push('at least one document')
  if (stepKey === 'classify' && reading === 'loading')
    problems.push('the documents to finish reading')
  if (stepKey === 'processing' && !processed) problems.push('the documents to finish processing')
  if (stepKey === 'budget') {
    if (budgetLines.some((l) => !l.name.trim())) problems.push('a name on every budget line')
    const names = budgetLines.map((l) => l.name.trim().toLowerCase()).filter(Boolean)
    if (new Set(names).size < names.length) problems.push('each budget line a different name')
  }
  // The AI path's details step asks what the manual path's first step asks, and is checked the same way.
  if (stepKey === 'what' || stepKey === 'details') {
    if (!kind) problems.push('a kind')
    if (!form.name.trim()) problems.push('a name')
    if (!form.workspaceId) problems.push('a workspace')
    // Its custom fields are asked for on this step: wait for them rather than skip a required one.
    else if (!workspace) problems.push('the workspace to finish loading')
    // The workspace's required custom fields of this kind are asked for here (#95).
    if (kind && workspace)
      for (const name of missingFieldNames(
        workspace.customFields ?? [],
        kind,
        form.customValues ?? {}
      ))
        problems.push(name)
  }
  if ((stepKey === funderHere || stepKey === 'details') && !form.funder?.trim())
    problems.push('the funding organization')
  // Amounts and dates may not exist yet: the engagement page asks for them until they do.
  const endsBeforeStart =
    !!form.periodStart && !!form.periodEnd && form.periodEnd < form.periodStart
  if ((stepKey === 'contract' || stepKey === 'review-docs') && endsBeforeStart)
    problems.push('an end date on or after the start')
  // Wait for the check before moving on, so a number in use is said here, never found out at Create.
  const numberNow = form.number?.trim()
  const checkingNumber =
    !!numberNow &&
    !!form.workspaceId &&
    !created &&
    checkedFor !== numberKey(form.workspaceId, numberNow)
  if ((stepKey === 'contract' || stepKey === 'review-docs') && checkingNumber)
    problems.push('the contract number to finish checking')
  else if ((stepKey === 'contract' || stepKey === 'review-docs') && inUse)
    problems.push('a contract number no other engagement uses')
  const graceErrors = {
    graceBefore: graceError(form.graceBefore, mostGrace),
    graceAfter: graceError(form.graceAfter, mostGrace),
  }
  if (
    (stepKey === 'contract' || stepKey === 'review-docs') &&
    (graceErrors.graceBefore || graceErrors.graceAfter)
  )
    problems.push('the grace period')
  if (stepKey === 'contract' || stepKey === 'review-docs')
    problems.push(...awardTermsFieldNames(form.awardTerms))
  // The same problems beside their fields on the AI review (the manual steps name them in the footer).
  const reviewErrors = {
    kind: !kind ? 'Choose a kind' : undefined,
    name: !form.name.trim() ? 'Give it a name' : undefined,
    funder: !form.funder?.trim() ? 'Name the funding organization' : undefined,
    periodEnd: endsBeforeStart ? 'The end date must be on or after the start date' : undefined,
    ...graceErrors,
  }

  // The file the contract number was read from, when it was read (#196): skipping it reads the other files again.
  const numberFile = path === 'ai' && sources.number ? docs[sources.number.doc] : undefined
  const skipNumberFile = () => {
    const i = sources.number!.doc
    set('number', '')
    setInUse(null)
    const left = docs.length - 1
    changeDocs((ds) => ds.filter((_, j) => j !== i))
    setAt(active.indexOf(left ? 'classify' : 'upload'))
  }
  const numberNote = inUse && (
    <NumberInUseNote
      inUse={inUse}
      skip={numberFile ? { fileName: numberFile.file.name, onSkip: skipNumberFile } : null}
    />
  )

  const create = async () => {
    setBusy(true)
    setError(null)
    let c = created
    try {
      const sent = kind
        ? {
            ...form,
            customValues: sendableValues(
              workspace?.customFields ?? [],
              kind,
              form.customValues ?? {}
            ),
          }
        : form
      if (!c) {
        const made = await api.post<EngagementDetail>(
          '/engagements',
          engagementBody(sent, kind, tracks)
        )
        c = { id: made.id, workspaceId: made.workspaceId, filed: 0 }
        setCreated(c)
      }
      // The documents to file: the AI path's uploads (each with its confirmed kind), else the manual
      // path's per-record files. Either way, a file for a record the person stopped tracking stays behind.
      const toFile: [DocumentKind, File][] =
        path === 'ai'
          ? docs.map((d) => [d.kind as DocumentKind, d.file])
          : (Object.entries(files) as [DocumentKind, File][])
      const kept = toFile.filter(([k]) => tracks.includes(k as EngagementTrack))
      for (const [i, [kind, file]] of kept.entries()) {
        if (i < c.filed) continue
        const body = new FormData()
        body.append('file', file)
        body.append('workspaceId', c.workspaceId)
        body.append('engagementId', c.id)
        body.append('kind', kind)
        await api.upload<DocumentDto>('/documents', body)
        c = { ...c, filed: i + 1 }
        setCreated(c)
      }
      // Save the budget drafted from the documents (A-05). A failure keeps the person here with the draft as they
      // edited it: Create again saves only the budget, or they open the engagement and set it there.
      if (path === 'ai' && budgetLines.length)
        await api.post(`/engagements/${c.id}/budget-lines/draft-save`, {
          rows: budgetLines.map((l) => ({
            name: l.name.trim(),
            reportLine: l.reportLine,
            amount: l.amount,
            narrative: l.narrative,
          })),
        })
      // The new engagement's name is in the header before its page opens.
      await refresh().catch(() => undefined)
      navigate(`/engagements/${c.id}`)
    } catch (e) {
      const message = (e as Error).message
      // Another engagement took the number meanwhile: say so beside the field, on the step that asks for it (#196).
      const taken =
        e instanceof ApiError ? (e.body as { inUse?: EngagementInUse } | null)?.inUse : undefined
      if (!c && taken) {
        setInUse(taken)
        setAt(active.indexOf(path === 'ai' ? 'review-docs' : 'contract'))
        setBusy(false)
        return
      }
      setError(
        c
          ? `The engagement was created, but not everything saved: ${message} Fix it and press Create and open again to save the rest, or open the engagement and finish there.`
          : message
      )
      setBusy(false)
    }
  }

  if (workspaces && workspaces.length === 0)
    return <Empty>No workspace yet. Ask a platform admin to set one up.</Empty>

  const fileField = (kind: keyof Files, label: string, hint: string) => (
    <Field label={label} hint={hint} className="sm:col-span-2">
      <input
        type="file"
        accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx"
        className="block w-full text-sm"
        onChange={(e) => setFiles((f) => ({ ...f, [kind]: e.target.files?.[0] ?? undefined }))}
      />
    </Field>
  )
  // Who funds it: asked on the first step this engagement uses.
  const funderFields = (
    <>
      <Field
        label="Funding organization"
        required
        hint="Who you sent it to; they award it and audit it. More than one? Name one here and add the others later, under Edit details"
      >
        <input
          className={inputClass}
          value={form.funder ?? ''}
          onChange={(e) => set('funder', e.target.value)}
        />
      </Field>
      <Field label="Funding organization contact" hint="A name or email there">
        <input
          className={inputClass}
          value={form.funderContact ?? ''}
          onChange={(e) => set('funderContact', e.target.value)}
        />
      </Field>
      <div className="aud-field sm:col-span-2">
        <span>Tags</span>
        <TagPicker
          types={workspace?.tagTypes ?? []}
          target="engagement"
          value={form.tags ?? []}
          onChange={(tags) => set('tags', tags)}
        />
        <small>
          The funding programs this is paid from, and any other tag for the engagement. The monthly
          report form prints them under Source of funds.
        </small>
      </div>
    </>
  )
  const leave = () => {
    if (
      at === 0 && !form.name.trim() && !kind
        ? true
        : confirm('Leave the setup? What you entered here is not saved.')
    )
      navigate(workspace ? `/workspaces/${workspace.id}` : '/workspaces')
  }

  return (
    <>
      <div className="aud-head">
        <div>
          <p className="aud-eyebrow">New engagement</p>
          <h1 className="aud-h1">Set up an award</h1>
          <p className="aud-sub">
            Start wherever the paperwork is. The steps on the left follow your answer, and the
            engagement opens at its first missing step when you are done.
          </p>
        </div>
      </div>

      <div className="aud-wizard">
        <div className="grid content-start gap-4">
          <Card>
            {/* #113 prefill — the AI path shows substeps nested under their section. */}
            {path === 'ai' ? (
              <ol className="aud-steps aud-steps-compact">
                {aiStepper.map((g) => {
                  const headStatus = g.head ? stepStatus(g.head) : null
                  const subStatuses = g.subs.map((s) => stepStatus(s.key))
                  const mainStatus =
                    headStatus ??
                    (subStatuses.every((x) => x === 'done')
                      ? 'done'
                      : subStatuses.some((x) => x === 'current')
                        ? 'current'
                        : 'later')
                  return (
                    <Fragment key={g.num}>
                      <li
                        className={`aud-step aud-step-${mainStatus}${g.subs.length ? ' aud-step-hassub' : ''}`}
                        aria-current={
                          mainStatus === 'current' && !g.subs.length ? 'step' : undefined
                        }
                      >
                        <span className="aud-step-dot" aria-hidden="true">
                          {mainStatus === 'done' ? '✓' : g.num}
                        </span>
                        <div className="aud-step-body">
                          <h2 className="aud-step-title">
                            {g.title}
                            {mainStatus === 'done' && <span className="sr-only">, done</span>}
                          </h2>
                          <p className="aud-step-blurb !mb-0">{g.blurb}</p>
                        </div>
                      </li>
                      {g.subs.map((s, j) => {
                        const st = stepStatus(s.key)
                        return (
                          <li
                            key={s.key}
                            className={`aud-step aud-substep aud-step-${st}${j === g.subs.length - 1 ? ' aud-substep-last' : ''}`}
                            aria-current={st === 'current' ? 'step' : undefined}
                          >
                            <span className="aud-step-dot" aria-hidden="true">
                              {st === 'done' ? '✓' : '•'}
                            </span>
                            <div className="aud-step-body">
                              <h2 className="aud-step-title">
                                {s.title}
                                {st === 'done' && <span className="sr-only">, done</span>}
                              </h2>
                            </div>
                          </li>
                        )
                      })}
                    </Fragment>
                  )
                })}
              </ol>
            ) : (
              <ol className="aud-steps aud-steps-compact">
                {active.map((key, i) => {
                  const s = STEPS.find((x) => x.key === key)!
                  const cls =
                    i < at ? 'aud-step-done' : i === at ? 'aud-step-current' : 'aud-step-later'
                  return (
                    <li
                      key={s.key}
                      className={`aud-step ${cls}`}
                      aria-current={i === at ? 'step' : undefined}
                    >
                      <span className="aud-step-dot" aria-hidden="true">
                        {i < at ? '✓' : i + 1}
                      </span>
                      <div className="aud-step-body">
                        <h2 className="aud-step-title">
                          {s.title}
                          {i < at && <span className="sr-only">, done</span>}
                        </h2>
                        <p className="aud-step-blurb !mb-0">{s.blurb}</p>
                      </div>
                    </li>
                  )
                })}
              </ol>
            )}
          </Card>
          <div className="grid justify-items-start gap-2">
            <button
              type="button"
              className="aud-help-toggle"
              aria-expanded={showHelp}
              onClick={() => setShowHelp((s) => !s)}
            >
              <span className="aud-help-q" aria-hidden="true">
                ?
              </span>
              Need a hand?
            </button>
            {showHelp && (
              <HandCard lead={step.title}>
                <p>{step.help}</p>
              </HandCard>
            )}
          </div>
        </div>

        <Card
          eyebrow={
            path === 'ai' && aiGroupNum
              ? `Step ${aiGroupNum} of ${aiStepper.length}`
              : `Step ${at + 1} of ${active.length}`
          }
          title={step.title}
        >
          <ErrorNote message={error} />
          {/* #113 prefill — step 1: choose a path; the stepper rebuilds from it. */}
          {stepKey === 'path' && askWorkspace && (
            <Field
              label="Workspace"
              required
              hint="Which team keeps this engagement"
              className="mb-4"
            >
              <select
                className={inputClass}
                value={form.workspaceId}
                // Another workspace has its own custom fields and may not offer AI: start the choice again.
                onChange={(e) => {
                  const workspaceId = e.target.value
                  setForm((f) => ({ ...f, workspaceId, customValues: {} }))
                  setPath(null)
                }}
              >
                <option value="">Choose a workspace</option>
                {workspaces!.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {stepKey === 'path' && (!askWorkspace || form.workspaceId) && (
            <div className="aud-pathpick">
              {/* Shown only when the server can read documents (AI in the app); never shown disabled. */}
              {workspace?.aiAvailable && (
                <label className="aud-pathcard aud-pathcard-ai">
                  <input
                    type="radio"
                    name="path"
                    checked={path === 'ai'}
                    onChange={() => setPath('ai')}
                  />
                  <span className="aud-pathcard-sheen" aria-hidden="true" />
                  <span className="aud-ai-tag">✨ Optional AI Automation</span>
                  <b>Read my documents for me</b>
                  <span>
                    Upload the award letter, proposal or contract. The system fills in the award,
                    drafts the budget, and shows where the award’s details came from. It may also
                    suggest rule sets and award terms, which carry no source. You review everything
                    before it is created.
                  </span>
                  <span className="aud-pathcard-points" aria-hidden="true">
                    <span className="aud-pathcard-point">Fills the award</span>
                    <span className="aud-pathcard-point">Drafts the budget</span>
                    <span className="aud-pathcard-point">Cites the award details</span>
                  </span>
                </label>
              )}
              <label className="aud-pathcard">
                <input
                  type="radio"
                  name="path"
                  checked={path === 'manual'}
                  onChange={() => setPath('manual')}
                />
                <b>Enter the details myself</b>
                <span>
                  Type the award details and set the budget up by hand. You can still upload
                  documents as you go.
                </span>
              </label>
            </div>
          )}

          {/* #113 prefill — step 2: upload the documents, remove any before moving on. */}
          {stepKey === 'upload' && (
            <div className="grid gap-4">
              <p className="text-sm text-soft">
                <b className="text-ink">Add all your documents at once.</b> Select the award letter,
                and the proposal and contract if you have them — several files together. You can
                remove any file before moving on.
              </p>
              {/* Native file-input text is hidden; our list below is the only place files show. */}
              <div className="aud-field">
                <span>Your documents</span>
                <label className="aud-filebtn">
                  <span aria-hidden="true">📎</span> Choose files
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.docx,.png,.jpg,.jpeg"
                    className="sr-only"
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? [])
                      if (files.length)
                        changeDocs((d) => [
                          ...d,
                          ...files.map((f, i) => ({
                            file: f,
                            // Placeholder until the reader runs on the classify step; the person may correct it.
                            kind: PLACEHOLDER_DOC_KINDS[
                              (d.length + i) % PLACEHOLDER_DOC_KINDS.length
                            ]!,
                          })),
                        ])
                      // Clear the native input so the same file can be re-added after removal.
                      e.target.value = ''
                    }}
                  />
                </label>
                <small>
                  Choose one or more files. Reading works best on PDF or Word files you get directly
                  from the funder vs scans or photos.
                </small>
              </div>
              {docs.length > 0 && (
                <ul className="grid gap-2">
                  {docs.map((d, i) => (
                    <li
                      key={`${d.file.name}-${i}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm"
                    >
                      <span className="font-medium">📄 {d.file.name}</span>
                      <button
                        type="button"
                        className="text-sm font-semibold text-danger hover:underline"
                        onClick={() => changeDocs((ds) => ds.filter((_, j) => j !== i))}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <small className="text-soft">
                Only the files you upload are sent to be read; nothing is kept after it answers, and
                nothing else of yours is sent.
              </small>
            </div>
          )}

          {/* #113 prefill — step 3: the reader works out what each file is; the person corrects it. */}
          {stepKey === 'classify' && (
            <>
              {reading === 'error' && (
                <ErrorNote
                  message={`We couldn’t read your documents.${readError ? ` ${readError}` : ''}`}
                />
              )}
              <ClassifyDocs
                docs={docs.map((d) => ({ name: d.file.name, kind: d.kind }))}
                loading={reading === 'loading'}
                onKind={(i, k) =>
                  setDocs((ds) => ds.map((d, j) => (j === i ? { ...d, kind: k } : d)))
                }
              />
            </>
          )}

          {/* #113 prefill — step 3 (processing): put the fields the reader found onto the form. */}
          {stepKey === 'processing' && (
            <ProcessingDocs
              done={processed}
              onDone={() => {
                setProcessed(true)
                if (fields) applyFields(fields)
              }}
            />
          )}

          {/* #113 prefill — review substeps: details, then proposal + contract together. */}
          {(stepKey === 'details' || stepKey === 'review-docs') && (
            <ReviewDetails
              section={stepKey === 'review-docs' ? 'documents' : 'details'}
              form={form}
              set={edit}
              kind={kind}
              setKind={editKind}
              tracks={tracks}
              onToggleTrack={toggle}
              workspace={workspace}
              sources={sources}
              unsure={unsure}
              notFound={notFound}
              files={docs.map((d) => d.file)}
              errors={reviewErrors}
              numberNote={numberNote}
              aiSuggestedRules={aiSuggestedRules}
            />
          )}

          {/* #113 prefill — step 4 (budget): the drafted budget (A-05). */}
          {stepKey === 'budget' && (
            <ReviewBudget
              lines={budgetLines}
              onLines={setBudgetLines}
              unplaceable={budgetUnplaced}
              award={form.awardAmount ?? null}
              files={docs.map((d) => d.file)}
            />
          )}

          {stepKey === 'what' && (
            <div className="grid gap-5">
              <fieldset className="aud-field">
                <span>
                  Kind<i className="aud-req">*</i>
                </span>
                <div className="aud-kinds">
                  {ENGAGEMENT_KINDS.map((k) => (
                    <label key={k} className="aud-kind">
                      <input
                        type="radio"
                        name="kind"
                        value={k}
                        checked={kind === k}
                        onChange={() => setKind(k)}
                      />
                      <b>{ENGAGEMENT_KIND_LABELS[k]}</b>
                      <span>{KIND_BLURB[k]}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <Field label="Name" required hint="The program or project, as your team calls it">
                <input
                  className={inputClass}
                  value={form.name}
                  onChange={(e) => set('name', e.target.value)}
                  autoFocus
                />
              </Field>
              {/* The workspace is fixed to the one this flow was opened from; shown, not chosen. */}
              {workspace && (
                <Field label="Workspace" hint="The workspace this engagement is added to">
                  <div className="aud-static">{workspace.name}</div>
                </Field>
              )}
              {kind &&
                workspace &&
                (workspace.customFields ?? []).some((f) => f.kinds.includes(kind)) && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <p className="aud-group-title !mb-0 sm:col-span-2">Custom Workspace Fields</p>
                    <CustomFieldInputs
                      fields={workspace.customFields}
                      kind={kind}
                      values={form.customValues ?? {}}
                      onChange={(v) => set('customValues', v)}
                      // Next waits for them, so each required one says so beside it from the start.
                      showMissing
                    />
                  </div>
                )}
              <fieldset className="aud-field">
                <span>What do you want to track for this {kindWord}?</span>
                <div className="grid gap-2 text-sm">
                  {ENGAGEMENT_TRACKS.map((t) => (
                    <label key={t} className="inline-flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={tracks.includes(t)}
                        onChange={() => toggle(t)}
                      />
                      {ENGAGEMENT_TRACK_LABELS[t]}
                    </label>
                  ))}
                  <label className="inline-flex items-start gap-2">
                    <input type="checkbox" className="mt-1" checked disabled />
                    <span>
                      Financials <span className="text-soft">· {FINANCIALS_BLURB}</span>
                    </span>
                  </label>
                </div>
                <small>
                  What you leave out shows greyed out as not used. You can bring it back later.
                </small>
              </fieldset>
            </div>
          )}

          {stepKey === 'proposal' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Proposal name"
                hint="As you titled it, or the request it answered"
                className="sm:col-span-2"
              >
                <input
                  className={inputClass}
                  value={form.solicitation ?? ''}
                  onChange={(e) => set('solicitation', e.target.value)}
                  autoFocus
                />
              </Field>
              {funderFields}
              <Field label="Amount requested">
                <MoneyInput
                  value={form.requestedAmount ?? null}
                  onChange={(v) => set('requestedAmount', v)}
                />
              </Field>
              <Field label="Submitted on">
                <input
                  type="date"
                  className={inputClass}
                  value={form.proposalSubmittedOn ?? ''}
                  onChange={(e) => set('proposalSubmittedOn', e.target.value)}
                />
              </Field>
              {fileField(
                'proposal',
                'The proposal as submitted',
                'PDF or DOCX. Optional now; it is step 1 of the workflow.'
              )}
            </div>
          )}

          {stepKey === 'award' && (
            <div className="grid gap-4 sm:grid-cols-2">
              {funderHere === 'award' && funderFields}
              <Field label="Award amount" hint="Often less than you asked for">
                <MoneyInput
                  value={form.awardAmount ?? null}
                  onChange={(v) => set('awardAmount', v)}
                  autoFocus
                />
              </Field>
              <Field label="Award letter dated">
                <input
                  type="date"
                  className={inputClass}
                  value={form.awardedOn ?? ''}
                  onChange={(e) => set('awardedOn', e.target.value)}
                />
              </Field>
              {fileField(
                'award-letter',
                'Award letter',
                'PDF, PNG, JPG or DOCX. Note any caps, waived prior approvals or reporting forms it states: you enter them on the next step, The contract and reporting, under Rule sets & award’s own terms.'
              )}
            </div>
          )}

          {stepKey === 'contract' && (
            <div className="grid gap-4 sm:grid-cols-2">
              {funderHere === 'contract' && funderFields}
              <p className="aud-group-title sm:col-span-2 !mb-0">Contract</p>
              <Field
                label="Contract number"
                hint="As the funder wrote it on the contract"
                className="sm:col-span-2"
              >
                <input
                  className={`${inputClass} aud-mono`}
                  value={form.number ?? ''}
                  onChange={(e) => set('number', e.target.value)}
                  autoFocus
                />
                {numberNote}
              </Field>
              {amountHere === 'contract' && (
                <Field
                  label="Contract amount"
                  hint="The total the contract awards"
                  className="sm:col-span-2"
                >
                  <MoneyInput
                    value={form.awardAmount ?? null}
                    onChange={(v) => set('awardAmount', v)}
                  />
                </Field>
              )}
              <Field label="Starts">
                <input
                  type="date"
                  className={inputClass}
                  value={form.periodStart ?? ''}
                  onChange={(e) => set('periodStart', e.target.value)}
                />
              </Field>
              <Field
                label="Ends"
                error={
                  endsBeforeStart ? 'The end date must be on or after the start date' : undefined
                }
              >
                <input
                  type="date"
                  className={inputClass}
                  value={form.periodEnd ?? ''}
                  onChange={(e) => set('periodEnd', e.target.value)}
                />
              </Field>
              <GraceFields form={form} set={set} errors={graceErrors} />
              {tracks.includes('contract') &&
                fileField(
                  'contract',
                  'Signed contract',
                  'PDF or DOCX. Optional now; it is step 4 of the workflow. Where contract terms differ from shared regulations, the contract wins.'
                )}
              <p className="aud-group-title sm:col-span-2 !mb-0 mt-2">
                Rule sets & award’s own terms
              </p>
              <RuleSetsField
                ruleSets={form.ruleSets ?? []}
                onRuleSets={(v) => edit('ruleSets', v)}
                ownRuleSets={form.ownRuleSets ?? false}
                onOwnRuleSets={(v) => edit('ownRuleSets', v)}
                workspaceRuleSets={workspace?.ruleSets ?? []}
                awardTerms={form.awardTerms ?? {}}
                onAwardTerms={(v) => edit('awardTerms', v)}
                showErrors
              />
              <p className="aud-group-title sm:col-span-2 !mb-0 mt-2">Reporting</p>
              <Field
                label="Monthly report due on day"
                hint="Unless another date was agreed by email"
              >
                <input
                  type="number"
                  min="1"
                  max="28"
                  className={`${inputClass} max-w-[8rem]`}
                  value={form.reportDueDay ?? 12}
                  onChange={(e) => set('reportDueDay', Number(e.target.value))}
                />
              </Field>
              <Field
                label="Submitted to"
                hint="The contract specialist: name and email"
                className="sm:col-span-2"
              >
                <input
                  className={inputClass}
                  value={form.reportTo ?? ''}
                  onChange={(e) => set('reportTo', e.target.value)}
                />
              </Field>
              <Field
                label="Prepared by"
                hint="Who fills the report and signs it for the organization"
              >
                <input
                  className={inputClass}
                  value={form.preparerName ?? ''}
                  onChange={(e) => set('preparerName', e.target.value)}
                />
              </Field>
              <Field label="Authorized by" hint="Who signs for the organization">
                <input
                  className={inputClass}
                  value={form.authorizerName ?? ''}
                  onChange={(e) => set('authorizerName', e.target.value)}
                />
              </Field>
            </div>
          )}

          {stepKey === 'review' && (
            <dl className="aud-dl">
              <dt>Kind</dt>
              <dd>
                <Chip tone="muted">{kind ? ENGAGEMENT_KIND_LABELS[kind] : '—'}</Chip>
              </dd>
              <dt>Name</dt>
              <dd>{form.name}</dd>
              <dt>Workspace</dt>
              <dd>{workspace?.name}</dd>
              <dt>Tracking</dt>
              <dd>{[...tracks.map((t) => ENGAGEMENT_TRACK_LABELS[t]), 'Financials'].join(', ')}</dd>
              <dt>{active.includes('proposal') ? 'Proposal' : 'Funder'}</dt>
              <dd>
                {[
                  form.solicitation?.trim(),
                  form.funder?.trim() &&
                    (active.includes('proposal') ? `to ${form.funder.trim()}` : form.funder.trim()),
                  form.tags?.length
                    ? form.tags.map((t) => tagValueLabel(workspace?.tagTypes ?? [], t)).join(', ')
                    : null,
                  form.requestedAmount ? `${money(Number(form.requestedAmount))} requested` : null,
                  form.proposalSubmittedOn
                    ? `sent ${shortDate(`${form.proposalSubmittedOn}T00:00:00Z`)}`
                    : null,
                  files.proposal?.name,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'nothing yet'}
              </dd>
              <dt>Award</dt>
              <dd>
                {!tracks.includes('award-letter')
                  ? `not used${form.awardAmount ? ` · contract amount ${money(Number(form.awardAmount))}` : ''}`
                  : active.includes('award')
                    ? [
                        form.awardAmount ? money(Number(form.awardAmount)) : null,
                        form.awardedOn ? `dated ${shortDate(`${form.awardedOn}T00:00:00Z`)}` : null,
                        files['award-letter']?.name,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'nothing yet'
                    : 'later, when it arrives'}
              </dd>
              <dt>Contract</dt>
              <dd>
                {active.includes('contract')
                  ? [
                      form.number?.trim(),
                      form.periodStart && form.periodEnd
                        ? `${shortDate(`${form.periodStart}T00:00:00Z`)} to ${shortDate(`${form.periodEnd}T00:00:00Z`)}`
                        : null,
                      form.graceBefore || form.graceAfter
                        ? `grace ${graceWords(form.graceBefore ?? 0)} before, ${graceWords(form.graceAfter ?? 0)} after`
                        : null,
                      `report due day ${form.reportDueDay}`,
                      files.contract?.name,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'later, when it is signed'}
              </dd>
              <dt>Rule sets</dt>
              <dd>
                {form.ownRuleSets
                  ? form.ruleSets?.length
                    ? `Its own: ${form.ruleSets.map(ruleSetLabel).join(', ')}`
                    : 'Its own list, none selected yet'
                  : workspace?.ruleSets.length
                    ? `The workspace's: ${workspace.ruleSets.map(ruleSetLabel).join(', ')}`
                    : "The workspace's, none set yet"}
              </dd>
              <dt>Award’s own terms</dt>
              <dd>{awardTermsSummary(form.awardTerms).join(' · ') || 'none set'}</dd>
            </dl>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <div className="text-sm text-soft">
              {problems.length > 0 ? `Still needed: ${problems.join(', ')}.` : ''}
            </div>
            <div className="aud-actions">
              <Button kind="ghost" onClick={leave} disabled={busy}>
                Cancel
              </Button>
              {at > 0 && (
                <Button onClick={() => setAt(at - 1)} disabled={busy}>
                  Back
                </Button>
              )}
              {!isLast ? (
                <Button
                  kind="primary"
                  onClick={() => setAt(at + 1)}
                  disabled={problems.length > 0}
                  data-testid="wizard-next"
                >
                  Continue
                </Button>
              ) : (
                <Button
                  kind="primary"
                  onClick={create}
                  disabled={busy || problems.length > 0}
                  data-testid="wizard-create"
                >
                  Create and open
                </Button>
              )}
            </div>
          </div>
        </Card>
      </div>
    </>
  )
}
