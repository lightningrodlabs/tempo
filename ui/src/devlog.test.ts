import { describe, expect, it } from 'vitest';
import { argText } from './devlog';

describe('argText', () => {
  it('keeps strings and shows error messages', () => {
    expect(argText('a')).toBe('a');
    expect(argText(new Error('boom'))).toBe('boom');
  });
  it('writes plain objects as JSON', () => {
    expect(argText({ a: 1 })).toBe('{"a":1}');
  });
  it('does not throw on a cyclic object', () => {
    const a: any = {};
    a.self = a;
    expect(argText(a)).toBe(String(a));
  });
  it('does not throw on a BigInt', () => {
    expect(argText(10n)).toBe('10');
    expect(argText({ n: 10n })).toBe('[object Object]');
  });
});
