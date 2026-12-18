import { describe, expect, it } from 'vitest';
import { RULES, ruleLabel } from './edit-rule';

describe('ruleLabel', () => {
  it('names each rule for a reader who cannot change it', () => {
    expect(ruleLabel('Creator')).toBe('Only the organizer');
    expect(ruleLabel('People')).toBe('The organizer and participants');
    expect(ruleLabel('Anyone')).toBe('Anyone in the group');
  });
  it('offers each rule once in the select', () => {
    expect(RULES.map(([r]) => r)).toEqual(['Creator', 'People', 'Anyone']);
  });
});
