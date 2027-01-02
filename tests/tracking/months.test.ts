/** 월별 기록 보기: 있었던 일만 세고, 모르는 것을 맞음이나 0으로 꾸미지 않는지. 자료는 모두 지어낸 것이다. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Catalog, Problem } from '../../lib/tracking/catalog.ts';
import { changeOf, knowsAll, type TypeStory } from '../../lib/tracking/months.ts';
import { openSubject } from '../../lib/tracking/more-books.ts';
import { redoList } from '../../lib/tracking/recommend.ts';
import { eventsOf, type Session } from '../../lib/tracking/records.ts';
import { wrongLog, wrongTypes } from '../../lib/tracking/wrong-types.ts';

const S = 'synergy-algebra', X = 'mock/고2_2027-06_학평';
const problem = (textbook: string, number: number, typeCode: string): Problem => ({ key: `${textbook}/${String(number).padStart(4, '0')}`, textbook, problemKey: String(number).padStart(4, '0'), number, label: `${number}번`, source: '', unit: '대수 > 가', typeCode, typeName: typeCode && `${typeCode} 이름`, difficulty: '중' }) as unknown as Problem;
const list = [...[1, 2, 3, 4].map((n) => problem(S, n, '가')), ...[11, 12, 13].map((n) => problem(S, n, '나')), ...[21, 22].map((n) => problem(S, n, '다')), problem(S, 31, ''), ...[1, 2, 3].map((n) => problem(X, n, ['가', '나', '다'][n - 1]))];
const catalog = { subject: '대수', textbook: S, units: ['대수 > 가'], types: new Map(), byKey: new Map(list.map((p) => [p.key, p])), problems: list, byType: Map.groupBy(list.filter((p) => p.typeCode), (p) => p.typeCode) } as unknown as Catalog;

let made = 0;
/** 기록 하나. wrong 밖의 solved 는 맞음 */
const on = (date: string, wrong: number[], { solved = wrong, textbook = S, grade = '고1', note = false, method = 'typed' }: { solved?: number[]; textbook?: string; grade?: string; note?: boolean; method?: string } = {}) =>
  ({ id: `00000000-0000-${note ? '8' : '4'}000-8000-${String(++made).padStart(12, '0')}`, studentId: 's', date, schoolYear: Number(date.slice(0, 4)), grade, textbook, solved, wrong, retry: [], skipped: [], method, rev: 1, createdAt: `${date}T00:00:00Z` }) as unknown as Session;
const change = (...sessions: Session[]) => changeOf(catalog, eventsOf(sessions), sessions);
const bars = (...sessions: Session[]) => change(...sessions).months.map((m) => [m.id, m.recorded ? [m.left, m.again] : null]);
const codes = (all: TypeStory[]) => all.map((t) => t.code).join();
const groups = (...sessions: Session[]) => { const c = change(...sessions); return [codes(c.later), codes(c.often), codes(c.unknown)]; };

test('막대: 첫 기록부터 마지막 기록까지 모든 달, 기록이 없는 달은 0이 아니라 비어 있음, 해를 넘어 이어짐', () => {
  assert.deepEqual(bars(on('2027-11-03', [1, 2]), on('2028-02-01', [11], { grade: '고2' })), [['2027-11', [2, 0]], ['2027-12', null], ['2028-01', null], ['2028-02', [1, 0]]]);
  const { months } = change(on('2027-11-03', [1, 2]), on('2028-02-01', [11], { grade: '고2' }));
  assert.deepEqual(months.map((m) => m.period && `${m.period.schoolYear} ${m.period.grade}`), ['2027 고1', '2027 고1', '2028 고2', '2028 고2']);
  assert.deepEqual(bars(), []);
});

test('막대: 한 달에 같은 문제를 두 번 틀려도 1개, 다른 달에 또 틀리면 그 달에도 1개. 나중에 맞히면 틀린 달 모두에서 옮겨 감', () => {
  const twice = [on('2027-03-01', [1, 2]), on('2027-03-20', [1]), on('2027-05-02', [1])];
  assert.deepEqual(bars(...twice), [['2027-03', [2, 0]], ['2027-04', null], ['2027-05', [1, 0]]]);
  assert.deepEqual(bars(...twice, on('2027-06-02', [], { solved: [1] })), [['2027-03', [1, 1]], ['2027-04', null], ['2027-05', [0, 1]], ['2027-06', [0, 0]]]);
  // 그 뒤 또 틀리면 도로 아직 틀림
  assert.deepEqual(bars(...twice, on('2027-06-02', [], { solved: [1] }), on('2027-06-09', [1])).slice(0, 1), [['2027-03', [2, 0]]]);
});

test('줄어든 것과 모르는 것을 가른다', () => {
  assert.deepEqual(groups(on('2027-03-01', [1, 11, 21]), on('2027-05-01', [12]), on('2027-06-01', [], { solved: [1] })), ['가', '나', '다']);
  // 마지막에 또 틀리면 줄어든 것이 아니다
  assert.deepEqual(groups(on('2027-03-01', [1]), on('2027-04-01', [], { solved: [1] }), on('2027-05-01', [2])), ['', '가', '']);
  // 유형을 모르는 번호는 막대에만
  assert.deepEqual([groups(on('2027-03-01', [31])), bars(on('2027-03-01', [31]))], [['', '', ''], [['2027-03', [1, 0]]]]);
});

test('교재의 어림한 맞음은 맞힌 것으로 치지 않는다. 시험·문제지·채점 PDF 의 맞음과 틀린 문제를 다시 맞힌 것만', () => {
  const first = on('2027-03-01', [1]);
  assert.deepEqual(groups(first, on('2027-04-01', [11], { solved: [2, 3, 11] })), ['', '', '나,가']); // 2·3번은 틀린 번호 사이를 채운 것
  assert.deepEqual(groups(first, on('2027-04-01', [11], { solved: [2, 3, 11], method: 'pdf' })), ['가', '', '나']);
  assert.deepEqual(groups(first, on('2027-04-01', [2], { solved: [1, 2, 3], textbook: X })), ['가', '', '나']);
  const { later: [t] } = change(first, on('2027-04-01', [2], { solved: [1, 2, 3], textbook: X }));
  assert.deepEqual([t.marks, t.days.map((d) => [d.date, d.wrong.map((p) => p.number), d.right.map((p) => p.number)])], [['wrong', 'right'], [['2027-03-01', [1], []], ['2027-04-01', [], [1]]]]);
  // 다른 유형의 맞음만 있는 유형은 나오지 않는다(틀린 적이 없음)
  assert.equal(change(on('2027-04-01', [], { solved: [1, 2, 3], textbook: X })).later.length, 0);
});

test('푼 수는 아는 기록에만', () => {
  const book = on('2027-03-01', [1], { solved: [1, 2] }), exam = on('2027-03-02', [2], { solved: [1, 2, 3], textbook: X }), note = on('2027-03-03', [3], { note: true }), pdf = on('2027-03-04', [4], { solved: [3, 4], method: 'pdf' });
  assert.deepEqual([book, exam, note, pdf].map(knowsAll), [false, true, false, true]);
  assert.deepEqual([...change(book, exam, note, pdf).known], [[exam.id, 3], [pdf.id, 2]]);
});

test('달 표시 = 그 달 마지막 기록의 결과. 하나라도 틀렸으면 틀림', () => {
  const marks = (...sessions: Session[]) => { const c = change(...sessions); return [...c.later, ...c.often, ...c.unknown].map((t) => [t.code, t.marks, t.wrongMonths]); };
  assert.deepEqual(marks(on('2027-03-01', [1]), on('2027-03-20', [], { solved: [1] })), [['가', ['right'], 1]]);
  assert.deepEqual(marks(on('2027-03-01', [1]), on('2027-03-10', [], { solved: [1] }), on('2027-03-20', [2])), [['가', ['wrong'], 1]]);
  assert.deepEqual(marks(on('2027-03-01', [1]), on('2027-03-20', [2], { solved: [1, 2] })), [['가', ['wrong'], 1]]); // 같은 날 맞힘과 틀림
  // 여러 달 틀렸지만 앞 달은 그 달 안에 다시 맞혀, 틀림 표시가 하나뿐인 줄
  const c = change(on('2027-03-01', [1]), on('2027-03-20', [], { solved: [1] }), on('2027-04-01', [2]));
  assert.deepEqual([codes(c.often), c.often[0].marks, c.often[0].wrongMonths], ['가', ['right', 'wrong'], 2]);
});

test('차례: 여러 달 틀린 유형은 틀린 달이 많은 것부터, 나머지는 요즘 것부터', () => {
  assert.deepEqual(groups(on('2027-03-01', [1, 11]), on('2027-04-01', [2, 12]), on('2027-05-01', [3])), ['', '가,나', '']);
  assert.deepEqual(groups(on('2027-03-01', [11]), on('2027-05-01', [3])), ['', '', '가,나']);
});

const DATA = 'data/tracking/common-math-1.json';
test('진짜 색인으로 1년치(기록 200개·문항 3,000개): 이미 있는 계산과 같고 빠르다', { skip: !existsSync(DATA) }, () => {
  const book = 'synergy-common-math-1', real = openSubject(JSON.parse(readFileSync(DATA, 'utf8')), book), keys = real.problems.filter((p) => p.textbook === book).map((p) => p.number);
  const year = Array.from({ length: 200 }, (_, i) => { const day = new Date(Date.UTC(2027, 2, 1) + i * 2 * 864e5).toISOString().slice(0, 10), solved = Array.from({ length: 15 }, (__, n) => keys[(i * 37 + n * 5) % keys.length]); return on(day, solved.filter((n) => (n * 7 + i) % 3 === 0), { solved: [...new Set(solved)].sort((a, b) => a - b), textbook: book, grade: day < '2028' ? '고1' : '고2' }); });
  const events = eventsOf(year); assert.ok(events.length > 2800, String(events.length));
  const began = performance.now(), c = changeOf(real, events, year), took = performance.now() - began;
  assert.ok(took < 100, `${took}ms`); console.log(`  계산 ${took.toFixed(1)}ms`);
  // 마지막으로 틀린 달로 나눠 더한 '아직 틀림' = 다시 풀 문제, 달마다의 수 = 오답 기록의 그 달 문항
  const summary = wrongTypes(real, events), log = wrongLog(real, events, summary), left = new Set(redoList(real, events).map((r) => r.problem.key));
  for (const m of c.months) { const ids = new Set(log.rows.filter((r) => r.date.startsWith(m.id)).flatMap((r) => r.items.map((i) => i.problem.key))); assert.deepEqual([m.left + m.again, m.left], [ids.size, [...ids].filter((k) => left.has(k)).length], m.id); }
  // 묶음과 마지막 표시가 어긋나지 않는다: 마지막에 맞힌 유형은 맞음, 나머지는 틀림
  const end = (t: TypeStory) => t.marks.findLast(Boolean); assert.ok(c.later.length > 0 && c.often.length > 0);
  assert.ok(c.later.every((t) => end(t) === 'right')); assert.ok([...c.often, ...c.unknown].every((t) => end(t) === 'wrong')); assert.ok(c.often.every((t) => t.wrongMonths > 1) && c.unknown.every((t) => t.wrongMonths === 1));
  // 틀린 적이 있는 유형은 세 묶음 가운데 하나에 꼭 한 번
  assert.deepEqual([...c.later, ...c.often, ...c.unknown].map((t) => t.code).sort(), summary.types.map((t) => t.code).sort());
});
