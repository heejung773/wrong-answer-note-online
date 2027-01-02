/** 교과서변형: '쪽-번호' 읽고 쓰기, 저장 이름, 단원 안에서만 잡는 범위, 유사문제 문제지와 하나로 세기, 진짜 색인 11권 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { BOOKS } from '../../lib/tracking/books.ts';
import { openCatalog, type IndexFile } from '../../lib/tracking/catalog.ts';
import { examName, isExam, keyName, keyOf, kindOf, linkSame, openExams, parseExam, problemName, recordName, shortName, wholeKnown, withExams, type ExamsFile } from '../../lib/tracking/exams.ts';
import { knowsAll } from '../../lib/tracking/months.ts';
import { formatNumbers, inputNumbers, listNumbers, parseNumbers, readNumbers, sayNumbers, showNumbers } from '../../lib/tracking/numbers.ts';
import { redoList } from '../../lib/tracking/recommend.ts';
import { autoRange, checkEntry, eventsOf, sameDayOverlap, saveRecord, type Session, type Store } from '../../lib/tracking/records.ts';
import { keysOf, openPool, sheetBook, usable, withSheets, type PracticeFile, type Sheet } from '../../lib/tracking/sheets.ts';
import { parseTextbook, textbookChoices, textbookFor, textbookId } from '../../lib/tracking/textbooks.ts';
import { partOf } from '../../lib/tracking/use.ts';
import { wrongLog, wrongTypes } from '../../lib/tracking/wrong-types.ts';

const TB = 'tb/비상_공통수학1_변형1', known = new Set([2008, 2011, 5408, 5410, 5412, 5501, 5502, 13404]);

test("쪽-번호 읽기: 54-8, 54-10~12, 54쪽 8번. '12-15'는 범위가 아니라 12쪽 15번", () => {
  const read = (t: string) => { const { numbers, bad } = readNumbers(TB, t, known); return [numbers, bad]; };
  assert.deepEqual(read('54-8'), [[5408], []]);
  assert.deepEqual(read('54쪽 8번, 134쪽12번'), [[5408, 13412], []]);
  assert.deepEqual(read('54-10~12'), [[5410, 5412], []], '범위는 책에 있는 번호만');
  assert.deepEqual(read('54쪽 10번~12번'), [[5410, 5412], []]);
  assert.deepEqual(read('54-12~55-1'), [[5412, 5501], []]);
  assert.deepEqual(read('20-8 20-11、134-4'), [[2008, 2011, 13404], []]);
  assert.deepEqual(read('54-8, 10'), [[5408, 5410], []], '쪽을 안 적으면 앞과 같은 쪽');
  assert.deepEqual(read('54쪽'), [[5408, 5410, 5412], []]);
  assert.deepEqual(read('54 – 8'), [[5408], []], '긴 줄표와 띄어쓰기');
  assert.deepEqual(read('12-15'), [[1215], []]);
  assert.deepEqual(read('54-20~22'), [[5420, 5422], []], '책에 없는 범위는 양끝을 돌려주어 없다고 알린다');
  assert.deepEqual(read('8, 99쪽, 2008, 가'), [[], ['8', '99쪽', '2008', '가']]);
  assert.deepEqual(readNumbers(TB, '20-8, 20쪽 8번', known).repeated, [2008]);
});

test('다른 자료는 지금 그대로: 12-15 는 범위', () => {
  for (const t of ['synergy-algebra', 'gojaengi-common-math-1', 'naesin/가고1_2026_1학기중간', 'mock/고1_2026-06_학평', 'sheet/abcdefghijkm']) {
    for (const raw of ['3, 7, 12-15', '12~15 20번', '54-8', '가 1', '3 3']) assert.deepEqual(readNumbers(t, raw), parseNumbers(raw));
    assert.equal(inputNumbers(t, [3, 7, 12, 13, 14]), formatNumbers([3, 7, 12, 13, 14]));
    assert.deepEqual([listNumbers(t, [3]), showNumbers(t, [3, 7]), sayNumbers(t, [3, 7])], ['3', '3, 7번', '3, 7번']);
  }
});

test('쪽-번호 쓰기: 하나면 20쪽 8번, 여럿이면 20-8, 20-11. 쓴 것을 다시 읽으면 같은 번호', () => {
  assert.deepEqual([listNumbers(TB, [2008]), listNumbers(TB, [2011, 2008]), showNumbers(TB, [2008, 2011]), sayNumbers(TB, [2008]), sayNumbers(TB, [2008, 2011])], ['20쪽 8번', '20-8, 20-11', '20-8, 20-11', '20쪽 8번', '20-8, 20-11번']);
  assert.equal(inputNumbers(TB, [2008]), '20-8'); assert.equal(inputNumbers(TB, [5410, 5411, 5412, 5501]), '54-10~12, 55-1');
  for (const list of [[2008], [5410, 5411, 5412, 5501, 13404], [2099, 2100, 2101]]) assert.deepEqual(readNumbers(TB, inputNumbers(TB, list), new Set(list)).numbers, list);
});

test('저장 이름: 이름만으로 화면 이름과 문항 키가 나온다', () => {
  assert.deepEqual([kindOf(TB), isExam(kindOf(TB)), wholeKnown(TB), partOf(`${TB}/2008`)], ['tb', true, false, 'tb']);
  assert.deepEqual([recordName(TB), shortName('tb/미래엔_미적분Ⅰ_원본'), keyOf(TB, 2008), keyOf(TB, 13404)], ['비상 공통수학1 변형 1', '미래엔 미적분Ⅰ 원본', `${TB}/2008`, `${TB}/13404`]);
  assert.deepEqual([problemName({ textbook: TB, number: 2008 }), keyName(`${TB}/13404`)], ['비상 공통수학1 변형 1 20쪽 8번', '비상 공통수학1 변형 1 134쪽 4번']);
  assert.equal(knowsAll({ id: '00000000-0000-4000-8000-000000000001', textbook: TB, method: 'typed' }), false, '푼 문항 수를 안다고 하지 않는다');
  assert.equal(parseTextbook('tb/비상_공통수학1_변형3'), null); assert.equal(examName('tb/비상'), null); assert.equal(parseExam(`${TB}/확통`), null);
});

test('고르기: 과목마다 있는 출판사, 처음엔 보던 과목·변형 1', () => {
  const all = ['비상_대수', '동아_공통수학1', '미래엔_대수', '비상_공통수학1'].flatMap((b) => ['변형1', '변형2', '원본'].map((s) => `tb/${b}_${s}`)), subjects = BOOKS.map((b) => b.subject);
  const { subjects: list, pubsOf } = textbookChoices(all, subjects);
  assert.deepEqual([list, pubsOf('대수'), pubsOf('공통수학1')], [['공통수학1', '대수'], ['비상', '미래엔'], ['비상', '동아']]);
  assert.equal(textbookFor(all, subjects, '대수', []), 'tb/비상_대수_변형1');
  assert.equal(textbookFor(all, subjects, '확률과 통계', []), 'tb/비상_공통수학1_변형1', '교과서가 없는 과목이면 첫 과목');
  assert.equal(textbookFor(all, subjects, undefined, [{ textbook: 'tb/미래엔_대수_변형2', createdAt: '1' }]), 'tb/미래엔_대수_변형1');
  assert.equal(textbookFor([], subjects, '대수', []), undefined);
});

// ── 지어낸 교과서 하나 ───────────────────────────────────────
const synergy: IndexFile = { version: 1, builtAt: '', subject: '공통수학1', units: ['공통수학1 > 가'], types: [['A', 'A 유형', 0], ['B', 'B 유형', 0]], sources: [{ textbook: 'synergy-common-math-1', name: '시너지', kind: '시너지', imageBase: '' }],
  problems: Array.from({ length: 6 }, (_, i) => [0, String(i + 1).padStart(4, '0'), i + 1, i % 2, 0, 1, 1, '', '', '']) };
const row = (no: number, t: number, d: number, same: string, id: string): ExamsFile['exams'][0]['problems'][0] => [no, 0, t, 0, d, '', '', same, id];
const parts: [string, number[]][] = [['가', [2008, 2011, 13404]], ['나', [5408, 5410, 5412]]];
const file: ExamsFile = { version: 1, builtAt: '', kind: 'tb', subjects: ['synergy-common-math-1'], units: ['공통수학1 > 가', '공통수학1 > 나'], types: [['A', 'A 유형', 0], ['새', '새 유형', 1]], exams: [
  { id: '비상_공통수학1_변형1', image: '', parts, problems: [2008, 2011, 5408, 5410, 5412, 13404].map((n) => row(n, n === 5408 ? 1 : 0, 2, '', `T:tb:${n}:V:a`)) },
  { id: '비상_공통수학1_원본', image: '', parts, problems: [2008, 2011, 5408, 5410, 5412, 13404].map((n) => row(n, 0, 1, n === 2011 ? 'synergy-common-math-1/0003' : '', `T:tb:${n}`)) },
] };
const set = openExams(file), book = set.exams.get(TB)!, base = openCatalog(synergy, 'synergy-common-math-1'), catalog = withExams(base, [set]);
let made = 0;
const session = (textbook: string, date: string, solved: number[], wrong: number[] = []): Session =>
  ({ id: `00000000-0000-4000-8000-${String(++made).padStart(12, '0')}`, studentId: 'a', date, schoolYear: 2027, grade: '고1', textbook, solved, wrong, skipped: [], method: 'typed', createdAt: `${date}T00:00:${String(made).padStart(2, '0')}Z` });

test('푼 범위는 한 단원 안에서 인쇄된 차례로만 이어 채운다', () => {
  const range = (wrong: number[]) => autoRange(wrong, book.known, book.parts);
  assert.deepEqual(range([2008, 13404]), [2008, 2011, 13404]); assert.deepEqual(range([2011, 5412]), [2011, 5412]); assert.deepEqual(range([5408, 5412, 2008]), [2008, 5408, 5410, 5412]); assert.deepEqual(range([]), []);
  const help = { textbook: TB, parts: book.parts }, check = checkEntry({ wrong: '54-8, 54쪽 12번', skipped: '' }, book.known, help);
  assert.deepEqual([check.solved, check.wrong, check.errors], [[5408, 5410, 5412], [5408, 5412], []]);
  assert.equal(checkEntry({ wrong: '20-9, 20-8', skipped: '' }, book.known, help).errors[0].message, '틀린 번호: 20쪽 9번은 이 교과서에 없습니다.');
  assert.equal(checkEntry({ wrong: '20-9, 20-10', skipped: '' }, book.known, help).errors[0].message, '틀린 번호: 20-9, 20-10번은 이 교과서에 없습니다.');
  assert.match(checkEntry({ wrong: '12가', skipped: '' }, book.known, help).errors[0].message, /54-8, 54-10~12 처럼/);
  assert.deepEqual(checkEntry({ wrong: '', skipped: '' }, book.known, help).solved, [], '아무것도 안 넣으면 모두 맞음이 되지 않는다');
  const store: Store = { version: 1, rev: 0, students: [{ id: 'a', name: '가', key: '가', grades: { 2027: '고1' } }], sessions: [] };
  const bad = saveRecord(store, { studentId: 'a', schoolYear: 2027, grade: '고1', date: '2027-03-02', textbook: TB, solved: [2009], wrong: [2009], method: 'typed' }, book.known);
  assert.ok(!bad.ok && bad.errors[0].message.includes('20쪽 9번'), '서버가 막을 때도 같은 말');
});

test('유형과 난이도는 그 변형의 것, 시너지에 없는 유형도 센다. 변형 1과 원본은 다른 문항', () => {
  const sessions = [session(TB, '2027-03-02', [5408, 5410], [5408, 5410]), session('tb/비상_공통수학1_원본', '2027-03-03', [5408], [5408])], events = linkSame(eventsOf(sessions), set.same), { types } = wrongTypes(catalog, events);
  assert.deepEqual(types.map((t) => [t.code, t.left.map((p) => [p.textbook, p.number, p.difficulty])]), [['A', [[TB, 5410, '중상'], ['tb/비상_공통수학1_원본', 5408, '중']]], ['새', [[TB, 5408, '중상']]]]);
  assert.deepEqual(wrongLog(catalog, events, wrongTypes(catalog, events)).rows.map((r) => r.book), ['tb/비상_공통수학1_원본', TB]);
  assert.equal(sameDayOverlap({ version: 1, rev: 0, students: [], sessions }, { ...sessions[1], textbook: TB, date: '2027-03-02' }).length, 1);
});

test("유사문제 문제지의 같은 변형과 한 문항으로 이어지고, 후보에는 '전에 틀린 문제'로 나온다. 맞히면 빠진다", () => {
  const sheet: Sheet = { id: 'abcdefghijkm', studentId: 'a', schoolYear: 2027, grade: '고1', subject: '공통수학1', title: '문제지', date: '2027-03-05', createdAt: '', items: [{ no: 1, twin: 'T:tb:2008:V:a', parent: 'T:tb:2008', subject: '공통수학1', key: null, type: 'A', level: '중', label: '비상 공통수학1 20쪽 8번 변형' }] };
  const pool = openPool({ version: 1, builtAt: '', subject: '공통수학1', types: ['A'], items: [['T:tb:2008', '', 0, 1, 'T', '', '', '비상 공통수학1 20쪽 8번'], ['T:tb:2008:V:a', 'T:tb:2008', 0, 1, 'T', '', '', ''], ['T:tb:2011', '', 0, 1, 'T', '', 'synergy-common-math-1/0003', '비상 공통수학1 20쪽 11번']] } satisfies PracticeFile);
  const full = withSheets(catalog, [sheet]), link = (s: Session[]) => linkSame(eventsOf(s, keysOf([sheet])), set.same), on = sheetBook(sheet.id);
  const typed = session(TB, '2027-03-02', [2008], [2008]), again = session(on, '2027-03-09', [1], [1]), right = session(on, '2027-03-16', [1]);
  const fresh = (s: Session[]) => Object.fromEntries(usable(pool, 'A', link(s), []).map((i) => [i.twin, i.fresh]));
  assert.deepEqual(redoList(full, link([typed, again])).length, 1); assert.equal(wrongLog(full, link([typed, again]), wrongTypes(full, link([typed, again]))).repeated, 1);
  assert.deepEqual(redoList(full, link([typed, again, right])), []);
  assert.equal(fresh([typed])['T:tb:2008:V:a'], 'missed'); assert.equal(fresh([typed])['T:tb:2008'], 'new', '원본은 다른 문항'); assert.equal(fresh([typed, right])['T:tb:2008:V:a'], undefined);
  // 다른 자료와 똑같은 원본: 시너지 3번과 한 문제
  const same = [session('synergy-common-math-1', '2027-03-02', [3], [3]), session('tb/비상_공통수학1_원본', '2027-03-04', [2011])];
  assert.deepEqual(redoList(full, link(same)), []); assert.equal(fresh(same)['T:tb:2011'], undefined);
  assert.equal(catalog.byKey.get(`${TB}/2008`)!.same, undefined, "'똑같은 문제'로 트윈 id 를 보이지 않는다");
});

test('교과서변형 기록이 없으면 분석이 전과 똑같다', () => {
  const old = [session('synergy-common-math-1', '2027-03-02', [1, 2, 3], [1, 3])];
  assert.deepEqual(wrongTypes(catalog, linkSame(eventsOf(old), set.same)), wrongTypes(base, eventsOf(old)));
});

// ── 진짜 색인 ────────────────────────────────────────────────
const DATA = path.join(import.meta.dirname, '..', '..', 'data', 'tracking'), skip = existsSync(path.join(DATA, 'exams-tb.json')) ? false : 'data/tracking 에 exams-tb.json 이 없음(node scripts/tracking_practice.mjs)';
const read = (name: string) => JSON.parse(readFileSync(path.join(DATA, `${name}.json`), 'utf8'));

test('진짜 색인: 11권 1,415문항 × (변형1·변형2·원본)이 모두 유형에 이어지고 유사문제 목록의 같은 문항과 짝이 맞는다', { skip }, () => {
  const real: ExamsFile = read('exams-tb'), opened = openExams(real), names = [...opened.exams.keys()];
  assert.equal(names.length, 33);
  const counts = Map.groupBy(real.exams, (e) => parseTextbook(`tb/${e.id}`)!.set);
  for (const [name, exams] of counts) assert.equal(exams.reduce((n, e) => n + e.problems.length, 0), 1415, name);
  const pool = new Map(BOOKS.flatMap((b) => { const p = read(`practice-${b.file}`) as PracticeFile; return p.items.map((i) => [i[0], { type: p.types[i[2]], level: i[3], same: i[6], parent: i[1], name: i[7] }] as const); })), ids = new Set<string>();
  const left: string[] = [], labels = new Map(BOOKS.flatMap((b) => [...openPool(read(`practice-${b.file}`)).byId].map(([id, i]) => [id, i.label] as const)));
  for (const e of real.exams) {
    const t = parseTextbook(`tb/${e.id}`)!, numbers = e.problems.map((p) => p[0]), exam = opened.exams.get(`tb/${e.id}`)!;
    assert.equal(textbookId(t), `tb/${e.id}`); assert.equal(exam.title.name, `${t.pub} ${t.subject} ${t.set.replace(/(\d)/, ' $1')}`);
    assert.deepEqual(exam.untyped, []); assert.equal(exam.subjects.length, 1); assert.equal(BOOKS.find((b) => b.textbook === exam.subjects[0].textbook)!.subject, t.subject);
    assert.deepEqual(e.parts!.flatMap(([, l]) => l).sort((a, b) => a - b), numbers); assert.equal(new Set(e.parts!.map(([n]) => n)).size, e.parts!.length);
    assert.ok(e.parts!.every(([, l]) => l.length <= 40)); assert.ok(`tb/${e.id}`.length <= 60);
    assert.deepEqual(readNumbers(`tb/${e.id}`, inputNumbers(`tb/${e.id}`, numbers), new Set(numbers)).numbers, numbers, '모든 번호를 쓰고 다시 읽어도 같음');
    for (const [no, , type, , level, , answer, same, id] of e.problems) {
      assert.ok(answer && id && !ids.has(id), `${e.id} ${no}`); ids.add(id);
      assert.ok(real.texts![`tb/${e.id}/${String(no).padStart(4, '0')}`]?.length > 3);
      assert.equal(id.includes(':V:'), t.set !== '원본'); assert.equal(Number(id.split(':')[2]), no);
      const p = pool.get(id);
      if (!p) { left.push(id); continue; }
      assert.deepEqual([p.type, p.level, p.same], [real.types[type][0], level, same], id);
      if (t.set === '원본') assert.equal(p.name, `${t.pub} ${t.subject} ${Math.floor(no / 100)}쪽 ${no % 100}번`);
      assert.equal(labels.get(id), `${t.pub} ${t.subject} ${Math.floor(no / 100)}쪽 ${no % 100}번${t.set === '원본' ? '' : ` ${t.set.replace(/(\d)/, ' $1')}`}`, '교과서변형과 같은 변형 번호');
    }
  }
  assert.equal(ids.size, 1415 * 3); assert.equal(left.length, 6, '시너지·시험에 없는 유형(유리함수의 실생활 활용) 두 문항과 그 변형만 유사문제 목록에 없다');
  for (const b of BOOKS) { const c = withExams(openCatalog(read(b.file), b.textbook), [opened]); for (const p of opened.problems.get(b.textbook) ?? []) assert.ok(c.types.has(p.typeCode) && c.byKey.has(p.key) && c.units.includes(p.unit)); }
});
