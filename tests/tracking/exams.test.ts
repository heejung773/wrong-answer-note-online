/** 내신·모의고사 기록: 한 번 넣으면 과목마다 나뉘어 세고, 시너지와 합쳐 판정한다. 손으로 센 값과 견준다. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openCatalog, type IndexFile } from '../../lib/tracking/catalog.ts';
import { examName, keptExam, keyName, kindOf, linkSame, openExams, parseExam, problemName, withExams, type ExamsFile } from '../../lib/tracking/exams.ts';
import { judge } from '../../lib/tracking/judge.ts';
import { redoList } from '../../lib/tracking/recommend.ts';
import { checkEntry, eventsOf, sameDayOverlap, type Session, type Store } from '../../lib/tracking/records.ts';

const synergy = (textbook: string, subject: string, code: string): IndexFile => ({
  version: 1, builtAt: '', subject, units: [`${subject} > 가`], types: [[code, `${code} 유형`, 0]], sources: [{ textbook, name: subject, kind: '시너지', imageBase: '' }],
  problems: Array.from({ length: 20 }, (_, i) => [0, String(i + 1).padStart(4, '0'), i + 1, 0, 0, 1, 1, '', '', '']),
});
const algebra = openCatalog(synergy('synergy-algebra', '대수', 'A'), 'synergy-algebra'), calculus = openCatalog(synergy('synergy-calculus', '미적분Ⅰ', 'C'), 'synergy-calculus');
const file = (kind: 'naesin' | 'mock', id: string, problems: ExamsFile['exams'][0]['problems']): ExamsFile => ({
  version: 1, builtAt: '', kind, subjects: ['synergy-algebra', 'synergy-calculus'], units: ['대수 > 가', '미적분Ⅰ > 가'], types: [['A', 'A 유형', 0], ['C', 'C 유형', 1]], exams: [{ id, image: '', problems }],
});
/** 1~4 대수, 5~6 미적분Ⅰ, 7 유형 없음. 2번은 시너지 대수 3번과 똑같은 문제 */
const naesin = openExams(file('naesin', '가상고2_2026_1학기중간', [1, 2, 3, 4, 5, 6, 7].map((n) => [n, n < 5 ? 0 : 1, n === 7 ? -1 : n < 5 ? 0 : 1, n < 5 ? 0 : 1, 1, '', '', n === 2 ? 'synergy-algebra/0003' : '', ''])));
const mock = openExams(file('mock', '고3_2026-09_모평', Array.from({ length: 30 }, (_, i) => [i + 1, i < 11 ? 0 : 1, i < 11 ? 0 : 1, i < 11 ? 0 : 1, 1, '', '', '', ''])));
const sets = [naesin, mock], A = withExams(algebra, sets), C = withExams(calculus, sets);
const link = (sessions: Session[]) => sets.reduce((e, s) => linkSame(e, s.same), eventsOf(sessions));

let made = 0;
const session = (textbook: string, date: string, solved: number[], wrong: number[] = []): Session =>
  ({ id: `s${++made}`, studentId: 'a', date, schoolYear: 2027, grade: '고2', textbook, solved, wrong, skipped: [], method: 'typed', createdAt: `${date}T00:00:${String(made).padStart(2, '0')}Z` });
const NAESIN = 'naesin/가상고2_2026_1학기중간', all = [1, 2, 3, 4, 5, 6, 7];

test('시험 이름은 id 만으로 짧게, 모르는 이름은 받지 않는다', () => {
  assert.equal(problemName({ textbook: 'naesin/동화고2_2026_1학기중간', number: 7 }), '동화고2 2026 1중간 7번');
  assert.equal(problemName({ textbook: 'mock/고3_2026-09_모평', number: 12 }), '고3 2026 9월 모평 12번');
  assert.equal(keyName('synergy-algebra/0328'), '대수 328번');
  assert.equal(examName('naesin/다산고2_2026_2학기기말_보충학습지')?.short, '다산고2 2026 2기말 보충학습지');
  assert.deepEqual(['synergy-algebra', NAESIN, 'mock', 'mockery/x'].map(kindOf), ['synergy', 'naesin', 'mock', 'synergy']);
  assert.equal(parseExam('mock/고3_2026-09_모평/국어'), null);
  assert.equal(parseExam(`${NAESIN}/확통`), null);
  assert.equal(parseExam('naesin'), null);
});

test('학생을 바꿔도 그 학년의 시험이면 그대로, 다른 학년 시험이면 비우고 종류만 남는다', () => {
  for (const t of ['mock/고3_2026-09_모평/확통', 'mock/고3_2026-09_모평', 'naesin/동화고3_2026_1학기중간']) { assert.equal(keptExam(t, '고3'), t); assert.equal(keptExam(t, '고2'), t.split('/')[0]); }
  assert.equal(keptExam('mock/고1_2026-06_학평', '고2'), 'mock'); assert.equal(keptExam('naesin/동화고1_2026_1학기중간', '고1'), 'naesin/동화고1_2026_1학기중간');
  for (const t of ['mock', 'naesin', 'naesin/모르는이름', 'synergy-algebra']) assert.equal(keptExam(t, '고1'), t, '학년을 모르면 그대로');
});

test('두 과목이 섞인 시험은 한 번만 넣고 과목마다 나뉘며, 유형 없는 번호는 빠진다', () => {
  assert.deepEqual(naesin.exams.get(NAESIN)!.untyped, [7]);
  assert.deepEqual(naesin.exams.get(NAESIN)!.subjects.map((s) => s.count), [4, 2]);
  const events = link([session(NAESIN, '2027-04-20', all, [1, 2, 5, 7])]), a = judge(A, events), c = judge(C, events);
  assert.deepEqual([a.attempts, a.wrong], [4, 2]);
  assert.deepEqual([c.attempts, c.wrong], [2, 1]);
  assert.deepEqual(redoList(A, events).map((r) => [r.problem.textbook, r.problem.number]), [[NAESIN, 1], [NAESIN, 2]]);
});

test('시너지와 시험을 합쳐 판정한다: 따로면 지켜보기, 합치면 약함', () => {
  const book = session('synergy-algebra', '2027-04-01', [10, 11, 12, 13], [10, 11]), exam = session(NAESIN, '2027-04-20', all, [1, 3, 4]);
  const state = (sessions: Session[]) => { const t = judge(A, link(sessions)).types.find((x) => x.code === 'A')!; return [t.state, t.attempts, t.wrong]; };
  assert.deepEqual(state([book]), ['watch', 4, 2]);
  assert.deepEqual(state([book, exam]), ['weak', 8, 5]);
  assert.deepEqual(judge(A, link([book])), judge(algebra, eventsOf([book])), '시너지 기록만이면 시험을 보태도 판정이 같다');
  assert.equal(link([book])[0].same, undefined);
});

test('시험에서 틀린 것도 다시 풀 문제에 그 시험의 번호로 나온다', () => {
  assert.deepEqual(redoList(A, link([session(NAESIN, '2027-04-20', all, [1])])).map((r) => [r.problem.textbook, r.problem.number]), [[NAESIN, 1]]);
});

test('똑같은 문제: 같은 날은 한 번만(나쁜 쪽), 다른 날은 다시 푼 것', () => {
  const book = (date: string, wrong: number[]) => session('synergy-algebra', date, [3], wrong), exam = (date: string, wrong: number[]) => session(NAESIN, date, [2], wrong);
  const day = link([exam('2027-04-20', [2]), book('2027-04-20', [])]);
  assert.deepEqual(day.map((e) => [e.key, e.result]), [[`${NAESIN}/0002`, 'wrong']]);
  const later = link([exam('2027-04-20', [2]), book('2027-04-27', [])]), t = judge(A, later).types[0];
  assert.deepEqual(t.events.map((e) => [e.result, e.repeat]), [['wrong', false], ['right', true]]);
  assert.deepEqual(redoList(A, later), [], '시너지로 다시 풀어 맞히면 시험의 다시 풀 문제에서도 빠진다');
  assert.equal(link([book('2027-04-20', [3]), book('2027-04-20', [])]).length, 2, '같은 책을 같은 날 두 번 넣은 것은 지금처럼 둘 다 센다');
});

test('모의고사 23~30번: 확통만 세고, 미적분·기하는 기록만 남는다. 공통은 선택과목이 달라도 같은 문항', () => {
  const exams = mock.exams, of = (c: string) => `mock/고3_2026-09_모평/${c}`;
  assert.deepEqual([...exams.keys()], ['확통', '미적분', '기하'].map(of));
  assert.deepEqual([exams.get(of('확통'))!.untyped.length, exams.get(of('미적분'))!.untyped, exams.get(of('기하'))!.known.size], [0, [23, 24, 25, 26, 27, 28, 29, 30], 30]);
  const whole = Array.from({ length: 30 }, (_, i) => i + 1), count = (c: string) => [A, C].map((x) => judge(x, link([session(of(c), '2027-04-20', whole, [28])]))).map((j) => [j.attempts, j.wrong]);
  assert.deepEqual(count('확통'), [[11, 0], [19, 1]]); // 이 가짜 자료에서는 12~30번이 미적분Ⅰ
  assert.deepEqual(count('미적분'), [[11, 0], [11, 0]]);
  const twice = eventsOf([session(of('확통'), '2027-04-20', [1, 23]), session(of('기하'), '2027-05-20', [1, 23])]).map((e) => e.key);
  assert.equal(twice[0], twice[2]); assert.notEqual(twice[1], twice[3]);
  const store = { sessions: [session(of('확통'), '2027-04-20', whole)] } as unknown as Store;
  assert.deepEqual(sameDayOverlap(store, session(of('기하'), '2027-04-20', [1, 2])), [1, 2], '선택과목만 바꿔 두 번 넣는 것도 알아챈다');
});

test('고1·고2 학평: 선택과목 없이 30번까지 그 문항의 과목에 세고, 이름에 학년이 들어간다', () => {
  const set = openExams(file('mock', '고1_2026-06_학평', Array.from({ length: 30 }, (_, i) => [i + 1, i < 25 ? 0 : 1, i < 25 ? 0 : 1, i < 25 ? 0 : 1, 1, '', '', '', '']))), id = 'mock/고1_2026-06_학평';
  assert.deepEqual([[...set.exams.keys()], set.exams.get(id)!.untyped, set.exams.get(id)!.subjects.map((s) => s.count)], [[id], [], [25, 5]]);
  const whole = Array.from({ length: 30 }, (_, i) => i + 1);
  assert.deepEqual([algebra, calculus].map((x) => judge(withExams(x, [set]), eventsOf([session(id, '2026-06-05', whole, [1, 28])]))).map((j) => [j.attempts, j.wrong]), [[25, 1], [5, 1]]);
  const title = examName(id)!; assert.deepEqual([title.grade, title.year, title.when, title.name], ['고1', 2026, '6월 학평', '2026년 6월 고1 학평']);
  assert.equal(problemName({ textbook: id, number: 28 }), '고1 2026 6월 학평 28번'); assert.equal(parseExam(`${id}/확통`), null, '선택과목은 고3만');
});

test('시험에 없는 번호는 시험이라고 말한다', () => {
  const check = checkEntry({ wrong: '9', skipped: '' }, naesin.exams.get(NAESIN)!.known, { whole: true });
  assert.equal(check.errors[0].message, '틀린 번호: 9번은 이 시험에 없습니다(1-7번).');
});
