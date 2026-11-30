// Same date-descending / ID-descending tie-break used by archive.
export function compareEditorialOrder(a: { date?: string; id?: string }, b: { date?: string; id?: string }): number {
  const aTime = typeof a.date === 'string' ? Date.parse(a.date) : Number.NEGATIVE_INFINITY;
  const bTime = typeof b.date === 'string' ? Date.parse(b.date) : Number.NEGATIVE_INFINITY;
  const left = Number.isFinite(aTime) ? aTime : Number.NEGATIVE_INFINITY;
  const right = Number.isFinite(bTime) ? bTime : Number.NEGATIVE_INFINITY;
  if (left !== right) return right > left ? 1 : -1;
  const aid = a.id ?? ''; const bid = b.id ?? '';
  return aid < bid ? 1 : aid > bid ? -1 : 0;
}
