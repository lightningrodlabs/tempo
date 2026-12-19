import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { encodeHashToBase64 } from '@holochain/client';
import type { TimeBox } from './view';
import { backgroundEvents, bandBackground, boxEvent, boxTitle } from './draw';

const creator = new Uint8Array(39).fill(7);
const root = new Uint8Array(39).fill(9);
const key = encodeHashToBase64(creator);
const names = new Map([[key, 'Ana']]);

function box(over: Partial<TimeBox> = {}): TimeBox {
  return {
    groupId: 'g1',
    item: { root, record: { creator } } as any,
    occurrence: '2026-12-18T10:00',
    time: { title: '', start: '2026-12-18T10:00', end: '2026-12-18T11:00', allDay: false, tz: 'UTC' } as any,
    level: 'absolute',
    ...over,
  };
}

describe('boxTitle', () => {
  it('names the person, and with a label also the group', () => {
    expect(boxTitle(box(), names)).toBe('Busy: Ana');
    expect(boxTitle(box({ label: 'Work' }), names)).toBe('Busy: Ana (Work)');
  });
  it('gives the title Busy for an unknown person', () => {
    expect(boxTitle(box(), new Map())).toBe('Busy');
  });
});

describe('boxEvent', () => {
  it('has no drag and no resize, and a soft class for tentative and prefer-not', () => {
    const e = boxEvent(box(), names, 'UTC');
    expect(e.calendarId).toBe('busy');
    expect(e.id.startsWith('busy-g1-')).toBe(true);
    expect(e._options).toMatchObject({ disableDND: true, disableResize: true });
    expect((e._options as any).additionalClasses).toEqual(['tempo-busy']);
    for (const level of ['tentative', 'prefer-not'] as const)
      expect((boxEvent(box({ level }), names, 'UTC')._options as any).additionalClasses).toEqual(['tempo-busy', 'tempo-soft']);
  });
  it('keeps the dates of an all-day box, with the inclusive end', () => {
    const time = { title: '', start: '2026-12-18', end: '2026-12-20', allDay: true } as any;
    const e = boxEvent(box({ time }), names, 'UTC');
    expect(e.start.toString()).toBe('2026-12-18');
    expect(e.end.toString()).toBe('2026-12-19');
  });
});

describe('backgroundEvents', () => {
  it("moves a band to the viewer's zone, and the outside time has no title", () => {
    const outside = [{ from: Temporal.Instant.from('2026-12-18T00:00:00Z'), to: Temporal.Instant.from('2026-12-18T08:00:00Z') }];
    const band = box({ label: 'Gym', level: 'prefer-not' });
    const out = backgroundEvents([band], outside, 'Europe/Paris');
    expect(out).toHaveLength(2);
    expect((out[0].start as Temporal.ZonedDateTime).toString()).toContain('2026-12-18T11:00:00+01:00');
    expect(out[0].title).toBe('Gym');
    expect(String(out[0].style.background)).toContain('repeating-linear-gradient');
    expect(out[1].title).toBeUndefined();
    expect((out[1].start as Temporal.ZonedDateTime).toString()).toContain('2026-12-18T01:00:00+01:00');
    expect(out[1].style.background).not.toContain('repeating');
  });
});

describe('bandBackground', () => {
  const lines = (bg: string) => bg.split('repeating-linear-gradient').length - 1;
  it('cross-hatches not available and single-hatches prefer not', () => {
    expect(lines(bandBackground('absolute'))).toBe(2);
    expect(lines(bandBackground('prefer-not'))).toBe(1);
  });
});
