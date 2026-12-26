import test from 'node:test';
import assert from 'node:assert/strict';
import { readMarks, shapeOf, type Point, type RawPage } from '../../lib/tracking/marks.ts';
import { emptyStore, saveRecord, type Store } from '../../lib/tracking/records.ts';

const at = (p: Point[], x: number, y: number) => p.map(([a, b]): Point => [a + x, b + y]);
const circle = Array.from({ length: 50 }, (_, i): Point => [55 * Math.cos(i / 7.6), 65 * Math.sin(i / 7.6)]);
const path = (...v: Point[]) => v.slice(1).flatMap((b, i) => Array.from({ length: 12 }, (_, k): Point => [v[i][0] + ((b[0] - v[i][0]) * k) / 11, v[i][1] + ((b[1] - v[i][1]) * k) / 11]));
const triangle = path([0, -55], [55, 45], [-55, 45], [0, -52]), slash = path([-50, 40], [50, -40]), tick = path([-8, -2], [0, 8], [16, -14]);
/** 왼쪽 단 101~103, 오른쪽 단 104~106 */
const page = (marks: [Point[], number][], words?: RawPage['words']): RawPage => ({
  page: 1, width: 612, height: 830, filled: 0,
  words: words ?? [101, 102, 103, 104, 105, 106].map((n, i) => [`0${n}`, i < 3 ? 46 : 319, 60 + (i % 3) * 230, i < 3 ? 82 : 355, 78 + (i % 3) * 230]),
  strokes: marks.map(([p, n]) => ({ width: 6.5, points: at(p, n < 104 ? 110 : 383, 115 + ((n - 101) % 3) * 230) })),
});
const read = (p: RawPage) => Object.fromEntries(readMarks([p]).readings.map((r) => [r.number, r.sure ? r.mark : `?${r.mark}`]));

test('모양: ○ △ ╱ ✓, 다른 방향의 선과 덜 닫힌 것은 확실하지 않음', () => {
  const see = (p: Point[]) => { const s = shapeOf(p, 830); return `${s.shape}${s.sure ? '' : '?'}`; };
  assert.deepEqual([circle, triangle, slash, tick].map(see), ['circle', 'triangle', 'slash', 'tick']);
  assert.deepEqual([...[circle, triangle, slash, tick]].map((p) => see([...p].reverse())), ['circle', 'triangle', 'slash', 'tick'], '거꾸로 그려도 같음');
  assert.equal(see(path([-50, -40], [50, 40])), 'other?');
  assert.equal(see(path([-50, 0], [50, 0])), 'other?');
  assert.equal(see(path([-60, 32], [-50, 45], [50, -40])), 'tick?', '끝이 꺾인 ╱ 는 넘김');
});

test('두 단 쪽에서 문항마다 하나씩, 표시 없는 문항은 없음으로', () => {
  assert.deepEqual(read(page([[circle, 101], [triangle, 102], [slash, 104], [circle, 105], [circle, 106]])), { 101: 'right', 102: 'retry', 103: 'none', 104: 'wrong', 105: 'right', 106: 'right' });
});

test('✓ 는 다시(retry)로 읽되 모양은 따로 남는다', () => {
  const [r] = readMarks([page([[tick, 101]])]).readings;
  assert.deepEqual([r.mark, r.shape, r.sure], ['retry', 'tick', true]);
});

test('여러 획: 세 획 △ 는 하나로, ○ 위에 ╱ 는 확인 필요', () => {
  const three = [path([0, -58], [57, 47]), path([60, 45], [-58, 46]), path([-55, 48], [2, -57])];
  const got = read(page([...three.map((p): [Point[], number] => [p, 101]), [circle, 102], [slash, 102]]));
  assert.equal(got[101], 'retry');
  assert.equal(got[102], '?unknown');
});

test('번호 글자: 끊긴 것은 잇고, 못 읽은 것은 자리를 짐작해 확인 필요', () => {
  const words: RawPage['words'] = [['01', 46, 60, 64, 78], ['01', 64, 60, 82, 78], ['0103', 46, 520, 82, 538], ['0104', 319, 60, 355, 78], ['2021', 130, 65, 150, 71]];
  const { readings } = readMarks([page([[circle, 101], [circle, 102], [circle, 103], [circle, 104]], words)]);
  assert.deepEqual(readings.map((r) => [r.number, r.mark, r.sure]), [[101, 'right', true], [102, 'right', false], [103, 'right', true], [104, 'right', true]]);
});

test('저장: ✓ 였던 번호는 세모와 함께 넣고 따로 표시, 없으면 칸도 없음', () => {
  const store: Store = { ...emptyStore(), students: [{ id: 'a', name: '가상', key: '가상', grades: { 2027: '고2' } }] };
  const input = { studentId: 'a', schoolYear: 2027, grade: '고2' as const, date: '2027-01-05', textbook: 'synergy-calculus', solved: [1, 2, 3], wrong: [], retry: [2, 3], method: 'pdf' as const };
  const known = new Set([1, 2, 3]);
  const a = saveRecord(store, { ...input, ticked: [3, 1] }, known), b = saveRecord(store, input, known);
  assert.ok(a.ok && b.ok);
  assert.deepEqual(a.session.ticked, [3]);
  assert.equal('ticked' in b.session, false);
});
