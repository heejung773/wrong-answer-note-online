// 문제 오류 팝업에 쓰는 함수(lib/problem-errors.ts) 시험.  node scripts/test_problem_errors.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseProblemErrors, removeProblemNumbers } from '../lib/problem-errors.ts';

const read = (name) => readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8');

test('data/problem_errors.json 의 모든 줄을 번호 차례로 읽는다', () => {
  const raw = read('problem_errors.json');
  const books = parseProblemErrors(raw);
  for (const [book, entries] of Object.entries(JSON.parse(raw))) {
    assert.deepEqual(
      books[book],
      Object.entries(entries).map(([number, reason]) => ({ number: Number(number), reason })),
    );
  }
});

for (const [title, file] of [['정답만 바로잡은', 'answer_corrections.json'], ['문제를 고친', 'problem_corrections.json']]) test(`${title} 문항은 문제 오류 목록에 없다(팝업 없음)`, () => {
  const books = parseProblemErrors(read('problem_errors.json'));
  for (const [book, entries] of Object.entries(JSON.parse(read(file)))) {
    for (const number of Object.keys(entries)) {
      assert.ok(!(books[book] ?? []).some((item) => item.number === Number(number)), `${book} ${number}`);
    }
  }
});

test('파일이 없거나 비었거나 깨졌으면 빈 목록', () => {
  for (const raw of [undefined, '', '{깨짐', 'null', '[]', '3']) assert.deepEqual(parseProblemErrors(raw), {});
  assert.deepEqual(parseProblemErrors('{"a": [1], "b": null, "c": {"1": 2, "가": "x", "2": " ", "3": "까닭"}}'), {
    c: [{ number: 3, reason: '까닭' }],
  });
});

test('번호 빼기', () => {
  const cases = [
    ['1409', [1409], ''],
    ['1, 1409 1410', [1409], '1, 1410'],
    ['1400-1710', [1409, 1695, 1707], '1400-1408, 1410-1694, 1696-1706, 1708-1710'],
    ['1408-1410', [1409], '1408, 1410'],
    ['1409~1411', [1409], '1410~1411'],
    ['1405-1409', [1409], '1405-1408'],
    ['1411-1407', [1409], '1411-1410, 1408-1407'],
    ['1409-1409, 3-5', [1409], '3-5'],
    ['가나, 1409, 7', [1409], '가나, 7'],
    ['330', [1409], '330'],
  ];
  for (const [raw, targets, expected] of cases) assert.equal(removeProblemNumbers(raw, targets), expected, raw);
});
