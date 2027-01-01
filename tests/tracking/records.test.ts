import test from 'node:test';
import assert from 'node:assert/strict';
import { openCatalog, type IndexFile } from '../../lib/tracking/catalog.ts';
import { judge } from '../../lib/tracking/judge.ts';
import { formatNumbers, parseNumbers } from '../../lib/tracking/numbers.ts';
import {
  autoRange, changeGrade, checkEntry, checkNumbers, emptyStore, eventsOf, isDate, isFilled, missedIn, nameKey, nameProblem, periodsOf, promote, sameDayOverlap, saveRecord,
  openAt, sessionsFor, studentsIn, textbooksOf, type EntryText, type Period, type RecordInput, type Session, type Store, type Student,
} from '../../lib/tracking/records.ts';

const known = new Set(Array.from({ length: 1968 }, (_, i) => i + 1));
const entry = (t: Partial<EntryText>): EntryText => ({ wrong: '', skipped: '', ...t });

test('번호 읽기: 쉼표·띄어쓰기·범위·물결·전각', () => {
  assert.deepEqual(parseNumbers('3, 7, 12-15').numbers, [3, 7, 12, 13, 14, 15]);
  assert.deepEqual(parseNumbers('3 7\n12 ~ 14').numbers, [3, 7, 12, 13, 14]);
  assert.deepEqual(parseNumbers('３，７，１２～１３').numbers, [3, 7, 12, 13]);
  assert.deepEqual(parseNumbers('15-12').numbers, [12, 13, 14, 15]);
  assert.deepEqual(parseNumbers('3번, 7번 9번').numbers, [3, 7, 9]);
  assert.deepEqual(parseNumbers('3, 3, 1-4').repeated, [3]);
  assert.deepEqual(parseNumbers('3, 7a, 1-, -5, 1.5, 1-99999').bad, ['7a', '1-', '-5', '1.5', '1~99999']);
  assert.deepEqual(parseNumbers('').numbers, []);
});

test('번호 줄여 쓰기는 다시 읽어도 같다', () => {
  assert.equal(formatNumbers([15, 3, 7, 12, 13, 14]), '3, 7, 12-15');
  assert.equal(formatNumbers([1, 2, 5]), '1, 2, 5');
  assert.deepEqual(parseNumbers(formatNumbers([1, 2, 5, 6, 7, 900])).numbers, [1, 2, 5, 6, 7, 900]);
});

test('푼 범위는 넣은 번호로 저절로 잡는다: 가까운 번호끼리 첫 번호~끝 번호, 멀리 떨어지면 끊는다', () => {
  assert.equal(formatNumbers(autoRange([1003, 1255, 1030, 1070, 1110, 1150, 1190, 1230], known)), '1003-1255');
  assert.equal(formatNumbers(autoRange([9, 12, 688, 700, 1233], known)), '9-12, 688-700, 1233');
  assert.equal(formatNumbers(autoRange([10, 50, 91], known)), '10-50, 91', '40 까지는 잇고 41 부터 끊는다');
  assert.deepEqual(autoRange([3, 6], new Set([1, 3, 4, 6])), [3, 4, 6], '책에 없는 번호는 넣지 않는다');
  assert.deepEqual(autoRange([], known), []);
  const check = checkEntry(entry({ wrong: '15, 12, 20', skipped: '13, 30' }), known); // 30 은 범위 밖
  assert.deepEqual([formatNumbers(check.solved), check.wrong, check.skipped, check.errors], ['12-20', [12, 15, 20], [13], []]);
  assert.deepEqual(checkEntry(entry({}), known).solved, []); assert.deepEqual(checkEntry(entry({ skipped: '3' }), known).solved, []);
  assert.deepEqual(checkEntry(entry({ wrong: '3' }), known, { keep: [1, 2, 3], right: [9] }).solved, [1, 2, 3, 9]);
  assert.equal(checkEntry(entry({ wrong: '3' }), new Set([1, 2, 3, 4]), { whole: true }).solved.length, 4);
});

test('전에 틀린 번호가 새 범위에 들어도 저절로 맞음이 되지 않는다', () => {
  const missed = missedIn([session({ solved: [5, 6, 7, 8], wrong: [5, 7], skipped: [] }), session({ id: 's2', date: '2027-03-09', solved: [7], wrong: [], skipped: [] })], 'synergy-algebra', '2027-03-20');
  assert.deepEqual([...missed], [5], '다시 맞힌 7 은 뺀다');
  assert.deepEqual([...missedIn([session({})], 'synergy-algebra', '2027-03-01')], [], '그 뒤에 틀린 것은 보지 않는다');
  const check = checkEntry(entry({ wrong: '3, 9' }), known, { missed });
  assert.deepEqual([check.held, check.skipped, check.solved.length], [[5], [5], 7]);
  assert.deepEqual(checkEntry(entry({ wrong: '3, 9' }), known, { missed, right: [5] }).held, []);
  assert.deepEqual(checkEntry(entry({ wrong: '3, 5, 9' }), known, { missed }).held, []);
});

test('없는 번호와 읽을 수 없는 글자는 저장 전에 막는다', () => {
  const boxes = (t: EntryText, more = {}) => checkEntry(t, known, more).errors.map((e) => e.box);
  assert.deepEqual(boxes(entry({ wrong: '3, 7, 12' })), []);
  assert.deepEqual(boxes(entry({ wrong: '1960-1970' })), ['wrong']);
  assert.deepEqual(boxes(entry({ skipped: '1-3' }), { keep: [1, 2, 3] }), ['skipped']);
  assert.match(checkEntry(entry({}), known, { keep: [1, 2] }).notices[0], /2문항을 모두 맞음/);
  assert.deepEqual(boxes(entry({ wrong: '1-1o' })), ['wrong'], '읽을 수 없는 글자는 한 번만 알림');
});

const session = (over: Partial<Session>): Session => ({
  id: 's1', studentId: 'a', date: '2027-03-02', schoolYear: 2027, grade: '고1', textbook: 'synergy-algebra',
  solved: [1, 2, 3, 4], wrong: [2, 3], skipped: [4], method: 'typed', createdAt: '2027-03-02T01:00:00Z', ...over,
});

test('맞음은 계산으로, 안 푼 것은 빠지고, 문항 키는 기존 표 규칙', () => {
  assert.deepEqual(eventsOf([session({})]).map((e) => [e.key, e.result]), [
    ['synergy-algebra/0001', 'right'], ['synergy-algebra/0002', 'wrong'], ['synergy-algebra/0003', 'wrong'],
  ]);
});

test('다시 풀면 같은 날이라도 새 기록으로 쌓이고 처음 기록이 남는다', () => {
  const again = session({ id: 's2', date: '2027-03-09', wrong: [] });
  assert.equal(eventsOf([session({}), again]).length, 6);
  const same = session({ id: 's3', wrong: [1], createdAt: '2027-03-02T05:00:00Z' });
  assert.deepEqual(eventsOf([same, session({})]).filter((e) => e.number === 1).map((e) => e.result), ['right', 'wrong'], '저장한 순서대로');
  const store: Store = { ...emptyStore(), sessions: [session({})] };
  assert.deepEqual(sameDayOverlap(store, session({ solved: [3, 4, 5] })), [3]);
  assert.deepEqual(sameDayOverlap(store, session({ solved: [3, 4, 5] }), 's1'), []);
});

test('오답노트에서 이어진 기록은 직접 넣은 기록과 겹쳐도 한 번만 세고, 어림한 맞음은 틀린 것이 드러나면 뺀다', () => {
  const note = (over: Partial<Session> = {}) => session({ id: '11111111-1111-8111-8111-111111111111', date: '2027-03-10', solved: [1, 2, 3, 4], wrong: [1, 4], skipped: [], ...over });
  const of = (...list: Session[]) => eventsOf(list).map((e) => `${e.date.slice(5)} ${e.number} ${e.result}`).sort();
  assert.deepEqual(of(note()), ['03-10 1 wrong', '03-10 2 right', '03-10 3 right', '03-10 4 wrong']);
  const typed = (date: string, solved: number[], wrong: number[]) => session({ id: 't', date, solved, wrong, skipped: [] });
  assert.deepEqual(of(note(), typed('2027-03-10', [1, 2, 3], [1, 2])), ['03-10 1 wrong', '03-10 2 wrong', '03-10 3 right', '03-10 4 wrong'], '같은 날');
  assert.deepEqual(of(note(), typed('2027-03-08', [1, 2], [1])), ['03-08 1 wrong', '03-08 2 right', '03-10 2 right', '03-10 3 right', '03-10 4 wrong'], '푼 날을 먼저로 적음');
  assert.deepEqual(of(note(), typed('2027-03-20', [1, 2], [1, 2])), ['03-10 1 wrong', '03-10 3 right', '03-10 4 wrong', '03-20 1 wrong', '03-20 2 wrong'], '뒤에 다시 틀림');
  assert.ok(of(note({ updatedAt: 'x' }), typed('2027-03-20', [2], [2])).includes('03-10 2 right'), '선생님이 고친 기록의 맞음은 그대로');
  assert.deepEqual(sameDayOverlap({ ...emptyStore(), sessions: [note()] }, session({ date: '2027-03-10' })), []);
});

test('저장 함수: 화면 없이 번호만 받아 확인하고 저장한다', () => {
  const store: Store = { ...emptyStore(), students: [{ id: 'a', name: '가상가', key: '가상가', grades: { 2027: '고1' } }] };
  const input: RecordInput = { studentId: 'a', schoolYear: 2027, grade: '고1', date: '2027-03-02', textbook: 'synergy-algebra', solved: [3, 1, 2], wrong: [3, 2], method: 'pdf' };
  const saved = saveRecord(store, input, known, { id: 'x', now: 't1' });
  assert.ok(saved.ok);
  assert.deepEqual([saved.session.solved, saved.session.method, store.sessions.length, saved.store.sessions.length], [[1, 2, 3], 'pdf', 0, 1]);
  const fixed = saveRecord(saved.store, { ...input, wrong: [], method: 'typed' }, known, { replaceId: 'x', now: 't2' });
  assert.ok(fixed.ok);
  assert.deepEqual([fixed.store.sessions.length, fixed.session.createdAt, fixed.session.updatedAt, fixed.session.wrong], [1, 't1', 't2', []]);
  for (const bad of [{ wrong: [9] }, { skipped: [3] }, { date: '2027-13-01' }, { studentId: 'zz' }, { solved: [] }, { solved: [1, 99999] }]) {
    assert.equal(saveRecord(store, { ...input, ...bad }, known).ok, false, JSON.stringify(bad));
  }
});

test('학년이 올라가도 지난 학년 기록은 그대로 따로 보인다', () => {
  let store: Store = {
    ...emptyStore(),
    students: [
      { id: 'a', name: '가상가', key: '가상가', grades: { 2027: '고1' } },
      { id: 'b', name: '가상나', key: '가상나', grades: { 2027: '고3' } },
    ],
    sessions: [session({})],
  };
  const up = promote(store, 2027);
  assert.deepEqual([up.moved.length, up.graduated.length], [1, 1]);
  store = { ...up.store, sessions: [...up.store.sessions, session({ id: 's9', date: '2028-02-01', schoolYear: 2028, grade: '고2' })] };
  assert.deepEqual(periodsOf(store, store.students[0]), [{ schoolYear: 2027, grade: '고1' }, { schoolYear: 2028, grade: '고2' }]);
  assert.deepEqual(sessionsFor(store, 'a', { schoolYear: 2027, grade: '고1' }).map((s) => s.id), ['s1']);
  assert.deepEqual(sessionsFor(store, 'a', { schoolYear: 2028, grade: '고2' }).map((s) => s.id), ['s9']);
  assert.deepEqual(studentsIn(store, { schoolYear: 2027, grade: '고1' }).map((s) => s.id), ['a']);
  assert.equal(promote(store, 2027).moved.length, 0, '두 번 눌러도 다시 올라가지 않음');
  const fixed = changeGrade(store, 'a', 2028, '고3');
  assert.deepEqual(fixed.sessions.map((s) => s.grade), ['고1', '고3'], '고친 학년도 기록만 바뀜');
});

test('이름 키와 같은 이름', () => {
  assert.equal(nameKey('김 영후 （ 평내 ）'), '김영후(평내)');
  const store: Store = { ...emptyStore(), students: [{ id: 'a', name: '가상A', key: nameKey('가상A'), grades: {} }] };
  assert.match(nameProblem(store, ' 가상 a ')!, /이미 있습니다/);
  assert.equal(nameProblem(store, '가상A(도농)'), null);
  assert.equal(nameProblem(store, '가상A', 'a'), null);
});

test('날짜 확인', () => {
  assert.equal(isDate('2027-02-28'), true);
  assert.equal(isDate('2027-02-30'), false);
  assert.equal(isDate('27-1-1'), false);
});

test('과목이 늘어도 먼저 넣은 대수 기록은 그대로 이어지고, 다른 과목은 대수 판정을 바꾸지 않는다', () => {
  const index = (textbook: string): IndexFile => ({
    version: 1, subject: textbook, builtAt: '', units: ['단원'], types: [['가-01', '유형', 0]],
    sources: [{ textbook, name: '책', kind: '교재', imageBase: '' }],
    problems: Array.from({ length: 20 }, (_, i) => [0, String(i + 1).padStart(4, '0'), i + 1, 0, 0, 1, 1, '', '', '']),
  });
  const algebra = openCatalog(index('synergy-algebra'), 'synergy-algebra');
  const before = [session({ solved: [1, 2, 3, 4, 5, 6], wrong: [1, 2, 3], skipped: [] })];
  const after = [...before, session({ id: 's9', textbook: 'synergy-calculus', solved: [1, 2, 3, 7], wrong: [1, 2, 3, 7], skipped: [], createdAt: '2027-03-02T09:00:00Z' })];
  const alone = judge(algebra, eventsOf(before));
  assert.equal(alone.attempts, 6);
  assert.deepEqual(judge(algebra, eventsOf(after)), alone);
  assert.deepEqual(textbooksOf(after), ['synergy-calculus', 'synergy-algebra']);
  const store: Store = { ...emptyStore(), sessions: before };
  assert.deepEqual(sameDayOverlap(store, session({ textbook: 'synergy-calculus' })), [], '같은 번호라도 다른 책은 겹친 것이 아님');
});

test('화면을 열 때: 전에 보던 자리에 아무도 없으면 학생이 있는 자리로(올해 먼저, 없으면 가장 최근)', () => {
  const of = (...grades: Student['grades'][]): Store => ({ students: grades.map((g, i) => ({ id: `s${i}`, name: `가상${i}`, tag: '', key: `가상${i}`, grades: g }) as unknown as Student), sessions: [] }) as unknown as Store;
  const old = { schoolYear: 2027, grade: '고1' as const }, at = (store: Store, want: Partial<Period> = old) => { const p = openAt(store, want, '2026-12-28'); return [p.schoolYear, p.grade]; };
  assert.deepEqual(at(of({ 2026: '고1' }, { 2026: '고1' })), [2026, '고1']);
  assert.deepEqual(at(of({ 2026: '고2' })), [2026, '고2']); // 전에 보던 학년에 없으면 있는 학년으로
  assert.deepEqual(at(of({ 2026: '고1' }, { 2027: '고1' })), [2027, '고1']); // 있던 자리에 학생이 있으면 그대로
  assert.deepEqual(at(of({ 2025: '고1' }, { 2026: '고3' }, { 2027: '고2' })), [2026, '고3']); // 올해 먼저
  assert.deepEqual(at(of({ 2024: '고1' }, { 2025: '고2' })), [2025, '고2']); // 올해가 없으면 가장 최근
  assert.deepEqual(at(of()), [2027, '고1']); assert.deepEqual(at(of({ 2026: '고1' }), {}), [2026, '고1']);
});

test('안 푼 번호는 칸이 없으므로 어떤 경우에도 그것 때문에 저장이 막히지 않는다', () => {
  // 눌러서 안 풂으로 해 둔 7, 9 가운데 7, 9 를 틀린 번호에 또 적음 → 적은 쪽으로 센다
  const pressed = entry({ wrong: '3, 12', skipped: '5, 7, 9' }), typedToo = { ...pressed, wrong: '3, 7, 9, 12' };
  const both = checkEntry(typedToo, known, { keep: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12] });
  assert.deepEqual([both.errors, both.wrong, both.skipped], [[], [3, 7, 9, 12], [5]]);
  assert.deepEqual(checkEntry(pressed, known).skipped, [5, 7, 9], '다시 지우면 안 풂으로 돌아온다');
  // 교재나 시험을 바꿔 그 번호가 없어졌을 때, 범위가 줄어 밖으로 나갔을 때도 막히지 않는다
  const exam = checkEntry(entry({ wrong: '2', skipped: '3, 25' }), new Set([1, 2, 3, 4]), { whole: true });
  assert.deepEqual([exam.errors, exam.solved, exam.skipped], [[], [1, 2, 3, 4], [3]]);
  const moved = checkEntry(entry({ wrong: '103', skipped: '5' }), known);
  assert.deepEqual([moved.errors, moved.solved, moved.skipped], [[], [103], []]);
  // 화면 말고 다른 길(PDF 읽기, 서버)로 들어온 겹침은 전처럼 막는다
  assert.equal(checkNumbers({ solved: [1, 2], wrong: [1], skipped: [1] }, known).errors.length, 1);
});

test('시험은 번호를 넣거나 모두 맞음을 골라야 저장할 것이 있다(저장 뒤 빈 칸에서 다시 눌러도 쌓이지 않게)', () => {
  const exam = new Set([1, 2, 3, 4]), filled = (t: Partial<EntryText>, allRight = false, more = {}) => isFilled(checkEntry(entry(t), exam, { whole: true, ...more }), allRight);
  const empty = checkEntry(entry({}), exam, { whole: true });
  assert.deepEqual([empty.errors, empty.solved.length], [[], 4], '빈 칸도 오류는 아니라서 따로 막아야 한다');
  assert.deepEqual([filled({}), filled({ wrong: ' , ' }), filled({}, false, { right: [2] }), filled({ wrong: '9' })], [false, false, false, false]);
  assert.deepEqual([filled({}, true), filled({ wrong: '3' }), filled({ skipped: '4' })], [true, true, true]);
  assert.equal(filled({}, false, { missed: new Set([2]) }), false, '저절로 안 푼 것으로 둔 번호는 넣은 것이 아니다');
});
