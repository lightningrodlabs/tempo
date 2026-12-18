import { describe, expect, it } from 'vitest';
import { showsForm } from './dialog-mode';
import { makeItem } from '../store/fake';
import type { Item } from '../tempo/client';

const me = new Uint8Array(39).fill(1);
const theirs = (edit: 'Creator' | 'Anyone', provisional = false): Item => {
  const item = makeItem(2, 1, { title: 't' });
  return { ...item, provisional, record: { ...item.record, edit } };
};

describe('showsForm', () => {
  it('shows the form for a new event', () => {
    expect(showsForm(false, undefined, me)).toBe(true);
  });
  it('shows the form to a person who may change the event', () => {
    expect(showsForm(false, theirs('Anyone'), me)).toBe(true);
  });
  it('shows the view to a person who may not change the event', () => {
    expect(showsForm(false, theirs('Creator'), me)).toBe(false);
  });
  it('shows the view while the event is still arriving', () => {
    expect(showsForm(false, theirs('Anyone', true), me)).toBe(false);
  });
  it('keeps the form open when the event becomes provisional or loses the edit right', () => {
    expect(showsForm(true, theirs('Anyone', true), me)).toBe(true);
    expect(showsForm(true, theirs('Creator'), me)).toBe(true);
  });
});
