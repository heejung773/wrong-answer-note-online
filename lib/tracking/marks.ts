/**
 * 채점 표시 읽기: 빨간 펜 획과 인쇄된 번호 자리 → 문항마다 ○ / △ / ╱ / 표시 없음 / 확인 필요.
 * 화면도 PDF 도 모르는 순수 계산이다. 획과 글자를 꺼내는 일은 scan/extract.py(나중에 사이트에서는 pdf.js)가 한다.
 * 뜻(선생님 12-26): ○ 맞음, △ 애매해서 다시, ✓ 다시 볼 문제, ╱ 틀림. ✓ 는 △ 와 같은 결과(retry)로 넣되 읽은 표시(shape)는 따로 남긴다.
 * 원칙: 애매하면 찍지 않고 '확인 필요'로 넘긴다.
 */
export type Point = readonly [x: number, y: number];
export type Stroke = { width: number; points: Point[] };
export type Word = readonly [text: string, x0: number, y0: number, x1: number, y1: number];
export type RawPage = { page: number; width: number; height: number; strokes: Stroke[]; filled: number; words: Word[] };

export type Shape = 'circle' | 'triangle' | 'slash' | 'tick' | 'other';
export type Box = readonly [x0: number, y0: number, x1: number, y1: number];
export type Reading = {
  number: number;
  page: number;
  /** 번호가 인쇄된 자리(쪽 너비·높이에 대한 비율 0~1). guessed = 글자를 못 읽어 앞뒤로 짐작한 자리 */
  at: Point;
  guessed: boolean;
  mark: 'right' | 'retry' | 'wrong' | 'none' | 'unknown';
  /** 읽은 표시 모양. 표시가 없으면 null */
  shape: Shape | null;
  sure: boolean;
  /** 확인이 필요한 까닭 */
  why: string[];
  /** 이 문항 것으로 본 표시의 자리(비율) */
  boxes: Box[];
};
export type ScanResult = { readings: Reading[]; notes: string[] };

/** 숫자 기준. 획 크기는 모두 쪽 높이에 대한 비율, 모양 값은 단위 없음. */
export const MARK = {
  /** 이보다 짧은 획은 점이나 흘림으로 보고 버린다 */
  speck: 0.008,
  /** ○·△ 로 볼 때 획의 두 끝이 벌어져도 되는 정도(전체 크기 비율). 뒤의 것까지는 확인 필요 */
  gapSure: 0.2, gapMax: 0.42,
  /** 볼록한 겉모양 안에 들어가는 가장 큰 삼각형의 넓이 비율: 동그라미 0.41, 네모 0.5, 세모 1. 사이는 확인 필요 */
  roundSure: 0.56, triangleSure: 0.66,
  /** 가장 짧은 폭 / 긴 폭. 이보다 납작하면 ○·△ 로 보지 않는다 */
  flat: 0.3,
  /** 곧은 정도(두 끝 거리 / 획 길이) */
  straight: 0.93,
  /** ╱ 로 보는 기울기(도). 오른쪽 위로 올라가는 선 */
  slashFrom: 20, slashTo: 82,
  /** ╱ 는 이만큼은 커야 한다 */
  slashSize: 0.035,
  /** ✓ 의 왼쪽 짧은 팔 / 오른쪽 긴 팔. 이보다 짧으면 끝이 꺾인 ╱ 일 수 있어 확인 필요 */
  tickArm: 0.3,
  /** 어느 문항 것인지: 다른 짝짓기와 이만큼 차이가 나야 확실하다고 본다 */
  margin: 0.55,
} as const;

// ── 획 하나의 모양 ───────────────────────────────────────────

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lengthOf = (p: Point[]) => p.slice(1).reduce((n, q, i) => n + dist(p[i], q), 0);
const boxOf = (p: Point[]): Box => {
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const sizeOf = (p: Point[]) => { const b = boxOf(p); return Math.hypot(b[2] - b[0], b[3] - b[1]); };

/** 같은 간격의 점 n 개로 */
export function resample(points: Point[], n = 72): Point[] {
  const total = lengthOf(points), out: Point[] = [points[0]];
  if (!total) return Array.from({ length: n }, () => points[0]);
  let walked = 0, i = 1;
  for (let k = 1; k < n - 1; k++) {
    const want = (total * k) / (n - 1);
    while (i < points.length - 1 && walked + dist(points[i - 1], points[i]) < want) { walked += dist(points[i - 1], points[i]); i++; }
    const step = dist(points[i - 1], points[i]) || 1, t = Math.min(1, (want - walked) / step);
    out.push([points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t]);
  }
  out.push(points.at(-1)!);
  return out;
}

const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
function hullOf(points: Point[]): Point[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Point[]) => {
    const h: Point[] = [];
    for (const q of list) { while (h.length > 1 && cross(h.at(-2)!, h.at(-1)!, q) <= 0) h.pop(); h.push(q); }
    return h.slice(0, -1);
  };
  return [...half(p), ...half([...p].reverse())];
}
const areaOf = (p: Point[]) => Math.abs(p.reduce((n, a, i) => { const b = p[(i + 1) % p.length]; return n + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
function largestTriangle(h: Point[]): number {
  let best = 0;
  for (let i = 0; i < h.length; i++) for (let j = i + 1; j < h.length; j++) for (let k = j + 1; k < h.length; k++) best = Math.max(best, Math.abs(cross(h[i], h[j], h[k])) / 2);
  return best;
}
/** 여러 방향에서 잰 폭의 가장 짧은 것 / 가장 긴 것 */
function flatness(h: Point[]): number {
  let lo = Infinity, hi = 0;
  for (let a = 0; a < 180; a += 10) {
    const [c, s] = [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)], v = h.map((p) => p[0] * c + p[1] * s);
    const w = Math.max(...v) - Math.min(...v);
    lo = Math.min(lo, w); hi = Math.max(hi, w);
  }
  return lo / hi;
}

/** 획에서 닫힌 고리 부분만 남긴다(끝에 남은 꼬리를 뗌). gap = 두 끝이 벌어진 정도 */
export function loopOf(points: Point[]): { loop: Point[]; gap: number } {
  const p = resample(points), n = p.length, size = sizeOf(p) || 1, least = Math.ceil(n * 0.55);
  let near = Infinity;
  for (let i = 0; i < n; i++) for (let j = i + least; j < n; j++) near = Math.min(near, dist(p[i], p[j]));
  let best: [number, number] = [0, n - 1];
  for (let i = 0, found = -1; i < n; i++) for (let j = i + least; j < n; j++) {
    if (dist(p[i], p[j]) <= near + 0.03 * size && j - i > found) { found = j - i; best = [i, j]; }
  }
  const loop = p.slice(best[0], best[1] + 1);
  return { loop, gap: near / (sizeOf(loop) || 1) };
}

export type Seen = { shape: Shape; sure: boolean; why: string; box: Box; closed: boolean; values: { gap: number; tri: number; flat: number; straight: number } };
const NAME: Record<Shape, string> = { circle: '○', triangle: '△', slash: '╱', tick: '✓', other: '모르는 표시' };

/** 획 하나(또는 이어 붙인 획)가 무엇인지. pageHeight 는 크기 기준. */
export function shapeOf(points: Point[], pageHeight: number): Seen {
  const p = resample(points), size = sizeOf(p), straight = dist(p[0], p.at(-1)!) / (lengthOf(p) || 1);
  const { loop, gap } = loopOf(points), hull = hullOf(loop), flat = flatness(hull), tri = largestTriangle(hull) / (areaOf(hull) || 1);
  const values = { gap, tri, flat, straight };
  const seen = (shape: Shape, sure: boolean, why = '', box = boxOf(p), closed = false): Seen => ({ shape, sure, why, box, closed, values });

  if (straight >= MARK.straight) {
    const [a, b] = p[0][0] < p.at(-1)![0] ? [p[0], p.at(-1)!] : [p.at(-1)!, p[0]];
    const angle = (Math.atan2(a[1] - b[1], b[0] - a[0]) * 180) / Math.PI;
    if (size < MARK.slashSize * pageHeight) return seen('other', false, '아주 짧은 선');
    return angle >= MARK.slashFrom && angle <= MARK.slashTo ? seen('slash', true) : seen('other', false, angle > -20 && angle < 20 ? '가로선' : '╱와 다른 방향의 선');
  }
  if (gap <= MARK.gapMax && flat >= MARK.flat) {
    const box = boxOf(loop), round = tri <= MARK.roundSure, sharp = tri >= MARK.triangleSure, closed = gap <= MARK.gapSure;
    const shape: Shape = tri <= (MARK.roundSure + MARK.triangleSure) / 2 ? 'circle' : 'triangle';
    if (!round && !sharp) return seen('other', false, '○인지 △인지 애매함', box, true);
    if (closed || (round && gap <= 0.32)) return seen(shape, true, '', box, true);
    return seen(shape, false, `${NAME[shape]}처럼 보이지만 덜 닫힘`, box);
  }
  // 한 번 꺾인 획: 아래에서 꺾여 짧은 팔이 왼쪽, 긴 팔이 오른쪽 위로 가면 ✓
  let corner = 0, far = 0;
  for (let i = 1; i < p.length - 1; i++) { const d = Math.abs(cross(p[0], p.at(-1)!, p[i])); if (d > far) { far = d; corner = i; } }
  // 팔은 꺾인 곳에서 가장 먼 점까지만(펜을 대고 뗄 때 살짝 말린 끝은 뺀다)
  const tip = p[corner], armOf = (q: Point[]) => q.slice(0, q.reduce((m, x, i) => (dist(tip, x) > dist(tip, q[m]) ? i : m), 0) + 1);
  const arms = [armOf(p.slice(0, corner + 1).reverse()), armOf(p.slice(corner))].sort((x, y) => x.at(-1)![0] - y.at(-1)![0]);
  const ends = arms.map((q) => q.at(-1)!), even = Math.min(...arms.map((q) => dist(tip, q.at(-1)!) / (lengthOf(q) || 1))), ratio = dist(tip, ends[0]) / (dist(tip, ends[1]) || 1);
  const bend = Math.abs(Math.atan2(cross(tip, ends[0], ends[1]), (ends[0][0] - tip[0]) * (ends[1][0] - tip[0]) + (ends[0][1] - tip[1]) * (ends[1][1] - tip[1])) * 180) / Math.PI;
  if (ends.every((e) => e[1] < tip[1]) && even > 0.75 && bend > 20 && ratio < 1.1) {
    if (ratio < MARK.tickArm) return seen('tick', false, '✓인지 끝이 꺾인 ╱인지 애매함');
    return even > 0.8 && bend > 30 && bend < 125 ? seen('tick', true) : seen('tick', false, '흐릿한 ✓');
  }
  return seen('other', false, '모르는 표시');
}

/** 여러 획으로 그린 하나의 표시 합치기: 열린 획 둘이나 셋의 끝이 이어져 고리가 되면 △ 나 ○ 로 본다. */
export function joinStrokes(strokes: Point[][], pageHeight: number): { points: Point[][]; seen: Seen }[] {
  const single = strokes.map((s) => ({ points: [s], seen: shapeOf(s, pageHeight) }));
  const open = single.filter((x) => !x.seen.closed), used = new Set<unknown>(), joined: typeof single = [];
  const groups = [...triples(open), ...pairs(open)];
  const found = groups.flatMap((group) => {
    const chain = chainOf(group.map((x) => x.points[0]));
    if (!chain || chain.gap > 0.22) return [];
    const seen = shapeOf(chain.points, pageHeight);
    return seen.closed ? [{ group, gap: chain.gap, seen: { ...seen, sure: seen.sure && chain.gap <= 0.16, why: seen.sure && chain.gap <= 0.16 ? '' : seen.why || '여러 획이 느슨하게 이어짐' } }] : [];
  }).sort((a, b) => Number(b.seen.sure) - Number(a.seen.sure) || a.gap - b.gap);
  for (const f of found) {
    if (f.group.some((x) => used.has(x))) continue;
    f.group.forEach((x) => used.add(x));
    joined.push({ points: f.group.flatMap((x) => x.points), seen: f.seen });
  }
  return [...single.filter((x) => !used.has(x)), ...joined];
}
const pairs = <T>(a: T[]) => a.flatMap((x, i) => a.slice(i + 1).map((y) => [x, y]));
const triples = <T>(a: T[]) => a.flatMap((x, i) => pairs(a.slice(i + 1)).map((p) => [x, ...p]));

/** 획들의 끝과 끝을 이어 한 바퀴 만든다. gap = 이어진 곳 가운데 가장 벌어진 곳(전체 크기 비율) */
function chainOf(strokes: Point[][]): { points: Point[]; gap: number } | null {
  const size = sizeOf(strokes.flat());
  if (strokes.some((s) => sizeOf(s) < 0.25 * size)) return null;
  let best: { points: Point[]; gap: number } | null = null;
  const orders = strokes.length === 2 ? [[0, 1]] : [[0, 1, 2], [0, 2, 1]];
  for (const order of orders) for (let flip = 0; flip < 1 << (strokes.length - 1); flip++) {
    const run = order.map((s, i) => (i > 0 && flip & (1 << (i - 1)) ? [...strokes[s]].reverse() : strokes[s]));
    // 획이 만나는 곳에서 서로 지나쳐 삐져나온 꼬리는 잘라 낸다
    const cut = run.map((s) => resample(s, 40));
    let gap = 0;
    for (let i = 0; i < cut.length; i++) {
      const a = cut[i], b = cut[(i + 1) % cut.length], n = a.length;
      let [ai, bi, d] = [n - 1, 0, Infinity];
      for (let x = Math.floor(n * 0.6); x < n; x++) for (let y = 0; y < Math.min(b.length, 16); y++) { const e = dist(a[x], b[y]); if (e < d) [ai, bi, d] = [x, y, e]; }
      gap = Math.max(gap, d / size);
      cut[i] = a.slice(0, ai + 1);
      cut[(i + 1) % cut.length] = b.slice(bi);
      if (i === cut.length - 1) cut[0] = cut[0].length > 2 ? cut[0] : b;
    }
    if (!best || gap < best.gap) best = { points: cut.flat(), gap };
  }
  return best;
}

// ── 인쇄된 번호 자리 ─────────────────────────────────────────

export type NumberAt = { number: number; x: number; y: number; column: number; guessed: boolean };

/** 숫자 글자들 → 문항 번호 자리. 번호 글자는 본문보다 크고, 한 쪽 안에서 단을 따라 차례로 커진다. */
export function numbersOn(pages: RawPage[]): NumberAt[][] {
  const candidates = pages.map(({ words, height }) => {
    const list = words.map(([text, x0, y0, x1, y1]) => ({ text, x0, y0, x1, y1, h: y1 - y0 })).sort((a, b) => a.x0 - b.x0);
    // '12' '79' 처럼 끊겨 나온 번호를 잇는다
    for (let i = 0; i < list.length; i++) for (let j = 0; j < list.length; j++) {
      const [a, b] = [list[i], list[j]];
      if (i === j || !a.text || !b.text || a.text.length + b.text.length > 4) continue;
      if (Math.abs(a.y0 - b.y0) < 0.25 * a.h && Math.abs(a.h - b.h) < 0.25 * a.h && b.x0 - a.x1 > -0.3 * a.h && b.x0 - a.x1 < 0.45 * a.h) {
        Object.assign(a, { text: a.text + b.text, x1: b.x1, y1: Math.max(a.y1, b.y1) }); b.text = ''; j = -1;
      }
    }
    return list.filter((w) => /^\d{4}$/.test(w.text) && w.h > 0.012 * height).map((w) => ({ number: Number(w.text), x: w.x0, y: (w.y0 + w.y1) / 2, h: w.h / height }));
  });
  // 번호 글자 크기 = 큰 것들의 가운뎃값
  const sizes = candidates.flat().map((c) => c.h).sort((a, b) => a - b), usual = sizes[Math.floor(sizes.length / 2)] ?? 0;
  const found = pages.map((page, i) => {
    const kept = candidates[i].filter((c) => c.h > 0.7 * usual && c.h < 1.4 * usual), columns = columnsOf(kept.map((c) => c.x), page.width);
    const list = kept.map((c): NumberAt => ({ number: c.number, x: c.x, y: c.y, column: columns.findIndex((x) => Math.abs(x - c.x) < 0.08 * page.width), guessed: false }))
      .filter((c) => c.column >= 0).sort((a, b) => a.column - b.column || a.y - b.y);
    return longestRun(list);
  });
  // 한 쪽 안에서 건너뛴 번호는 앞뒤 자리로 짐작해 넣는다
  return found.map((list, i) => {
    const { height } = pages[i], out: NumberAt[] = [];
    list.forEach((now, k) => {
      const before = list[k - 1], missing = before ? now.number - before.number - 1 : 0;
      for (let m = 1; m <= missing; m++) {
        const same = before.column === now.column, end = same ? now.y : 0.95 * height;
        out.push({ number: before.number + m, x: before.x, y: before.y + ((end - before.y) * m) / (missing + 1), column: before.column, guessed: true });
      }
      out.push(now);
    });
    // 쪽이 바뀌는 곳에서 빠진 번호(이 쪽 끝이나 다음 쪽 처음)는 이 쪽 끝에 둔다
    const last = list.at(-1), next = found[i + 1]?.[0], gap = last && next ? next.number - last.number - 1 : 0;
    if (gap >= 1 && gap <= 3) for (let m = 1; m <= gap; m++) out.push({ number: last!.number + m, x: last!.x, y: (0.96 - 0.04 * (gap - m)) * height, column: last!.column, guessed: true });
    return out;
  });
}

function columnsOf(xs: number[], width: number): number[] {
  const groups: number[][] = [];
  for (const x of [...xs].sort((a, b) => a - b)) { const g = groups.at(-1); if (g && x - g[0] < 0.08 * width) g.push(x); else groups.push([x]); }
  return groups.map((g) => g[Math.floor(g.length / 2)]);
}
/** 차례로 커지는(5 넘게 건너뛰지 않는) 가장 긴 줄 */
function longestRun(list: NumberAt[]): NumberAt[] {
  const best = list.map((x) => ({ score: 1, from: -1, x }));
  for (let i = 0; i < list.length; i++) for (let j = 0; j < i; j++) {
    const step = list[i].number - list[j].number;
    if (step >= 1 && step <= 5 && best[j].score + 1 - 0.1 * (step - 1) > best[i].score) Object.assign(best[i], { score: best[j].score + 1 - 0.1 * (step - 1), from: j });
  }
  let at = best.reduce((m, b, i) => (b.score > (best[m]?.score ?? 0) ? i : m), 0);
  const out: NumberAt[] = [];
  while (best[at]) { out.unshift(list[at]); at = best[at].from; }
  return out;
}

// ── 표시를 문항에 맞추기 ─────────────────────────────────────

type Mark = { seen: Seen; box: Box; x: number; y: number };

/** 한 자리에 겹쳐 그린 표시는 한 묶음(다시 그렸거나 고쳐 그린 것) */
function overlaps(a: Box, b: Box): boolean {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return false;
  const area = (c: Box) => Math.max(1, (c[2] - c[0]) * (c[3] - c[1]));
  const center = Math.hypot((a[0] + a[2] - b[0] - b[2]) / 2, (a[1] + a[3] - b[1] - b[3]) / 2);
  return (w * h) / Math.min(area(a), area(b)) > 0.6 && center < 0.3 * Math.hypot(Math.max(a[2] - a[0], b[2] - b[0]), Math.max(a[3] - a[1], b[3] - b[1]));
}
function groupMarks(marks: Mark[]): Mark[][] {
  const groups: Mark[][] = [];
  for (const m of marks) {
    const hit = groups.filter((g) => g.some((x) => overlaps(x.box, m.box)));
    for (const g of hit) groups.splice(groups.indexOf(g), 1);
    groups.push([...hit.flat(), m]);
  }
  return groups;
}

/** 표시(행)를 문항(열)에 하나씩. 짝을 못 찾은 표시는 lone 값을 낸다. forbid = 막아 둘 짝 */
function assign(cost: number[][], columns: number, lone: number, forbid?: [number, number]): { total: number; to: number[] } {
  let states = new Map<string, { total: number; to: number[] }>([['', { total: 0, to: [] }]]);
  cost.forEach((row, m) => {
    const next: typeof states = new Map();
    for (const s of states.values()) for (let p = -1; p < columns; p++) {
      if (p >= 0 && (s.to.includes(p) || row[p] > lone || (forbid?.[0] === m && forbid[1] === p))) continue;
      const total = s.total + (p < 0 ? lone : row[p]), to = [...s.to, p], key = to.filter((x) => x >= 0).sort((a, b) => a - b).join();
      if (!(next.get(key)?.total! <= total)) next.set(key, { total, to });
    }
    states = next;
  });
  return [...states.values()].reduce((a, b) => (b.total < a.total ? b : a));
}

const median = (v: number[], or: number) => (v.length ? [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] : or);
const RESULT = { circle: 'right', triangle: 'retry', tick: 'retry', slash: 'wrong' } as const;
/** 짝을 못 찾은 표시가 내는 값(아래 costOf 의 단위) */
const LONE = 9;

export function readMarks(pages: RawPage[]): ScanResult {
  const numbers = numbersOn(pages), notes: string[] = [];
  const pageList = (list: number[]) => `${list.join(', ')}쪽`;

  // 채점 펜 = 빨간 획 길이를 모두 더해 가장 긴 굵기. 다른 굵기의 빨간 필기는 채점으로 보지 않는다.
  const byPen = new Map<number, number>();
  for (const p of pages) for (const s of p.strokes) byPen.set(s.width, (byPen.get(s.width) ?? 0) + lengthOf(s.points) / p.height);
  const pen = [...byPen].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0, samePen = (w: number) => w > 0.6 * pen && w < 1.7 * pen;

  const marks = pages.map((p): Mark[] => {
    const own = p.strokes.filter((s) => samePen(s.width) && sizeOf(s.points) > MARK.speck * p.height).map((s) => s.points);
    return joinStrokes(own, p.height).map(({ seen }) => ({ seen, box: seen.box, x: (seen.box[0] + seen.box[2]) / 2, y: (seen.box[1] + seen.box[3]) / 2 }));
  });
  const groups = marks.map(groupMarks);
  const middle = (g: Mark[]) => ({ x: g.reduce((n, m) => n + m.x, 0) / g.length, y: g.reduce((n, m) => n + m.y, 0) / g.length });

  // 선생님이 번호에서 얼마나 비껴 그리는지(가운뎃값)를 이 파일에서 재고, 그 자리에서 벗어난 만큼을 값으로 친다
  let [dx, dy] = [0.13, 0.05];
  const costOf = (g: Mark[], n: NumberAt, page: RawPage) => {
    // ✓ 는 작아서 번호 바로 옆에 그린다
    const [ox, oy] = g[0].seen.shape === 'tick' ? [0.03, 0] : [dx, dy];
    const c = middle(g), ax = (c.x - n.x) / page.width - ox, ay = (c.y - n.y) / page.height - oy;
    return (ax / 0.13) ** 2 + (ay / 0.055) ** 2;
  };
  const solve = (i: number, forbid?: [number, number]) => assign(groups[i].map((g) => numbers[i].map((n) => costOf(g, n, pages[i]))), numbers[i].length, LONE, forbid);
  for (let round = 0; round < 3; round++) {
    const off = pages.flatMap((page, i) => solve(i).to.flatMap((p, g) => {
      if (p < 0 || numbers[i][p].guessed || groups[i][g][0].seen.shape === 'tick') return [];
      const c = middle(groups[i][g]), n = numbers[i][p];
      return [[(c.x - n.x) / page.width, (c.y - n.y) / page.height]];
    }));
    if (off.length < 5) break;
    dx = Math.min(0.3, Math.max(0, median(off.map((o) => o[0]), dx)));
    dy = Math.min(0.12, Math.max(-0.03, median(off.map((o) => o[1]), dy)));
  }

  const readings: Reading[] = [];
  pages.forEach((page, i) => {
    const list = numbers[i], best = solve(i);
    const scale = (b: Box): Box => [b[0] / page.width, b[1] / page.height, b[2] / page.width, b[3] / page.height];
    const items = list.map((n): Reading => ({
      number: n.number, page: page.page, at: [n.x / page.width, n.y / page.height], guessed: n.guessed, mark: 'none', shape: null, sure: true, why: [], boxes: [],
    }));
    const doubt = (item: Reading | undefined, why: string) => { if (item && !item.why.includes(why)) { item.sure = false; item.why.push(why); } };

    groups[i].forEach((group, g) => {
      const p = best.to[g], costs = list.map((n) => costOf(group, n, page));
      if (p < 0) { // 짝이 없는 표시: 가까운 문항 둘을 모두 확인하게 한다
        const near = costs.map((c, k) => [c, k]).sort((a, b) => a[0] - b[0]).filter(([c], k) => k === 0 || c < 2 * LONE).slice(0, 2);
        near.forEach(([, k]) => { doubt(items[k], '가까이에 어느 문항 것인지 모를 표시가 있음'); items[k].boxes.push(...group.map((m) => scale(m.box))); });
        return;
      }
      const item = items[p], shapes = new Set(group.map((m) => m.seen.shape));
      item.boxes.push(...group.map((m) => scale(m.box)));
      const main = group.find((m) => m.seen.sure) ?? group[0], shape = main.seen.shape;
      item.shape = shape;
      item.mark = shape in RESULT ? RESULT[shape as keyof typeof RESULT] : 'unknown';
      if (shapes.size > 1) { item.mark = 'unknown'; doubt(item, `표시가 겹쳐 있음(${[...shapes].map((s) => NAME[s]).join(', ')})`); }
      else if (!group.some((m) => m.seen.sure)) doubt(item, main.seen.why);
      // 겹친 표시가 사실은 표시 없는 옆 문항 것일 수도 있다
      if (group.length > 1) list.forEach((n, q) => {
        if (!best.to.includes(q) && group.some((m) => costOf([m], n, page) < 0.6 * LONE)) { doubt(item, '겹친 표시 하나가 옆 문항 것일 수도 있음'); doubt(items[q], '옆 문항 표시가 이 문항 것일 수도 있음'); }
      });
      const other = solve(i, [g, p]);
      if (other.total - best.total < MARK.margin) {
        doubt(item, '옆 문항 것일 수도 있음');
        const q = other.to[g];
        if (q >= 0) doubt(items[q], '옆 문항 표시가 이 문항 것일 수도 있음');
      }
    });
    for (const item of items) if (item.guessed) { item.why.unshift('번호 글자를 읽지 못해 자리를 짐작함'); item.sure = false; }
    readings.push(...items);
  });

  const count = new Map<number, number>();
  readings.forEach((r) => count.set(r.number, (count.get(r.number) ?? 0) + 1));
  for (const r of readings) if (count.get(r.number)! > 1) { r.sure = false; r.why.push('같은 번호가 두 곳에 있음'); }

  const noNumber = pages.filter((_, i) => !numbers[i].length).map((p) => p.page);
  if (noNumber.length) notes.push(`문항 번호를 찾지 못한 쪽: ${pageList(noNumber)}. 이 쪽은 읽지 않았습니다.`);
  const noMark = pages.filter((_, i) => numbers[i].length && !groups[i].length).map((p) => p.page);
  if (noMark.length) notes.push(`빨간 채점 표시가 없는 쪽: ${pageList(noMark)}.`);
  const others = pages.filter((p) => p.strokes.some((s) => !samePen(s.width))).map((p) => p.page);
  if (others.length) notes.push(`채점 펜과 굵기가 다른 빨간 필기가 있어 읽지 않은 쪽: ${pageList(others)}.`);
  const filled = pages.filter((p) => p.filled).map((p) => p.page);
  if (filled.length) notes.push(`다른 종류의 빨간 펜(붓펜·만년필)으로 보이는 것이 있는 쪽: ${pageList(filled)}. 표시가 빠졌는지 봐 주세요.`);
  return { readings, notes };
}
