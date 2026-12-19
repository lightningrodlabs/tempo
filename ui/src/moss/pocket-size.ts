/**
 * The Moss `wal-to-pocket` button pads its icon by a fixed 7px and offers no size option,
 * so at the height of a small button the icon is tiny. This action trims the padding inside
 * its shadow root. Remove it once Moss gives the element a size setting.
 */
const CSS = '.btn { padding: 4px; }';

export function compactPocket(node: HTMLElement): { destroy?: () => void } {
  let stopped = false;
  const apply = () => {
    const root = node.shadowRoot;
    if (stopped || !root || root.querySelector('style[data-tempo]')) return;
    const style = document.createElement('style');
    style.dataset.tempo = '';
    style.textContent = CSS;
    root.append(style);
  };
  const ready = (node as { updateComplete?: Promise<unknown> }).updateComplete ?? Promise.resolve();
  ready.then(apply, apply);
  return { destroy: () => (stopped = true) };
}
