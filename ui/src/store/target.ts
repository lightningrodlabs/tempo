/** The groups a new event or import can go into: those the filter shows, or all when it hides every one. */
export function shownGroups<G extends { meta: { id: string } }>(groups: G[], hidden: string[]): G[] {
  const shown = groups.filter((g) => !hidden.includes(g.meta.id));
  return shown.length > 0 ? shown : groups;
}

/** The last used group when it is among `shown`, else the first of `shown`. */
export function startGroup(shown: { meta: { id: string } }[], last: string | null): string {
  return shown.find((g) => g.meta.id === last)?.meta.id ?? shown[0].meta.id;
}
