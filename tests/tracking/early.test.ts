import assert from 'node:assert/strict';
import { test } from 'node:test';
import { early, kindsIn, kindsToWarm } from '../../lib/tracking/early.ts';

/** 부른 차례대로 쌓아 두고, 시험이 원하는 차례로 답한다 */
function slow() {
  const asked: { student?: string; yes: (v: string) => void; no: (e: Error) => void }[] = [];
  return { asked, read: (student?: string) => new Promise<string>((yes, no) => asked.push({ student, yes, no })) };
}

test('미리 부른 기록은 같은 학생일 때 한 번만 쓴다', async () => {
  const { asked, read } = slow(), first = early(read);
  first.start('가');
  const got = first.take('가');
  assert.equal(asked.length, 1); // 다시 부르지 않음
  asked[0].yes('가의 기록');
  assert.equal(await got, '가의 기록');
  const again = first.take('가');
  assert.equal(asked.length, 2); // 두 번째부터는 언제나 새로 읽는다
  asked[1].yes('가의 새 기록');
  assert.equal(await again, '가의 새 기록');
});

test('다른 학생이면 버리고 새로 읽는다: 늦게 온 답이 섞이지 않는다', async () => {
  const { asked, read } = slow(), first = early(read);
  first.start('가');
  const got = first.take('나');
  assert.deepEqual(asked.map((a) => a.student), ['가', '나']);
  asked[1].yes('나의 기록'); asked[0].yes('가의 기록');
  assert.equal(await got, '나의 기록');
  const back = first.take('가'); // 버린 것은 뒤에 가로 돌아와도 쓰지 않는다
  assert.equal(asked.length, 3);
  asked[2].yes('가의 새 기록');
  assert.equal(await back, '가의 새 기록');
});

test('처음 쓰는 브라우저(학생 모름)도 미리 부른 것을 쓴다', async () => {
  const { asked, read } = slow(), first = early(read);
  first.start(undefined);
  const got = first.take(undefined);
  asked[0].yes('학생 목록');
  assert.equal(await got, '학생 목록');
  assert.equal(asked.length, 1);
});

test('실패는 쓰는 쪽에 그대로 전하고, 다시 해 보면 새로 읽는다', async () => {
  const { asked, read } = slow(), first = early(read);
  first.start('가');
  asked[0].no(new Error('저장소에 닿지 않습니다.'));
  await new Promise((r) => setImmediate(r)); // 아직 아무도 쓰지 않은 실패가 떠들지 않는다
  await assert.rejects(first.take('가'), /저장소에 닿지 않습니다/);
  const got = first.take('가');
  asked[1].yes('가의 기록');
  assert.equal(await got, '가의 기록');
  first.start('가'); first.start('가'); // 다시 해 보기: 마지막에 부른 것만 쓴다
  const last = first.take('가');
  asked[2].yes('옛것'); asked[3].yes('새것');
  assert.equal(await last, '새것');
});

test('미리 부를 시험 자료: 적어 둔 것과 고른 시험, 이상한 값은 버린다', () => {
  assert.deepEqual(kindsIn(['synergy-algebra', 'mock/고3_2026-09_모평/확통', 'naesin/동화고2_2026_1학기중간']), ['naesin', 'mock']);
  assert.deepEqual(kindsIn(['synergy-algebra', 'gojaengi-common-math-2']), []);
  assert.deepEqual(kindsToWarm({ kinds: ['mock'], textbook: 'synergy-algebra' }), ['mock']);
  assert.deepEqual(kindsToWarm({ textbook: 'naesin' }), ['naesin']); // 이 칸이 생기기 전에 적어 둔 것
  assert.deepEqual(kindsToWarm({ kinds: 'mock', textbook: 3 }), []);
  assert.deepEqual(kindsToWarm({ kinds: ['x', null], textbook: 'synergy-algebra' }), []);
  assert.deepEqual(kindsToWarm({}), []);
});
