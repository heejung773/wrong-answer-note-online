/** 연습용 가상 학생 다섯 명. 이름은 모두 '가상'으로 시작한다. 실제 학생 기록은 쓰지 않는다. */
import type { Catalog, Problem } from './catalog.ts';
import { keyOf, type ExamSet } from './exams.ts';
import { BOOKS } from './books.ts';
import { nameKey, type Store } from './records.ts';
import type { Grade } from './settings.ts';
import { makeStudent, rng, WORLDS, type Kind, type Made } from './world.ts';

type Part = { book: string; kind: Kind; seed: number; year: number; grade: Grade; start: string; units: [number, number] };
type Plan = { name: string; about: string; parts: Part[] };
const [CM1, CM2, ALGEBRA, CALCULUS, STATS] = BOOKS.map((b) => b.textbook);
export const PLANS: Plan[] = [
  {
    name: '가상A', about: '대수·미적분Ⅰ에 약점이 뚜렷함, 확통은 막 시작', parts: [
      { book: ALGEBRA, kind: 'clear', seed: 21, year: 2027, grade: '고2', start: '2027-01-04', units: [0, 3] },
      { book: CALCULUS, kind: 'clear', seed: 27, year: 2027, grade: '고2', start: '2027-02-01', units: [0, 2] },
      { book: STATS, kind: 'few', seed: 28, year: 2027, grade: '고2', start: '2027-03-02', units: [0, 2] },
    ],
  },
  {
    name: '가상B', about: '약점이 없음(확통·대수)', parts: [
      { book: STATS, kind: 'none', seed: 22, year: 2027, grade: '고3', start: '2027-01-05', units: [0, 3] },
      { book: ALGEBRA, kind: 'none', seed: 29, year: 2027, grade: '고3', start: '2027-02-08', units: [0, 2] },
    ],
  },
  {
    name: '가상C', about: '공수1은 나아지는 중, 대수도 미리 풂. 해가 바뀌어 고1 → 고2로 올라가며 공수2도 다시 봄', parts: [
      { book: CM1, kind: 'better', seed: 23, year: 2027, grade: '고1', start: '2027-09-01', units: [0, 3] },
      { book: ALGEBRA, kind: 'few', seed: 30, year: 2027, grade: '고1', start: '2027-11-01', units: [0, 2] },
      { book: ALGEBRA, kind: 'clear', seed: 24, year: 2028, grade: '고2', start: '2028-01-04', units: [4, 6] },
      { book: CM2, kind: 'clear', seed: 31, year: 2028, grade: '고2', start: '2028-02-01', units: [0, 2] },
    ],
  },
  { name: '가상D', about: '대수에서 나아졌다가 다시 나빠짐', parts: [{ book: ALGEBRA, kind: 'worse', seed: 25, year: 2027, grade: '고2', start: '2027-01-06', units: [1, 3] }] },
  { name: '가상E', about: '공수2 기록이 적음(두 번)', parts: [{ book: CM2, kind: 'few', seed: 26, year: 2027, grade: '고1', start: '2027-01-07', units: [0, 2] }] },
];

/** 내신·모의고사 기록: 시너지 기록은 그대로 두고 덧붙인다. 가상D·E 는 시너지 기록만 있다. */
const EXAMS: { name: string; textbook: string; date: string; year: number; grade: Grade; seed: number }[] = [
  { name: '가상A', textbook: 'naesin/동화고2_2026_1학기중간', date: '2027-04-26', year: 2027, grade: '고2', seed: 41 },
  { name: '가상A', textbook: 'naesin/다산고2_2025_2학기중간', date: '2027-10-04', year: 2027, grade: '고2', seed: 42 },
  { name: '가상B', textbook: 'mock/고3_2026-06_모평/확통', date: '2027-03-20', year: 2027, grade: '고3', seed: 43 },
  { name: '가상B', textbook: 'mock/고3_2026-09_모평/확통', date: '2027-04-17', year: 2027, grade: '고3', seed: 44 },
  { name: '가상C', textbook: 'naesin/진선여고1_2024_2학기기말', date: '2027-12-06', year: 2027, grade: '고1', seed: 45 },
];

/** 고쟁이 기록 한 번(유형 정보가 없는 번호도 섞임). 색인에 고쟁이가 없으면 빠진다. */
const MORE = { name: '가상C', textbook: 'gojaengi-common-math-1', date: '2027-11-15', year: 2027, grade: '고1' as Grade, solved: [29, 100], seed: 51 };

export function makePractice(books: ReadonlyMap<string, Catalog>, sets: ExamSet[] = []) {
  const store: Store = { version: 1, rev: 1, students: [], sessions: [] };
  const truth: { name: string; about: string; year: number; textbook: string; made: Made }[] = [];
  for (const plan of PLANS) {
    const id = `practice-${plan.name}`;
    store.students.push({ id, name: plan.name, key: nameKey(plan.name), grades: Object.fromEntries(plan.parts.map((p) => [p.year, p.grade])) });
    for (const p of plan.parts) {
      const catalog = books.get(p.book)!;
      const made = makeStudent(catalog, p.kind, WORLDS.basic, p.seed, {
        studentId: id, startDate: p.start, schoolYear: p.year, grade: p.grade, units: catalog.units.slice(...p.units), weakCount: 4, idPrefix: plan.name,
      });
      store.sessions.push(...made.sessions);
      truth.push({ name: plan.name, about: plan.about, year: p.year, textbook: p.book, made });
    }
  }
  for (const e of EXAMS) {
    const set = sets.find((s) => s.exams.has(e.textbook)), who = store.students.find((s) => s.name === e.name)!;
    if (!set) continue;
    const r = rng(e.seed), numbers = [...set.exams.get(e.textbook)!.known], wrong: number[] = [], retry: number[] = [];
    const byKey = new Map<string, Problem>([...set.problems.values()].flat().map((p) => [p.key, p]));
    // 시너지에서 약했던 유형은 시험에서도 많이 틀린다
    const weak = new Set(truth.filter((t) => t.name === e.name).flatMap((t) => [...t.made.weakAtStart]));
    for (const n of numbers) {
      const p = byKey.get(keyOf(e.textbook, n)), hard = p ? { 하: 0.4, 중: 1, 중상: 1.8, 상: 2.8, 최상: 4 }[p.difficulty] : 1;
      const miss = p && weak.has(p.typeCode) ? 0.6 : 0.11 * hard, roll = r.next();
      if (roll < miss) wrong.push(n); else if (roll < miss + 0.08) retry.push(n);
    }
    store.sessions.push({
      id: `practice-exam-${e.seed}`, studentId: who.id, date: e.date, schoolYear: e.year, grade: e.grade, textbook: e.textbook,
      solved: numbers, wrong, retry, skipped: [], method: 'typed', createdAt: `${e.date}T13:00:00.000Z`,
    });
  }
  const extra = books.get(CM1)?.more?.find((m) => m.textbook === MORE.textbook), who = store.students.find((s) => s.name === MORE.name);
  if (extra && who) {
    const r = rng(MORE.seed), solved = [...extra.known].filter((n) => n >= MORE.solved[0] && n <= MORE.solved[1]), wrong: number[] = [], retry: number[] = [];
    for (const n of solved) { const roll = r.next(); if (roll < 0.16) wrong.push(n); else if (roll < 0.22) retry.push(n); }
    store.sessions.push({
      id: `practice-more-${MORE.seed}`, studentId: who.id, date: MORE.date, schoolYear: MORE.year, grade: MORE.grade, textbook: MORE.textbook,
      solved, wrong, retry, skipped: [], method: 'typed', createdAt: `${MORE.date}T13:00:00.000Z`,
    });
  }
  return { store, truth };
}
