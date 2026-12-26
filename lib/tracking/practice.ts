/** 연습용 가상 학생 다섯 명. 이름은 모두 '가상'으로 시작한다. 실제 학생 기록은 쓰지 않는다. */
import type { Catalog } from './catalog.ts';
import { BOOKS } from './books.ts';
import { nameKey, type Store } from './records.ts';
import type { Grade } from './settings.ts';
import { makeStudent, WORLDS, type Kind, type Made } from './world.ts';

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

export function makePractice(books: ReadonlyMap<string, Catalog>) {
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
  return { store, truth };
}
