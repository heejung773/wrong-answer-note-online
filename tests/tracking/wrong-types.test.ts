/** 오답 유형: 기준 없이 틀린 유형을 그대로 모으는지. 자료는 모두 지어낸 것이다. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Catalog, Problem } from '../../lib/tracking/catalog.ts';
import { redoList } from '../../lib/tracking/recommend.ts';
import type { Event } from '../../lib/tracking/records.ts';
import { wrongTypes } from '../../lib/tracking/wrong-types.ts';

const S = 'synergy-algebra', X = 'mock/고3_2026-09_모평';
const problem = (textbook: string, number: number, typeCode: string): Problem => ({ key: `${textbook}/${String(number).padStart(4, '0')}`, textbook, problemKey: String(number).padStart(4, '0'), number, label: `${number}번`, source: '', unit: typeCode ? `대수 > ${typeCode[0]}` : '대수 > 가', typeCode, typeName: typeCode && `이름 ${typeCode}`, difficulty: '중', selected: true, topic: '', answer: '' });
const list = [...[1, 2, 3, 4].map((n) => problem(S, n, '가1')), ...[11, 12, 13].map((n) => problem(S, n, '나1')), ...[21, 22].map((n) => problem(S, n, '나2')), problem(S, 31, ''), problem(X, 5, '가1')];
const extra = problem('gojaengi', 9, '');
const catalog = { subject: '대수', units: ['대수 > 가', '대수 > 나', '대수 > 다'], types: new Map(), byKey: new Map(list.map((p) => [p.key, p])), loose: new Map([[extra.key, extra]]), problems: list, byType: new Map() } as unknown as Catalog;
const at = (date: string, n: number, result: 'right' | 'wrong', more: Partial<Event> = {}): Event => ({ date, key: `${S}/${String(n).padStart(4, '0')}`, number: n, result, sessionId: date, ...more });
const brief = (events: Event[], all?: Event[]) => wrongTypes(catalog, events, all).types.map((t) => [t.code, t.wrong, t.solved, t.again, t.items.map((i) => i.problem.number + (i.again ? '○' : '')).join()]);

test('하나만 틀려도 나오고, 안 틀린 유형은 안 나온다. 많이 틀린 것 → 틀린 비율이 높은 것 차례', () => {
  const day = '2027-01-01';
  assert.deepEqual(brief([at(day, 1, 'wrong'), at(day, 2, 'right'), at(day, 3, 'right'), at(day, 21, 'right')]), [['가1', 1, 3, 0, '1']]);
  assert.deepEqual(brief([at(day, 1, 'wrong'), at(day, 2, 'right'), at(day, 3, 'right'), at(day, 11, 'wrong'), at(day, 12, 'wrong'), at(day, 21, 'wrong'), at(day, 22, 'right')]), [['나1', 2, 2, 0, '11,12'], ['나2', 1, 2, 0, '21'], ['가1', 1, 3, 0, '1']]);
  assert.deepEqual(brief([]), []);
});

test('같은 문제를 여러 번 틀려도 1개. 다시 맞히면 틀린 수는 그대로이고 다시 맞힘으로, 그 뒤 또 틀리면 다시 틀림으로', () => {
  const twice = [at('2027-01-01', 1, 'wrong'), at('2027-01-02', 1, 'wrong')];
  assert.deepEqual(brief(twice), [['가1', 1, 1, 0, '1']]);
  const right = [...twice, at('2027-01-03', 1, 'right')];
  assert.deepEqual(brief(right), [['가1', 1, 1, 1, '1○']]); assert.deepEqual(redoList(catalog, right), []);
  assert.deepEqual(brief([...right, at('2027-01-04', 1, 'wrong')]), [['가1', 1, 1, 0, '1']]);
  // 다음 학년에 다시 맞힌 것도. 지금 학년에 안 틀린 것은 들어오지 않는다
  assert.deepEqual(brief(twice, right), [['가1', 1, 1, 1, '1○']]); assert.deepEqual(brief([at('2027-02-01', 1, 'right')], [...twice, at('2027-02-01', 1, 'right')]), []);
});

test("'자세히'에는 틀린 기록과 그 뒤 다시 맞힌 기록만. 틀린 적 없이 맞힌 것은 없다", () => {
  const events = [at('2027-01-01', 1, 'right'), at('2027-01-01', 2, 'wrong'), at('2027-01-01', 3, 'right'), at('2027-01-02', 1, 'wrong'), at('2027-01-03', 2, 'right'), at('2027-01-03', 3, 'right')], [t] = wrongTypes(catalog, events).types;
  assert.deepEqual(t.events.map((e) => [e.date.slice(-1), e.number, e.result]), [['1', 2, 'wrong'], ['2', 1, 'wrong'], ['3', 2, 'right']]);
  assert.deepEqual([t.wrong, t.solved, t.again], [2, 3, 1]);
});

test('자료가 달라도 똑같은 문제는 하나로 세고, 마지막에 틀린 쪽 이름으로 보인다', () => {
  const key = `${S}/0001`, mock: Event = { date: '2027-01-02', key: `${X}/0005`, number: 5, result: 'wrong', sessionId: 'x', same: key };
  const t = wrongTypes(catalog, [at('2027-01-01', 1, 'wrong'), mock]).types;
  assert.deepEqual([t.length, t[0].wrong, t[0].solved, t[0].items[0].problem.key, t[0].events.map((e) => e.repeat)], [1, 1, 1, `${X}/0005`, [false, true]]);
  assert.equal(wrongTypes(catalog, [mock, at('2027-01-03', 1, 'right')]).types[0].again, 1);
});

test('유형 정보가 없는 틀린 문제는 수만 알리고, 단원 합은 전체와 같다. 남은 것은 다시 풀 문제와 같다', () => {
  const d = '2027-01-01', events = [1, 2, 11, 21, 31].map((n) => at(d, n, n === 2 ? 'right' : 'wrong')); events.push({ date: d, key: extra.key, number: 9, result: 'wrong', sessionId: d }, { ...at('2027-01-05', 11, 'right') });
  const r = wrongTypes(catalog, events), sum = (get: (u: (typeof r.units)[number]) => number) => r.units.reduce((n, u) => n + get(u), 0);
  assert.deepEqual([r.solved, r.wrong, r.untyped, r.days, r.types.length], [5, 4, 2, 2, 3]);
  assert.deepEqual([sum((u) => u.solved), sum((u) => u.wrong), sum((u) => u.types)], [r.solved, r.wrong, r.types.length]);
  assert.equal(r.types.reduce((n, t) => n + t.wrong - t.again, r.untyped), redoList(catalog, events).length);
});
