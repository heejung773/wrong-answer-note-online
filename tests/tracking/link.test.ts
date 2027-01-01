/** 오답노트 기록이 저절로 오답추적으로 이어지는지 가짜 Supabase 로 끝까지 본다. 이름은 모두 지어낸 것이다. */
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { LOCAL_TOKEN, startFakeSupabase } from '../../scripts/tracking_local/fake_supabase.mjs';
import type { StoreView } from '../../lib/tracking/ops.ts';
import { eventsOf, fromNote, type RecordInput, type Session } from '../../lib/tracking/records.ts';
import type { LinkChoice, LinkResult } from '../../lib/tracking/server/link.ts';

const skip = existsSync(path.join(import.meta.dirname, '..', '..', 'data', 'tracking', 'algebra.json')) ? false : 'data/tracking 이 없음(npm run tracking:index)';
type Handler = (request: Request) => Promise<Response>;
let fake: Awaited<ReturnType<typeof startFakeSupabase>>, records: { GET: Handler; POST: Handler }, linkRoute: { POST: Handler }, issuedRoute: { GET: Handler };

before(async () => {
  Object.assign(process.env, { NEXT_PUBLIC_TRACKING_ENABLED: '1', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'p', SUPABASE_SECRET_KEY: 's' });
  records = await import('../../app/api/tracking/records/route.ts');
  linkRoute = await import('../../app/api/tracking/link/route.ts');
  issuedRoute = await import('../../app/api/tracking/issued/route.ts');
});
beforeEach(async () => { await fake?.close(); fake = await startFakeSupabase(); process.env.NEXT_PUBLIC_SUPABASE_URL = fake.url; });
after(() => fake.close());

const at = (p: string, body?: unknown, token = LOCAL_TOKEN) => new Request(`http://site/api/tracking/${p}`, { headers: { authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }) });
const link = async (choice?: LinkChoice) => { const res = await linkRoute.POST(at('link', choice ?? {})); assert.equal(res.status, 200, await res.clone().text()); return (await res.json()) as LinkResult; };
const view = async (student = ''): Promise<StoreView> => (await records.GET(at(`records${student && `?student=${student}`}`))).json();
async function send(op: object, student = '') { const res = await records.POST(at(`records${student && `?student=${student}`}`, op)); return { status: res.status, ...(await res.json()) as { view: StoreView; error: string } }; }
const id = () => crypto.randomUUID(), CM1 = 'synergy-common-math-1';
const range = (a: number, b: number, step = 1) => Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => a + i * step);

let clock = 0;
/** 만들기 화면이 남기는 줄. 버튼 한 번 = 한 묶음 */
function note(name: string, date: string, numbers: number[], { grade = '1학년', textbook = CM1, source = 'fix', batch = id() } = {}) {
  const created_at = new Date(Math.min(Date.parse(`${date}T03:00:00Z`), Date.now() - 864e5) + ++clock * 1000).toISOString();
  fake.db.data.wrong_answer_records.push(...(numbers.map((n) => ({ id: id(), source, batch_id: batch, student_name: name, student_name_raw: name, student_key: name.replace(/\s/g, ''), grade, textbook, problem_key: String(n).padStart(4, '0'), problem_number: n, recorded_on: date, created_at })) as never[]));
  return batch;
}
const only = async () => { const { students } = await view(); assert.equal(students.length, 1); return (await view(students[0].id)); };
const add = async (name: string, more = {}) => { const student = id(); await send({ op: 'student-add', id: student, name, tag: '', schoolYear: 2027, grade: '고1', ...more }); return student; };
const typed = (studentId: string, date: string, solved: number[], wrong: number[], more: Partial<RecordInput> = {}): RecordInput => ({ studentId, schoolYear: 2027, grade: '고1', date, textbook: CM1, solved, wrong, skipped: [], method: 'typed', ...more });
const wrongs = (sessions: Session[]) => eventsOf(sessions).filter((e) => e.result === 'wrong').map((e) => `${e.date.slice(5)} ${e.number}`);

test('아무것도 하지 않아도 학생과 기록이 생기고, 몇 번을 열어도 한 번만 이어진다', { skip }, async () => {
  assert.equal((await linkRoute.POST(at('link', {}, 'x'))).status, 401);
  note('나시험', '2027-11-20', [9, 12, 688, 700]); note('나시험', '2027-11-20', [5], { source: 'test' });
  assert.deepEqual(await link(), { linked: 1, left: [], otherBooks: 0 });
  const { students: [s], sessions: [r], counts } = await only();
  assert.deepEqual([s.name, s.grades, counts[0].records], ['나시험', { 2027: '고1' }, 1]);
  assert.deepEqual([r.date, r.schoolYear, r.grade, r.wrong, r.solved, fromNote(r.id)], ['2027-11-20', 2027, '고1', [9, 12, 688, 700], [...range(9, 12), ...range(688, 700)], true]);
  assert.equal((await link()).linked, 0);
  assert.equal((await only()).sessions.length, 1);
  assert.ok(fake.log.filter((x) => x.path.includes('wrong_answer_records')).every((x) => x.method === 'GET'), '오답노트 표는 읽기만');
});

test('두 창에서 함께 열어도 한 번만', { skip }, async () => {
  for (const name of ['나시험', '다시험', '라시험']) { note(name, '2027-11-20', [1, 5]); note(name, '2027-11-25', [8]); }
  const both = await Promise.all([link(), link(), link()]);
  assert.equal(both.reduce((n, r) => n + r.linked, 0), 6);
  assert.deepEqual([fake.db.data.tracking_students.length, fake.db.data.tracking_records.length, fake.db.data.tracking_grades.length], [3, 6, 3]);
});

test('이름 끝 숫자 괄호는 같은 학생, 글자 괄호는 다른 학생. 같은 번호는 먼저 날짜에 한 번만', { skip }, async () => {
  const first = range(1003, 1162, 3); // 54문항
  note('나시험', '2027-11-20', first);
  note('나시험(1)', '2027-12-04', first.slice(0, 24)); note('나시험 (2)', '2027-12-04', range(1200, 1246, 2)); // 24문항씩
  note('나시험(평내)', '2027-12-04', [3]);
  assert.equal((await link()).linked, 3);
  const { students } = await view(), me = students.find((s) => s.name === '나시험')!;
  assert.deepEqual(students.map((s) => s.name).sort(), ['나시험', '나시험(평내)']);
  const { sessions, counts } = await view(me.id);
  assert.deepEqual(sessions.map((s) => [s.date, s.wrong.length]), [['2027-11-20', 54], ['2027-12-04', 24]], '모두 겹친 (1) 은 보이지 않는다');
  assert.equal(counts.find((c) => c.studentId === me.id)!.records, 2);
  assert.equal(wrongs(sessions).length, 78);
});

test('지운 기록은 살아나지 않고, 되돌리기는 되고, 고친 것은 덮어쓰지 않는다', { skip }, async () => {
  note('나시험', '2027-11-20', [1, 5]); note('나시험', '2027-11-21', [100]);
  await link();
  const { students: [s], sessions: [a, b] } = await only();
  const gone = await send({ op: 'record-remove', id: a.id, rev: a.rev, studentId: s.id }, s.id);
  assert.deepEqual([gone.status, gone.view.sessions.length, gone.view.counts[0].records], [200, 1, 1]);
  const { id: _id, rev: _rev, createdAt, ...input } = a;
  assert.equal((await link()).linked, 0);
  const back = await send({ op: 'record-add', id: a.id, input, createdAt }, s.id);
  assert.deepEqual([back.status, back.view.sessions.length, back.view.sessions[0].wrong, back.view.sessions[0].createdAt], [200, 2, [1, 5], createdAt]);
  const edit = await send({ op: 'record-edit', id: b.id, rev: 1, input: typed(s.id, '2027-11-21', [100, 101], [101]) }, s.id);
  assert.equal(edit.status, 200);
  assert.equal((await link()).linked, 0);
  assert.deepEqual((await view(s.id)).sessions.find((x) => x.id === b.id)!.wrong, [101]);
  const again = (await view(s.id)).sessions.find((x) => x.id === a.id)!;
  assert.equal((await send({ op: 'record-remove', id: a.id, rev: again.rev, studentId: s.id }, s.id)).view.sessions.length, 1);
  note('나시험', '2027-12-01', [1]); // 지운 뒤 새로 만든 오답노트는 센다
  assert.equal((await link()).linked, 1);
});

test('뺀 학생은 저절로 다시 생기지 않고, 새 오답노트가 생기면 물어본다', { skip }, async () => {
  note('나시험', '2027-11-20', [1, 5]);
  await link();
  const { students: [s], sessions: [r] } = await only();
  assert.equal((await send({ op: 'student-remove', id: s.id })).status, 409, '기록이 있으면 못 뺀다');
  await send({ op: 'record-remove', id: r.id, rev: r.rev, studentId: s.id }, s.id);
  assert.equal((await send({ op: 'student-remove', id: s.id })).status, 200);
  assert.deepEqual([(await link()).left, (await view()).students, (await view()).counts], [[], [], []]);
  note('나시험', '2027-12-10', [7]);
  const { linked, left } = await link();
  assert.deepEqual([linked, left.map((x) => [x.name, x.why, x.notes, x.numbers, x.needGrade])], [0, [['나시험', 'removed', 1, 1, false]]]);
  assert.deepEqual(await link({ key: left[0].key, student: 'new' }), { linked: 1, left: [], otherBooks: 0 });
  const now = await only();
  assert.notEqual(now.students[0].id, s.id); assert.deepEqual(now.sessions.map((x) => x.wrong), [[7]]);
  // 손으로 넣은 학생을 뺀 것도 같다
  const other = await add('다시험'); await send({ op: 'student-remove', id: other });
  assert.equal((await send({ op: 'student-add', id: id(), name: '다시험', tag: '', schoolYear: 2027, grade: '고1' })).status, 200, '같은 이름을 다시 넣을 수 있다');
});

test('손으로 넣은 학생에게 이어진다: 이름만 같으면, 그해 학년이 없으면 채우고, 이듬해 학생으로 넣어 둔 예비 학년이면 그 학년으로', { skip }, async () => {
  const a = await add('나 시험', { schoolYear: 2028, grade: '고2' }), b = await add('다시험', { schoolYear: 2028, grade: '고1' }), c = await add('라시험', { grade: '고2' });
  note('나시험', '2027-12-20', [1]); note('다시험', '2027-12-20', [2]); note('라시험', '2027-12-20', [3]);
  assert.equal((await link()).linked, 3);
  const { students } = await view(); assert.equal(students.length, 3);
  const of = async (s: string) => { const [r] = (await view(s)).sessions; return [students.find((x) => x.id === s)!.grades, r.schoolYear, r.grade, r.wrong]; };
  assert.deepEqual(await of(a), [{ 2027: '고1', 2028: '고2' }, 2027, '고1', [1]]);
  assert.deepEqual(await of(b), [{ 2028: '고1' }, 2028, '고1', [2]]);
  assert.deepEqual(await of(c), [{ 2027: '고2' }, 2027, '고2', [3]], '선생님이 정한 학년이 먼저');
  // 이름을 고친 뒤에도 같은 학생에게
  await send({ op: 'student-rename', id: b, rev: 1, name: '바시험', tag: '' });
  note('다시험', '2027-12-21', [900]); assert.equal((await link()).linked, 1);
  assert.equal((await view(b)).sessions.length, 2);
});

test('직접 넣은 기록과 겹치면 두 번 세지 않는다(먼저 넣었든 나중에 넣었든)', { skip }, async () => {
  const s = await add('나시험');
  await send({ op: 'record-add', id: id(), input: typed(s, '2027-12-10', range(1, 20), [3, 7, 9]) }, s);
  note('나시험', '2027-12-10', [3, 7, 9]); note('나시험', '2027-12-11', [3, 12]);
  assert.equal((await link()).linked, 1);
  const got = (await view(s)).sessions;
  assert.deepEqual(wrongs(got), ['12-10 3', '12-10 7', '12-10 9', '12-11 12']);
  assert.deepEqual(eventsOf(got).filter((e) => e.date === '2027-12-11').length, 1);
  note('나시험', '2027-12-20', [300, 310]); await link();
  await send({ op: 'record-add', id: id(), input: typed(s, '2027-12-20', range(300, 312), [300, 305, 310]) }, s);
  assert.deepEqual(eventsOf((await view(s)).sessions).filter((e) => e.date === '2027-12-20').length, 13);
});

test('학년이 없거나 같은 이름이 둘이면 넣지 않고, 한 번 고르면 다음부터 저절로', { skip }, async () => {
  note('나시험', '2027-11-20', [1], { grade: '' });
  let got = await link();
  assert.deepEqual([got.linked, got.left.map((x) => [x.why, x.needGrade]), (await view()).students.length], [0, [['grade', true]], 0]);
  got = await link({ key: '나시험', student: 'new', grade: '고2' });
  assert.deepEqual([got.linked, got.left, (await only()).sessions[0].grade], [1, [], '고2']);
  const twin = await add('나시험', { tag: '도농' });
  note('나시험', '2027-12-01', [50]); note('나시험(도농)', '2027-12-02', [60]);
  got = await link();
  assert.deepEqual([got.linked, got.left.map((x) => [x.name, x.why, x.notes])], [1, [['나시험', 'same', 1]]]);
  assert.deepEqual((await view(twin)).sessions.map((x) => x.wrong), [[60]]);
  assert.equal((await link({ key: '나시험', student: twin })).linked, 1);
  note('나시험', '2027-12-03', [70]);
  assert.deepEqual(await link(), { linked: 1, left: [], otherBooks: 0 });
  assert.deepEqual((await view(twin)).sessions.map((x) => x.wrong), [[50], [60], [70]]);
  assert.equal((await linkRoute.POST(at('link', { key: '나시험', student: id() }))).status, 200, '이을 것이 없으면 아무 일도 없다');
  for (const bad of [{ key: 'a', student: 'x' }, { key: '', student: 'new' }, { key: 'a', student: 'new', grade: '중3' }]) assert.equal((await linkRoute.POST(at('link', bad))).status, 400);
});

test('잇지 않기로 하면 다시 묻지 않고 어디에도 보이지 않는다', { skip }, async () => {
  await add('나시험'); await add('나시험', { tag: '도농' }); note('나시험', '2027-12-01', [50]);
  assert.equal((await link()).left.length, 1);
  assert.deepEqual(await link({ key: '나시험', student: 'skip' }), { linked: 0, left: [], otherBooks: 0 });
  assert.deepEqual(await link(), { linked: 0, left: [], otherBooks: 0 });
  const now = await view(); assert.deepEqual([now.students.length, now.counts], [2, []]);
});

test('고쟁이 공통수학2: 색인이 올라오기 전에는 건수만 세고 아무것도 쓰지 않으며, 올라온 뒤 열면 저절로 이어진다', { skip }, async () => {
  const { linkNotes } = await import('../../lib/tracking/server/link.ts'), GO2 = 'gojaengi-common-math-2', ctx = { url: fake.url, secretKey: 's' };
  note('나시험', '2027-11-20', [19, 24, 700], { textbook: GO2 }); note('나시험', '2027-11-21', [3], { textbook: CM1 });
  const numbers = (book: number) => async (t: string) => (t === CM1 ? new Set(range(1, 1883)) : t === GO2 && book ? new Set(range(1, book)) : undefined);
  assert.deepEqual(await linkNotes(ctx, numbers(0)), { linked: 1, left: [], otherBooks: 1 });
  assert.deepEqual((await only()).sessions.map((s) => s.textbook), [CM1]);
  assert.deepEqual(await linkNotes(ctx, numbers(724)), { linked: 1, left: [], otherBooks: 0 });
  assert.deepEqual((await only()).sessions.filter((s) => s.textbook === GO2).map((s) => [s.date, s.wrong]), [['2027-11-20', [19, 24, 700]]]);
  assert.equal((await linkNotes(ctx, numbers(724))).linked, 0);
});

test('오답추적에 없는 교재는 건수만', { skip }, async () => {
  note('나시험', '2027-12-01', [1, 2], { textbook: 'ssen-common-math-1' }); note('나시험', '2027-12-02', [1], { textbook: 'blacklabel-middle-2-2' });
  assert.deepEqual(await link(), { linked: 0, left: [], otherBooks: 2 });
  assert.equal((await view()).students.length, 0);
});

test('오답추적에서 넘긴 번호로 만든 오답노트는 틀린 것으로 세지 않고, 뽑은 날만 남는다', { skip }, async () => {
  const s = await add('나시험'), twin = await add('나시험', { tag: '도농' });
  assert.ok(twin);
  const { handedBatch } = await import('../../lib/tracking/handoff.ts');
  note('나시험', '2027-12-05', [10, 11], { batch: handedBatch(s)! });
  note('나시험(도농)', '2027-12-06', [10]);
  assert.deepEqual(await link(), { linked: 1, left: [], otherBooks: 0 });
  assert.deepEqual((await view(s)).sessions, []);
  const dates = async (student: string) => ((await (await issuedRoute.GET(at(`issued?student=${student}&textbook=${CM1}`))).json()) as { dates: object }).dates;
  assert.deepEqual([await dates(s), await dates(twin)], [{ '0010': '2027-12-05', '0011': '2027-12-05' }, { '0010': '2027-12-06' }]);
});

test('잇다가 저장소가 끊겨도 화면은 열리고, 다음에 열 때 채워진다', { skip }, async () => {
  note('나시험', '2027-11-20', [1, 5]);
  const real = globalThis.fetch;
  globalThis.fetch = (url, init) => (init?.method === 'POST' && String(url).includes('/tracking_records') ? Promise.reject(new Error('off')) : real(url, init));
  try { assert.equal((await linkRoute.POST(at('link', {}))).status, 502); assert.equal((await records.GET(at('records'))).status, 200); } finally { globalThis.fetch = real; }
  assert.equal((await link()).linked, 1);
  assert.equal((await only()).sessions.length, 1);
});

// ── 2027 부터 새로 시작(선생님 2027-01-01) ──
/** 시작 전에 쓰던 학생: 2026 학년과 2026 기록이 표에 있다 */
function past(name: string, grade = '고1', tag = '') {
  const student = id(), { tracking_students, tracking_grades, tracking_records } = fake.db.data;
  tracking_students.push({ id: student, name, tag, name_key: name.replace(/\s/g, ''), tag_key: tag, rev: 1 } as never);
  tracking_grades.push({ student_id: student, school_year: 2026, grade } as never);
  tracking_records.push({ id: id(), student_id: student, rev: 1, solved_on: '2026-12-30', school_year: 2026, grade, textbook: CM1, solved: [1, 2, 3], wrong: [2], retry: [], skipped: [], ticked: null, method: 'typed', content_hash: student, created_at: '2026-12-30T00:00:00+00:00', updated_at: null } as never);
  return student;
}
const tables = () => structuredClone([fake.db.data.tracking_students, fake.db.data.tracking_grades, fake.db.data.tracking_records]) as unknown as Record<string, unknown>[][];

test('2026 학생과 기록은 화면과 셈에 나오지 않고 표에는 그대로 있으며, 2026 오답노트는 잇지도 묻지도 않는다', { skip }, async () => {
  const old = past('나시험'), before = tables();
  note('나시험', '2026-12-31', [9]); note('다시험', '2026-12-31', [5]); note('라시험', '2026-11-20', [7], { grade: '' }); note('마시험', '2026-12-31', [1], { textbook: 'ssen-common-math-1' });
  assert.deepEqual(await link(), { linked: 0, left: [], otherBooks: 0 });
  for (const s of ['', old]) assert.deepEqual(await view(s), { students: [], counts: [], sessions: [], sheets: [] });
  assert.deepEqual(tables(), before);
});

test('2027 오답노트: 처음 보는 학생은 적은 학년으로 새로, 2026 학생과 이름이 같으면 그 학생에 오답노트에 적은 학년이 붙는다', { skip }, async () => {
  const old = past('나시험', '고1'), before = tables();
  note('나시험', '2027-01-02', [9], { grade: '2학년' }); note('다시험', '2027-01-02', [5], { grade: '3학년' }); note('나시험', '2026-12-31', [700]);
  const both = await Promise.all([link(), link()]); // 두 창에서 함께 열어도
  assert.deepEqual([both.reduce((n, r) => n + r.linked, 0), both.flatMap((r) => r.left)], [2, []]);
  const { students, counts } = await view();
  assert.deepEqual(students.map((s) => [s.name, s.grades, s.id === old]).sort(), [['나시험', { 2027: '고2' }, true], ['다시험', { 2027: '고3' }, false]]);
  assert.deepEqual(counts.map((c) => [c.schoolYear, c.records]), [[2027, 1], [2027, 1]]);
  assert.deepEqual((await view(old)).sessions.map((s) => [s.date, s.grade, s.wrong]), [['2027-01-02', '고2', [9]]]);
  tables().forEach((rows, i) => assert.deepEqual(rows.slice(0, before[i].length), before[i])); // 옛 줄은 그대로
});

test('감춰진 학생의 이름을 손으로 넣으면 막히지 않고 그 학생이 나온다. 이미 2027 에 있는 이름은 구분할 말을 묻는다', { skip }, async () => {
  const old = past('나시험'), sent = id(), input = { op: 'student-add', id: sent, name: '나 시험', tag: '', schoolYear: 2027, grade: '고2' };
  const made = await send(input, sent);
  assert.deepEqual([made.status, made.view.students.map((s) => [s.id, s.grades]), fake.db.data.tracking_students.length], [200, [[old, { 2027: '고2' }]], 1]);
  const again = await send({ ...input, id: id() }); assert.equal(again.status, 409); assert.match(again.error, /이미 있습니다.*구분할 말/);
  assert.equal((await send({ ...input, id: id(), tag: '도농' })).status, 200);
  note('나시험', '2027-01-03', [9]); const { left } = await link(); assert.deepEqual(left.map((x) => [x.why, x.past]), [['same', undefined]]); // 2027 에 둘이면 전처럼 묻는다
  // 잘못 넣어 빼면 다시 감춰질 뿐 2026 것은 그대로
  assert.equal((await send({ op: 'student-remove', id: old })).status, 200);
  assert.deepEqual([(await view()).students.map((s) => s.tag), fake.db.data.tracking_grades.filter((g) => g.student_id === old).map((g) => g.school_year), fake.db.data.tracking_records.length], [['도농'], [2026], 1]);
  // 감춰진 이름으로 고치는 것은 까닭을 말하며 막는다
  const other = await add('바시험'); const named = await send({ op: 'student-rename', id: other, rev: 1, name: '나시험', tag: '' });
  assert.equal(named.status, 409); assert.match(named.error, /2026년 학생에게 있는 이름/);
});

test('기록이 생긴 학생은 2026 에 있던 학생이라도 뺄 수 없다', { skip }, async () => {
  const old = past('나시험'); note('나시험', '2027-01-02', [9]); await link();
  const res = await send({ op: 'student-remove', id: old }); assert.equal(res.status, 409); assert.deepEqual((await view()).students.map((s) => s.grades), [{ 2027: '고1' }]);
});

test('학년 없는 2027 오답노트: 감춰진 학생이면 그 학생을 고를 수 있게 알리고, 같은 이름이 둘 감춰져 있으면 둘 다', { skip }, async () => {
  const old = past('나시험', '고2'); note('나시험', '2027-01-02', [9], { grade: '' }); note('다시험', '2027-01-02', [5], { grade: '' });
  const { linked, left } = await link();
  assert.deepEqual([linked, left.map((x) => [x.name, x.why, x.needGrade, x.studentId, x.past])], [0, [['나시험', 'grade', true, old, [{ id: old, name: '나시험' }]], ['다시험', 'grade', true, undefined, undefined]]]);
  assert.equal((await link({ key: '나시험', student: old, grade: '고3' })).linked, 1);
  assert.deepEqual((await view(old)).students.map((s) => s.grades), [{ 2027: '고3' }]);
  const a = past('라시험'), b = past('라시험', '고2', '도농'); note('라시험', '2027-01-02', [7]);
  const two = (await link()).left.find((x) => x.name === '라시험')!;
  assert.deepEqual([two.why, two.needGrade, two.past?.map((x) => x.id).sort()], ['same', false, [a, b].sort()]);
  assert.equal((await link({ key: '라시험', student: b })).linked, 1); note('라시험', '2027-01-04', [8]); assert.equal((await link()).linked, 1);
  assert.deepEqual((await view(b)).sessions.map((s) => s.wrong), [[7], [8]]);
});

test('2026 에 뺀 학생 이름이라도 2027 오답노트를 만들면 묻지 않고 새로 등록된다', { skip }, async () => {
  const gone = past('나시험'); Object.assign(fake.db.data.tracking_students[0], { tag_key: `~removed~${gone}` });
  note('나시험', '2027-01-02', [9]); assert.deepEqual(await link(), { linked: 1, left: [], otherBooks: 0 });
  const { students } = await view(); assert.deepEqual(students.map((s) => [s.id === gone, s.grades]), [[false, { 2027: '고1' }]]);
});

test('2026 날짜나 2026 학년으로는 저장되지 않는다', { skip }, async () => {
  const s = await add('나시험'), save = (more: Partial<RecordInput>) => send({ op: 'record-add', id: id(), input: typed(s, '2027-01-01', [1, 2], [1], more) }, s);
  const early = await save({ date: '2026-12-31' }); assert.equal(early.status, 400); assert.match(early.error, /2027년 1월 1일부터/);
  assert.equal((await save({ schoolYear: 2026 })).status, 400); assert.equal((await save({})).status, 200);
  for (const op of [{ op: 'student-add', id: id(), name: '다시험', tag: '', schoolYear: 2026, grade: '고1' }, { op: 'grade', id: s, schoolYear: 2026, grade: '고1' }]) assert.equal((await send(op)).status, 400);
});
