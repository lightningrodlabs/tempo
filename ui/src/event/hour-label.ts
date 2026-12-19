/** The hour and the AM or PM of an hour of the day, apart. The period is empty in a 24 hour locale. */
export function hourLabel(hour: number, locale: string): { hour: string; period: string } {
  const parts = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).formatToParts(new Date(2000, 0, 1, hour));
  const of = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { hour: of('hour'), period: of('dayPeriod') };
}

/** Fills the time axis label of `hour` in `el`, with the period in a smaller font. */
export function renderHour(el: HTMLElement, hour: number, locale: string): void {
  const { hour: h, period } = hourLabel(hour, locale);
  const label = document.createElement('span');
  label.className = 'tempo-hour';
  label.textContent = h;
  if (period) {
    const small = document.createElement('small');
    small.textContent = period;
    label.append(small);
  }
  el.replaceChildren(label);
}
