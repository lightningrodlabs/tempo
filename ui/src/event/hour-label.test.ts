// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { hourLabel, renderHour } from './hour-label';

describe('hourLabel', () => {
  it('splits the hour from AM or PM', () => {
    expect(hourLabel(17, 'en-US')).toEqual({ hour: '5', period: 'PM' });
    expect(hourLabel(0, 'en-US')).toEqual({ hour: '12', period: 'AM' });
  });

  it('has no period in a 24 hour locale', () => {
    expect(hourLabel(17, 'de-DE')).toEqual({ hour: '17', period: '' });
  });
});

describe('renderHour', () => {
  it('puts the period in its own element', () => {
    const el = document.createElement('div');
    renderHour(el, 17, 'en-US');
    expect(el.querySelector('.tempo-hour')?.textContent).toBe('5PM');
    expect(el.querySelector('.tempo-hour small')?.textContent).toBe('PM');
  });
});
