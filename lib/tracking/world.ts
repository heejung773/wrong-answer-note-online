/**
 * 연습용 가짜 학생 만들기(D:\약점추적 sim/world.ts 에서 색인을 파일로 읽는 부분만 뺀 것). 연습 화면을 열 때만 브라우저로 내려간다.
 * 틀리는 비율은 판정 기준(settings.ts)의 표를 그대로 쓰지 않고 유형·학생마다 흔들어 만든다.
 */
import type { Catalog, Problem } from './catalog.ts';
import type { Grade } from './settings.ts';
import type { Session } from './records.ts';

/** 난수(씨앗이 같으면 늘 같은 결과) */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  const shuffle = <T>(list: T[]) => {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  return { next, normal, shuffle, between: (lo: number, hi: number) => lo + next() * (hi - lo) };
}
export type Rng = ReturnType<typeof rng>;

export type World = {
  name: string;
  /** 학생이 보통 '중' 문제를 틀리는 비율 */
  ability: number;
  /** 약한 유형에서 '중' 문제를 틀리는 비율(사이에서 고름) */
  weakness: [number, number];
  /** 세모 표시: 틀리지 않은 문항 가운데 애매해서 세모를 받는 비율 [보통, 약한 유형] */
  retry: [number, number];
  /** 유형마다 그냥 있는 차이(로그 오즈 표준편차). 약점이 아니어도 유형마다 조금씩 다르다. */
  spread: number;
};
export const WORLDS = {
  basic: { name: '기본', ability: 0.12, weakness: [0.45, 0.65], retry: [0.08, 0.25], spread: 0.35 },
  mild: { name: '약점이 흐릿함(중 문제 30~45% 틀림)', ability: 0.12, weakness: [0.3, 0.45], retry: [0.08, 0.25], spread: 0.35 },
  low: { name: '전체적으로 많이 틀리는 학생(중 문제 25%)', ability: 0.25, weakness: [0.55, 0.75], retry: [0.12, 0.25], spread: 0.35 },
  noRetry: { name: '세모를 안 씀', ability: 0.12, weakness: [0.45, 0.65], retry: [0, 0], spread: 0.35 },
  uneven: { name: '유형마다 들쭉날쭉함', ability: 0.12, weakness: [0.45, 0.65], retry: [0.08, 0.25], spread: 0.7 },
} satisfies Record<string, World>;

const logit = (p: number) => Math.log(p / (1 - p));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
/** 난이도가 '중'과 얼마나 다른지(로그 오즈). 판정 표(0.04/0.12/0.25/0.40/0.55)와 일부러 조금 다르게 둠. */
const HARDER = { 하: -0.9, 중: 0, 중상: 0.75, 상: 1.5, 최상: 2.3 };

export type Kind = 'clear' | 'none' | 'better' | 'worse' | 'few';
export type Made = {
  kind: Kind;
  sessions: Session[];
  /** 정답: 처음에 약했던 유형 / 마지막에 약한 유형 */
  weakAtStart: Set<string>;
  weakAtEnd: Set<string>;
};
export type Options = {
  studentId?: string; startDate?: string; schoolYear?: number; grade?: Grade;
  units?: string[]; weakCount?: number; idPrefix?: string;
};

export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export function makeStudent(catalog: Catalog, kind: Kind, world: World, seed: number, opt: Options = {}): Made {
  const r = rng(seed);
  const start = opt.startDate ?? '2027-01-04';
  // 이어진 세 단원을 앞에서부터 푼다(기록이 적은 학생은 두 번만)
  const first = Math.floor(r.next() * (catalog.units.length - 2));
  const units = opt.units ?? catalog.units.slice(first, first + 3);
  const inUnits = catalog.problems.filter((p) => units.includes(p.unit));
  const count = new Map<string, number>();
  for (const p of inUnits) if (p.typeCode) count.set(p.typeCode, (count.get(p.typeCode) ?? 0) + 1);
  const candidates = [...count].filter(([, n]) => n >= 8).map(([c]) => c);
  const weak = new Set(kind === 'none' ? [] : r.shuffle(candidates).slice(0, opt.weakCount ?? 5));

  const lean = new Map<string, number>();
  const weakness = new Map<string, number>();
  for (const c of catalog.types.keys()) {
    lean.set(c, r.normal() * world.spread);
    weakness.set(c, logit(r.between(...world.weakness)));
  }
  const answer = (p: Problem, isWeak: boolean): 'wrong' | 'retry' | 'right' => {
    const base = isWeak ? weakness.get(p.typeCode)! : logit(world.ability) + (lean.get(p.typeCode) ?? 0);
    if (r.next() < sigmoid(base + HARDER[p.difficulty])) return 'wrong';
    return r.next() < world.retry[isWeak ? 1 : 0] ? 'retry' : 'right';
  };

  const sessions: Session[] = [];
  let day = 0;
  const save = (problems: Problem[], weakNow: ReadonlySet<string>, span?: Problem[]) => {
    const s: Session = {
      id: `${opt.idPrefix ?? kind}-${seed}-${sessions.length + 1}`, studentId: opt.studentId ?? kind,
      date: addDays(start, day), schoolYear: opt.schoolYear ?? 2027, grade: opt.grade ?? '고2', textbook: catalog.textbook,
      solved: (span ?? problems).map((p) => p.number).sort((a, b) => a - b), wrong: [], retry: [], skipped: [], method: 'typed',
      createdAt: `${addDays(start, day)}T12:00:00.000Z`,
    };
    const did = new Set(problems.map((p) => p.number));
    s.skipped = s.solved.filter((n) => !did.has(n));
    for (const p of problems) {
      const a = answer(p, weakNow.has(p.typeCode));
      if (a === 'wrong') s.wrong.push(p.number);
      if (a === 'retry') s.retry.push(p.number);
    }
    s.wrong.sort((a, b) => a - b); s.retry.sort((a, b) => a - b);
    sessions.push(s);
    day += 3 + Math.floor(r.next() * 2);
  };

  // 1) 진도: 앞에서부터 60문항 안팎 범위에서 셋 중 둘쯤 푼다
  const done = new Set<string>();
  for (let i = 0; i < inUnits.length; ) {
    const size = 45 + Math.floor(r.next() * 25);
    const span = inUnits.slice(i, i + size);
    const did = span.filter(() => r.next() < 0.65);
    if (did.length) save(did, weak, span);
    did.forEach((p) => done.add(p.key));
    i += size;
    if (kind === 'few' && sessions.length >= 2) break;
  }

  // 2) 보충: 약한 유형의 남은 문항 + 다시 풀기. better 는 나아진 실력으로, worse 는 나아졌다가 다시 약해진다.
  const practise = (rounds: number, weakNow: ReadonlySet<string>) => {
    for (let k = 0; k < rounds; k++) {
      const list: Problem[] = [];
      for (const code of weak) {
        const all = catalog.byType.get(code)!;
        const fresh = r.shuffle(all.filter((p) => !done.has(p.key))).slice(0, 3);
        const again = r.shuffle(all.filter((p) => done.has(p.key))).slice(0, 4 - fresh.length);
        list.push(...fresh, ...again);
        fresh.forEach((p) => done.add(p.key));
      }
      save(list, weakNow);
    }
  };
  if (kind === 'better' || kind === 'worse') practise(6, new Set());
  if (kind === 'worse') practise(3, weak);

  return { kind, sessions, weakAtStart: weak, weakAtEnd: kind === 'better' ? new Set() : weak };
}
