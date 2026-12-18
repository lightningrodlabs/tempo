import { describe, expect, it } from 'vitest';
import { morphFrames } from './motion';

describe('morphFrames', () => {
  it('moves and scales from the origin', () => {
    const from = { x: 0, y: 0, width: 104, height: 50 } as DOMRect;
    const frames = morphFrames(from, { x: 500, y: 400 }, 832);
    expect(frames[0]).toEqual({ opacity: 0, transform: 'translate(-448px, -375px) scale(0.125)' });
    expect(frames[frames.length - 1]).toEqual({ opacity: 1, transform: 'none' });
  });
});
