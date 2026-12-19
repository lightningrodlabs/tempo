/** Browser APIs that jsdom lacks and Shoelace calls. Loaded for every test; they do nothing outside jsdom. */
if (typeof window !== 'undefined') {
  if (!('ResizeObserver' in window)) {
    (window as any).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (!Element.prototype.animate) {
    // Shoelace awaits animations when dialogs open and close. A finished animation lets them go on at once.
    Element.prototype.animate = function () {
      const a: any = Object.assign(new EventTarget(), {
        finished: Promise.resolve(), onfinish: null, oncancel: null,
        cancel() {}, finish() {}, play() {}, pause() {},
      });
      queueMicrotask(() => {
        a.dispatchEvent(new Event('finish'));
        a.onfinish?.();
      });
      return a;
    } as any;
  }
  if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
  if (!window.matchMedia) {
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    })) as any;
  }
}
