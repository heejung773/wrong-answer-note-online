import test from 'node:test';
import assert from 'node:assert/strict';
import { openCatalog, type IndexFile } from '../../lib/tracking/catalog.ts';
import { reason } from '../../lib/tracking/explain.ts';
import { judge, points } from '../../lib/tracking/judge.ts';
import { practiceFor, redoList } from '../../lib/tracking/recommend.ts';
import { eventsOf, type Event, type Result, type Session } from '../../lib/tracking/records.ts';

// 유형 둘(ㄱ 20문항, ㄴ 20문항), 난이도는 하·중·중상이 섞임
const index: IndexFile = {
  version: 1, builtAt: '', subject: '시험', units: ['시험 > 한 단원'],
  types: [['ㄱ', '유형 ㄱ', 0], ['ㄴ', '유형 ㄴ', 0]],
  sources: [{ textbook: 'book', name: '책', kind: '시너지', imageBase: '' }],
  problems: Array.from({ length: 40 }, (_, i) => [0, String(i + 1).padStart(4, '0'), i + 1, i < 20 ? 0 : 1, 0, i % 20 < 4 ? 0 : i % 20 < 16 ? 1 : 2, 1, '', '', ''] as IndexFile['problems'][number]),
};
const catalog = openCatalog(index, 'book');
const day = (date: string, marks: Record<number, Result>): Event[] =>
  Object.entries(marks).map(([n, result]) => ({ date, key: `book/${n.padStart(4, '0')}`, number: Number(n), result, sessionId: date }));
const stateOf = (events: Event[], code = 'ㄱ') => judge(catalog, events).types.find((t) => t.code === code)!;

test('한두 문제 틀린 것은 지켜보기, 쌓이면 약함', () => {
  assert.equal(stateOf(day('2027-01-05', { 5: 'wrong' })).state, 'watch');
  assert.equal(stateOf(day('2027-01-05', { 1: 'wrong', 2: 'wrong' })).state, 'watch', '쉬운 문제라도 두 개로는 약함이 아니다');
  assert.equal(stateOf(day('2027-01-05', { 5: 'wrong', 6: 'wrong', 7: 'wrong', 8: 'right' })).state, 'weak');
});

test('쉬운 문제를 틀리면 더 크고, 어려운 문제를 맞히면 더 많이 내려간다', () => {
  const p = (n: number, result: Result) => points({ result, repeat: false, problem: catalog.problems[n - 1] }, 1);
  assert.ok(p(1, 'wrong') > p(5, 'wrong') && p(5, 'wrong') > p(17, 'wrong') && p(17, 'wrong') > 0);
  assert.ok(p(17, 'right') < p(5, 'right') && p(5, 'right') < p(1, 'right') && p(1, 'right') < 0);
  assert.ok(p(5, 'retry') > 0 && p(5, 'retry') === p(5, 'wrong'), '세모는 틀림과 똑같이 센다');
});

test('세모는 틀림과 똑같이 센다: 같은 번호를 세모로 바꿔도 판정·점수·학생 수준·단원 요약이 모두 같다', () => {
  const marks = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [5 + i, 'retry' as const]));
  assert.equal(stateOf(day('2027-01-05', marks(2))).state, 'watch');
  assert.equal(stateOf(day('2027-01-05', marks(3))).state, 'weak');
  // 약함 → 나아짐 → 해결 → 다시 약함을 모두 지나는 기록에, 다른 유형의 틀림(학생 수준)과 한 단원 15문항(단원 요약)까지
  const make = (miss: Result) => [
    ...day('2027-01-05', { 1: miss, 5: miss, 6: miss, 7: miss }), ...day('2027-01-12', { 8: 'right', 9: 'right', 10: 'right' }),
    ...day('2027-01-19', { 11: 'right', 12: 'right', 13: 'right', 14: 'right' }), ...day('2027-01-26', { 15: miss, 16: miss }),
    ...day('2027-02-02', Object.fromEntries(Array.from({ length: 20 }, (_, i) => [21 + i, i % 2 ? miss : 'right']))),
  ];
  const [a, b] = [judge(catalog, make('wrong')), judge(catalog, make('retry'))];
  const shape = (j: typeof a) => ({
    types: j.types.map((t) => [t.code, t.state, t.relapsed, t.score, t.recovery, t.changes, t.steps]),
    units: j.units.map((u) => [u.unit, u.heavy, u.weak, u.watch, u.wrong + u.retry]), timeline: j.timeline,
  });
  assert.deepEqual(shape(b), shape(a));
  assert.ok(a.units.some((u) => u.heavy), '단원 전체에서 많이 틀림이 붙는 기록으로 견준다');
  assert.deepEqual([a.wrong, a.retry, b.wrong, b.retry], [16, 0, 0, 16], '개수는 따로 남는다');
  assert.equal(reason(b.types[0]).includes('쉬운 문제'), reason(a.types[0]).includes('쉬운 문제'));
});

test('약함 → 나아지는 중 → 해결 → 다시 틀리면 되돌아감', () => {
  let events = day('2027-01-05', { 5: 'wrong', 6: 'wrong', 7: 'wrong' });
  events = [...events, ...day('2027-01-12', { 8: 'right', 9: 'right', 10: 'right' })];
  assert.equal(stateOf(events).state, 'improving');
  events = [...events, ...day('2027-01-19', { 11: 'right', 12: 'right', 13: 'right', 14: 'right' })];
  assert.equal(stateOf(events).state, 'resolved');
  const one = [...events, ...day('2027-01-26', { 15: 'wrong' })];
  assert.equal(stateOf(one).state, 'watch');
  const two = [...events, ...day('2027-01-26', { 15: 'wrong', 16: 'wrong' })];
  assert.equal(stateOf(two).state, 'weak');
  assert.equal(stateOf(two).relapsed, true);
  assert.deepEqual(stateOf(two).changes.map((c) => c.to), ['weak', 'improving', 'resolved', 'weak']);
});

test('나아지는 중에 다시 틀리면 약함으로', () => {
  const events = [
    ...day('2027-01-05', { 5: 'wrong', 6: 'wrong', 7: 'wrong' }), ...day('2027-01-12', { 8: 'right', 9: 'right', 10: 'right' }),
    ...day('2027-01-19', { 11: 'wrong' }),
  ];
  assert.equal(stateOf(events).state, 'weak');
});

test('하루에 몰아서 맞힌 것만으로는 해결이 아니다', () => {
  const events = [
    ...day('2027-01-05', { 5: 'wrong', 6: 'wrong', 7: 'wrong' }),
    ...day('2027-01-12', Object.fromEntries([8, 9, 10, 11, 12, 13, 14, 15].map((n) => [n, 'right']))),
  ];
  assert.equal(stateOf(events).state, 'improving');
});

test('최근 기록이 더 크다: 석 달 넘게 지난 틀림은 흐려진다', () => {
  const old = day('2027-01-05', { 5: 'wrong', 6: 'wrong' });
  const near = stateOf([...old, ...day('2027-01-12', { 7: 'wrong' })]);
  const far = stateOf([...old, ...day('2027-09-12', { 7: 'wrong' })]);
  assert.equal(near.state, 'weak');
  assert.equal(far.state, 'watch');
});

test('기록이 적으면 아직 모름, 다 맞으면 괜찮음, 기록이 없으면 비어 있음', () => {
  assert.equal(stateOf(day('2027-01-05', { 5: 'right', 6: 'right' })).state, 'unknown');
  assert.equal(stateOf(day('2027-01-05', { 5: 'right', 6: 'right', 7: 'right' })).state, 'fine');
  assert.deepEqual(judge(catalog, []).types, []);
});

test('기록을 지우거나 고치면 판정도 처음부터 다시 계산된다', () => {
  const bad = day('2027-01-05', { 5: 'wrong', 6: 'wrong', 7: 'wrong' });
  assert.equal(stateOf(bad).state, 'weak');
  assert.equal(stateOf(bad.map((e) => ({ ...e, result: 'right' as const }))).state, 'fine');
});

test('추천: 안 푼 것은 쉬운 것부터, 틀린 것은 다시 맞히면 빠진다', () => {
  const session = (date: string, solved: number[], wrong: number[]): Session => ({
    id: date, studentId: 'a', date, schoolYear: 2027, grade: '고2', textbook: 'book', solved, wrong, retry: [], skipped: [], method: 'typed', createdAt: date,
  });
  const first = eventsOf([session('2027-01-05', [3, 5, 6, 17], [5, 6])]);
  const p = practiceFor(catalog, first, 'ㄱ');
  assert.deepEqual(p.redo.map((x) => x.problem.number), [5, 6]);
  assert.deepEqual(p.fresh.slice(0, 4).map((x) => x.number), [1, 2, 4, 7]);
  assert.equal(p.fresh.length, 16);
  const later = eventsOf([session('2027-01-05', [3, 5, 6, 17], [5, 6]), session('2027-01-09', [5], [])]);
  assert.deepEqual(practiceFor(catalog, later, 'ㄱ').redo.map((x) => x.problem.number), [6]);
});

test('세모·틀림은 다시 풀어 맞을 때까지 다시 풀 문제에 남고, 처음 기록은 지워지지 않는다', () => {
  const make = (id: string, date: string, marks: Partial<Session>): Session => ({
    id, studentId: 'a', date, schoolYear: 2027, grade: '고2', textbook: 'book', solved: [5, 6, 7], wrong: [], retry: [], skipped: [], method: 'typed', createdAt: `${date}T0${id}`, ...marks,
  });
  const sessions = [make('1', '2027-01-05', { wrong: [5], retry: [6] })];
  const left = () => redoList(catalog, eventsOf(sessions)).map((r) => `${r.problem.number}${r.result}`);
  assert.deepEqual(left(), ['5wrong', '6retry']);
  sessions.push(make('2', '2027-01-05', { solved: [5, 6], retry: [5] })); // 같은 날 다시 풂
  assert.deepEqual(left(), ['5retry']);
  sessions.push(make('3', '2027-01-08', { solved: [5] }));
  assert.deepEqual(left(), []);
  assert.deepEqual(redoList(catalog, eventsOf(sessions.slice(0, 1)), eventsOf(sessions)), [], '다른 학년에 다시 풀어 맞힌 것도 빠짐');
  assert.deepEqual(eventsOf(sessions).filter((e) => e.number === 5).map((e) => e.result), ['wrong', 'retry', 'right']);
});
