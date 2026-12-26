import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { BOOKS } from '../../lib/tracking/books.ts';
import type { IndexFile } from '../../lib/tracking/catalog.ts';
import { MACROS, mathProblems, readPrescription, splitMath } from '../../lib/tracking/prescription.ts';

const katex = createRequire(import.meta.url)('../../lib/tracking/katex/katex.min.js');
const DATA = path.join(import.meta.dirname, '..', '..', 'data', 'tracking');
const render = (tex: string) => katex.renderToString(tex, { throwOnError: true, strict: 'error', macros: { ...MACROS } });
const raw = { '왜 틀리나': ['가'], '먼저 다시 볼 것': ['나'], '풀이 첫 단추': ['다'], '스스로 확인': ['라'], '먼저 볼 유형': ['대-로그-01, 대-로그-02'], 근거: ['O1, O2'] };

test('처방은 쓸 칸만 옮기고(근거는 뺌), 먼저 볼 유형은 코드로 나누며 없음은 비운다', () => {
  assert.deepEqual(readPrescription(raw), { why: ['가'], review: ['나'], start: ['다'], check: ['라'], before: ['대-로그-01', '대-로그-02'] });
  assert.deepEqual(readPrescription({ ...raw, '먼저 볼 유형': ['없음'] })!.before, []);
  assert.equal(readPrescription({ ...raw, '스스로 확인': [] }), null);
  assert.equal(readPrescription({ ...raw, '왜 틀리나': '글 하나' }), null);
});

test('짝이 안 맞는 $ 와 그릴 수 없는 수식을 찾는다', () => {
  assert.deepEqual(splitMath('값 $x$는'), ['값 ', 'x', '는']);
  assert.equal(mathProblems(['$x^2$와 $\\frac{1}{2}$', '○는 $△^n=○$'], render).length, 0);
  assert.equal(mathProblems(['$x$와 $y', '$\\fra{1}{2}$', '$x_{1$'], render).length, 3);
});

test('색인에 든 처방 글이 모두 수식에 이상이 없다', { skip: existsSync(DATA) ? false : 'data/tracking 이 없음(npm run tracking:index)' }, () => {
  const all = BOOKS.flatMap((b) => Object.entries((JSON.parse(readFileSync(path.join(DATA, `${b.file}.json`), 'utf8')) as IndexFile).prescriptions ?? {}));
  const bad = all.flatMap(([code, rx]) => mathProblems([rx.why, rx.review, rx.start, rx.check].flat(), render).map((x) => `${code} ${x}`));
  assert.deepEqual(bad, []);
  assert.ok(all.length >= 824);
});
