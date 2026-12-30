/** 유사문제 미리보기: 트윈 쪽지를 주고받는 길. 이름은 모두 지어낸 것이다. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openLine, PREVIEW_URL, printUrl, readNews, showMessage, TWIN_ORIGIN } from '../../lib/tracking/preview.ts';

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
