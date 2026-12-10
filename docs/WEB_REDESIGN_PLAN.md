# Web App Redesign Plan: an agentic-AI demonstration anyone can understand

Place this file at `docs/WEB_REDESIGN_PLAN.md`. It extends `PROJECT_SPEC.md` (sections 6.6, 7, 10.2, 10.3). Where they conflict, `PROJECT_SPEC.md` wins on architecture and rules, and this file wins on the web app.

---

## 1. Purpose and success test

**What the app must demonstrate:** when crypto prices start swinging unusually hard, a team of AI agents investigates why, scores how serious it is, and produces a report whose every number can be checked. The agents are the product. The market data is the trigger.

**The 5-second test.** A person who has never seen the project opens the Overview and can answer, without scrolling:
1. What is this? (a system that detects unusual price swings and has AI agents investigate them)
2. Is it live or a replay, and is it working right now?
3. What should I click first?

**The 5-minute test.** The same person can then, without help: open an investigation, say which agents ran and which were skipped, find the evidence behind the conclusion, see how risk was scored, and understand what the "trust checks" mean.

Acceptance: run both tests with 3 people outside the team (not classmates who know the project). Record results in `docs/usability-notes.md`. Fix and retest if two or more fail the same step.

## 2. Diagnosis of the current app (from the frontend audit)

- **Too many pages, wrong emphasis.** Eight pages. The agents, which are the course focus, are page 2 of 8 behind Live Monitor, and the 13-section report is a wall of detail.
- **Quant-first language.** "Z-score", "EWMA", "Parkinson", "baseline std" appear with no explanation. Eight small metric tiles per asset.
- **Off-goal pages.** Historical explorer, heatmap, drawdown, Compare and correlation matrix are generic market analysis, computed in the browser, and unrelated to the agentic goal.
- **No narrative.** Nothing tells a new visitor what the system does or in what order things happen.
- **Weak navigation.** State-based routing: no URLs, no deep links, Back button broken, refresh resets to the first page.
- **Defects found.** Hard-coded thresholds in the Live Monitor and footer. The Methodology page claims manual investigations return 501, which is no longer true. Approve and reject buttons and manual-investigation trigger are not wired to the existing admin endpoints. The Pipeline diagram has no Agents node, and the agents consumer showed lag 6 because the service was not running.
- **Hidden agent work.** The visitor cannot watch the agents work. The report appears only when finished.

## 3. Information architecture

### 3.1 New navigation (six items)

| # | Page | Route | Purpose |
|---|---|---|---|
| 1 | **Overview** | `/` | Explain the system in three steps, show it is alive, point to the latest investigation |
| 2 | **Investigations** | `/investigations`, `/investigations/:id` | The core: list of cases and the **Case File** for each |
| 3 | **Live Market** | `/market`, `/market/:symbol` | What the detector sees now, plus alert history |
| 4 | **Replay Lab** | `/replay` | Watch a historical crisis run through the real system. Shown only when the backend feature is on |
| 5 | **Evidence** | `/evidence` | Measured results from P4: does detection work, do the agents add value. Shown only when results exist |
| 6 | **How it works** | `/how-it-works` | Architecture, live system status, glossary, methodology, limitations |

### 3.2 What happens to each current page

| Current | Decision |
|---|---|
| Live Monitor | **Simplify** into Live Market (one chart per question, advanced numbers collapsed) |
| Agents | **Rebuild** as Investigations and the Case File |
| Alerts Log | **Merge** into Live Market as an "Alert history" tab |
| Pipeline | **Merge** into How it works as "Live system status" and the header status pill |
| Methodology | **Merge** into How it works |
| Event Study | **Replace** by Replay Lab |
| Historical, Compare | **Remove**, with `series.ts` functions for heatmap, drawdown, correlation and normalisation, their tests and the browser-side volatility estimate |

Removing browser-computed statistics also removes the confusing "explorer estimate versus detector output" distinction. **The browser never computes detector outputs.**

## 4. Design system and standards

- **Stack.** Keep React, TypeScript, Vite, Tailwind v4, Recharts. Add: `react-router` (v7, declarative or data mode, no framework mode), `@tanstack/react-query` v5, `shadcn/ui` (Radix primitives, copied into the repo) for Dialog, Tabs, Tooltip, Popover, Sheet, Accordion, Table, Badge. Upgrade to React 19 only if every dependency supports it with no code churn. Otherwise stay on 18.
- **Types.** Import API types from `packages/schemas`. Remove the hand-mirrored interfaces in `api.ts`. If the web app cannot import the package, generate types from `/openapi.json` and commit the generator script. Do not hand-write mirrors.
- **Server state.** TanStack Query replaces the custom `useApi`. SSE messages invalidate or patch queries and are never rendered directly. Polling intervals live in one config file.
- **Routing.** Real URLs. The API's static server must serve `index.html` for any non-API path (exclude `/api`, `/healthz`, `/readyz`, `/openapi.json`, `/docs`). Route-level code splitting with `React.lazy`, which also removes the 500 kB bundle warning.
- **Theme.** Light and dark, following the system setting, with a toggle. Colours are CSS variables (design tokens). Keep the slate and cyan identity.
- **Type scale.** Body 16 px minimum. Mono only for ids, hashes and raw values. Generous spacing. One accent colour for actions.
- **Status semantics (never colour alone).** Every status pairs a colour with an icon and a word: Normal (check), Elevated (alert triangle), High (siren). Agent states: Ran, Skipped (with reason), Degraded (with reason), Rejected.
- **Accessibility.** WCAG 2.2 AA target. Keyboard reachable everything, visible focus, semantic landmarks, labelled controls, `prefers-reduced-motion` respected, charts have a one-sentence text summary and a data table toggle. `@axe-core/playwright` must report no serious or critical violations on every page.
- **Responsive.** Mobile first. Everything usable at 360 px wide. Tables become stacked cards on small screens.
- **Empty, loading, error.** Every data region has all three. Empty states explain why it is empty and what to do next, with a link.
- **Provenance badges, everywhere data appears.** `Live`, `Replay`, `Archive`. A page never mixes them silently.
- **AI transparency badge in the header.** Shows the AI mode honestly: "AI: recorded responses", "AI: live (model name)", or "AI: demo stub". News mode likewise ("News: cached articles", "News: live search", "News: off"). Backed by `/api/config` (no secrets).
- **No fabricated data.** Never invent, interpolate or simulate values for display. Unknown is shown as "not available" with a reason.

## 5. Language and copy rules

1. Plain English first, technical term second, in the form **"Price swings (15-minute volatility)"**.
2. Every metric has a small "What is this?" popover with one sentence and, where useful, an example.
3. Sentence-case headings. No jargon in headings. Numbers always have units.
4. Never say "Kafka stream processing" in the first screen. Architecture words belong on How it works.
5. Every page begins with one sentence stating what the page is for.
6. A fixed disclaimer in the footer and on the Case File: "Monitoring only. Not financial or trading advice."

### 5.1 Label mapping

| Old | New (with popover) |
|---|---|
| Z-score | Unusualness (z-score): how many "normal swings" above the recent average |
| 15m vol | Price swings, last 15 min |
| Baseline mean and std | Normal level over the last 24 hours |
| Episode | Turbulent period |
| Percentile | Higher than X% of readings in the last 24 hours |
| Elevated / High | Elevated: unusual. High: very unusual |
| Tier escalation | Getting more severe |
| Groundedness | Fact check: share of numbers traced to tool data |
| Handoff | Agent asked another agent for help |
| Degraded | Fell back to a simple rule-based answer |
| Short circuit | Judged not significant, so the investigation ended early |
| Analogue | Similar past episode |

### 5.2 Glossary (How it works page, also linked from popovers)

volatility, realized volatility, z-score, baseline, tier (Normal, Elevated, High), turbulent period (episode), supervisor, specialist agent, tool call, handoff, plan, route, grounding, fact check, risk score (rule-based part and AI adjustment), cassette (recorded data), replay.

## 6. Page specifications

### 6.1 Overview (`/`)

Top to bottom:

1. **Headline and one-liner.** "Volatility Sentinel. When crypto prices start swinging unusually hard, a team of AI agents investigates why, rates how serious it is, and shows the evidence."
2. **Three-step strip: Detect, Investigate, Verify.** Each step has an icon, two lines of text and a live status:
   - Detect: "Every minute, the system compares price swings with the previous 24 hours." Status: last data age per asset.
   - Investigate: "A supervisor plans the work and assigns specialist agents: anomaly, market, history and news." Status: investigations today.
   - Verify: "Every number in the report is checked against the data the agents retrieved. Risk is scored by rules, and the AI can only adjust it slightly." Status: latest fact-check score.
3. **Latest investigation card.** Headline, risk badge, one-sentence summary, which agents ran, time. Primary button "Open case file".
4. **Market strip.** Three compact asset cards (price, state badge Normal, Elevated or High, "last updated"). Click goes to Live Market.
5. **Two calls to action.** "Watch a replay of a real crisis" (Replay Lab, when enabled) and "Read how it works".
6. **System status line.** Live or replay, AI mode, all components healthy or what is degraded.

Empty state when there are no investigations: "No investigations yet. They start automatically when the detector raises an alert. You can also watch a replay." (with link).

### 6.2 Investigations (`/investigations`)

- List with filters (asset, risk level, status running, done or degraded). Each row: headline, asset, risk badge, time, number of agents run, degraded marker.
- Running investigations appear at the top with a live progress indicator (see 8.1).
- Row opens the Case File.

### 6.3 Case File (`/investigations/:id`): the core page

Desktop layout: sticky section navigation on the left, content on the right. Mobile: sections stack with a jump menu. **Progressive disclosure:** the first screen answers the question; details are collapsed.

**Section A, Verdict (always open).** Headline. Risk badge with score and level. Plain-language summary (the report's executive summary). "Suggested monitoring actions (not trading advice)" as a short list. Provenance badge and AI-mode badge. Timestamp and duration.

**Section B, How the agents worked (open by default).** A fixed-layout **agent graph** (SVG): Supervisor, then Anomaly, Market, History, News in parallel, then Join, Risk, Verifier, Reporter. Each node shows its state (ran, skipped with reason, degraded with reason). Handoffs are drawn as arrows with the reason on hover or tap. Clicking a node opens its panel: finding, confidence, tool calls. Below the graph: the stored **plan** as a short checklist (goal, status), and the **route** in one sentence, for example "News was searched because the move was High and limited to one asset." The sentence is built from the stored route and skip reasons, never invented.

**Section C, What each agent found.** One card per agent: name, confidence, two-line finding, "show tool calls" toggle.

**Section D, Evidence.**
- Similar past episodes (table): date, asset, similarity, outcomes after 1h, 4h and 24h. **Forward outcomes that were not known at the alert time are null and shown as "not yet known at alert time"** (spec D14). Never display a number for them.
- News sources: title, domain, date, link, provider. If none: "No news evidence found. The report does not guess a cause."

**Section E, Trust checks.**
- Fact check: score, numbers checked, numbers that could not be traced, with the list.
- Source check: every cited source came from the search tool: pass or fail.
- Risk breakdown: a single horizontal bar: rule-based score, plus AI adjustment (clamped to the allowed range), with the justification text.
- Degraded flags in words ("The news agent was unavailable, so a rule-based answer was used").

**Section F, Proposed detector change (only if present).** Current and proposed thresholds side by side, rationale, status. **Operator mode** shows Approve and Reject buttons.

**Section G, Technical details (collapsed by default).** Plan JSON, tool calls (input, output, hash, latency), trace table (node, status, duration, tokens, cost), raw report JSON download.

Operator mode (see 6.8) also shows "Re-run investigation".

### 6.4 Live Market (`/market/:symbol`)

- Asset tabs. A state banner in plain words: "BTC is in a normal period" or "BTC is in a turbulent period (Elevated) since 14:32 UTC. An investigation is [running | complete]" with a link.
- **Chart 1:** price with turbulent periods shaded.
- **Chart 2:** "Price swings versus normal level": volatility line, normal-level band, **thresholds drawn from `/api/config`**, never literals.
- Three plain tiles: price swings now, normal level, unusualness. Each with a popover. "Advanced metrics" accordion holds the rest (EWMA, Parkinson, volume ratio, percentile, baseline, gap minutes).
- Tab **Alert history:** the existing table (time, asset, type in plain words, tier, reason, linked investigation), filters, pagination.
- SSE for live rows. Show data age and mode.

### 6.5 Replay Lab (`/replay`), enabled by backend feature flag

Purpose: the demonstration path when no live alert exists.
1. Choose a labelled historical event (name, date, one-line description) and a speed.
2. Start. A replay clock runs. A compact price and volatility chart advances. When the detector alerts, a toast appears. The agent timeline for that alert plays live and then links to the Case File.
3. Banner always visible: "Replay of [event], run through the same detector and agents. AI responses are [recorded]."
4. Controls: pause, speed, restart.

Source of truth: the backend replay service (P4), which re-runs the real graph in recorded-LLM mode with news cassettes. The page shows nothing fabricated. If the backend feature is off, the page is hidden from navigation.

### 6.6 Evidence (`/evidence`), enabled when P4 results exist

Reads committed results through the API (see 8.3). Every number has the run date, commit and model name.
- **Does detection work?** Table of the detector and baselines: precision, recall, detection delay, false alerts per week, on held-out events. Precision-recall chart. One-sentence conclusion per table written from the data, not hand-edited.
- **Do the agents add value?** Fact-check score, source validity, route accuracy, degraded rate, latency, tokens, cost; comparison with the single-prompt baseline.
- **Limits.** The limitations list from `docs/limitations.md`.
- **Reproduce.** The exact command (`npm run eval`).

### 6.7 How it works (`/how-it-works`)

1. Architecture diagram: Market data, Kafka, Detector, Alert, Agent team, Report. Each box shows live health. Click expands the technical status tables (consumer lag, topics, freshness) previously on the Pipeline page. **Includes the Agents service and the AI and news modes.**
2. The agent team: one card per agent (purpose, tools it may use).
3. How risk is scored, in plain steps.
4. Methodology: estimators, baseline, tiers (values read from `/api/config`).
5. What is real and what is not: live data, archive, replay, recorded AI responses, no synthetic market data.
6. Glossary.
7. Limitations (from the docs).
8. Links: GitHub, API docs, evaluation.

### 6.8 Operator mode (global)

A small "Operator" entry in the header opens a dialog for the admin token. The token is kept **in memory only** (never local storage, never in a URL). Operator mode reveals: approve or reject threshold proposals, trigger a manual investigation on an alert, re-run an investigation. All existing admin endpoints; add the missing POST helpers with error handling. Public visitors never see these controls.

## 7. Header, footer, shell

- **Header:** logo and name, six nav items (collapsing to a menu on small screens), data mode chip (Live or Replay), AI mode badge, system status pill (opens a side sheet with the component list), theme toggle, Operator, GitHub link.
- **Footer:** disclaimer, config version, app version and commit, link to docs.
- **First visit:** no tour. The Overview is the onboarding. Add a guided tour only if the 5-minute test shows people still get lost.

## 8. Backend and API additions (keep them small)

### 8.1 Live agent progress (required for "watch the agents work")

- Agents service emits events as the graph runs and persists them in `investigation_events (investigation_id, seq, type, node, summary, payload jsonb, ts)`.
- Event types: `plan_created`, `node_started`, `node_finished`, `tool_called`, `handoff`, `route_decision`, `verifier_result`, `completed`, `failed`.
- Publish to a Kafka topic `crypto-investigation-events` keyed by investigation id (or Postgres LISTEN/NOTIFY if simpler; record the choice in an ADR).
- API: `GET /api/investigations/:id/events` (full timeline) and an SSE channel `investigation-events` that sets `id:` per event so reconnecting clients resume with `Last-Event-ID` and late viewers load the stored timeline first.
- Zod schema `InvestigationEvent` in `packages/schemas`. Payloads contain no secrets and no raw prompts.
- This item moves out of the P5 backlog.

### 8.2 Config exposure

`/api/config` adds: `llm.mode`, `llm.model` (if live), `news.provider`, `features.replay`, `features.evaluation`, and the detector thresholds already exposed. No secrets, ever.

### 8.3 Evidence and replay (P4 dependencies)

- `GET /api/evaluation/summary` serves the committed result files (detector and agent) with run date, commit and model.
- `GET /api/replay/events`, `POST /api/replay`, `GET /api/replay/:id` (with SSE). Replay runs the real graph in recorded-LLM mode.

### 8.4 Static serving

SPA fallback to `index.html` for non-API paths.

### 8.5 Service hygiene

The agents service must be part of the normal start command and compose profile so its consumer is active. The system status must show it.

## 9. Phases

| Phase | Scope | Accepted when |
|---|---|---|
| **W0 Foundations** | Remove off-goal pages and code. Add router, TanStack Query, shadcn, tokens, theme, layout shell, header and footer, SPA fallback, shared types from `packages/schemas`, thresholds from config, `/api/config` additions. Wire the missing POST helpers and Operator dialog | App builds and runs with the six-item nav (Replay Lab and Evidence hidden by flags). Deep links and Back work. No literal thresholds in the web code. Bundle split per route. |
| **W1 Overview and How it works** | Pages 6.1 and 6.7, glossary, popovers, status pill and sheet, Agents node in the architecture | 5-second test passes with 3 outsiders. Axe clean. |
| **W2 Investigations and Case File** | Pages 6.2 and 6.3 including the agent graph, trust checks, evidence, operator actions | A newcomer can answer the 5-minute test questions. Forward outcomes show null correctly. Degraded and skipped states render. |
| **W3 Live Market** | Page 6.4 with plain-language states, simplified charts, alert history tab | Thresholds from config. Advanced metrics collapsed. Alert rows link to investigations. |
| **W4 Live progress** | 8.1 backend and the live timeline on the Case File and Overview | Starting an investigation shows plan and node events appearing live. Reload mid-run restores the timeline. Reconnect resumes from `Last-Event-ID`. |
| **W5 Replay Lab and Evidence** | 6.5, 6.6 and 8.3, after the P4 backend exists | A visitor can run a replay end to end and read results with dates and commits. |
| **W6 Polish and proof** | Responsive pass at 360 px, reduced motion, copy edit against section 5, empty and error states audit, Playwright journey tests, screenshots and a short screen recording for the README, usability tests | All gates in section 10 green. `docs/usability-notes.md` written. |

W5 depends on P4. W0 to W4 do not, and can start now.

## 10. Quality gates

- `lint`, `format:check`, `typecheck`, unit and component tests pass. The web app is added to coverage reporting.
- **Playwright journeys** against the running stack with the mock LLM and cassette news (no keys, no cost): Overview loads and explains; open the latest investigation; expand a skipped agent and read its reason; open sources; see the fact check; toggle theme; deep link and Back; operator approves a proposal; live progress appears during a manual investigation.
- **Accessibility:** axe clean on every page in both themes, keyboard-only pass on the Case File.
- **Performance:** route-level splitting. Report bundle sizes. Lighthouse run once at the end and recorded, not iterated on endlessly.
- **Content check:** a script fails the build if a banned jargon term appears in a heading (`z-score`, `EWMA`, `Parkinson`, `Kafka`) outside How it works and popovers.
- **No fabricated data:** a test asserts the web bundle contains no `Math.random()` used for data and no demo data source.
- Screenshots of every page, light and dark, desktop and mobile, committed under `docs/screenshots/`.

## 11. Rules for the coding agent, and what NOT to spend time on

**Do not:**
- Add accounts, authentication systems, i18n, PWA, SSR or a Next.js migration, Storybook, a custom design system, animation libraries, a state-management library beyond TanStack Query and the URL, a charting library other than Recharts, or any extra page not listed here.
- Rewrite backend code beyond section 8.
- Polish visuals in loops. Time-box each phase. Match the spec, pass the tests, move on.
- Run the full gates after every small edit. Run focused tests while working, and the full set at the end of each phase.
- Write long comments or documentation beyond what each phase lists.
- Add any dependency that needs an account, key or payment (spec rule 15). Ask before adding any dependency not named here.

**Do:**
- Keep what already works: `format.ts`, the SSE hook logic, the error boundary, the existing endpoint contracts.
- Follow the spec's honesty rules: provenance badges, no invented values, forward outcomes null when unknown, degraded states visible, mode badges truthful.
- Keep everything free: Playwright and tests run with the mock LLM and cassettes, with no secrets in CI.
- After each phase, report: what changed, what was verified (paste outputs), what is not done, and any assumption recorded in `docs/decisions-open.md`.
- Ask when a requirement is ambiguous instead of guessing, and record the assumption.
