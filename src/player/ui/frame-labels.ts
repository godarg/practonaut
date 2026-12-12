import type { Rect } from './rect-union.ts';

interface Frame { name: string; box: Rect }
interface Title { x: number; y: number; area: Rect }
const GAP = 8;

/** Shared by the practice board and the schematic. Work in drawing units, without measuring the DOM
 * or changing step or frame geometry. Each name keeps its usual inset if possible. In paint order,
 * later frames are solid obstacles, earlier frames contribute their borders and already placed names.
 * The same text area that determines placement also keeps judged lines and report marks clear. */
export function frameTitles(frames: readonly Frame[], occupied: readonly Rect[], metrics: { inset: number; baseline: number; size: number }): Title[] {
  const { inset, baseline, size } = metrics;
  const obstacles = [...occupied];
  return frames.map(({ name, box }, index) => {
    // Conservatively estimate sans text, allowing extra room for wide capitals and non-Latin glyphs.
    const width = [...name].reduce((w, char) => w + size * (/[MW]|[^\u0000-\u00ff]/u.test(char) ? 1.05 : 0.65), 8);
    const height = size * 1.3, left = box.x + inset - 2, right = box.x + box.width - inset - width;
    const blocks = [...obstacles, ...frames.slice(index + 1).map(frame => frame.box)].sort((a, b) => a.y - b.y);
    // Sweep down the left edge first, so the name stays in view on a phone. Each obstacle can
    // displace the name once, irrespective of how far apart the user placed the steps.
    const firstFree = (x: number, y: number): Rect => {
      for (const other of blocks) {
        if (other.y >= y + height + GAP) break;
        if (x + width + GAP > other.x && x < other.x + other.width + GAP) y = Math.max(y, other.y + other.height + GAP);
      }
      return { x, y, width, height };
    };
    const inside = [left, right, (left + right) / 2]
      .filter(x => x >= box.x + GAP && x + width <= box.x + box.width - GAP)
      .map(x => firstFree(x, box.y + baseline - size))
      .find(area => area.y + height + GAP <= box.y + box.height);
    // No internal slot (e.g. coincident lanes): give the name its own free row below the frame.
    const area = inside ?? firstFree(left, box.y + box.height + GAP);
    obstacles.push(area, { ...box, height: 0 }, { ...box, y: box.y + box.height, height: 0 },
      { ...box, width: 0 }, { ...box, x: box.x + box.width, width: 0 });
    return { x: area.x + 2, y: area.y + size, area };
  });
}
