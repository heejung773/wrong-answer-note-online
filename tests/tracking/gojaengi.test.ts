/** 고쟁이 공통수학1: 시너지 공통수학1 과 한 과목으로 판정한다. 시너지 기록만 있는 학생은 전과 똑같아야 한다. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { BOOKS, isBook, MORE_BOOKS } from '../../lib/tracking/books.ts';
import { openCatalog, type IndexFile } from '../../lib/tracking/catalog.ts';
import { isExam, keyName, kindOf, recordName } from '../../lib/tracking/exams.ts';
import { putHandoff, takeHandoff } from '../../lib/tracking/handoff.ts';
import { judge } from '../../lib/tracking/judge.ts';
import { openSubject } from '../../lib/tracking/more-books.ts';
import { redoList } from '../../lib/tracking/recommend.ts';
import { eventsOf, type Session } from '../../lib/tracking/records.ts';
import { wrongTypes } from '../../lib/tracking/wrong-types.ts';

const DATA = path.join(import.meta.dirname, '..', '..', 'data', 'tracking'), META = `${process.env.META_UNIFIED ?? 'D:/메타통일/통합본'}/공통수학1/고쟁이`;
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const skip = existsSync(path.join(DATA, 'common-math-1.json')) ? false : 'data/tracking 이 없음(npm run tracking:index)', [book] = MORE_BOOKS, GO = book.textbook, CM1 = BOOKS[0].textbook;
const index: IndexFile = skip ? null : read(path.join(DATA, 'common-math-1.json')), old = skip ? null! : openCatalog(index, CM1), now = skip ? null! : openSubject(index, CM1), go = now?.more?.[0];

let made = 0;
const session = (textbook: string, date: string, solved: number[], wrong: number[] = []): Session =>
  ({ id: `s${++made}`, studentId: 'a', date, schoolYear: 2026, grade: '고1', textbook, solved, wrong, skipped: [], method: 'typed', createdAt: `${date}T00:00:${String(made).padStart(2, '0')}Z` });
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test('이름과 자료: 고쟁이는 시험이 아니라 번호 교재', () => {
  assert.equal(kindOf(`${GO}/0053`), 'gojaengi'); assert.equal(isExam(kindOf(GO)), false); assert.equal(isExam(kindOf('naesin/x')), true);
  assert.equal(keyName(`${GO}/0053`), '고쟁이 공통수학1 53번');
  assert.deepEqual([GO, 'synergy-common-math-1', 'naesin/동화고2_2026_1학기중간'].map(recordName), ['고쟁이 공통수학1', '시너지 공통수학1', '동화고2 2026 1중간'], '기록은 교재까지');
  const kept = new Map<string, string>(), box = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  putHandoff(box, { student: '가상 하나', studentId: '00000000-1111-4222-8333-444444444444', grade: '고1', textbook: GO, numbers: [53, 54, 1] });
  assert.deepEqual(takeHandoff(box), { student: '가상 하나', studentId: '00000000-1111-4222-8333-444444444444', grade: '1학년', textbook: GO, numbers: '1, 53, 54' });
  assert.deepEqual([isBook('gojaengi-common-math-2'), isBook('gojaengi-algebra')], [true, false]);
  assert.equal(keyName('gojaengi-common-math-2/0053'), '고쟁이 공통수학2 53번');
});

test('색인: 594문항이 메타와 같고, 유형 정보 없는 번호는 303개(STEP 1 등 301 + 519·520)', { skip: skip || (existsSync(META) ? false : '메타가 없음') }, () => {
  const metas = readdirSync(META).filter((f) => f.endsWith('.json') && !f.startsWith('_')).map((f) => read(path.join(META, f)) as { 번호: number; 유형코드: string; 난이도: string });
  assert.deepEqual([metas.length, go!.problems.length, go!.known.size, go!.untyped.length], [594, 594, 895, 303]);
  const by = new Map(go!.problems.map((p) => [p.number, p]));
  for (const m of metas) assert.deepEqual([by.get(m.번호)!.typeCode, by.get(m.번호)!.difficulty], [m.유형코드 ?? '', m.난이도], String(m.번호));
  assert.deepEqual([519, 520].map((n) => go!.untyped.includes(n)), [true, true]);
});

test('고쟁이 공통수학2: 색인에 없으면 화면에 없고, 들어오면 메타와 같다(STEP 1 은 번호만)', { skip }, () => {
  const index2: IndexFile = read(path.join(DATA, 'common-math-2.json')), CM2 = BOOKS[1].textbook, before = openCatalog(index2, CM2), opened = openSubject(index2, CM2), two = opened.more?.[0], meta = META.replace('공통수학1', '공통수학2');
  assert.deepEqual([opened.problems, [...opened.byType]], [before.problems, [...before.byType]]); // 시너지 추천은 그대로
  if (!index2.sources.some((s) => s.textbook === 'gojaengi-common-math-2')) { assert.equal(two, undefined); return; }
  assert.deepEqual([two!.name, two!.known.size, two!.problems.length, two!.untyped.length], ['고쟁이 공통수학2', 724, 502, 223]); // 메타 502 가운데 670번은 유형이 없음 + STEP 1 222
  assert.ok(two!.untyped.includes(1) && two!.untyped.includes(670) && !two!.untyped.includes(19));
  if (existsSync(meta)) for (const p of two!.problems) { const m = read(path.join(meta, `고쟁이공통수학2-${p.problemKey}.json`)); assert.deepEqual([p.typeCode, p.difficulty, p.unit], [m.유형코드 ?? '', m.난이도, m.단원], p.key); }
});

test('시너지 기록만 있으면 판정·다시 풀 문제가 전과 똑같다', { skip }, () => {
  assert.deepEqual([now.problems, [...now.byType]], [old.problems, [...old.byType]]);
  for (let seed = 1; seed <= 20; seed++) {
    const sessions = range(1, 5).map((d) => { const from = 1 + ((seed * 197 + d * 311) % 1700), solved = range(from, from + 60); return session(CM1, `2026-0${d + 2}-1${seed % 10}`, solved, solved.filter((n) => (n * 7 + seed) % 5 === 0 || ((n * 7 + seed) % 5 === 1 && n % 3 === 0))); });
    const events = eventsOf(sessions), a = judge(old, events), b = judge(now, events);
    assert.deepEqual(b, a); assert.deepEqual(redoList(now, events), redoList(old, events));
  }
});

test('고쟁이에서 틀린 것이 같은 유형으로 합쳐지고, 유형 없는 번호는 다시 풀 문제에만 나온다', { skip }, () => {
  const code = [...go!.byType].find(([c, ps]) => ps.length >= 4 && (old.byType.get(c)?.length ?? 0) >= 6)![0], ps = go!.byType.get(code)!.slice(0, 3).map((p) => p.number), sy = old.byType.get(code)!.slice(0, 2).map((p) => p.number);
  const events = eventsOf([session(CM1, '2026-05-01', sy, sy), session(GO, '2026-05-08', [1, 2, ...ps, 519], [1, ...ps, 519])]), result = judge(now, events), t = result.types.find((x) => x.code === code)!;
  assert.deepEqual([t.attempts, t.wrong, t.state], [5, 5, 'weak']);
  assert.deepEqual([result.attempts, result.wrong, result.untyped], [5, 5, 0]); // 1·2·519번은 계산에 들어가지 않는다
  assert.deepEqual(redoList(now, events).filter((r) => r.problem.textbook === GO).map((r) => r.problem.number), [1, ...ps, 519].sort((a, b) => a - b));
  assert.deepEqual(redoList(now, eventsOf([session(GO, '2026-05-08', [1], [1]), session(GO, '2026-05-15', [1])])), []);
});

test('단원만 있는 번호(STEP 1)는 제 단원으로 세고, 판정·유형·추천에는 들어가지 않는다', { skip }, () => {
  const shorts = (r: ReturnType<typeof wrongTypes>) => r.units.map((u) => [u.unit.split(' > ').pop(), u.count]), without: IndexFile = { ...index, unitOnly: undefined }, plain = openSubject(without, CM1);
  const wrong = eventsOf([session(GO, '2026-05-08', [264], [264])]), r = wrongTypes(now, wrong);
  assert.deepEqual([shorts(r), r.types, r.untyped.left.map((p) => p.number)], [[['복소수', 1]], [], [264]]);
  assert.deepEqual(shorts(wrongTypes(plain, wrong)), [['', 1]]); // 옛 색인이면 전과 같다
  assert.deepEqual([index.unitOnly![GO].length, [...now.loose!.values()].filter((p) => !p.unit)], [301, []]); // 책의 895번까지 모두 단원을 안다
  // 유형 있는 문항과 섞어도 판정·다시 풀 문제는 단원이 없을 때와 같다
  const ps = go!.problems.filter((p) => p.typeCode).slice(0, 40).map((p) => p.number), events = eventsOf([session(GO, '2026-05-08', [...range(1, 60), ...ps].filter((n, i, a) => a.indexOf(n) === i).sort((a, b) => a - b), [1, 2, 3, ps[0], ps[5]].filter((n, i, a) => a.indexOf(n) === i).sort((a, b) => a - b))]);
  assert.deepEqual(judge(now, events), judge(plain, events));
  assert.deepEqual(redoList(now, events).map((x) => x.problem.key), redoList(plain, events).map((x) => x.problem.key));
  assert.deepEqual([now.problems, [...now.byKey], [...now.byType], now.units, now.more!.map((m) => m.untyped)], [plain.problems, [...plain.byKey], [...plain.byType], plain.units, plain.more!.map((m) => m.untyped)]);
});

test('고쟁이 공통수학2 STEP 1 222문항도 제 단원으로 센다', { skip }, () => {
  const index2: IndexFile = read(path.join(DATA, 'common-math-2.json')), two = MORE_BOOKS[1].textbook, opened = openSubject(index2, BOOKS[1].textbook);
  assert.deepEqual([index2.unitOnly![two].length, [...opened.loose!.values()].filter((p) => !p.unit)], [222, []]);
  const r = wrongTypes(opened, eventsOf([session(two, '2026-10-08', [1, 2, 477], [1, 477])]));
  assert.deepEqual([r.units.map((u) => [u.unit.split(' > ').pop(), u.count]), r.types, r.untyped.left.length], [[['평면좌표', 1], ['함수', 1]], [], 2]);
});

test('색인에 고쟁이가 아직 없으면 시너지만 연다(사이트를 먼저 올려도 됨)', { skip }, () => {
  const s = index.sources.map((x) => x.textbook), before: IndexFile = { ...index, problems: index.problems.filter((p) => s[p[0]] === CM1) }, only = openSubject(before, CM1);
  assert.equal(only.more, undefined); assert.deepEqual(only.units, old.units); assert.equal(only.byKey.size, old.problems.length);
});
