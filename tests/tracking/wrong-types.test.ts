/** 오답 유형: 기준 없이 틀린 유형을 그대로 모으는지. 자료는 모두 지어낸 것이다. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Catalog, Problem } from '../../lib/tracking/catalog.ts';
import { redoList } from '../../lib/tracking/recommend.ts';
import type { Event } from '../../lib/tracking/records.ts';
import { openSubject } from '../../lib/tracking/more-books.ts';
import { openTypes, wrongLog, wrongMarks, wrongNumbers, wrongTypes, type WrongSummary } from '../../lib/tracking/wrong-types.ts';

const S = 'synergy-algebra', X = 'mock/고3_2026-09_모평';
const problem = (textbook: string, number: number, typeCode: string): Problem => ({ key: `${textbook}/${String(number).padStart(4, '0')}`, textbook, problemKey: String(number).padStart(4, '0'), number, label: `${number}번`, source: '', unit: typeCode ? `대수 > ${typeCode[0]}` : '대수 > 가', typeCode, typeName: typeCode && `이름 ${typeCode}`, difficulty: '중', selected: true, topic: '', answer: '' });
const list = [...[1, 2, 3, 4].map((n) => problem(S, n, '가1')), ...[11, 12, 13].map((n) => problem(S, n, '나1')), ...[21, 22].map((n) => problem(S, n, '나2')), problem(S, 31, ''), problem(S, 41, '가0'), problem(X, 5, '가1')];
const extra = { ...problem('gojaengi', 9, ''), unit: '' };
const catalog = { subject: '대수', units: ['대수 > 가', '대수 > 나', '대수 > 다'], types: new Map(), byKey: new Map(list.map((p) => [p.key, p])), loose: new Map([[extra.key, extra]]), problems: list, byType: Map.groupBy(list.filter((p) => p.typeCode && p.textbook === S), (p) => p.typeCode) } as unknown as Catalog;
const at = (date: string, n: number, result: 'right' | 'wrong', more: Partial<Event> = {}): Event => ({ date, key: `${S}/${String(n).padStart(4, '0')}`, number: n, result, sessionId: date, ...more });
const nos = (list: Problem[]) => list.map((p) => p.number).join();
const brief = (events: Event[], all?: Event[]) => wrongTypes(catalog, events, all).types.map((t) => [t.code, nos(t.left), nos(t.again)]);
/** 유형 칸의 틀린 번호 모두 + 유형 없음 = 단원 그래프의 합 = 다시 풀 문제 */
function adds(r: WrongSummary, redo: number) {
  assert.equal(r.types.reduce((n, t) => n + t.left.length, r.untyped.left.length), redo);
  assert.equal(r.units.reduce((n, u) => n + u.count, 0), redo);
}

test('하나만 틀려도 나오고, 안 틀린 유형은 안 나온다. 많이 틀린 것부터, 같으면 교재 차례(단원 → 번호)', () => {
  const day = '2027-01-01';
  assert.deepEqual(brief([at(day, 1, 'wrong'), at(day, 2, 'right'), at(day, 21, 'right')]), [['가1', '1', '']]);
  assert.deepEqual(brief([at(day, 41, 'wrong'), at(day, 1, 'wrong'), at(day, 11, 'wrong'), at(day, 12, 'wrong'), at(day, 21, 'wrong'), at(day, 22, 'right')]), [['나1', '11,12', ''], ['가1', '1', ''], ['가0', '41', ''], ['나2', '21', '']]);
  assert.deepEqual(brief([]), []);
});

test('번호별: 지금 틀린 번호마다 한 줄, 시너지 → 고쟁이 → 문제지 → 시험, 안에서는 번호 차례. 유형을 모르는 번호는 없다', () => {
  const day = '2027-01-01', go = problem('gojaengi-algebra', 2, '나1'), sheet = { ...problem('twin', 1, '가1'), label: '유사문제 1회 1번' }, more = { ...catalog, byKey: new Map([...catalog.byKey, [go.key, go], [sheet.key, sheet]]) } as Catalog;
  const on = (p: Problem): Event => ({ date: day, key: p.key, number: p.number, result: 'wrong', sessionId: 'x' });
  const r = wrongTypes(more, [on(problem(X, 5, '가1')), on(sheet), on(go), on(extra), at(day, 31, 'wrong'), at(day, 21, 'wrong'), at(day, 12, 'wrong'), at(day, 11, 'wrong'), at(day, 2, 'wrong'), at('2027-01-02', 2, 'right')]);
  assert.deepEqual(wrongNumbers(r.types).map((x) => [x.problem.key, x.type.code]), [[`${S}/0011`, '나1'], [`${S}/0012`, '나1'], [`${S}/0021`, '나2'], [go.key, '나1'], [sheet.key, '가1'], [`${X}/0005`, '가1']]);
});

test('같은 문제를 여러 번 틀려도 1개. 다시 맞히면 다시 맞힘으로 옮기고, 그 뒤 또 틀리면 다시 틀림으로', () => {
  const twice = [at('2027-01-01', 1, 'wrong'), at('2027-01-02', 1, 'wrong')];
  assert.deepEqual(brief(twice), [['가1', '1', '']]);
  const right = [...twice, at('2027-01-03', 1, 'right')];
  assert.deepEqual(brief(right), [['가1', '', '1']]); assert.deepEqual(redoList(catalog, right), []); assert.deepEqual(wrongTypes(catalog, right).units, []);
  assert.deepEqual(brief([...right, at('2027-01-04', 1, 'wrong')]), [['가1', '1', '']]);
  // 다음 학년에 다시 맞힌 것도. 지금 학년에 안 틀린 것은 들어오지 않는다
  assert.deepEqual(brief(twice, right), [['가1', '', '1']]); assert.deepEqual(brief([at('2027-02-01', 1, 'right')], [...twice, at('2027-02-01', 1, 'right')]), []);
  // 다 맞힌 유형은 아직 틀린 유형보다 뒤
  assert.deepEqual(brief([...right, at('2027-01-03', 21, 'wrong')]), [['나2', '21', ''], ['가1', '', '1']]);
});

test('자료가 달라도 똑같은 문제는 하나로 세고, 마지막에 틀린 쪽 이름으로 보인다', () => {
  const key = `${S}/0001`, mock: Event = { date: '2027-01-02', key: `${X}/0005`, number: 5, result: 'wrong', sessionId: 'x', same: key };
  const r = wrongTypes(catalog, [at('2027-01-01', 1, 'wrong'), mock]);
  assert.deepEqual([r.types.length, r.types[0].left.map((p) => p.key)], [1, [`${X}/0005`]]); adds(r, 1);
  assert.deepEqual(brief([mock, at('2027-01-03', 1, 'right')]), [['가1', '', '5']]);
});

test('유형 정보가 없는 틀린 문제는 유형 없음으로, 단원도 모르면 단원 없음으로. 어디서 더해도 다시 풀 문제 수와 같다', () => {
  const d = '2027-01-01', events = [1, 2, 11, 21, 31].map((n) => at(d, n, n === 2 ? 'right' : 'wrong')); events.push({ date: d, key: extra.key, number: 9, result: 'wrong', sessionId: d }, { ...at('2027-01-05', 11, 'right') });
  const r = wrongTypes(catalog, events);
  assert.deepEqual([r.solved, r.types.length, nos(r.untyped.left), nos(r.untyped.again)], [5, 3, '9,31', '']);
  assert.deepEqual(r.units.map((u) => [u.unit, u.count]), [['대수 > 가', 2], ['대수 > 나', 1], ['', 1]]);
  adds(r, redoList(catalog, events).length);
});

test('오답 기록: 넣은 날마다 한 줄, 최근 것부터. 누적에서 또 틀린 것과 나중에 맞힌 것을 빼면 다시 풀 문제', () => {
  const a = '2027-01-01', b = '2027-01-05', c = '2027-01-09', events = [at(a, 1, 'wrong'), at(a, 11, 'wrong'), at(a, 21, 'wrong'), at(b, 1, 'wrong'), at(b, 2, 'wrong'), at(b, 21, 'right'), { ...at(c, 5, 'wrong'), key: `${X}/0005`, same: `${S}/0001` }, at(c, 31, 'wrong')];
  const r = wrongTypes(catalog, events), log = wrongLog(catalog, events, r);
  assert.deepEqual(log.rows.map((x) => [x.date, x.book, x.items.map((i) => `${i.problem.number}${i.nth > 1 ? ` ${i.nth}번째` : ''}${i.later ? ' 맞힘' : ''}`).join()]), [[c, X, '5 3번째,31'], [b, S, '1 2번째,2'], [a, S, '1,11,21 맞힘']]);
  const redo = redoList(catalog, events).length; adds(r, redo);
  assert.deepEqual([log.total, log.repeated, log.later, log.total - log.repeated - log.later], [7, 2, 1, redo]);
  // 틀렸다가 맞히고 또 틀리면 2번째 틀림이고, 나중에 맞힌 것은 아니다. 다 맞은 날도 한 줄
  const back = [at(a, 1, 'wrong'), at(b, 1, 'right'), at(c, 1, 'wrong')], again = wrongLog(catalog, back, wrongTypes(catalog, back));
  assert.deepEqual([again.rows.map((x) => x.items.length), again.total, again.repeated, again.later], [[1, 0, 1], 2, 1, 0]);
});

test('지난 기록의 표시: 또 틀림은 그 학년 기록에서, 나중에 맞힘은 다음 학년까지. 여러 과목이 든 기록도 한데 모은다', () => {
  const a = '2027-01-01', b = '2027-01-05', now = [at(a, 1, 'wrong'), at(a, 11, 'wrong'), at(b, 1, 'wrong')], all = [...now, at('2028-04-01', 11, 'right'), at('2028-04-01', 1, 'wrong')];
  const show = (m: ReturnType<typeof wrongMarks>) => [...m].map(([id, items]) => [id, [...items].map(([key, i]) => `${Number(key.slice(-4))} ${i.nth}${i.later ? ' 맞힘' : ''}`).sort().join()]).sort(), id = (e: Event) => e.sessionId;
  assert.deepEqual(show(wrongMarks([catalog], now, all)), [[id(now[0]), '1 1,11 1 맞힘'], [id(now[2]), '1 2']]);
  const only = (keep: (n: number) => boolean) => ({ ...catalog, byKey: new Map([...catalog.byKey].filter(([, p]) => keep(p.number))) }); // 1번과 11번이 다른 과목인 것처럼
  assert.deepEqual(show(wrongMarks([only((n) => n < 10), only((n) => n >= 10)], now, all)), show(wrongMarks([catalog], now, all)));
});

const file = 'data/tracking/common-math-2.json';
test('진짜 색인: 공통수학2 13문제 = 평면좌표 1 · 직선의 방정식 7 · 원의 방정식 5, 유형 10개(4개 하나, 1개 아홉)', { skip: !existsSync(file) && '색인 없음' }, () => {
  const CM2 = 'synergy-common-math-2', cm2 = openSubject(JSON.parse(readFileSync(file, 'utf8')), CM2), numbers = [72, 117, 150, 209, 220, 225, 229, 300, 309, 344, 357, 387, 429];
  const events = numbers.map((n): Event => ({ date: '2027-01-02', key: `${CM2}/${String(n).padStart(4, '0')}`, number: n, result: 'wrong', sessionId: 'a' })), r = wrongTypes(cm2, events);
  assert.deepEqual(r.units.map((u) => [u.unit.split(' > ').pop(), u.count]), [['평면좌표', 1], ['직선의 방정식', 7], ['원의 방정식', 5]]);
  assert.deepEqual(r.types.map((t) => nos(t.left)), ['150,220,225,300', '72', '117', '209', '229', '309', '344', '357', '387', '429']);
  adds(r, 13);
});

test('오답 유형 수: 나중에 모두 맞힌 유형은 칸만 남고 세지 않는다', () => {
  const miss = [at('2027-01-01', 1, 'wrong'), at('2027-01-01', 21, 'wrong')], count = (events: Event[]) => { const { types } = wrongTypes(catalog, events); return [types.length, openTypes(types).length]; };
  assert.deepEqual(count(miss), [2, 2]);
  assert.deepEqual(count([...miss, at('2027-01-03', 1, 'right')]), [2, 1]);
  assert.deepEqual(count([...miss, at('2027-01-03', 1, 'right'), at('2027-01-03', 21, 'right')]), [2, 0]);
});
