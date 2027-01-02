/** 골라 둔 유사문제: 학생을 바꿀 때 먼저 물을지 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { isHeld, type Choosing } from '../../lib/tracking/picks.ts';

const choosing = (hand: boolean, ...on: string[][]): Choosing => ({ hand, id: 'x', picks: Object.fromEntries(on.map((x, i) => [`유형${i}`, { touched: [], on: x }])) });

test('직접 손댄 것이 있고 고른 문제가 남아 있을 때만 묻는다', () => {
  assert.equal(isHeld({}), false);
  assert.equal(isHeld({ 대수: choosing(false, ['a', 'b', 'c']) }), false, '저절로 골라진 것뿐');
  assert.equal(isHeld({ 대수: choosing(true, ['a', 'b']) }), true);
  assert.equal(isHeld({ 대수: choosing(true, []) }), false, '모두 뺐으면 잃을 것이 없다');
  assert.equal(isHeld({ 대수: choosing(false, ['a']), 미적분: choosing(true, [], ['b']) }), true, '다른 과목에서 고른 것도');
});
