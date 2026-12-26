import { describe, it, expect } from 'vitest';
import { lint, searchStrings, ai } from '@kestrel/core';

describe('wording checks', () => {
  it('flags proxies for protected characteristics with a reason and a suggestion', () => {
    const f = lint.lintJobText('We want a young, energetic native English speaker. Recent graduates preferred. No gaps in employment. Must be a culture fit.');
    const cats = f.map((x) => x.category);
    expect(cats).toEqual(expect.arrayContaining(['age', 'language', 'gaps', 'culture']));
    expect(f.every((x) => x.reason && x.suggestion)).toBe(true);
    expect(lint.lintJobText('Fluent written and spoken English; right to work in the UK.')).toEqual([]);
  });
  it('checks requirements: too many must-haves, required degrees and long years minimums', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ name: `Skill ${i}`, requirement: 'required' }));
    expect(lint.lintRequirements(many).some((x) => /8 required/.test(x.term))).toBe(true);
    const f = lint.lintRequirements([{ name: 'Computer science degree', requirement: 'required' }, { name: '10+ years of Java', requirement: 'required' }, { name: 'Degree', requirement: 'preferred' }]);
    expect(f.filter((x) => x.category === 'requirement')).toHaveLength(2);
  });
  it('nudges feedback away from personality, appearance and vague fit', () => {
    expect(lint.lintFeedback('Seemed abrasive and not a fit, strong accent.').map((x) => x.category)).toEqual(expect.arrayContaining(['personality', 'culture', 'appearance']));
    expect(lint.lintFeedback('Explained the migration plan clearly and covered rollback.')).toEqual([]);
  });
});

describe('search strings', () => {
  it('builds Boolean and LinkedIn strings with synonyms from confirmed criteria', () => {
    const s = searchStrings.buildStrings('Principal Solution Architect', [
      { name: 'Enterprise architecture leadership', requirement: 'required' },
      { name: 'Contact centre platforms (CCaaS)', requirement: 'required' },
      { name: 'Kubernetes', requirement: 'preferred' },
    ]);
    expect(s.boolean).toContain('AND');
    expect(s.boolean).toMatch(/"contact center"/);
    expect(s.boolean).toMatch(/togaf/);
    expect(s.preferred).toMatch(/k8s/);
    expect(s.linkedin).toBe(s.boolean);
  });
});

describe('quote verification', () => {
  const src = '[page 1, paragraph 3] Led enterprise architecture for six years, owning the target operating model.';
  it('accepts exact and ellipsis-joined quotes regardless of case and punctuation', () => {
    expect(ai.quoteFound(src, 'led Enterprise Architecture for six years')).toBe(true);
    expect(ai.quoteFound(src, 'Led enterprise architecture … owning the target operating model')).toBe(true);
  });
  it('rejects invented quotes', () => {
    expect(ai.quoteFound(src, 'Managed a team of forty engineers across Europe')).toBe(false);
    expect(ai.quoteFound(src, 'Led enterprise architecture … managed forty engineers')).toBe(false);
  });
});
