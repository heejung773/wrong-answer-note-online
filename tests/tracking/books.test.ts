import test from 'node:test';
import assert from 'node:assert/strict';
import { bookFor, BOOKS, MORE_BOOKS, subjectIn } from '../../lib/tracking/books.ts';

test('자료를 바꿔도 보던 과목이 그 자료에 있으면 그대로, 없을 때만 마지막에 넣은 과목', () => {
  const at = (textbook: string, day: number) => ({ textbook, createdAt: `2027-01-0${day}T00:00:00Z` });
  const sessions = [at('synergy-algebra', 1), at('synergy-common-math-2', 5), at('gojaengi-common-math-1', 2), at('gojaengi-common-math-2', 4), at('naesin/동화고1_2026_2학기기말', 6)];
  assert.equal(bookFor(MORE_BOOKS, '공통수학1', sessions), 'gojaengi-common-math-1');
  assert.equal(bookFor(BOOKS, '공통수학1', sessions), 'synergy-common-math-1');
  assert.equal(bookFor(BOOKS, '대수', []), 'synergy-algebra');
  // 고쟁이에는 대수가 없고, 보던 과목을 모를 때도 마지막에 넣은 것으로. 넣은 것이 없으면 첫 교재
  assert.equal(bookFor(MORE_BOOKS, '대수', sessions), 'gojaengi-common-math-2');
  assert.equal(bookFor(BOOKS, undefined, sessions), 'synergy-common-math-2');
  assert.equal(bookFor(MORE_BOOKS, '대수', []), 'gojaengi-common-math-1');
  assert.deepEqual([subjectIn('gojaengi-common-math-2'), subjectIn('naesin'), subjectIn(undefined)], ['공통수학2', undefined, undefined]);
});
