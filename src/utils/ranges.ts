import type { EditState, TimeRange } from '../types';

/** Kept pieces shorter than this are dropped, they would only flash for a frame */
const MIN_PIECE = 0.04;

/** Union: returns sorted, non-overlapping ranges */
export function addRange(ranges: TimeRange[], added: TimeRange): TimeRange[] {
  const touching = ranges.filter((r) => r.end >= added.start && r.start <= added.end);
  const merged = {
    start: Math.min(added.start, ...touching.map((r) => r.start)),
    end: Math.max(added.end, ...touching.map((r) => r.end)),
  };
  return [...ranges.filter((r) => !touching.includes(r)), merged].sort((a, b) => a.start - b.start);
}

export function subtractRange(ranges: TimeRange[], removed: TimeRange): TimeRange[] {
  return ranges
    .flatMap((r) => [
      { start: r.start, end: Math.min(r.end, removed.start) },
      { start: Math.max(r.start, removed.end), end: r.end },
    ])
    .filter((r) => r.end - r.start > 0.001);
}

export function findRange(ranges: TimeRange[], time: number): TimeRange | undefined {
  return ranges.find((r) => time >= r.start && time < r.end);
}

export function coversRange(ranges: TimeRange[], target: TimeRange): boolean {
  return ranges.some((r) => r.start <= target.start + 0.001 && r.end >= target.end - 0.001);
}

/** The parts that play and export: the trimmed clip minus everything cut out */
export function getKeptSegments(edit: Pick<EditState, 'trimStart' | 'trimEnd' | 'cuts'>): TimeRange[] {
  return edit.cuts
    .reduce(subtractRange, [{ start: edit.trimStart, end: edit.trimEnd }])
    .filter((r) => r.end - r.start >= MIN_PIECE);
}

export function getKeptDuration(edit: Pick<EditState, 'trimStart' | 'trimEnd' | 'cuts'>): number {
  return getKeptSegments(edit).reduce((sum, r) => sum + r.end - r.start, 0);
}
