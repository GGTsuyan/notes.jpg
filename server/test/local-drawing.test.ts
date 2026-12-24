import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { findDrawing } from '../src/ai/local/drawing.js';
import { inkOf } from '../src/ai/local/ink.js';

const label = (cx: number, cy: number, w: number) => ({
  box: { cx, cy, w, h: 44, angle: 0 },
  words: 1,
});
async function draw(svg: string) {
  const { data, info } = await sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="700"><rect width="100%" height="100%" fill="#f4f1e8"/><g stroke="#223" stroke-width="4" fill="none">${svg}</g></svg>`,
    ),
  )
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return inkOf({ data, width: info.width, height: info.height });
}
const open = (x: number, y: number) =>
  `<path d="M${x - 20},${y - 14} L${x},${y} L${x - 20},${y + 14}"/>`;

describe('findDrawing', () => {
  const [a, b] = [label(150, 200, 140), label(600, 200, 140)];

  it('follows an arrow, whichever way it points', async () => {
    const right = await draw(`<path d="M240,200 H510"/>${open(510, 200)}`);
    expect(findDrawing(right, [a, b]).links).toEqual([{ from: 0, to: 1, kind: 'arrow' }]);
    const left = await draw(
      `<path d="M240,200 H510"/><path d="M262,188 L240,200 L262,212 z" fill="#223"/>`,
    );
    expect(findDrawing(left, [a, b]).links).toEqual([{ from: 1, to: 0, kind: 'arrow' }]);
  });

  it('follows a curve between boxed labels', async () => {
    const ink = await draw(
      `<rect x="60" y="165" width="180" height="70"/><rect x="510" y="425" width="180" height="70"/>
       <path d="M242,200 Q600,200 600,421"/><path d="M588,398 L600,421 L612,398"/>`,
    );
    expect(findDrawing(ink, [a, label(600, 460, 140)]).links).toEqual([
      { from: 0, to: 1, kind: 'arrow' },
    ]);
  });

  it('a dash, an underline, a table and the paper’s lines connect nothing', async () => {
    const dash = await draw('<path d="M240,200 H510"/><path d="M80,232 H220"/>');
    expect(findDrawing(dash, [a, b]).links).toEqual([]);
    const cells = [0, 1, 2].flatMap((r) => [
      label(150, 130 + r * 90, 140),
      label(600, 130 + r * 90, 140),
    ]);
    const table = await draw(
      `${[0, 1, 2, 3].map((r) => `<path d="M40,${85 + r * 90} H800"/>`).join('')}
       ${[40, 400, 800].map((x) => `<path d="M${x},85 V355"/>`).join('')}`,
    );
    expect(findDrawing(table, cells)).toMatchObject({ links: [], pointers: [] });
  });

  it('names the labels that point into a drawing', async () => {
    const ink = await draw(
      `<ellipse cx="400" cy="350" rx="150" ry="180"/><path d="M225,215 L330,300"/><path d="M528,470 L420,400"/>`,
    );
    expect(findDrawing(ink, [a, label(610, 490, 140)])).toMatchObject({
      links: [],
      pointers: [0, 1],
    });
  });
});
