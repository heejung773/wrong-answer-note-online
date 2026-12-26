import assert from 'node:assert/strict';
import test from 'node:test';
import { NOTE_LIMIT, noteGrade, putHandoff, splitForNotes, takeHandoff } from '../../lib/tracking/handoff.ts';

function box() {
  const kept = new Map<string, string>();
  return { kept, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
}

test('넘긴 것은 한 번만 읽히고, 고1은 1학년으로 바뀐다', () => {
  const b = box();
  putHandoff(b, { student: '가상 하나', grade: '고1', textbook: 'synergy-algebra', numbers: [3, 1, 2, 7] });
  assert.deepEqual(takeHandoff(b), { student: '가상 하나', grade: '1학년', textbook: 'synergy-algebra', numbers: '1-3, 7' });
  assert.equal(b.kept.size, 0);
  assert.equal(takeHandoff(b), null);
  assert.deepEqual((['고1', '고2', '고3'] as const).map(noteGrade), ['1학년', '2학년', '3학년']);
});

test('모양이 다른 것은 지우고 없는 것으로 본다', () => {
  const good = { student: '가상 하나', grade: '1학년', textbook: 'synergy-algebra', numbers: '1-3' };
  for (const bad of ['', 'null', '{', JSON.stringify({ ...good, textbook: 'x' }), JSON.stringify({ ...good, grade: '고1' }), JSON.stringify({ ...good, numbers: '<b>' }), JSON.stringify({ ...good, student: 3 })]) {
    const b = box();
    b.setItem('tracking-handoff', bad);
    assert.equal(takeHandoff(b), null, bad);
    assert.equal(b.kept.size, 0, bad);
  }
  assert.equal(takeHandoff({ getItem: () => { throw new Error('막힘'); }, setItem() {}, removeItem() {} }), null);
});

test('100문항이 넘으면 빠짐없이 나눈다', () => {
  const all = Array.from({ length: 205 }, (_, i) => 205 - i), parts = splitForNotes([...all, 1, 2]);
  assert.deepEqual(parts.map((p) => p.length), [NOTE_LIMIT, NOTE_LIMIT, 5]);
  assert.deepEqual(parts.flat(), [...all].reverse());
  assert.deepEqual(splitForNotes([]), []);
});
