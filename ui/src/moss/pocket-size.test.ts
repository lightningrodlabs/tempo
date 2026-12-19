// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { compactPocket } from './pocket-size';

describe('compactPocket', () => {
  it('adds one style that trims the button padding inside the shadow root', async () => {
    const el = document.createElement('div');
    el.attachShadow({ mode: 'open' });
    const action = compactPocket(el);
    await Promise.resolve();
    compactPocket(el);
    await Promise.resolve();
    const styles = el.shadowRoot!.querySelectorAll('style[data-tempo]');
    expect(styles).toHaveLength(1);
    expect(styles[0].textContent).toContain('padding: 4px');
    action.destroy?.();
  });
});
