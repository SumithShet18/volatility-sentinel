/**
 * Trading-advice guardrail.
 *
 * The Reporter schema has no advice field, and prose fields are checked with
 * these patterns so a model cannot smuggle a recommendation into a summary.
 * This lives in the schema package so the same rule applies to LLM validation
 * and to persisted reports.
 */
const ADVICE_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:buy|sell)\b(?![- ]off)/i,
  /\b(?:go|going)\s+(?:long|short)\b/i,
  /\b(?:long|short)\s+the\s+(?:market|dip|rally)\b/i,
  /\b(?:take|set)\s+(?:a\s+)?profit\b/i,
  /\b(?:stop|set)\s+(?:a\s+)?loss\b/i,
  /\b(?:price\s+target|entry\s+price|position\s+siz(?:e|ing))\b/i,
  /\b(?:you|we|i)\s+(?:should|must|recommend|advise|suggest)\b[^.]{0,40}\b(?:trade|invest|hold|accumulate)\b/i,
];

/** Returns the matched advice phrases; an empty array means the text is clean. */
export function findTradingAdvice(text: string): string[] {
  return ADVICE_PATTERNS.flatMap((pattern) => {
    const match = text.match(pattern);
    return match === null ? [] : [match[0]];
  });
}

export function containsTradingAdvice(text: string): boolean {
  return findTradingAdvice(text).length > 0;
}
