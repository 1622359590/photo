type PositionedRow = { top: number; height: number };

export function visibleRowRange(
  rows: readonly PositionedRow[],
  viewport: { top: number; bottom: number },
  overscan: number,
): { first: number; last: number } | null {
  if (rows.length === 0) return null;
  const foundFirst = rows.findIndex((row) => row.top + row.height >= viewport.top);
  const foundLast = findLastIndex(rows, (row) => row.top <= viewport.bottom);
  const nearestFirst = foundFirst < 0 ? rows.length - 1 : foundFirst;
  const nearestLast = foundLast < 0
    ? (viewport.bottom < rows[0]!.top ? 0 : rows.length - 1)
    : foundLast;
  return {
    first: Math.max(0, nearestFirst - overscan),
    last: Math.min(rows.length - 1, Math.max(nearestFirst, nearestLast) + overscan),
  };
}

function findLastIndex<T>(values: readonly T[], predicate: (value: T) => boolean): number {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    if (predicate(values[index]!)) return index;
  }
  return -1;
}
