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
