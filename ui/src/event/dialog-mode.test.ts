import { describe, expect, it } from 'vitest';
import { blocksClose, shownEvent, showsForm } from './dialog-mode';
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

describe('blocksClose', () => {
  it('the form refuses a close by the overlay or Escape, the view and the buttons do not', () => {
    expect(blocksClose(true, 'overlay')).toBe(true);
    expect(blocksClose(true, 'keyboard')).toBe(true);
    expect(blocksClose(true, 'close-button')).toBe(false);
    expect(blocksClose(false, 'keyboard')).toBe(false);
    expect(blocksClose(false, 'overlay')).toBe(false);
  });
});

describe('shownEvent', () => {
  const old = { v: 1, title: 'Old', tags: [], start: '2027-03-01T10:00', end: '2027-03-01T11:00', tz: 'UTC' };
  it('shows the event as the store holds it now', () => {
    const item = makeItem(2, 2, { ...old, title: 'New', location: 'Room 2' });
    const shown = shownEvent(item, '2027-03-01T10:00', old as any, 'UTC');
    expect(shown.title).toBe('New');
    expect(shown.location).toBe('Room 2');
  });
  it('shows the clicked occurrence of a repeating event', () => {
    const series = { ...old, title: 'Weekly', rrule: 'FREQ=WEEKLY' };
    const shown = shownEvent(makeItem(2, 2, series), '2027-03-08T10:00', old as any, 'UTC');
    expect(shown.title).toBe('Weekly');
    expect(shown.start).toBe('2027-03-08T10:00');
  });
  it('keeps what was opened when the store has no readable event', () => {
    expect(shownEvent(makeItem(2, 2, {}, true), '2027-03-01T10:00', old as any, 'UTC').title).toBe('Old');
    expect(shownEvent(undefined, '2027-03-01T10:00', old as any, 'UTC').title).toBe('Old');
  });
});
