# UI design rules — Audit Differently

Shared rules reviewed: 825aa39

How every screen looks and behaves. Read this before building or changing UI. The first two sections moved here
from CLAUDE.md unchanged (2026-12-26); sections 3 and 4 came from the review against the shared list. Number new
rules on from the last one and never renumber: code comments may cite them.

## 1. Admin tools

Every platform-admin tool looks the same (owner's decision, 2026-10-16). A tool is one entry in `TOOLS` in
`apps/web/src/pages/AdminPage.tsx` (its tile on `/admin`: icon, title, tile text) plus its page under `/admin/...`,
and the page:

- opens with `<AdminToolHead to="/admin/..." />`: the tile's icon, the title and **one line** (`sub`) saying what to
  do here. No breadcrumb: the app's header says "Admin tools: <tool>" and goes back to Admin tools (Chow, 2026-12-29).
  No eyebrow and no paragraph of directions above the work. Its title is in `ADMIN_TOOLS` (`apps/web/src/nav/places.ts`).
- puts the longer explanation (`how`) behind `<AdminHow to="/admin/..." />` ("How this works", closed until asked
  for) at the end of its main card, where the page needs one (System settings has none).
- keeps no change history of its own: every admin change shows in the Admin change history (`/admin/history`).
- uses solid controls: buttons are `kind="navy"` (the header's colour; a green `primary` only for the one creating
  action, Cancel `ghost`, never an empty outline), and status chips are solid (`<Chip … fill>`: each with a sign:
  🔄 waiting grey, ⚠️ failed amber, ⛔ refused red). The owners' own screens a tool reuses (a workspace's people and lists) keep their style.
- keeps tables and actions as the other tools do; a new tool adds its entry, its route next to `/admin` in `App.tsx`
  (an admin with no workspace reaches it too) and its admin routes in `route-gates.spec.ts`.

## 2. Messages, tips and notes on screen

Never write a new kind of box. Every message the app shows is one of these, already designed (owner's
instruction, 2026-10-16, after several plain boxes that looked bad):

- **How to do something, a tip, a reminder** ("Email receipts in", "Need a hand?"): `HandCard`
  (`components/HandCard.tsx`): navy, the yellow circle with a sign (`icon`), a title, one bold line (`lead`), then at
  most a short paragraph or a numbered list of steps. An address or code to use goes in its pill with a Copy button
  (`aud-hand-address`).
- **Where a record stands** (edits requested, sent back, approved, submitted): the month page's `StatusPanel`
  (`report-layouts/shared.tsx`): sign, heading, who and when, their own words quoted, then "What to do next".
- **Setting up a new workspace** (owners, until every item is set): its own light green card, "Set up your new workspace"
  (`pages/WorkspaceSetup.tsx`, #143; owner's choice, 2026-11-28): a progress ring, the steps as tiles, "Next up" on the
  first not done, and what a workspace is (`WORKSPACE_ABOUT`), which the navy "What's a workspace?" card says once it is gone.
- **AI:** the `aud-ai-optin` box with its chip (CLAUDE.md, "AI in the app"); in Workspace Settings, a row with the chip and no box.
- **Workspace Settings** (`pages/SettingsSheet.tsx`; owner's choice, 2026-12-28): a menu on the left, one part at a time.
  Every setting is an `ActionRow`: its name and a line about it, its control at the end; what can't be undone goes last,
  in the `DangerZone`. **No popup over a popup there:** a form or a question opens in the panel beside the menu, in place
  of the part, with Back (`DialogPanel` in `ui.tsx` does it for every `Modal` inside).
- **The end of a flow** (an import done, a batch uploaded): Import transactions' step 5: a green check with what
  happened as a centred heading (`aud-done`), the numbers as the month page's tiles (`aud-done-tiles`), then a
  `HandCard` "What to do next". Never a `Notice`.
- **What just happened** after a small action on a page ("Matched to expense 2105."): `Notice`, one line of coloured
  text with no box (`aud-quiet`, owner's decision, 2026-10-18): a green ✓ for "that worked", passed `fade` so it fades
  after a few seconds; a warning or a standing state stays and is never faded. A `Notice` is never used for guidance, a
  tip, a reminder, the end of a flow, or inside a dialog's steps (there, the problem goes beside its field, or as the
  `ErrorNote` at the top).
- **How to use a screen**, when it isn't obvious: a closed "How to …?" line under its controls with the navy `info` icon (a `<details>`, `.ss-help`), opened
  on a click, never on hover alone. Inside a navy `HandCard` it is a "How it works" pill (`.aud-hand-help`: the "i"
  circle and a chevron, lit when open; the emailed documents card, #197).
- **Adding from a file** (Bulk Add Names, a mapping, a list): never a bare file button. The button opens a dialog
  (`components/BulkAddModal.tsx`, owner's decision, 2026-11-27): the navy `HandCard` the payroll match's upload uses
  (one bold line on what the file adds, the steps, then the columns and "Download a sample (CSV)" in its pill, fictional
  rows to replace), each column explained under it, then a "Select file to upload" field and a navy "Add names"; a refusal shows at the dialog's top. Import transactions' first step and the payroll match's upload follow the same order.
- **What went wrong** (a refusal, a failed save): `ErrorNote` (`aud-error`: a soft red band, ⚠️ then the message in
  bold red), at the top of the form, dialog or section; a problem with one field goes beside that field. Never wrap an
  error in `Notice` or style a new error box.

- **Something wrong in a form:** say it beside the field, in red under it (`Field`'s `error`), and every problem at
  once, before the person presses Next, with one line at the top of the form naming the fields still to fix. Never the
  problems listed at the top, and never one problem per try. The server checks everything too and answers with every
  problem in one message; its `ErrorNote` is only for what the screen could not know. A choice the screen knows cannot work
  here (a saved mapping made for other columns) is not offered.

- **Choosing several from a list that can grow** (engagements, people, tag values):
  `MultiSelect` (`components/MultiSelect.tsx`; owner's decision, 2026-11-27; Add to staff's engagements converted, #136): a box showing the chosen ones as chips that opens a
  searchable, tickable list drawn over the page. Never a column of checkboxes, which pushes the dialog down as the list
  grows. A short fixed list (`ENGAGEMENT_TRACKS`, `TAG_TARGETS`) may stay checkboxes; "every one" is its own checkbox
  beside the picker (the financial categories' Applies to).
- **Buttons:** navy (`kind="navy"`) for actions, Next and Save; green (`primary`) only for a card's one creating
  action ("+ Invite someone", "+ Add Tag Group"), placed beside the card's heading; Cancel `ghost`; a removal is a red
  text link. A dialog saves when its form is done: no separate "Save all" button under a list.
- **The two payroll match screens stay alike** (owner's decision, 2026-10-19): the bookkeeper's per-engagement wizard
  (`PayrollProof.tsx`) and the owner's workspace match (`WorkspacePayrollPage.tsx`) are built from the same components
  (`components/payroll-match/`) and read the same way. **Both are a stepper down the side** (owner's decision,
  2026-11-15, `StepperDesign.tsx`): Upload your files / Analyzing and reconciling (animated, played once per run) /
  Review staff payroll / Review participant pay / Find missing bank lines (skipped when every bank line was found) /
  Review expenses (owner only) / Save and finish / Summary (owner only). Each step opens with its `StepHead` (step N
  of M, its title, one line on what we checked); a step passed shows a green ✓ on the rail. The review steps are
  the month end's reconciliation grid (`StaffReview`: the three tiles, rows grouped by engagement, complete rows
  folded, each proof a chip and each problem one plain sentence with its fix beside it), and people on no list are
  offered to the staff list or participants. Every footer is Back / Cancel / Next with the step it goes to ("Next:
  review participant pay →"); Next saves quietly, and Save and finish celebrates what was saved, in plain words, one
  unit per row. No "How Auto-Match decided" or "What Save will do" panels. Change one only with the other. They also
  match the same way (owner's decision, 2026-11-14): the wizard's slots are worked out by the owner's rules for its one
  month (`month-plan.ts`: `planMatch`, so a staff line takes only its tagged people's rows, then Auto-Match's sure
  pick), it reads the month's workspace files beside the engagement's own (replacing removes only the engagement's),
  both count an item complete as Payroll & Proof does, both skip a file already on the upload (same sha256), both file
  a zip's Receipts folder (the wizard on its own month, `POST /reports/:id/receipts`; owner's decision, 2026-11-14;
  the same receipt filed on both months counts once for the bills, `ExpensesService.receiptsOf`), both flag two files
  that disagree, and both save a best guess only once it is confirmed (Confirm beside it, or the file chosen by hand;
  owner's decision, 2026-11-14). Find missing bank lines lists each staff line with no bank line, found on the
  statement or drawn by hand (`FindLineModal`, the month's workspace statements included).

Keep the words short: one bold line that says the point, then steps as a list, never a paragraph that wraps three
times. Look at it in the browser at the width it will be used before showing it to the owner.

## 2a. A row's checks in a grid

Every check on a row of a grid (the reconciliation, the match's review steps, any transaction check) shows as a
solid chip (owner's rule, 2026-12-30): red when it must be resolved before the work can be saved or submitted;
yellow when it might be fine with an explanation that justifies it; green when it passes. Never a
paragraph or a box under the grid. Clicking the chip opens a modal: red or yellow, it says what is wrong and lets the
person resolve it there or learn more; green, it shows the data that made it pass (the file, the hours typed, the
choice made) and offers to change it. Resolving turns the chip green.

## 3. Waiting for a page

- **3.1 Placeholder shapes, not "Loading…"** (shared S27; owner's decision, 2026-12-26). While a main page waits for
  its data (Home, Your workspaces, a workspace, an engagement, a month), it shows soft grey blocks in the shape of
  the cards that will fill it (the header card, the workflow bar, the steps), so the page looks ready sooner and does
  not jump when the data arrives. So do the large cards a month fills on Month End Close, Files and Budgets, when the
  month is changed (owner's decision, 2026-12-29). A small wait inside a dialog or a card keeps its one-line `Empty`
  "Loading…". Each page's shape is kept in step with its layout. With reduced motion on, the blocks do not shimmer.

## 4. Motion

Short, and none at all with reduced motion on (`prefers-reduced-motion`).

- **4.1 The tab underline slides** (shared S22; owner's decision, 2026-12-26): on a row of tabs (such as the
  Final report's), the green underline slides to the tab picked in about a fifth of a second instead of jumping.
- **4.2 "How to …?" sections glide open** (shared S24; owner's decision, 2026-12-26): a closed `<details>` help line
  (`.ss-help`) opens and closes over about a fifth of a second, and what is below slides with it instead of jumping.

## Considered and left out

- **S3, buttons react within a tenth of a second when pressed:** "I would never even notice this" (owner, 2026-12-26).
- **S9, the more an action is used, the less it animates:** not wanted as a written rule (owner, 2026-12-26).
- **S11, pin the main button on phones:** "don't love that for this app" (owner, 2026-12-26).
- **S16, search forgives typos:** a financial app needs exact results more than convenience (owner, 2026-12-26).
  Payee, payroll and QuickBooks name matching stay exact as well.

## 5. Accessibility

What every screen keeps to (#118; the issue lists what is still open). The lint (`eslint-plugin-jsx-a11y`) and the
web tests (`src/a11y/`: axe over the public pages and the shared parts, and the colour tokens' contrast) catch some of
it; the rest is checked by hand with the keyboard. Neither is a screen reader test, so we don't claim WCAG 2.1 AA.

- **5.1 The keyboard reaches everything.** Every action is a `<button>` or a link. A row or a card that opens on a
  click also has a button or link inside it that does the same, and the row's own click is only a shortcut for the
  mouse (budget-groups.tsx, ProgressBars.tsx). Never an `onClick` on a `div`, `span` or `tr` alone.
- **5.2 Dialogs are `Modal`.** It takes the focus as it opens, keeps Tab inside, closes on Escape and gives the focus
  back. Don't build a dialog of your own.
- **5.3 Every control has a name.** A field goes in `Field` (its label), an icon-only button gets an `aria-label`, and
  a picture gets `alt` (`alt=""` when it only decorates).
- **5.4 Colour never says it alone.** A tone goes with words or a sign (a chip's text, ✓, ⚠️), and a highlight has a
  label. New text colours come from the tokens in `index.css` (`src/a11y/contrast.test.ts` holds them to 4.5 to 1).
- **5.5 Every chart has "Show as a table"** under it (`components/ChartTable.tsx`, or the page's own table, as the
  burn rate's bars have) and the drawing a `role="img"` with an `aria-label`.
- **5.6 A video has captions** (a `.vtt` `<track>` beside it).
