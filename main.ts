import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

type RGB = readonly [number, number, number];

interface StoryPanel {
  readonly region: string;
  readonly isLead?: boolean;
  readonly accent: RGB;
  readonly tint: RGB;
  readonly headlineLines: readonly string[];
  readonly sublineLines: readonly string[];
  readonly drawPictogram: (ctx: Canvas, x: number, y: number, w: number, h: number) => void;
}

const WIDTH = 1024;
const HEIGHT = 1024;

// 5x7 ASCII bitmap font covering A-Z, 0-9, and all required punctuation.
const FONT_5X7: Record<string, readonly string[]> = {
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#..##', '#...#', '#...#', '.###.'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  J: ['..###', '...#.', '...#.', '...#.', '#..#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#.#.#', '#..##', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '.#.#.', '.#.#.', '..#..', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  '0': ['.###.', '#..##', '#.#.#', '#.#.#', '##..#', '#...#', '.###.'],
  '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  '2': ['.###.', '#...#', '....#', '..##.', '.#...', '#....', '#####'],
  '3': ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  '4': ['#...#', '#...#', '#...#', '#####', '....#', '....#', '....#'],
  '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  '9': ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  ',': ['.....', '.....', '.....', '.....', '..##.', '..#..', '.#...'],
  '.': ['.....', '.....', '.....', '.....', '.....', '..##.', '..##.'],
  ':': ['.....', '..##.', '..##.', '.....', '..##.', '..##.', '.....'],
  ';': ['.....', '..##.', '..##.', '.....', '..##.', '..#..', '.#...'],
  "'": ['..#..', '..#..', '.#...', '.....', '.....', '.....', '.....'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
  '/': ['....#', '...#.', '...#.', '..#..', '.#...', '.#...', '#....'],
  '(': ['...#.', '..#..', '.#...', '.#...', '.#...', '..#..', '...#.'],
  ')': ['.#...', '..#..', '...#.', '...#.', '...#.', '..#..', '.#...'],
  '%': ['##..#', '##.#.', '...#.', '..#..', '.#...', '.#.##', '#..##'],
  '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....'],
  '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
  '=': ['.....', '.....', '#####', '.....', '#####', '.....', '.....'],
  '>': ['.#...', '..#..', '...#.', '....#', '...#.', '..#..', '.#...'],
  '<': ['...#.', '..#..', '.#...', '#....', '.#...', '..#..', '...#.'],
};

class Canvas {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;

  constructor(width: number, height: number, bg: RGB) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) {
      const idx = i * 3;
      this.data[idx] = bg[0];
      this.data[idx + 1] = bg[1];
      this.data[idx + 2] = bg[2];
    }
  }

  blendPixel(x: number, y: number, color: RGB, alpha: number): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height || alpha <= 0) {
      return;
    }
    const a = alpha >= 1 ? 1 : alpha;
    const idx = (iy * this.width + ix) * 3;
    const inv = 1 - a;
    this.data[idx] = Math.round(this.data[idx] * inv + color[0] * a);
    this.data[idx + 1] = Math.round(this.data[idx + 1] * inv + color[1] * a);
    this.data[idx + 2] = Math.round(this.data[idx + 2] * inv + color[2] * a);
  }

  fillRect(x: number, y: number, w: number, h: number, color: RGB, alpha = 1): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.blendPixel(px, py, color, alpha);
      }
    }
  }

  strokeRect(x: number, y: number, w: number, h: number, thickness: number, color: RGB): void {
    this.fillRect(x, y, w, thickness, color);
    this.fillRect(x, y + h - thickness, w, thickness, color);
    this.fillRect(x, y, thickness, h, color);
    this.fillRect(x + w - thickness, y, thickness, h, color);
  }

  fillCircle(cx: number, cy: number, r: number, color: RGB, alpha = 1): void {
    const x0 = Math.max(0, Math.floor(cx - r - 1));
    const y0 = Math.max(0, Math.floor(cy - r - 1));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + r + 1));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + r + 1));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const dist = Math.hypot(px + 0.5 - cx, py + 0.5 - cy);
        const cov = Math.max(0, Math.min(1, r + 0.5 - dist));
        if (cov > 0) {
          this.blendPixel(px, py, color, cov * alpha);
        }
      }
    }
  }

  strokeCircle(cx: number, cy: number, r: number, thickness: number, color: RGB, alpha = 1): void {
    const outer = r + thickness / 2;
    const inner = Math.max(0, r - thickness / 2);
    const x0 = Math.max(0, Math.floor(cx - outer - 1));
    const y0 = Math.max(0, Math.floor(cy - outer - 1));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + outer + 1));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + outer + 1));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const dist = Math.hypot(px + 0.5 - cx, py + 0.5 - cy);
        const covOut = Math.max(0, Math.min(1, outer + 0.5 - dist));
        const covIn = Math.max(0, Math.min(1, inner + 0.5 - dist));
        const cov = covOut - covIn;
        if (cov > 0) {
          this.blendPixel(px, py, color, cov * alpha);
        }
      }
    }
  }

  fillPolygon(points: readonly (readonly [number, number])[], color: RGB, alpha = 1): void {
    if (points.length < 3) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [px, py] of points) {
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
    const x0 = Math.max(0, Math.floor(minX));
    const y0 = Math.max(0, Math.floor(minY));
    const x1 = Math.min(this.width - 1, Math.ceil(maxX));
    const y1 = Math.min(this.height - 1, Math.ceil(maxY));
    for (let py = y0; py <= y1; py++) {
      const sy = py + 0.5;
      for (let px = x0; px <= x1; px++) {
        const sx = px + 0.5;
        let inside = false;
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
          const xi = points[i][0];
          const yi = points[i][1];
          const xj = points[j][0];
          const yj = points[j][1];
          const intersect =
            yi > sy !== yj > sy && sx < ((xj - xi) * (sy - yi)) / (yj - yi) + xi;
          if (intersect) inside = !inside;
        }
        if (inside) {
          this.blendPixel(px, py, color, alpha);
        }
      }
    }
  }

  drawLine(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    thickness: number,
    color: RGB,
    alpha = 1
  ): void {
    const r = thickness / 2;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - r - 1));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - r - 1));
    const maxX = Math.min(this.width - 1, Math.ceil(Math.max(x0, x1) + r + 1));
    const maxY = Math.min(this.height - 1, Math.ceil(Math.max(y0, y1) + r + 1));
    const dx = x1 - x0;
    const dy = y1 - y0;
    const lenSq = dx * dx + dy * dy;
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        const cy = py + 0.5;
        let t = lenSq === 0 ? 0 : ((cx - x0) * dx + (cy - y0) * dy) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const projX = x0 + t * dx;
        const projY = y0 + t * dy;
        const dist = Math.hypot(cx - projX, cy - projY);
        const cov = Math.max(0, Math.min(1, r + 0.5 - dist));
        if (cov > 0) {
          this.blendPixel(px, py, color, cov * alpha);
        }
      }
    }
  }

  measureText(text: string, scale: number, gap: number): number {
    if (text.length === 0) return 0;
    return text.length * (5 * scale) + (text.length - 1) * gap;
  }

  drawText(text: string, x: number, y: number, scale: number, gap: number, color: RGB): void {
    let cursorX = Math.round(x);
    const startY = Math.round(y);
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const glyph = FONT_5X7[ch];
      if (!glyph) {
        throw new Error(`Unsupported ASCII glyph in bitmap font: ${JSON.stringify(ch)}`);
      }
      for (let row = 0; row < 7; row++) {
        const line = glyph[row];
        for (let col = 0; col < 5; col++) {
          if (line[col] === '#') {
            this.fillRect(
              cursorX + col * scale,
              startY + row * scale,
              scale,
              scale,
              color
            );
          }
        }
      }
      cursorX += 5 * scale + gap;
    }
  }

  drawTextCentered(text: string, cx: number, y: number, scale: number, gap: number, color: RGB): void {
    const w = this.measureText(text, scale, gap);
    this.drawText(text, cx - w / 2, y, scale, gap, color);
  }
}

function drawUkrainePictogram(ctx: Canvas, x: number, y: number, w: number, h: number): void {
  // Kyiv night sky, embassy building damaged, missile strike burst, and factual stat pill.
  ctx.fillRect(x, y, w, h, [26, 33, 48]);
  ctx.fillRect(x, y + h - 22, w, 22, [45, 52, 68]);

  // Ukraine flag ribbon on left side
  ctx.fillRect(x + 14, y + 14, 48, 15, [0, 87, 183]);
  ctx.fillRect(x + 14, y + 29, 48, 15, [255, 215, 0]);
  ctx.strokeRect(x + 14, y + 14, 48, 30, 1, [220, 226, 234]);

  // City buildings silhouette on left/mid
  ctx.fillRect(x + 76, y + 46, 36, h - 68, [44, 54, 74]);
  ctx.fillRect(x + 116, y + 34, 44, h - 56, [52, 64, 88]);
  // German embassy building in center
  const ex = x + 174;
  const ey = y + 36;
  const ew = 104;
  const eh = h - 58;
  ctx.fillRect(ex, ey, ew, eh, [215, 210, 198]);
  ctx.fillRect(ex, ey, ew, 8, [68, 72, 82]);
  // German flag stripe on embassy facade
  ctx.fillRect(ex + 8, ey + 14, 24, 5, [20, 20, 20]);
  ctx.fillRect(ex + 8, ey + 19, 24, 5, [205, 32, 32]);
  ctx.fillRect(ex + 8, ey + 24, 24, 5, [245, 196, 36]);
  // Windows + damaged gap
  for (let wy = ey + 36; wy < ey + eh - 10; wy += 16) {
    ctx.fillRect(ex + 12, wy, 16, 10, [54, 68, 92]);
    ctx.fillRect(ex + 40, wy, 16, 10, [54, 68, 92]);
    ctx.fillRect(ex + 68, wy, 16, 10, [54, 68, 92]);
  }
  // Impact blast & smoke on upper right of embassy
  ctx.fillCircle(ex + 82, ey + 18, 20, [220, 50, 42]);
  ctx.fillCircle(ex + 82, ey + 18, 12, [249, 146, 46]);
  ctx.fillCircle(ex + 94, ey + 4, 14, [130, 138, 152], 0.75);
  ctx.fillCircle(ex + 108, ey - 6, 16, [150, 158, 170], 0.55);

  // Incoming missile trajectory
  ctx.drawLine(x + 324, y + 10, ex + 84, ey + 16, 3, [248, 113, 113]);
  ctx.fillPolygon(
    [
      [ex + 80, ey + 18],
      [ex + 95, ey + 8],
      [ex + 98, ey + 20],
    ],
    [254, 226, 226]
  );

  // Callout box on right
  ctx.fillRect(x + 304, y + 32, 128, 72, [153, 27, 27]);
  ctx.strokeRect(x + 304, y + 32, 128, 72, 2, [252, 165, 165]);
  ctx.drawTextCentered('25 KILLED', x + 368, y + 44, 2, 2, [255, 255, 255]);
  ctx.drawTextCentered('KYIV', x + 368, y + 66, 2, 2, [254, 215, 170]);
  ctx.drawTextCentered('EMBASSY HIT', x + 368, y + 88, 1, 2, [254, 215, 170]);
}

function drawUsaEpsteinPictogram(ctx: Canvas, x: number, y: number, w: number, h: number): void {
  ctx.fillRect(x, y, w, h, [238, 243, 251]);

  // US Capitol silhouette on left
  const cx = x + 64;
  ctx.fillRect(cx - 42, y + h - 32, 84, 20, [51, 65, 85]);
  for (let col = 0; col < 5; col++) {
    ctx.fillRect(cx - 34 + col * 16, y + h - 29, 4, 14, [203, 213, 225]);
  }
  ctx.fillRect(cx - 26, y + h - 54, 52, 22, [71, 85, 105]);
  ctx.fillCircle(cx, y + h - 54, 22, [71, 85, 105]);
  ctx.fillRect(cx - 3, y + h - 86, 6, 14, [51, 65, 85]);
  ctx.drawTextCentered('SENATE', cx, y + 10, 2, 2, [30, 58, 138]);

  // Bill document in center
  const bx = x + 144;
  const by = y + 12;
  ctx.fillRect(bx, by, 118, 94, [255, 255, 255]);
  ctx.strokeRect(bx, by, 118, 94, 2, [30, 64, 175]);
  ctx.fillRect(bx + 8, by + 10, 102, 22, [29, 78, 216]);
  ctx.drawTextCentered('EPSTEIN', bx + 59, by + 14, 2, 1, [255, 255, 255]);
  ctx.fillRect(bx + 12, by + 40, 94, 5, [148, 163, 184]);
  ctx.fillRect(bx + 12, by + 52, 80, 5, [148, 163, 184]);
  // Green PASSED stamp
  ctx.fillRect(bx + 10, by + 66, 98, 20, [21, 128, 61]);
  ctx.drawTextCentered('PASSED', bx + 59, by + 69, 2, 2, [255, 255, 255]);

  // Arrow right
  ctx.drawLine(x + 270, y + 60, x + 314, y + 60, 4, [29, 78, 216]);
  ctx.fillPolygon(
    [
      [x + 324, y + 60],
      [x + 308, y + 49],
      [x + 308, y + 71],
    ],
    [29, 78, 216]
  );

  // White House / Trump box on right
  ctx.fillRect(x + 334, y + 18, 96, 82, [255, 255, 255]);
  ctx.strokeRect(x + 334, y + 18, 96, 82, 2, [51, 65, 85]);
  ctx.fillPolygon(
    [
      [x + 382, y + 26],
      [x + 344, y + 42],
      [x + 420, y + 42],
    ],
    [71, 85, 105]
  );
  for (let col = 0; col < 4; col++) {
    ctx.fillRect(x + 350 + col * 18, y + 44, 8, 20, [100, 116, 139]);
  }
  ctx.fillRect(x + 340, y + 72, 84, 22, [30, 41, 59]);
  ctx.drawTextCentered('TRUMP', x + 382, y + 76, 2, 2, [255, 255, 255]);
}

function drawNvidiaPictogram(ctx: Canvas, x: number, y: number, w: number, h: number): void {
  ctx.fillRect(x, y, w, h, [236, 247, 245]);

  // Senate hearing bench + mic on left
  ctx.fillRect(x + 18, y + 68, 104, 34, [55, 65, 81]);
  ctx.fillRect(x + 28, y + 58, 84, 10, [120, 53, 15]);
  ctx.fillCircle(x + 70, y + 34, 13, [31, 41, 55]);
  ctx.fillRect(x + 54, y + 48, 32, 12, [31, 41, 55]);
  ctx.drawTextCentered('SENATE', x + 70, y + 78, 2, 2, [255, 255, 255]);

  // Microchip in center
  const mx = x + 174;
  const my = y + 24;
  for (let p = 0; p < 4; p++) {
    ctx.fillRect(mx - 10, my + 12 + p * 14, 10, 6, [217, 119, 6]);
    ctx.fillRect(mx + 76, my + 12 + p * 14, 10, 6, [217, 119, 6]);
    ctx.fillRect(mx + 12 + p * 15, my - 10, 6, 10, [217, 119, 6]);
    ctx.fillRect(mx + 12 + p * 15, my + 72, 6, 10, [217, 119, 6]);
  }
  ctx.fillRect(mx, my, 76, 72, [20, 83, 45]);
  ctx.strokeRect(mx, my, 76, 72, 3, [22, 163, 74]);
  ctx.fillRect(mx + 14, my + 14, 48, 44, [15, 23, 42]);
  ctx.drawTextCentered('AI', mx + 38, my + 24, 2, 2, [134, 239, 172]);
  ctx.drawTextCentered('CHIP', mx + 38, my + 42, 1, 2, [255, 255, 255]);

  // Export limit dashed barrier + arrow to China crate
  for (let dy = y + 14; dy < y + h - 18; dy += 22) {
    ctx.drawLine(x + 286, dy, x + 286, dy + 12, 3, [220, 38, 38]);
  }
  ctx.drawLine(x + 264, y + 60, x + 318, y + 60, 3, [15, 118, 110]);
  ctx.fillPolygon(
    [
      [x + 328, y + 60],
      [x + 314, y + 51],
      [x + 314, y + 69],
    ],
    [15, 118, 110]
  );

  // China box on right
  ctx.fillRect(x + 338, y + 24, 94, 72, [185, 28, 28]);
  ctx.strokeRect(x + 338, y + 24, 94, 72, 2, [254, 202, 202]);
  ctx.fillCircle(x + 358, y + 40, 7, [250, 204, 21]);
  ctx.drawTextCentered('CHINA', x + 385, y + 54, 2, 2, [255, 255, 255]);
  ctx.drawTextCentered('CHIPS', x + 385, y + 76, 2, 1, [254, 226, 226]);
}

function drawSaudiPictogram(ctx: Canvas, x: number, y: number, w: number, h: number): void {
  // Night sky over Riyadh Al-Olaya skyline
  ctx.fillRect(x, y, w, h, [18, 24, 39]);
  ctx.fillRect(x, y + h - 16, w, 16, [55, 48, 38]);

  // Riyadh buildings + Kingdom-style tower silhouette on left
  ctx.fillRect(x + 24, y + 48, 24, h - 64, [45, 55, 78]);
  ctx.fillRect(x + 58, y + 24, 32, h - 40, [62, 74, 100]);
  ctx.fillCircle(x + 74, y + 36, 9, [18, 24, 39]);
  ctx.fillRect(x + 102, y + 54, 28, h - 70, [45, 55, 78]);

  // Interceptor arc from bottom left to sky burst
  ctx.drawLine(x + 130, y + h - 18, x + 216, y + 28, 3, [34, 197, 94]);
  // Incoming missile arc from top right
  ctx.drawLine(x + 290, y + 10, x + 220, y + 28, 3, [239, 68, 68]);
  // Intercept burst
  ctx.fillCircle(x + 218, y + 28, 14, [251, 146, 60]);
  ctx.fillCircle(x + 218, y + 28, 7, [254, 240, 138]);

  // Falling debris trajectory onto office tower
  ctx.drawLine(x + 224, y + 34, x + 284, y + 66, 2, [251, 191, 36]);
  const tx = x + 272;
  const ty = y + 36;
  ctx.fillRect(tx, ty, 52, h - 52, [96, 114, 142]);
  for (let row = 0; row < 4; row++) {
    ctx.fillRect(tx + 8, ty + 10 + row * 14, 14, 8, [224, 242, 254]);
    ctx.fillRect(tx + 30, ty + 10 + row * 14, 14, 8, [224, 242, 254]);
  }
  ctx.fillCircle(tx + 12, ty + 32, 11, [239, 68, 68]);
  ctx.fillCircle(tx + 12, ty + 32, 6, [253, 224, 71]);

  // Callout badge on right
  ctx.fillRect(x + 338, y + 24, 94, 72, [180, 83, 9]);
  ctx.strokeRect(x + 338, y + 24, 94, 72, 2, [253, 230, 138]);
  ctx.drawTextCentered('4 HURT', x + 385, y + 36, 2, 2, [255, 255, 255]);
  ctx.drawTextCentered('RIYADH', x + 385, y + 60, 2, 2, [254, 243, 199]);
  ctx.drawTextCentered('AL-OLAYA', x + 385, y + 80, 1, 2, [254, 243, 199]);
}

function drawNepalPictogram(ctx: Canvas, x: number, y: number, w: number, h: number): void {
  ctx.fillRect(x, y, w, h, [232, 242, 250]);

  // Himalayan peaks on left
  ctx.fillPolygon(
    [
      [x + 12, y + h - 28],
      [x + 68, y + 20],
      [x + 128, y + h - 28],
    ],
    [71, 85, 105]
  );
  ctx.fillPolygon(
    [
      [x + 50, y + 44],
      [x + 68, y + 20],
      [x + 86, y + 44],
    ],
    [255, 255, 255]
  );
  ctx.fillPolygon(
    [
      [x + 92, y + h - 28],
      [x + 150, y + 32],
      [x + 208, y + h - 28],
    ],
    [100, 116, 139]
  );
  ctx.fillPolygon(
    [
      [x + 132, y + 52],
      [x + 150, y + 32],
      [x + 168, y + 52],
    ],
    [255, 255, 255]
  );
  // Flood water band at bottom left
  ctx.fillRect(x, y + h - 28, w, 28, [29, 78, 216]);
  for (let wx = x + 10; wx < x + 200; wx += 34) {
    ctx.drawLine(wx, y + h - 18, wx + 18, y + h - 18, 3, [147, 197, 253]);
  }

  // Official DEC 3 declaration sheet prominently in center-right
  const dx = x + 206;
  const dy = y + 10;
  ctx.fillRect(dx, dy, 226, 98, [255, 255, 255]);
  ctx.strokeRect(dx, dy, 226, 98, 2, [3, 105, 161]);
  ctx.fillRect(dx, dy, 226, 26, [3, 105, 161]);
  ctx.fillRect(dx + 6, dy + 4, 66, 18, [220, 38, 38]);
  ctx.drawTextCentered('DEC 3', dx + 39, dy + 6, 2, 1, [255, 255, 255]);
  ctx.drawText('DECLARED', dx + 84, dy + 6, 2, 2, [255, 255, 255]);
  ctx.drawTextCentered('3,915 DEAD', dx + 113, dy + 38, 2, 2, [185, 28, 28]);
  ctx.drawTextCentered('5,366 TOTAL TOLL', dx + 113, dy + 66, 2, 1, [30, 41, 59]);
}

function drawIndonesiaPictogram(ctx: Canvas, x: number, y: number, w: number, h: number): void {
  ctx.fillRect(x, y, w, h, [252, 243, 242]);

  // Indonesia flag on top-left
  ctx.fillRect(x + 16, y + 14, 42, 14, [220, 38, 38]);
  ctx.fillRect(x + 16, y + 28, 42, 14, [255, 255, 255]);
  ctx.strokeRect(x + 16, y + 14, 42, 28, 1, [148, 163, 184]);

  // Grid of state firms ("1,000") on left
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      ctx.fillRect(x + 76 + c * 22, y + 18 + r * 20, 16, 14, [100, 116, 139]);
    }
  }
  ctx.drawTextCentered('1,000 FIRMS', x + 116, y + 84, 2, 1, [51, 65, 85]);

  // Reduction arrow
  ctx.drawLine(x + 182, y + 52, x + 236, y + 52, 5, [220, 38, 38]);
  ctx.fillPolygon(
    [
      [x + 250, y + 52],
      [x + 232, y + 40],
      [x + 232, y + 64],
    ],
    [220, 38, 38]
  );

  // Remaining ~70 under Danantara vault on right
  const vx = x + 264;
  const vy = y + 14;
  ctx.fillRect(vx, vy, 166, 92, [255, 255, 255]);
  ctx.strokeRect(vx, vy, 166, 92, 2, [185, 28, 28]);
  ctx.fillRect(vx, vy, 166, 24, [185, 28, 28]);
  ctx.drawTextCentered('DANANTARA', vx + 83, vy + 6, 2, 2, [255, 255, 255]);
  // Few remaining gold/blue blocks
  ctx.fillRect(vx + 22, vy + 36, 22, 18, [217, 119, 6]);
  ctx.fillRect(vx + 52, vy + 36, 22, 18, [217, 119, 6]);
  ctx.drawText('70 LEFT', vx + 82, vy + 38, 2, 1, [15, 23, 42]);
  ctx.drawTextCentered('PRABOWO PLAN', vx + 83, vy + 68, 1, 2, [71, 85, 105]);
}

const STORIES: readonly StoryPanel[] = [
  {
    region: 'UKRAINE',
    isLead: true,
    accent: [185, 28, 28],
    tint: [254, 242, 242],
    headlineLines: ['RUSSIAN STRIKES KILL 25', 'ACROSS UKRAINE'],
    sublineLines: ['GERMAN EMBASSY DAMAGED IN KYIV;', 'RUBIO WARNS WAR COULD SPREAD'],
    drawPictogram: drawUkrainePictogram,
  },
  {
    region: 'USA',
    accent: [29, 78, 216],
    tint: [239, 246, 255],
    headlineLines: ['SENATE PASSES EPSTEIN', 'FILES BILL'],
    sublineLines: ['UNANIMOUS VOTE; BILL GOES TO TRUMP'],
    drawPictogram: drawUsaEpsteinPictogram,
  },
  {
    region: 'USA/TECH',
    accent: [15, 118, 110],
    tint: [240, 253, 250],
    headlineLines: ['NVIDIA CHIEF FACES SENATE', 'OVER CHINA CHIPS'],
    sublineLines: ['TOP LAWYER CONTRADICTED HUANG', 'IN TESTIMONY'],
    drawPictogram: drawNvidiaPictogram,
  },
  {
    region: 'SAUDI ARABIA',
    accent: [217, 119, 6],
    tint: [255, 251, 235],
    headlineLines: ['HOUTHI MISSILE DEBRIS', 'HITS RIYADH'],
    sublineLines: ['DEBRIS STRIKES OFFICE TOWER; 4 HURT'],
    drawPictogram: drawSaudiPictogram,
  },
  {
    region: 'NEPAL',
    accent: [3, 105, 161],
    tint: [240, 249, 255],
    headlineLines: ['NEPAL DECLARES 3,915', 'FLOOD DEAD'],
    sublineLines: ['AUGUST FLOOD TOLL REACHES 5,366'],
    drawPictogram: drawNepalPictogram,
  },
  {
    region: 'INDONESIA',
    accent: [220, 38, 38],
    tint: [254, 242, 242],
    headlineLines: ['INDONESIA TO CUT', 'STATE FIRMS'],
    sublineLines: ['1,000 TO 70 UNDER DANANTARA,', 'PRABOWO SAYS'],
    drawPictogram: drawIndonesiaPictogram,
  },
];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.allocUnsafe(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  if (data.length > 0) {
    Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(out, 8);
  }
  const crc = crc32(out.subarray(4, 8 + data.length));
  out.writeUInt32BE(crc, 8 + data.length);
  return out;
}

function encodePng(width: number, height: number, rgb: Uint8Array): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 3;
  const raw = Buffer.allocUnsafe(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rowOut = y * (1 + stride);
    const rowIn = y * stride;
    raw[rowOut] = 1; // Sub filter
    for (let x = 0; x < stride; x++) {
      const left = x >= 3 ? rgb[rowIn + x - 3] : 0;
      raw[rowOut + 1 + x] = (rgb[rowIn + x] - left) & 0xff;
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderPoster(): Buffer {
  const ctx = new Canvas(WIDTH, HEIGHT, [245, 241, 233]);

  // Top Masthead Banner
  const bx = 24;
  const by = 18;
  const bw = 976;
  const bh = 136;
  ctx.fillRect(bx + 4, by + 4, bw, bh, [214, 208, 196]);
  ctx.fillRect(bx, by, bw, bh, [17, 24, 39]);
  ctx.fillRect(bx, by, bw, 6, [185, 28, 28]);
  ctx.fillRect(bx, by + bh - 4, bw, 4, [217, 160, 36]);

  // WORLD NEWS title + THURSDAY, 3 DECEMBER 2026 date banner
  ctx.drawTextCentered('WORLD NEWS', WIDTH / 2, by + 20, 6, 6, [255, 255, 255]);
  ctx.fillRect(bx + 120, by + 74, bw - 240, 44, [30, 41, 59]);
  ctx.strokeRect(bx + 120, by + 74, bw - 240, 44, 2, [245, 196, 81]);
  ctx.drawTextCentered('THURSDAY, 3 DECEMBER 2026', WIDTH / 2, by + 82, 4, 4, [250, 204, 21]);

  // 2x3 Story Grid
  const colX = [24, 522];
  const rowY = [168, 450, 732];
  const cardW = 478;
  const cardH = 268;

  for (let i = 0; i < STORIES.length; i++) {
    const story = STORIES[i];
    const col = i % 2;
    const row = Math.floor(i / 2);
    const px = colX[col];
    const py = rowY[row];

    // Card shadow and body
    ctx.fillRect(px + 3, py + 3, cardW, cardH, [218, 212, 200]);
    ctx.fillRect(px, py, cardW, cardH, story.isLead ? [255, 252, 252] : [255, 255, 255]);
    ctx.strokeRect(px, py, cardW, cardH, story.isLead ? 2 : 1, story.isLead ? story.accent : [196, 189, 175]);
    ctx.fillRect(px, py, cardW, 6, story.accent);

    // Region badge
    const badgeW = ctx.measureText(story.region, 2, 2) + 18;
    ctx.fillRect(px + 16, py + 12, badgeW, 22, story.accent);
    ctx.drawText(story.region, px + 25, py + 16, 2, 2, [255, 255, 255]);

    if (story.isLead) {
      const leadText = 'LEAD STORY';
      const leadW = ctx.measureText(leadText, 2, 2) + 16;
      ctx.fillRect(px + cardW - 16 - leadW, py + 12, leadW, 22, [17, 24, 39]);
      ctx.drawText(leadText, px + cardW - 8 - leadW, py + 16, 2, 2, [250, 204, 21]);
    }

    // Headline (2 lines at scale 3)
    for (let li = 0; li < story.headlineLines.length; li++) {
      ctx.drawText(story.headlineLines[li], px + 16, py + 42 + li * 26, 3, 2, [15, 23, 42]);
    }

    // Subline (1-2 lines at scale 2)
    for (let si = 0; si < story.sublineLines.length; si++) {
      ctx.drawText(story.sublineLines[si], px + 16, py + 98 + si * 19, 2, 2, [55, 65, 81]);
    }

    // Pictogram frame
    const picX = px + 16;
    const picY = py + 140;
    const picW = cardW - 32;
    const picH = cardH - 152;
    ctx.fillRect(picX, picY, picW, picH, story.tint);
    story.drawPictogram(ctx, picX, picY, picW, picH);
    ctx.strokeRect(picX, picY, picW, picH, 1, [203, 213, 225]);
  }

  return encodePng(WIDTH, HEIGHT, ctx.data);
}

function main(): void {
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  fs.mkdirSync(outDir, { recursive: true });
  const pngBuffer = renderPoster();
  fs.writeFileSync(path.join(outDir, 'entry.png'), pngBuffer);
}

main();
