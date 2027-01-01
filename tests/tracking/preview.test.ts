/** 유사문제 미리보기: 트윈 쪽지를 주고받는 길. 이름은 모두 지어낸 것이다. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fitRows, openLine, PREVIEW_URL, printUrl, readNews, showMessage, TWIN_ORIGIN, VIEW_MAX } from '../../lib/tracking/preview.ts';

const TWIN = 'https://twin.kangmath.com', wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const items = [{ no: 1, twin: 'B:syn-alg:1', parent: 'B:syn-alg:1', subject: '대수' }, { no: 2, twin: 'B:syn-alg:3:V:x', parent: 'B:syn-alg:3', subject: '대수' }];
function line(ms = 40) {
  const sent: { message: unknown; to: string }[] = [], news: unknown[] = [], late: number[] = [];
  const frame = { postMessage: (message: unknown, to: string) => { sent.push({ message, to }); } };
  const mine = openLine(() => frame, { news: (n) => news.push(n), late: () => late.push(1) }, { twin: TWIN, wait: ms });
  return { frame, sent, news, late, mine, from: (data: unknown, origin = TWIN, source: unknown = frame) => mine.receive({ origin, source, data }) };
}

test('주소: 트윈 것이고 문제지 이름표만 들어간다', () => {
  assert.equal(TWIN_ORIGIN, TWIN); assert.equal(PREVIEW_URL, `${TWIN}/preview.html`);
  assert.equal(printUrl('abcdefghijkm'), `${TWIN}/find.html?sheet=abcdefghijkm&print=1`);
});

test('다른 곳에서 온 쪽지와 약속에 없는 쪽지는 무시한다', () => {
  const ready = { type: 'twin-preview-ready', v: 1 }, { sent, news, mine, from } = line();
  mine.show(items, null);
  for (const origin of ['https://twin.kangmath.com.evil.test', 'http://twin.kangmath.com', 'https://fix.kangmath.com', 'null', '']) from(ready, origin);
  from(ready, TWIN, {}); from(ready, TWIN, null); // 같은 주소라도 다른 창
  for (const bad of [null, 'twin-preview-ready', { type: 'twin-preview-ready', v: 2 }, { type: 'twin-preview-pick', no: '1' }, { type: 'twin-preview-size', height: -1 }, { type: 'twin-preview-size', height: Infinity }, { type: 'twin-preview-missing', nos: '1' }, { type: '모름' }]) from(bad);
  assert.deepEqual([sent, news], [[], []]);
  assert.equal(readNews({ origin: TWIN, source: null, data: ready }, null, TWIN), null, 'iframe 이 아직 없을 때');
  from({ type: 'twin-preview-missing', nos: [2, 'x', 0] }); from({ type: 'twin-preview-pick', no: 2 }); from({ type: 'twin-preview-size', height: 300.2 });
  assert.deepEqual(news, [{ kind: 'missing', nos: [2] }, { kind: 'pick', no: 2 }, { kind: 'size', height: 301 }]);
  mine.close();
});

test('보내는 것: 준비된 뒤에 마지막 것만, 트윈 주소로만, 이름과 학년은 빼고', () => {
  const { sent, mine, from } = line(), full = items.map((i) => ({ ...i, student: '가상 하나', grade: '고2', label: '시너지 대수 1번', title: '대수 유사문제 1회' }));
  mine.show(full, 1); mine.show(full.slice(0, 1), null);
  assert.equal(sent.length, 0);
  from({ type: 'twin-preview-ready', v: 1 });
  mine.show(full, 2);
  assert.deepEqual(sent, [{ message: { type: 'twin-preview-show', v: 1, items: items.slice(0, 1), focus: null }, to: TWIN }, { message: { type: 'twin-preview-show', v: 1, items, focus: 2 }, to: TWIN }]);
  assert.ok(!/가상|고2|유사문제/.test(JSON.stringify(sent)));
  from({ type: 'twin-preview-ready', v: 1 }); // 트윈 쪽이 새로 열리면 다시 보낸다
  assert.deepEqual(sent.at(-1)!.message, showMessage(items, 2));
  mine.close();
});

test('준비됐다는 말이 없으면 알리고, 늦게라도 오면 보여 준다. 닫으면 조용하다', async () => {
  const a = line(20), b = line(20), c = line(20);
  a.mine.show(items, null); b.from({ type: 'twin-preview-ready', v: 1 }); c.mine.close();
  await wait(60);
  assert.deepEqual([a.late.length, b.late.length, c.late.length], [1, 0, 0]);
  assert.equal(a.sent.length, 0);
  a.from({ type: 'twin-preview-ready', v: 1 });
  assert.equal(a.sent.length, 1);
  a.mine.close(); b.mine.close();
});

test('다른 목록으로 바꾸면 한 번 비워 맨 위로 돌린 뒤 보낸다. 그동안 온 높이는 쓰지 않고, 답이 없어도 보낸다', async () => {
  const { sent, news, mine, from } = line(), shown = () => sent.map((s) => (s.message as { items: unknown[] }).items.length), size = (height: number) => from({ type: 'twin-preview-size', height });
  from({ type: 'twin-preview-ready', v: 1 });
  mine.show(items, null, true); // 그린 것이 없으면 비울 것도 없다
  assert.deepEqual(shown(), [2]);
  size(900); mine.show(items.slice(1), null, true); mine.show(items.slice(0, 1), 1);
  assert.deepEqual(shown(), [2, 0]);
  size(700); from({ type: 'twin-preview-missing', nos: [] }); // 앞 목록 때문에 늦게 온 것
  assert.deepEqual(shown(), [2, 0]);
  size(20);
  assert.deepEqual(shown(), [2, 0, 1], '누른 문제가 없었으면 바로'); assert.deepEqual(sent.at(-1)!.message, showMessage(items.slice(0, 1), 1));
  size(400);
  assert.deepEqual(news.filter((n) => (n as { kind: string }).kind === 'size'), [{ kind: 'size', height: 900 }, { kind: 'size', height: 400 }]);
  mine.show(items, null, true); size(20); // 방금 1번을 눌러 트윈이 굴러가는 중
  assert.deepEqual(shown(), [2, 0, 1, 0]); await wait(800);
  assert.deepEqual(shown(), [2, 0, 1, 0, 2]);
  mine.show(items, null, true); await wait(900); // 답이 없어도
  assert.deepEqual(shown().splice(5), [0, 2]); sent.splice(5);
  mine.show(items, null, true); mine.close(); await wait(900);
  assert.deepEqual(shown(), [2, 0, 1, 0, 2, 0]);
});

test('한 번에 펴는 줄은 트윈이 받는 수까지. 유형마다 처음 줄과 고른 줄이 먼저, 더 편 줄이 나머지', () => {
  const list = (name: string, n: number) => Array.from({ length: n }, (_, i) => `${name}${i}`), sum = (r: string[][]) => r.flat().length;
  assert.deepEqual(fitRows([{ list: list('a', 3), extra: ['x'] }, { list: list('b', 7), extra: [] }], 5), [[...list('a', 3), 'x'], list('b', 7)]);
  const full = fitRows([{ list: list('a', 200), extra: [] }, { list: list('b', 200), extra: list('y', 50) }], 5);
  assert.equal(sum(full), VIEW_MAX); assert.deepEqual([full[0].length, full[1]], [95, [...list('b', 5), ...list('y', 50)]]);
  assert.equal(sum(fitRows(Array.from({ length: 12 }, (_, i) => ({ list: list(`t${i}-`, 15), extra: list(`e${i}-`, 30) })), 5)), VIEW_MAX);
});
