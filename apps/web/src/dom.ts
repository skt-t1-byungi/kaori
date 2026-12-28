export const byId = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id}`);
  return node as T;
};

export function moveIndex(from: number, key: string, list: HTMLButtonElement[]): number | 'up' {
  if (key === 'ArrowRight') return Math.min(list.length - 1, from + 1);
  if (key === 'ArrowLeft') return Math.max(0, from - 1);
  const step = key === 'ArrowDown' ? 1 : -1;
  const current = list[from]!;
  let next = from + step;
  while (list[next]?.offsetTop === current.offsetTop) next += step;
  if (!list[next]) return step < 0 ? 'up' : from;
  const row = list[next]!.offsetTop;
  while (list[next + step]?.offsetTop === row &&
    Math.abs(list[next + step]!.offsetLeft - current.offsetLeft) < Math.abs(list[next]!.offsetLeft - current.offsetLeft)) {
    next += step;
  }
  return next;
}

/** A second press this soon was meant for the first target, not for what has since moved under the pointer or focus. */
export const REPEAT_MS = 400;
let movedAt = -REPEAT_MS;
export const markMoved = () => { movedAt = performance.now(); };
export const justMoved = () => performance.now() - movedAt < REPEAT_MS;

declare global {
  /** In browsers, but not in TypeScript's DOM types yet. */
  interface FocusOptions { focusVisible?: boolean }
}
