import { describe, expect, it } from 'vitest';
import { parseEvent, serializeEvent } from './model';

const timed = { v: 1 as const, title: 'Standup', tags: [], start: '2026-12-17T10:00', end: '2026-12-17T10:30', tz: 'Europe/Berlin' };
const allDay = { v: 1 as const, title: 'Offsite', tags: ['team'], allDay: true, start: '2026-12-17', end: '2026-12-18' };

describe('parseEvent', () => {
  it('accepts a timed and an all-day event', () => {
    expect(parseEvent(JSON.stringify(timed))?.title).toBe('Standup');
    expect(parseEvent(JSON.stringify(allDay))?.allDay).toBe(true);
  });

  it('defaults missing tags to an empty list', () => {
    const { tags, ...noTags } = timed;
    expect(parseEvent(JSON.stringify(noTags))?.tags).toEqual([]);
  });

  it.each([
    ['not JSON', '{"v":'],
    ['wrong version', JSON.stringify({ ...timed, v: 2 })],
    ['missing title', JSON.stringify({ ...timed, title: undefined })],
    ['bad zone', JSON.stringify({ ...timed, tz: 'Mars/Base' })],
    ['missing zone', JSON.stringify({ ...timed, tz: undefined })],
    ['bad date', JSON.stringify({ ...timed, start: 'tomorrow' })],
    ['end before start', JSON.stringify({ ...timed, end: '2026-12-17T09:00' })],
    ['end equal to start', JSON.stringify({ ...timed, end: timed.start })],
    ['all-day end equal to start', JSON.stringify({ ...allDay, end: allDay.start })],
  ])('rejects %s', (_name, json) => {
    expect(parseEvent(json)).toBeUndefined();
  });
});

describe('parseEvent repeat fields', () => {
  it('drops repeat fields of the wrong type', () => {
    const e = parseEvent(JSON.stringify({ ...timed, rrule: 5, exdates: 'x', overrides: [], reminders: ['a'], everyone: 'yes', external: 'z' }))!;
    expect(e).toBeDefined();
    for (const k of ['rrule', 'exdates', 'overrides', 'reminders', 'everyone', 'external']) expect(e).not.toHaveProperty(k);
  });

  it('keeps valid repeat fields', () => {
    const fields = {
      rrule: 'FREQ=DAILY',
      exdates: ['2026-12-18T10:00'],
      overrides: { '2026-12-19T10:00': { title: 'x' } },
      reminders: [5, 30],
      everyone: true,
      external: [{ name: 'Ann', contact: 'ann@example.org' }],
    };
    expect(parseEvent(JSON.stringify({ ...timed, ...fields }))).toMatchObject(fields);
  });
});

describe('serializeEvent', () => {
  it('drops a known field that the new content cleared', () => {
    const prev = JSON.stringify({ ...timed, location: 'Room 1', rrule: 'FREQ=DAILY', futureField: 1 });
    const next = JSON.parse(serializeEvent({ ...timed }, prev));
    expect(next).not.toHaveProperty('location');
    expect(next).not.toHaveProperty('rrule');
    expect(next.futureField).toBe(1);
  });

  it('keeps fields it does not know from the previous content', () => {
    const prev = JSON.stringify({ ...timed, futureField: 42 });
    const next = JSON.parse(serializeEvent({ ...timed, title: 'Retro' }, prev));
    expect(next.futureField).toBe(42);
    expect(next.title).toBe('Retro');
  });

  it('drops zone from an all-day event', () => {
    const out = JSON.parse(serializeEvent({ ...allDay, tz: 'Europe/Berlin' } as any));
    expect(out.tz).toBeUndefined();
  });
});

describe('identity fields', () => {
  it('uid and replaces survive serialize and parse', () => {
    const e = parseEvent(serializeEvent({ ...timed, uid: 'abc-123', replaces: 'uhCkkroot' }));
    expect(e?.uid).toBe('abc-123');
    expect(e?.replaces).toBe('uhCkkroot');
  });

  it('a known uid and replaces are cleared when the new content leaves them out', () => {
    const json = serializeEvent({ ...timed }, JSON.stringify({ ...timed, uid: 'abc', replaces: 'r' }));
    expect(JSON.parse(json).uid).toBeUndefined();
    expect(JSON.parse(json).replaces).toBeUndefined();
  });

  it('answerRoots survives as a list of strings, and anything else is dropped', () => {
    expect(parseEvent(serializeEvent({ ...timed, answerRoots: ['a', 'b'] }))?.answerRoots).toEqual(['a', 'b']);
    expect(parseEvent(JSON.stringify({ ...timed, answerRoots: ['a', 3] }))!.answerRoots).toBeUndefined();
    expect(parseEvent(JSON.stringify({ ...timed, answerRoots: 'a' }))!.answerRoots).toBeUndefined();
  });

  it('a number in uid or replaces is dropped', () => {
    const e = parseEvent(JSON.stringify({ ...timed, uid: 5, replaces: 7 }));
    expect(e).toBeDefined();
    expect(e!.uid).toBeUndefined();
    expect(e!.replaces).toBeUndefined();
  });
});
