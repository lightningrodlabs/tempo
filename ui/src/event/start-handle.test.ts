// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { swallowClickAfterRelease } from './start-handle';

describe('swallowClickAfterRelease', () => {
  it('stops the click that follows the release, and only that one', async () => {
    const el = document.createElement('div');
    document.body.append(el);
    let clicks = 0;
    el.addEventListener('click', () => clicks++);
    swallowClickAfterRelease();
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(clicks).toBe(0);
    await new Promise((r) => setTimeout(r, 0));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(clicks).toBe(1);
  });
});
