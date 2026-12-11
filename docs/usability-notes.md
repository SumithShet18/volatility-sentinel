# Usability notes

Status: the human sessions required by `docs/WEB_REDESIGN_PLAN.md` §1 are **NOT RUN**.
This file records the protocol, the automated evidence that stands in for it now,
and the observations from the internal passes. It does not claim a usability
result that was not measured.

## 1. What the plan asks for

From `docs/WEB_REDESIGN_PLAN.md` §1:

- **5-second test.** A first-time visitor opens the Overview and can answer,
  without scrolling: what is this; is it live or a replay and is it working; what
  should I click first.
- **5-minute test.** The same person can, without help: open an investigation,
  say which agents ran and which were skipped, find the evidence behind the
  conclusion, see how risk was scored, and explain the trust checks.
- Run both with three people outside the team (not classmates who know the
  project), record the results here, and fix and retest if two or more people
  fail the same step.

## 2. Human sessions: NOT RUN

No external participants were available for this work session, and a usability
result cannot be invented. The session is therefore open. It is not a code
blocker: the acceptance step is a human test of the built app, not a gate the
toolchain can run.

### Protocol to run it

1. Start the stack with `npm start` and open `http://127.0.0.1:3001`.
2. Use a participant who has not seen the project. Do not explain the product.
3. **5-second test.** Show the Overview for five seconds, hide it, then ask the
   three questions above. Record the answers verbatim.
4. **5-minute test.** Ask the participant to do the five tasks above without
   help. Record where they hesitate, what they click first and any term they
   ask about.
5. Repeat with three participants. A step fails when the participant cannot
   complete it unaided. If two or more fail the same step, fix that step and
   retest with three new participants.
6. Write the dated results, the failures and the fixes below this section.

## 3. Automated evidence (measured)

These checks are in the repository and run in `npm run test:e2e`. They verify the
same behaviours the human tests look for, but they do not replace a person's
first impression.

| Plan requirement | Automated check | Result |
|---|---|---|
| Overview says what the system is and links to the first step | `journeys.spec.ts` › "the overview loads and explains what the system does" | passes |
| An investigation opens from the list and the case file renders | "the visitor opens the latest investigation and reads the case file" | passes |
| Skipped agents say why they were skipped | "a skipped agent explains why it was skipped" | passes |
| Evidence sources are listed, or the page says there are none | "the evidence section lists the sources or says there are none" | passes |
| The fact check shows how many numbers were traced back | "the fact check shows how many numbers were traced back" | passes |
| Theme toggle works and persists | "the theme toggle switches between light and dark" | passes |
| Deep links work and Back returns to the overview | "a deep link opens directly and Back returns to the overview" | passes |
| Operator approves a pending proposal | "the operator approves a pending proposal" | passes |
| Progress appears during a run | "live progress appears during a manual investigation" | passes |
| No page needs horizontal scrolling at 360 px | `accessibility.spec.ts` › 360 px overflow | passes |
| Keyboard-only Case File pass | `accessibility.spec.ts` › keyboard pass | passes |
| Every page is clean in both themes | `accessibility.spec.ts` › axe, 5 pages × 2 themes | passes |

## 4. Observations from the internal passes

These are from building and reviewing the app, and from the automated checks.
They are not participant data.

- **First screen.** The Overview opens with one sentence of purpose, a live or
  replay label and a "What is this?" popover. No detector jargon is on the first
  screen; `npm run check:content` fails the build if `z-score`, `EWMA`,
  `Parkinson` or `Kafka` appears in a heading outside How it works.
- **Contrast.** The first axe run failed 8 light-theme checks on muted text. The
  light tokens were darkened (`--muted`, `--brand`, `--ok`, `--warn`) and the
  diluted `text-muted/70` and `text-muted/80` classes were removed. Every page is
  now clean in both themes.
- **Graph labels.** Screen readers announced the agent graph nodes with a colon
  and two separate text runs; axe reported a label/name mismatch. The node text
  is now one text run and the accessible name matches the visible words.
- **Headlines.** Stored report headlines carried ISO timestamps. They are
  humanised at render time ("03:07 UTC on 11 December 2026") without rewriting
  the stored report.
- **Mobile.** The operator controls move behind the header menu; the approval
  journey runs desktop-only for that reason. The 360 px pass found no overflow.
- **Reduced motion.** The `prefers-reduced-motion` block in `index.css` disables
  the pulse and transition animations; nothing depends on motion to convey
  state, because status is always an icon plus a word.

## 5. Open items

- The three-participant sessions above are still to be run and recorded.
- Screenshots of every page in both themes at desktop and mobile are in
  `docs/screenshots/` (`<page>-<theme>-<device>.png`).
