/**
 * The plain-English vocabulary of the product. The same sentences are used in
 * the "What is this?" popovers and on the How it works page, so a term is
 * explained exactly once.
 */
export interface GlossaryEntry {
  term: string;
  plain: string;
  technical: string;
}

export const GLOSSARY: GlossaryEntry[] = [
  {
    term: 'Volatility',
    plain: 'How much the price is moving up and down.',
    technical: 'Realized volatility: the spread of returns over a fixed window.',
  },
  {
    term: 'Price swings (15-minute volatility)',
    plain: 'How much the price moved in the last 15 minutes.',
    technical: 'Realized volatility over a 15-minute window, scaled to a daily rate.',
  },
  {
    term: 'Unusualness (z-score)',
    plain: 'How many "normal swings" above the recent average the current swing is.',
    technical: 'The standardized distance between the current volatility and the baseline mean.',
  },
  {
    term: 'Normal level over the last 24 hours',
    plain: 'The typical size of a price swing, measured from the previous day.',
    technical: 'Baseline mean and standard deviation of the non-overlapping 15-minute grid.',
  },
  {
    term: 'Turbulent period',
    plain: 'A stretch of time when the price is swinging harder than usual.',
    technical: 'Episode: an open alert, its escalations and its close.',
  },
  {
    term: 'Getting more severe',
    plain: 'The state moved from unusual to very unusual.',
    technical: 'Tier escalation from Elevated to High.',
  },
  {
    term: 'Supervisor',
    plain: 'The agent that decides which specialists should look at an alert.',
    technical: 'The supervisor node writes the route and the stored plan.',
  },
  {
    term: 'Specialist agent',
    plain: 'An agent that looks at one part of the picture and reports what it found.',
    technical: 'A routed node with a fixed, read-only tool list.',
  },
  {
    term: 'Tool call',
    plain: 'A question an agent asked the system for real data.',
    technical: 'A schema-validated, read-only function call recorded in the trace.',
  },
  {
    term: 'Agent asked another agent for help',
    plain: 'One agent handed part of the work to a peer.',
    technical: 'Handoff, bounded to depth 2.',
  },
  {
    term: 'Plan',
    plain: 'The list of jobs the supervisor wrote down before the work started.',
    technical: 'The stored agent plan with goals and their status.',
  },
  {
    term: 'Route',
    plain: 'Which agents were chosen, and which were deliberately left out.',
    technical: 'The mandatory, selected and model-added agent sets.',
  },
  {
    term: 'Fact check',
    plain: 'The share of numbers in the report that were traced back to real tool data.',
    technical: 'Groundedness: checked numbers, ungrounded numbers and the resulting score.',
  },
  {
    term: 'Fell back to a simple rule-based answer',
    plain: 'The model could not answer, so a fixed rule produced the answer instead.',
    technical: 'A degraded node with an explicit degraded flag.',
  },
  {
    term: 'Judged not significant, so the investigation ended early',
    plain: 'The move was not unusual enough to need the other specialists.',
    technical: 'Short circuit: the anomaly node ends the route before the optional agents.',
  },
  {
    term: 'Similar past episode',
    plain: 'A time in the past when the market moved in a similar way.',
    technical: 'Analogue: the closest archived episodes by distance.',
  },
  {
    term: 'Risk score',
    plain: 'How serious the investigation judged the move to be, from 0 to 100.',
    technical: 'A deterministic rule score plus a small, clamped model adjustment.',
  },
  {
    term: 'Cassette (recorded data)',
    plain: 'A frozen copy of a news search, stored so a replay is identical every time.',
    technical: 'Committed news snapshot read by the cassette provider.',
  },
  {
    term: 'Replay',
    plain: 'Running a past hour through the same detector and the same agents.',
    technical: 'A replay-mode run over the archive, using recorded model answers.',
  },
];

export function glossaryEntry(term: string): GlossaryEntry | undefined {
  return GLOSSARY.find((entry) => entry.term === term);
}
