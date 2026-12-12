export type SortDirection = 'asc' | 'desc';

export type SortablePrimitive = string | number | boolean | null | undefined;

export interface SortOption<T> {
  key: string;
  label: string;
  getValue: (row: T) => SortablePrimitive;
  defaultDirection?: SortDirection;
}

function isEmptySortValue(val: SortablePrimitive): boolean {
  return val === null || val === undefined || val === '';
}

export function compareSortValues(
  a: SortablePrimitive,
  b: SortablePrimitive,
  direction: SortDirection = 'asc'
): number {
  const aEmpty = isEmptySortValue(a);
  const bEmpty = isEmptySortValue(b);
  if (aEmpty && bEmpty) return 0;
  // Keep empty/missing values at the end regardless of sort direction
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  const mult = direction === 'asc' ? 1 : -1;

  if (typeof a === 'number' && typeof b === 'number') {
    const na = Number.isFinite(a) ? a : 0;
    const nb = Number.isFinite(b) ? b : 0;
    if (na === nb) return 0;
    return (na - nb) * mult;
  }

  if (typeof a === 'boolean' && typeof b === 'boolean') {
    if (a === b) return 0;
    return (a ? 1 : -1) * mult;
  }

  const strA = String(a).trim();
  const strB = String(b).trim();
  return strA.localeCompare(strB, 'id', { numeric: true, sensitivity: 'base' }) * mult;
}

export function sortRowsByOption<T>(
  rows: readonly T[],
  option: SortOption<T> | undefined,
  direction: SortDirection = 'asc'
): T[] {
  if (!option || rows.length <= 1) {
    return [...rows];
  }
  return rows
    .map((row, index) => ({
      row,
      index,
      val: option.getValue(row),
    }))
    .sort((a, b) => {
      const cmp = compareSortValues(a.val, b.val, direction);
      return cmp !== 0 ? cmp : a.index - b.index;
    })
    .map((item) => item.row);
}
