/**
 * 月老阁 · 结缘明信片生成器（1080×1440，3:4）
 * 宣纸暖底 / 朱砂印 / 鎏金回纹 / 宋韵留白。零耦合：不导入任何模块。
 */

export type PostcardInput = {
  numCn: string;
  tierLabel: string;
  tier: 'minor' | 'good' | 'great' | 'supreme' | 'mythic';
  title: string;
  poem: readonly [string, string];
  modernNote: string;
  luckyTrait: string;
  bondCode?: string;
  pairInfo?: { nameA: string; nameB: string; score: number; tag: string } | null;
  wishText?: string;
  dateStr?: string;
  sceneCanvas?: HTMLCanvasElement | null;
};

const W = 1080;
const H = 1440;
const WX = 60;
const WY = 64;
const WW = 960;
const WH = 760;

const SERIF = '"Songti SC","STSong","Hiragino Mincho ProN","Noto Serif SC","SimSun",serif';
const KAI = '"Kaiti SC","STKaiti","Hiragino Mincho ProN","Songti SC",serif';

type Palette = {
  paper: string;
  ink: string;
  inkSoft: string;
  gold: string;
  goldFaint: string;
  cinnabar: string;
  sealText: string;
  blossom: string;
  blossomDeep: string;
  leaf: string;
  grainDark: string;
  grainLight: string;
};

function paletteFor(mythic: boolean): Palette {
  return mythic
    ? {
        paper: '#191B26',
        ink: '#F2E7C9',
        inkSoft: 'rgba(242,231,201,0.90)',
        gold: '#E2B04B',
        goldFaint: 'rgba(226,176,75,0.42)',
        cinnabar: '#CE4533',
        sealText: '#FAF0D8',
        blossom: '#D6949C',
        blossomDeep: '#B8626E',
        leaf: '#68735B',
        grainDark: 'rgba(0,0,0,0.28)',
        grainLight: 'rgba(234,221,185,0.06)',
      }
    : {
        paper: '#F6EFE2',
        ink: '#241F1B',
        inkSoft: '#4A3C31',
        gold: '#966F26',
        goldFaint: 'rgba(150,111,38,0.42)',
        cinnabar: '#B83326',
        sealText: '#FAF3E6',
        blossom: '#D87E8B',
        blossomDeep: '#BC5363',
        leaf: '#4E5B45',
        grainDark: 'rgba(120,92,48,0.06)',
        grainLight: 'rgba(255,252,244,0.5)',
      };
}

const SEAL_WORD: Record<PostcardInput['tier'], string> = {
  minor: '初吉',
  good: '中吉',
  great: '上上',
  supreme: '天赐',
  mythic: '红鸾',
};

/** 可复现的局部随机（纯视觉纹理，不进模拟，不用 全局随机数）。 */
function makeRand(seedText: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;

function vText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  step: number,
  color: string,
  weight = '',
  font = SERIF,
): number {
  ctx.save();
  ctx.font = `${weight} ${size}px ${font}`.trim();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  let yy = y;
  for (const ch of text) {
    ctx.fillText(ch, x, yy);
    yy += step;
  }
  ctx.restore();
  return yy;
}

function wrapChars(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const ch of text) {
    if (ch === '\n') {
      lines.push(line);
      line = '';
      continue;
    }
    const next = line + ch;
    if (ctx.measureText(next).width > maxWidth && line.length > 0) {
      lines.push(line);
      line = ch;
    } else {
      line = next;
    }
  }
  if (line.length > 0) lines.push(line);
  if (lines.length > maxLines) {
    const cut = lines.slice(0, maxLines);
    cut[maxLines - 1] = cut[maxLines - 1].slice(0, -1) + '…';
    return cut;
  }
  return lines;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** 印章的斑驳印泥质感。 */
function stampGrain(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, paper: string, rand: Rand): void {
  ctx.save();
  ctx.fillStyle = paper;
  for (let i = 0; i < 26; i++) {
    ctx.globalAlpha = 0.05 + rand() * 0.1;
    const px = x + rand() * w;
    const py = y + rand() * h;
    ctx.beginPath();
    ctx.arc(px, py, 0.5 + rand() * 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/* ---------------- 宣纸底 ---------------- */

function paintPaper(ctx: CanvasRenderingContext2D, pal: Palette, rand: Rand): void {
  ctx.fillStyle = pal.paper;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < 1500; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const ang = rand() * Math.PI;
    const len = 4 + rand() * 22;
    ctx.strokeStyle = rand() < 0.55 ? pal.grainDark : pal.grainLight;
    ctx.globalAlpha = 0.25 + rand() * 0.5;
    ctx.lineWidth = 0.5 + rand() * 0.7;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  for (let i = 0; i < 420; i++) {
    ctx.fillStyle = pal.grainDark;
    ctx.globalAlpha = 0.2 + rand() * 0.4;
    ctx.beginPath();
    ctx.arc(rand() * W, rand() * H, 0.4 + rand() * 1.1, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.28, W / 2, H / 2, H * 0.78);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, pal.grainDark);
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
}

/* ---------------- 鎏金双线回纹框 ---------------- */

function fretBand(ctx: CanvasRenderingContext2D, length: number): void {
  const cells = Math.floor(length / 16);
  ctx.beginPath();
  for (let i = 0; i < cells; i++) {
    const ox = i * 16;
    ctx.moveTo(ox, 15);
    ctx.lineTo(ox + 16, 15);
    ctx.moveTo(ox, 12);
    ctx.lineTo(ox + 12, 12);
    ctx.lineTo(ox + 12, 3);
    ctx.lineTo(ox + 3, 3);
    ctx.lineTo(ox + 3, 8);
    ctx.lineTo(ox + 8, 8);
  }
  ctx.stroke();
}

function cornerKey(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.strokeRect(x + 1, y + 1, 14, 14);
  ctx.strokeRect(x + 5, y + 5, 6, 6);
}

function paintBorder(ctx: CanvasRenderingContext2D, pal: Palette): void {
  ctx.save();
  ctx.strokeStyle = pal.gold;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.9;
  ctx.strokeRect(20, 20, W - 40, H - 40);
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.8;
  ctx.strokeRect(52, 52, W - 104, H - 104);

  ctx.lineWidth = 1.1;
  ctx.globalAlpha = 0.5;
  ctx.save();
  ctx.translate(64, 26);
  fretBand(ctx, W - 128);
  ctx.restore();
  ctx.save();
  ctx.translate(W - 64, H - 26);
  ctx.rotate(Math.PI);
  fretBand(ctx, W - 128);
  ctx.restore();
  ctx.save();
  ctx.translate(42, 64);
  ctx.rotate(Math.PI / 2);
  fretBand(ctx, H - 128);
  ctx.restore();
  ctx.save();
  ctx.translate(W - 42, H - 64);
  ctx.rotate(-Math.PI / 2);
  fretBand(ctx, H - 128);
  ctx.restore();

  ctx.globalAlpha = 0.75;
  cornerKey(ctx, 26, 26);
  cornerKey(ctx, W - 42, 26);
  cornerKey(ctx, 26, H - 42);
  cornerKey(ctx, W - 42, H - 42);

  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.9;
  const fold = 34;
  ctx.beginPath();
  ctx.moveTo(20, 20 + fold);
  ctx.lineTo(20 + fold, 20);
  ctx.moveTo(W - 20 - fold, 20);
  ctx.lineTo(W - 20, 20 + fold);
  ctx.moveTo(20, H - 20 - fold);
  ctx.lineTo(20 + fold, H - 20);
  ctx.moveTo(W - 20 - fold, H - 20);
  ctx.lineTo(W - 20, H - 20 - fold);
  ctx.stroke();
  ctx.restore();
}

/* ---------------- 水墨工笔插画（实景不可用时的兜底） ---------------- */

function drawRoof(ctx: CanvasRenderingContext2D, cx: number, y: number, halfW: number, h: number): void {
  ctx.beginPath();
  ctx.moveTo(cx - halfW, y - 12);
  ctx.quadraticCurveTo(cx - halfW * 0.5, y + 8, cx, y + 8);
  ctx.quadraticCurveTo(cx + halfW * 0.5, y + 8, cx + halfW, y - 12);
  ctx.quadraticCurveTo(cx + halfW * 0.36, y - h * 0.5, cx, y - h);
  ctx.quadraticCurveTo(cx - halfW * 0.36, y - h * 0.5, cx - halfW, y - 12);
  ctx.closePath();
  ctx.fill();
}

function drawPavilion(ctx: CanvasRenderingContext2D, cx: number, baseY: number, ink: string, accent: string | null): void {
  ctx.save();
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;

  ctx.beginPath();
  ctx.moveTo(cx - 150, baseY + 46);
  ctx.quadraticCurveTo(cx - 120, baseY - 4, cx - 96, baseY - 12);
  ctx.lineTo(cx + 96, baseY - 12);
  ctx.quadraticCurveTo(cx + 128, baseY + 2, cx + 150, baseY + 46);
  ctx.closePath();
  ctx.fill();

  ctx.fillRect(cx - 118, baseY - 18, 236, 8);

  const body = (halfW: number, top: number, bottom: number): void => {
    ctx.beginPath();
    ctx.moveTo(cx - halfW, bottom);
    ctx.lineTo(cx - halfW + 6, top);
    ctx.lineTo(cx + halfW - 6, top);
    ctx.lineTo(cx + halfW, bottom);
    ctx.closePath();
    ctx.fill();
    ctx.save();
    ctx.globalAlpha *= 0.22;
    ctx.fillStyle = '#F6EFE2';
    const winW = halfW * 0.34;
    ctx.fillRect(cx - winW / 2, top + 14, winW, bottom - top - 26);
    ctx.fillRect(cx - halfW * 0.72, top + 16, winW * 0.6, bottom - top - 30);
    ctx.fillRect(cx + halfW * 0.72 - winW * 0.6, top + 16, winW * 0.6, bottom - top - 30);
    ctx.restore();
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - halfW - 10, bottom - 4);
    ctx.lineTo(cx + halfW + 10, bottom - 4);
    ctx.stroke();
  };

  body(105, baseY - 104, baseY - 18);
  drawRoof(ctx, cx, baseY - 104, 165, 46);
  body(75, baseY - 176, baseY - 148);
  drawRoof(ctx, cx, baseY - 176, 122, 40);
  body(50, baseY - 242, baseY - 214);
  drawRoof(ctx, cx, baseY - 242, 86, 36);

  const apex = baseY - 278;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx, apex);
  ctx.lineTo(cx, apex - 26);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, apex - 32, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, apex - 44, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx, apex - 60);
  ctx.lineTo(cx + 5, apex - 50);
  ctx.lineTo(cx, apex - 46);
  ctx.lineTo(cx - 5, apex - 50);
  ctx.closePath();
  ctx.fill();

  if (accent) {
    ctx.strokeStyle = accent;
    ctx.globalAlpha *= 0.55;
    ctx.lineWidth = 1.2;
    for (const [y, halfW, h] of [
      [baseY - 104, 165, 46],
      [baseY - 176, 122, 40],
      [baseY - 242, 86, 36],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(cx - halfW, y - 12);
      ctx.quadraticCurveTo(cx - halfW * 0.36, y - h * 0.5, cx, y - h);
      ctx.quadraticCurveTo(cx + halfW * 0.36, y - h * 0.5, cx + halfW, y - 12);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function bezierPoint(
  p0: readonly [number, number],
  p1: readonly [number, number],
  p2: readonly [number, number],
  p3: readonly [number, number],
  t: number,
): [number, number] {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
}

function drawRibbon(
  ctx: CanvasRenderingContext2D,
  p0: readonly [number, number],
  p1: readonly [number, number],
  p2: readonly [number, number],
  p3: readonly [number, number],
  color: string,
  highlight: string,
): void {
  const N = 42;
  const top: [number, number][] = [];
  const bottom: [number, number][] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const [x, y] = bezierPoint(p0, p1, p2, p3, t);
    const [x2, y2] = bezierPoint(p0, p1, p2, p3, Math.min(1, t + 0.02));
    const dx = x2 - x;
    const dy = y2 - y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const w = 3 + 8 * Math.sin(Math.PI * t) + 2 * Math.sin(t * 9);
    top.push([x + nx * w, y + ny * w]);
    bottom.push([x - nx * w, y - ny * w]);
  }
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(top[0][0], top[0][1]);
  for (const [x, y] of top) ctx.lineTo(x, y);
  for (let i = bottom.length - 1; i >= 0; i--) ctx.lineTo(bottom[i][0], bottom[i][1]);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = highlight;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const [x, y] = bezierPoint(p0, p1, p2, p3, t);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawBlossom(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, pal: Palette, alpha: number, rot: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = pal.blossom;
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    ctx.save();
    ctx.rotate(a);
    ctx.beginPath();
    ctx.ellipse(s * 0.62, 0, s * 0.6, s * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = pal.blossomDeep;
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function paintIllustration(ctx: CanvasRenderingContext2D, pal: Palette, rand: Rand, mythic: boolean): void {
  ctx.save();
  ctx.translate(WX, WY);
  ctx.beginPath();
  ctx.rect(0, 0, WW, WH);
  ctx.clip();

  const sky = ctx.createLinearGradient(0, 0, 0, WH);
  if (mythic) {
    sky.addColorStop(0, '#12141D');
    sky.addColorStop(0.62, '#1C1F2C');
    sky.addColorStop(1, '#242637');
  } else {
    sky.addColorStop(0, '#F2E8D3');
    sky.addColorStop(0.6, '#EBDFC6');
    sky.addColorStop(1, '#E2D5BA');
  }
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WW, WH);

  const ink = mythic ? '#0D0E15' : '#2B2822';
  const waterY = 580;

  const halo = ctx.createRadialGradient(280, 190, 40, 280, 190, 240);
  halo.addColorStop(0, mythic ? 'rgba(232,206,140,0.4)' : 'rgba(214,182,110,0.35)');
  halo.addColorStop(1, 'rgba(214,182,110,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, WW, 480);
  ctx.fillStyle = mythic ? '#E8CE8C' : '#F0E2BC';
  ctx.beginPath();
  ctx.arc(280, 190, 104, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = pal.gold;
  ctx.globalAlpha = 0.6;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(280, 190, 110, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.save();
  ctx.fillStyle = ink;
  for (const [cy, alpha, amp] of [
    [512, 0.09, 96],
    [544, 0.16, 72],
  ] as const) {
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(0, waterY);
    let x = 0;
    ctx.lineTo(0, cy);
    while (x < WW) {
      const w = 80 + rand() * 120;
      const peak = cy - amp * (0.45 + rand() * 0.55);
      ctx.quadraticCurveTo(x + w * 0.5, peak, x + w, cy + rand() * 14);
      x += w;
    }
    ctx.lineTo(WW, waterY);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  drawRibbon(ctx, [-20, 340], [240, 140], [560, 250], [980, 140], mythic ? '#C2402F' : '#B5342A', '#D2543F');
  drawRibbon(ctx, [520, 420], [700, 330], [840, 430], [1000, 330], mythic ? '#B03A2C' : '#A93226', '#C74B36');

  drawPavilion(ctx, 660, 556, ink, mythic ? pal.gold : null);

  const lake = ctx.createLinearGradient(0, waterY, 0, WH);
  lake.addColorStop(0, mythic ? 'rgba(10,11,18,0.5)' : 'rgba(70,64,52,0.14)');
  lake.addColorStop(1, mythic ? 'rgba(8,9,14,0.72)' : 'rgba(70,64,52,0.26)');
  ctx.fillStyle = lake;
  ctx.fillRect(0, waterY, WW, WH - waterY);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, waterY, WW, WH - waterY);
  ctx.clip();
  ctx.translate(0, waterY * 2);
  ctx.scale(1, -1);
  ctx.globalAlpha = 0.16;
  drawPavilion(ctx, 660, 556, ink, null);
  ctx.restore();

  ctx.save();
  ctx.translate(280, waterY + 74);
  ctx.scale(0.62, 1);
  const shimmer = ctx.createRadialGradient(0, 0, 8, 0, 0, 96);
  shimmer.addColorStop(0, mythic ? 'rgba(232,206,140,0.16)' : 'rgba(240,226,188,0.2)');
  shimmer.addColorStop(1, 'rgba(232,206,140,0)');
  ctx.fillStyle = shimmer;
  ctx.beginPath();
  ctx.arc(0, 0, 96, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = pal.paper;
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 12; i++) {
    ctx.globalAlpha = 0.1 + rand() * 0.16;
    const y = waterY + 16 + rand() * (WH - waterY - 30);
    const x = rand() * WW * 0.8;
    const w = 60 + rand() * 200;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  for (const [lx, ly, rx] of [
    [150, 668, 48],
    [236, 700, 40],
    [88, 712, 34],
  ] as const) {
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = pal.leaf;
    ctx.beginPath();
    ctx.ellipse(lx, ly, rx, rx * 0.32, -0.06, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = pal.leaf;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(lx, ly + rx * 0.3);
    ctx.quadraticCurveTo(lx + 6, ly + 40, lx + 2, ly + 62);
    ctx.stroke();
  }
  for (const [fx, fy, fs] of [
    [196, 640, 13],
    [110, 676, 10],
  ] as const) {
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = pal.blossom;
    for (let k = 0; k < 6; k++) {
      const a = -Math.PI / 2 + (k - 2.5) * 0.42;
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(fs * 0.5, -fs * 0.9, 0, -fs * 1.7);
      ctx.quadraticCurveTo(-fs * 0.5, -fs * 0.9, 0, 0);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = pal.blossomDeep;
    ctx.beginPath();
    ctx.arc(fx, fy - 2, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = ink;
  ctx.globalAlpha = 0.7;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-6, 74);
  ctx.bezierCurveTo(70, 88, 140, 96, 216, 132);
  ctx.stroke();
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(120, 94);
  ctx.quadraticCurveTo(150, 66, 186, 56);
  ctx.stroke();
  ctx.restore();
  for (const [bx, by, bs] of [
    [70, 84, 9],
    [128, 92, 11],
    [178, 60, 8],
    [206, 126, 10],
    [156, 108, 7],
  ] as const) {
    drawBlossom(ctx, bx, by, bs, pal, 0.85, rand() * Math.PI);
  }

  for (let i = 0; i < 40; i++) {
    const x = rand() * WW;
    const y = 30 + rand() * 520;
    const s = 3.5 + rand() * 7;
    drawBlossom(ctx, x, y, s, pal, 0.35 + rand() * 0.5, rand() * Math.PI);
  }
  ctx.save();
  ctx.fillStyle = pal.blossom;
  for (let i = 0; i < 26; i++) {
    ctx.globalAlpha = 0.25 + rand() * 0.35;
    ctx.save();
    ctx.translate(rand() * WW, 40 + rand() * (WH - 80));
    ctx.rotate(rand() * Math.PI);
    ctx.beginPath();
    ctx.ellipse(0, 0, 4 + rand() * 3, 2.2 + rand() * 1.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  ctx.restore();
}

/* ---------------- 画窗 ---------------- */

function sceneUsable(scene: HTMLCanvasElement): boolean {
  if (scene.width <= 0 || scene.height <= 0) return false;
  try {
    const probe = document.createElement('canvas');
    probe.width = 16;
    probe.height = 16;
    const pctx = probe.getContext('2d');
    if (!pctx) return false;
    pctx.drawImage(scene, 0, 0, 16, 16);
    const data = pctx.getImageData(0, 0, 16, 16).data;
    let min = 255;
    let max = 0;
    let opaque = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 8) opaque++;
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
      if (lum < min) min = lum;
      if (lum > max) max = lum;
    }
    return opaque > 200 && max - min > 5;
  } catch {
    return false;
  }
}

function paintWindow(ctx: CanvasRenderingContext2D, input: PostcardInput, pal: Palette, rand: Rand, mythic: boolean): void {
  const scene = input.sceneCanvas ?? null;
  let drewScene = false;

  ctx.save();
  ctx.beginPath();
  ctx.rect(WX, WY, WW, WH);
  ctx.clip();
  if (scene && sceneUsable(scene)) {
    try {
      const sw = scene.width;
      const sh = scene.height;
      const scale = Math.max(WW / sw, WH / sh);
      const dw = sw * scale;
      const dh = sh * scale;
      ctx.drawImage(scene, WX + (WW - dw) / 2, WY + (WH - dh) / 2, dw, dh);
      drewScene = true;
    } catch {
      drewScene = false;
    }
  }
  if (!drewScene) {
    ctx.fillStyle = pal.paper;
    ctx.fillRect(WX, WY, WW, WH);
    paintIllustration(ctx, pal, rand, mythic);
  }

  const edge = 26;
  const shade = mythic ? 'rgba(0,0,0,0.32)' : 'rgba(60,48,28,0.14)';
  const grads: [number, number, number, number, number, number, number, number][] = [
    [WX, WY, WX, WY + edge, WX, WY, WW, edge],
    [WX, WY + WH, WX, WY + WH - edge, WX, WY + WH - edge, WW, edge],
    [WX, WY, WX + edge, WY, WX, WY, edge, WH],
    [WX + WW, WY, WX + WW - edge, WY, WX + WW - edge, WY, edge, WH],
  ];
  for (const [gx0, gy0, gx1, gy1, rx, ry, rw, rh] of grads) {
    const g = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
    g.addColorStop(0, shade);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(rx, ry, rw, rh);
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = pal.gold;
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.9;
  ctx.strokeRect(WX, WY, WW, WH);

  ctx.lineWidth = 2;
  const m = 10;
  const L = 26;
  ctx.beginPath();
  ctx.moveTo(WX - m, WY - m + L);
  ctx.lineTo(WX - m, WY - m);
  ctx.lineTo(WX - m + L, WY - m);
  ctx.moveTo(WX + WW + m - L, WY - m);
  ctx.lineTo(WX + WW + m, WY - m);
  ctx.lineTo(WX + WW + m, WY - m + L);
  ctx.moveTo(WX - m, WY + WH + m - L);
  ctx.lineTo(WX - m, WY + WH + m);
  ctx.lineTo(WX - m + L, WY + WH + m);
  ctx.moveTo(WX + WW + m - L, WY + WH + m);
  ctx.lineTo(WX + WW + m, WY + WH + m);
  ctx.lineTo(WX + WW + m, WY + WH + m - L);
  ctx.stroke();
  ctx.restore();

  const sx = WX + WW - 66;
  const sy = WY + 22;
  const sw = 46;
  const sh = 178;
  ctx.save();
  roundRectPath(ctx, sx, sy, sw, sh, 5);
  ctx.fillStyle = pal.cinnabar;
  ctx.fill();
  ctx.strokeStyle = pal.sealText;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1;
  roundRectPath(ctx, sx + 4, sy + 4, sw - 8, sh - 8, 3);
  ctx.stroke();
  ctx.globalAlpha = 1;
  stampGrain(ctx, sx, sy, sw, sh, pal.paper, rand);
  vText(ctx, '兴安笑满天', sx + sw / 2, sy + 14, 26, 31, pal.sealText, 'bold');
  ctx.restore();
}

/* ---------------- 下半部签帖区 ---------------- */

function paintLower(ctx: CanvasRenderingContext2D, input: PostcardInput, pal: Palette, rand: Rand, mythic: boolean): void {
  const top = 872;

  const sealX = 924;
  const sealY = top;
  const sealS = 96;
  ctx.save();
  roundRectPath(ctx, sealX, sealY, sealS, sealS, 8);
  ctx.fillStyle = pal.cinnabar;
  ctx.fill();
  ctx.strokeStyle = pal.sealText;
  ctx.globalAlpha = 0.6;
  ctx.lineWidth = 1.4;
  roundRectPath(ctx, sealX + 5, sealY + 5, sealS - 10, sealS - 10, 5);
  ctx.stroke();
  ctx.globalAlpha = 1;
  stampGrain(ctx, sealX, sealY, sealS, sealS, pal.paper, rand);
  const word = SEAL_WORD[input.tier];
  vText(ctx, word, sealX + sealS / 2, sealY + 8, 38, 42, pal.sealText, 'bold');
  ctx.restore();

  const labelChars = Array.from(input.tierLabel);
  vText(ctx, input.tierLabel, sealX + sealS / 2, sealY + sealS + 24, 26, Math.min(34, 340 / Math.max(1, labelChars.length)), pal.inkSoft, 'bold');

  const numChars = Array.from(input.numCn);
  vText(ctx, input.numCn, 880, top + 8, 30, Math.min(42, 300 / Math.max(1, numChars.length)), pal.ink);

  const titleChars = Array.from(input.title);
  const titleSize = titleChars.length > 4 ? 46 : 54;
  vText(ctx, input.title, 806, top + 4, titleSize, Math.min(66, 420 / Math.max(1, titleChars.length)), mythic ? pal.gold : pal.ink, 'bold');

  ctx.save();
  ctx.strokeStyle = pal.gold;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 1;
  for (const rx of [742, 672, 602]) {
    ctx.beginPath();
    ctx.moveTo(rx, top + 14);
    ctx.lineTo(rx, 1290);
    ctx.stroke();
  }
  ctx.restore();

  const poemX = [707, 637];
  for (let i = 0; i < 2; i++) {
    const chars = Array.from(input.poem[i] ?? '');
    const step = Math.min(56, 392 / Math.max(1, chars.length));
    vText(ctx, input.poem[i] ?? '', poemX[i], top + 22, 38, step, pal.ink);
  }

  ctx.save();
  ctx.strokeStyle = mythic ? '#4A4E64' : '#534539';
  ctx.globalAlpha = 0.72;
  ctx.lineCap = 'round';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(582, 1318);
  ctx.quadraticCurveTo(548, 1248, 560, 1172);
  ctx.stroke();
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(558, 1240);
  ctx.quadraticCurveTo(518, 1216, 502, 1188);
  ctx.stroke();
  ctx.restore();
  for (const [bx, by, bs] of [
    [560, 1172, 10.5],
    [506, 1190, 9.0],
    [548, 1228, 9.5],
    [570, 1266, 7.5],
    [526, 1206, 7.0],
  ] as const) {
    drawBlossom(ctx, bx, by, bs, pal, 0.90, rand() * Math.PI);
  }

  const leftX = 90;
  const leftW = 440;
  let y = top + 16;

  ctx.save();
  ctx.font = `bold 24px ${SERIF}`;
  ctx.fillStyle = pal.cinnabar;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('今 评', leftX, y);
  ctx.strokeStyle = pal.gold;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(leftX + 74, y + 13);
  ctx.lineTo(leftX + leftW, y + 13);
  ctx.stroke();
  y += 42;

  ctx.font = `26px ${SERIF}`;
  ctx.fillStyle = pal.ink;
  const noteLines = wrapChars(ctx, input.modernNote, leftW, 3);
  for (const line of noteLines) {
    ctx.fillText(line, leftX, y);
    y += 42;
  }
  y += 14;

  ctx.fillStyle = pal.gold;
  ctx.save();
  ctx.translate(leftX + 6, y + 13);
  ctx.rotate(Math.PI / 4);
  ctx.fillRect(-4, -4, 8, 8);
  ctx.restore();
  ctx.font = `24px ${SERIF}`;
  ctx.fillStyle = pal.ink;
  ctx.fillText(`缘眼 · ${input.luckyTrait}`, leftX + 22, y);
  y += 46;

  const divider = (): void => {
    ctx.strokeStyle = pal.goldFaint;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(leftX, y);
    ctx.lineTo(leftX + leftW, y);
    ctx.stroke();
    y += 18;
  };

  if (input.pairInfo) {
    divider();
    const p = input.pairInfo;
    ctx.font = `bold 27px ${SERIF}`;
    ctx.fillStyle = pal.ink;
    const names = `${p.nameA} × ${p.nameB}`;
    ctx.fillText(wrapChars(ctx, names, leftW, 1)[0] ?? '', leftX, y);
    y += 42;
    ctx.font = `bold 40px ${SERIF}`;
    ctx.fillStyle = pal.cinnabar;
    const scoreText = `${p.score.toFixed(1)}%`;
    ctx.fillText(scoreText, leftX, y);
    const scoreW = ctx.measureText(scoreText).width;
    ctx.font = `22px ${SERIF}`;
    ctx.fillStyle = pal.inkSoft;
    ctx.fillText(`契合 · ${p.tag}`, leftX + scoreW + 20, y + 12);
    y += 58;
  }

  if (input.wishText) {
    divider();
    ctx.strokeStyle = pal.gold;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(leftX, y, 26, 26);
    ctx.font = `17px ${SERIF}`;
    ctx.fillStyle = pal.gold;
    ctx.textAlign = 'center';
    ctx.fillText('愿', leftX + 13, y + 5);
    ctx.textAlign = 'left';
    ctx.font = `26px ${KAI}`;
    ctx.fillStyle = pal.inkSoft;
    const wishLines = wrapChars(ctx, input.wishText, leftW - 42, 2);
    let wy = y - 2;
    for (const line of wishLines) {
      ctx.fillText(line, leftX + 40, wy);
      wy += 38;
    }
    y = Math.max(y + 34, wy) + 8;
  }
  ctx.restore();
}

function paintFooter(ctx: CanvasRenderingContext2D, input: PostcardInput, pal: Palette): void {
  ctx.save();
  ctx.strokeStyle = pal.goldFaint;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(60, 1382);
  ctx.lineTo(1020, 1382);
  ctx.stroke();

  const date = input.dateStr && input.dateStr.length > 0 ? input.dateStr : '乙巳年';
  const left = `桂林OL · 兴安笑满天月老阁 · ${date}`;
  const hasCode = Boolean(input.bondCode && input.bondCode.length > 0);
  const code = hasCode ? (input.bondCode!.startsWith('YL') ? input.bondCode! : `YL${input.bondCode!}`) : '';
  const head = '红线缘契码：';
  const tail = '（入阁互测三生缘）';
  const right = hasCode ? head + code + tail : '月老阁 · 结缘明信片';

  let size = 24;
  ctx.font = `bold ${size}px ${SERIF}`;
  const total = ctx.measureText(left).width + ctx.measureText(right).width;
  if (total > 940) {
    size = Math.max(18, Math.floor((size * 940) / total));
    ctx.font = `bold ${size}px ${SERIF}`;
  }
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.ink;
  ctx.fillText(left, 60, 1360);

  if (hasCode) {
    const tailW = ctx.measureText(tail).width;
    const codeW = ctx.measureText(code).width;
    const headW = ctx.measureText(head).width;
    const startX = 1020 - tailW - codeW - headW;
    ctx.fillStyle = pal.inkSoft;
    ctx.fillText(head, startX, 1360);
    ctx.fillStyle = pal.cinnabar;
    ctx.fillText(code, startX + headW, 1360);
    ctx.fillStyle = pal.inkSoft;
    ctx.fillText(tail, startX + headW + codeW, 1360);
  } else {
    ctx.textAlign = 'right';
    ctx.fillStyle = pal.inkSoft;
    ctx.fillText(right, 1020, 1360);
  }
  ctx.restore();
}

/* ---------------- 对外 API ---------------- */

export function renderPostcard(input: PostcardInput): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const mythic = input.tier === 'mythic';
  const pal = paletteFor(mythic);
  const rand = makeRand(`${input.numCn}|${input.title}|${input.tier}`);

  paintPaper(ctx, pal, rand);
  paintBorder(ctx, pal);
  paintWindow(ctx, input, pal, rand, mythic);
  paintLower(ctx, input, pal, rand, mythic);
  paintFooter(ctx, input, pal);
  return canvas;
}

/** 自动查找页面内最大可见的 WebGL 画布。 */
export function captureSceneCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  let best: HTMLCanvasElement | null = null;
  let bestArea = 0;
  for (const c of Array.from(document.querySelectorAll('canvas'))) {
    if (!(c instanceof HTMLCanvasElement)) continue;
    if (c.width <= 0 || c.height <= 0) continue;
    const rect = c.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    try {
      const style = getComputedStyle(c);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
      const gl = c.getContext('webgl2') ?? c.getContext('webgl');
      if (!gl) continue;
    } catch {
      continue;
    }
    const area = rect.width * rect.height;
    if (area > bestArea) {
      bestArea = area;
      best = c;
    }
  }
  return best;
}

export function downloadPostcard(canvas: HTMLCanvasElement, filename = '月老阁结缘明信片.png'): boolean {
  if (typeof document === 'undefined') return false;
  try {
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    }, 'image/png');
    return true;
  } catch {
    return false;
  }
}