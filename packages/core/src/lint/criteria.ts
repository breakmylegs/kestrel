// Deterministic wording checks for job criteria, job descriptions, searches and feedback notes. They explain why a
// phrase is risky and suggest an alternative; they never block. Sources: UK DSIT Responsible AI in Recruitment, ICO
// recruitment guidance, Equality Act 2010 protected characteristics, Datapeople and Indeed research on requirements.

export type LintFinding = { term: string; category: 'age' | 'language' | 'nationality' | 'sex' | 'health' | 'family' | 'location' | 'gaps' | 'culture' | 'personality' | 'appearance' | 'requirement'; reason: string; suggestion: string };

type Rule = { re: RegExp; category: LintFinding['category']; reason: string; suggestion: string };

const PROXY_RULES: Rule[] = [
  { re: /\b(young|youthful|recent graduates?|new graduates?|digital natives?|under \d{2}|over \d{2}|max(imum)? age|years young|energetic young)\b/i, category: 'age', reason: 'Age, or a proxy for age, is a protected characteristic.', suggestion: 'Describe the skills or experience needed instead.' },
  { re: /\b(graduat(ed|ion) (in|after|year)|born (in|after)|class of (19|20)\d{2})\b/i, category: 'age', reason: 'Graduation or birth year works as an age proxy.', suggestion: 'Remove the year; ask for the qualification itself if it is needed.' },
  { re: /\bnative (english |german |french |spanish )?speakers?\b|\bmother tongue\b/i, category: 'language', reason: '"Native speaker" excludes fluent people and links to national origin.', suggestion: 'Say the proficiency needed, for example "fluent written and spoken English".' },
  { re: /\b(british|english|scottish|irish|european|eu) (nationals?|citizens?) only\b|\bnationality\b/i, category: 'nationality', reason: 'Nationality is protected; only a lawful right-to-work or security requirement is allowed.', suggestion: 'State the legal requirement, for example "right to work in the UK" or a named security clearance.' },
  { re: /\b(salesman|chairman|manpower|he will|his role|she will|her role|strong man|girl friday)\b/i, category: 'sex', reason: 'Gendered wording can put people off applying.', suggestion: 'Use neutral words, for example "salesperson", "chair", "they".' },
  { re: /\b(able[- ]bodied|physically fit|no disabilities|in good health|clean bill of health)\b/i, category: 'health', reason: 'Health and disability are protected; physical demands must be specific and justified.', suggestion: 'Describe the actual task, for example "able to lift 15 kg with or without adjustments".' },
  { re: /\b(no (kids|children)|married|single|childless|family commitments)\b/i, category: 'family', reason: 'Marital and family status are protected or sensitive.', suggestion: 'Describe the working pattern or travel needed instead.' },
  { re: /\b(postcode|post code|zip code|lives? (in|near) [A-Z][a-z]+ only)\b/i, category: 'location', reason: 'Postcode filters can act as a proxy for ethnicity or social background.', suggestion: 'Describe the commute or on-site days needed.' },
  { re: /\b(no (employment |career )?gaps|continuous employment|gap in (employment|cv))\b/i, category: 'gaps', reason: 'Gap penalties disadvantage carers, disabled people and others (DSIT warns against them).', suggestion: 'Assess current skills rather than continuity.' },
  { re: /\bculture fit\b|\bfits? (the|our) culture\b|\bone of the lads\b|\bbeer\b/i, category: 'culture', reason: '"Culture fit" is vague and tends to favour people like the existing team.', suggestion: 'Name the specific behaviour or value, for example "explains trade-offs to non-technical colleagues".' },
];

const FEEDBACK_RULES: Rule[] = [
  { re: /\b(abrasive|bossy|emotional|shrill|aggressive|too quiet|introverted|extroverted|personality|likeable|not likeable)\b/i, category: 'personality', reason: 'Personality labels are subjective and are more often applied to women and minorities (Textio research).', suggestion: 'Record the behaviour you observed and the criterion it relates to.' },
  { re: /\b(attractive|unattractive|well[- ]dressed|scruffy|overweight|accent|looks|appearance|old[- ]fashioned)\b/i, category: 'appearance', reason: 'Appearance and accent are not job evidence and can reflect protected characteristics.', suggestion: 'Leave them out; note only job-relevant evidence.' },
  { re: /\bculture fit\b|\bwouldn'?t fit in\b|\bnot a fit\b/i, category: 'culture', reason: '"Not a fit" without evidence is not defensible feedback.', suggestion: 'Say which agreed criterion was not evidenced and how.' },
];

function scan(text: string, rules: Rule[]): LintFinding[] {
  const out: LintFinding[] = [];
  const seen = new Set<string>();
  for (const r of rules) {
    const m = text.match(new RegExp(r.re.source, r.re.flags.includes('g') ? r.re.flags : r.re.flags + 'g'));
    for (const term of m ?? []) {
      const key = `${r.category}:${term.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ term, category: r.category, reason: r.reason, suggestion: r.suggestion });
    }
  }
  return out;
}

/** Wording that may be unlawful or exclude people, in job text, criteria or searches. */
export function lintJobText(text: string): LintFinding[] {
  return scan(text ?? '', PROXY_RULES);
}

/** Feedback-quality nudges for notes and interview feedback (personality, appearance, vague "fit"). */
export function lintFeedback(text: string): LintFinding[] {
  return scan(text ?? '', FEEDBACK_RULES);
}

/** Requirements checks across confirmed criteria: too many must-haves, degree requirements, years minimums. */
export function lintRequirements(criteria: { name: string; description?: string | null; requirement: string; active?: boolean }[]): LintFinding[] {
  const active = criteria.filter((c) => c.active !== false);
  const required = active.filter((c) => c.requirement === 'required');
  const out: LintFinding[] = [];
  if (required.length > 6) out.push({ term: `${required.length} required criteria`, category: 'requirement', reason: 'Long must-have lists put strong candidates off and narrow the pool (Datapeople, Indeed research).', suggestion: 'Keep five or six true must-haves; move the rest to preferred.' });
  for (const c of required) {
    const t = `${c.name} ${c.description ?? ''}`;
    if (/\b(degree|bsc|ba|msc|mba|phd|graduate)\b/i.test(t)) out.push({ term: c.name, category: 'requirement', reason: 'A required degree excludes people with equivalent experience.', suggestion: 'Ask for the skill or "degree or equivalent experience", or make it preferred.' });
    const y = t.match(/\b(\d{1,2})\+?\s*(years|yrs)\b/i);
    if (y && Number(y[1]) >= 5) out.push({ term: c.name, category: 'requirement', reason: `A minimum of ${y[1]} years is a weak predictor and can work as an age filter.`, suggestion: 'Describe what the person must have done, not for how long.' });
  }
  return [...out, ...active.flatMap((c) => lintJobText(`${c.name} ${c.description ?? ''}`).map((f) => ({ ...f, term: `${f.term} (in "${c.name}")` })))];
}
