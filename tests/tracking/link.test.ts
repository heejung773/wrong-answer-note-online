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
  const created_at = new Date(Date.parse(`${date}T03:00:00Z`) + ++clock * 1000).toISOString();
  fake.db.data.wrong_answer_records.push(...(numbers.map((n) => ({ id: id(), source, batch_id: batch, student_name: name, student_name_raw: name, student_key: name.replace(/\s/g, ''), grade, textbook, problem_key: String(n).padStart(4, '0'), problem_number: n, recorded_on: date, created_at })) as never[]));
  return batch;
}
const only = async () => { const { students } = await view(); assert.equal(students.length, 1); return (await view(students[0].id)); };
const add = async (name: string, more = {}) => { const student = id(); await send({ op: 'student-add', id: student, name, tag: '', schoolYear: 2026, grade: '고1', ...more }); return student; };
const typed = (studentId: string, date: string, solved: number[], wrong: number[], more: Partial<RecordInput> = {}): RecordInput => ({ studentId, schoolYear: 2026, grade: '고1', date, textbook: CM1, solved, wrong, retry: [], skipped: [], method: 'typed', ...more });
const wrongs = (sessions: Session[]) => eventsOf(sessions).filter((e) => e.result === 'wrong').map((e) => `${e.date.slice(5)} ${e.number}`);

test('아무것도 하지 않아도 학생과 기록이 생기고, 몇 번을 열어도 한 번만 이어진다', { skip }, async () => {
  assert.equal((await linkRoute.POST(at('link', {}, 'x'))).status, 401);
  note('나시험', '2026-11-20', [9, 12, 688, 700]); note('나시험', '2026-11-20', [5], { source: 'test' });
  assert.deepEqual(await link(), { linked: 1, left: [], otherBooks: 0 });
  const { students: [s], sessions: [r], counts } = await only();
  assert.deepEqual([s.name, s.grades, counts[0].records], ['나시험', { 2026: '고1' }, 1]);
  assert.deepEqual([r.date, r.schoolYear, r.grade, r.wrong, r.retry, r.solved, fromNote(r.id)], ['2026-11-20', 2026, '고1', [9, 12, 688, 700], [], [...range(9, 12), ...range(688, 700)], true]);
  assert.equal((await link()).linked, 0);
  assert.equal((await only()).sessions.length, 1);
  assert.ok(fake.log.filter((x) => x.path.includes('wrong_answer_records')).every((x) => x.method === 'GET'), '오답노트 표는 읽기만');
});

test('두 창에서 함께 열어도 한 번만', { skip }, async () => {
  for (const name of ['나시험', '다시험', '라시험']) { note(name, '2026-11-20', [1, 5]); note(name, '2026-11-25', [8]); }
  const both = await Promise.all([link(), link(), link()]);
  assert.equal(both.reduce((n, r) => n + r.linked, 0), 6);
  assert.deepEqual([fake.db.data.tracking_students.length, fake.db.data.tracking_records.length, fake.db.data.tracking_grades.length], [3, 6, 3]);
});

test('이름 끝 숫자 괄호는 같은 학생, 글자 괄호는 다른 학생. 같은 번호는 먼저 날짜에 한 번만', { skip }, async () => {
  const first = range(1003, 1162, 3); // 54문항
  note('나시험', '2026-11-20', first);
  note('나시험(1)', '2026-12-04', first.slice(0, 24)); note('나시험 (2)', '2026-12-04', range(1200, 1246, 2)); // 24문항씩
  note('나시험(평내)', '2026-12-04', [3]);
  assert.equal((await link()).linked, 3);
  const { students } = await view(), me = students.find((s) => s.name === '나시험')!;
  assert.deepEqual(students.map((s) => s.name).sort(), ['나시험', '나시험(평내)']);
  const { sessions, counts } = await view(me.id);
  assert.deepEqual(sessions.map((s) => [s.date, s.wrong.length]), [['2026-11-20', 54], ['2026-12-04', 24]], '모두 겹친 (1) 은 보이지 않는다');
  assert.equal(counts.find((c) => c.studentId === me.id)!.records, 2);
  assert.equal(wrongs(sessions).length, 78);
});

test('지운 기록은 살아나지 않고, 되돌리기는 되고, 고친 것은 덮어쓰지 않는다', { skip }, async () => {
  note('나시험', '2026-11-20', [1, 5]); note('나시험', '2026-11-21', [100]);
  await link();
  const { students: [s], sessions: [a, b] } = await only();
  const gone = await send({ op: 'record-remove', id: a.id, rev: a.rev, studentId: s.id }, s.id);
  assert.deepEqual([gone.status, gone.view.sessions.length, gone.view.counts[0].records], [200, 1, 1]);
  const { id: _id, rev: _rev, createdAt, ...input } = a;
  assert.equal((await link()).linked, 0);
  const back = await send({ op: 'record-add', id: a.id, input, createdAt }, s.id);
  assert.deepEqual([back.status, back.view.sessions.length, back.view.sessions[0].wrong, back.view.sessions[0].createdAt], [200, 2, [1, 5], createdAt]);
  const edit = await send({ op: 'record-edit', id: b.id, rev: 1, input: typed(s.id, '2026-11-21', [100, 101], [101]) }, s.id);
  assert.equal(edit.status, 200);
  assert.equal((await link()).linked, 0);
  assert.deepEqual((await view(s.id)).sessions.find((x) => x.id === b.id)!.wrong, [101]);
  const again = (await view(s.id)).sessions.find((x) => x.id === a.id)!;
  assert.equal((await send({ op: 'record-remove', id: a.id, rev: again.rev, studentId: s.id }, s.id)).view.sessions.length, 1);
  note('나시험', '2026-12-01', [1]); // 지운 뒤 새로 만든 오답노트는 센다
  assert.equal((await link()).linked, 1);
});

test('뺀 학생은 저절로 다시 생기지 않고, 새 오답노트가 생기면 물어본다', { skip }, async () => {
  note('나시험', '2026-11-20', [1, 5]);
  await link();
  const { students: [s], sessions: [r] } = await only();
  assert.equal((await send({ op: 'student-remove', id: s.id })).status, 409, '기록이 있으면 못 뺀다');
  await send({ op: 'record-remove', id: r.id, rev: r.rev, studentId: s.id }, s.id);
  assert.equal((await send({ op: 'student-remove', id: s.id })).status, 200);
  assert.deepEqual([(await link()).left, (await view()).students, (await view()).counts], [[], [], []]);
  note('나시험', '2026-12-10', [7]);
  const { linked, left } = await link();
  assert.deepEqual([linked, left.map((x) => [x.name, x.why, x.notes, x.numbers, x.needGrade])], [0, [['나시험', 'removed', 1, 1, false]]]);
  assert.deepEqual(await link({ key: left[0].key, student: 'new' }), { linked: 1, left: [], otherBooks: 0 });
  const now = await only();
  assert.notEqual(now.students[0].id, s.id); assert.deepEqual(now.sessions.map((x) => x.wrong), [[7]]);
  // 손으로 넣은 학생을 뺀 것도 같다
  const other = await add('다시험'); await send({ op: 'student-remove', id: other });
  assert.equal((await send({ op: 'student-add', id: id(), name: '다시험', tag: '', schoolYear: 2026, grade: '고1' })).status, 200, '같은 이름을 다시 넣을 수 있다');
});

test('손으로 넣은 학생에게 이어진다: 이름만 같으면, 그해 학년이 없으면 채우고, 이듬해 학생으로 넣어 둔 예비 학년이면 그 학년으로', { skip }, async () => {
  const a = await add('나 시험', { schoolYear: 2027, grade: '고2' }), b = await add('다시험', { schoolYear: 2027, grade: '고1' }), c = await add('라시험', { grade: '고2' });
  note('나시험', '2026-12-20', [1]); note('다시험', '2026-12-20', [2]); note('라시험', '2026-12-20', [3]);
  assert.equal((await link()).linked, 3);
  const { students } = await view(); assert.equal(students.length, 3);
  const of = async (s: string) => { const [r] = (await view(s)).sessions; return [students.find((x) => x.id === s)!.grades, r.schoolYear, r.grade, r.wrong]; };
  assert.deepEqual(await of(a), [{ 2026: '고1', 2027: '고2' }, 2026, '고1', [1]]);
  assert.deepEqual(await of(b), [{ 2027: '고1' }, 2027, '고1', [2]]);
  assert.deepEqual(await of(c), [{ 2026: '고2' }, 2026, '고2', [3]], '선생님이 정한 학년이 먼저');
  // 이름을 고친 뒤에도 같은 학생에게
  await send({ op: 'student-rename', id: b, rev: 1, name: '바시험', tag: '' });
  note('다시험', '2026-12-21', [900]); assert.equal((await link()).linked, 1);
  assert.equal((await view(b)).sessions.length, 2);
});

test('직접 넣은 기록과 겹치면 두 번 세지 않는다(먼저 넣었든 나중에 넣었든)', { skip }, async () => {
  const s = await add('나시험');
  await send({ op: 'record-add', id: id(), input: typed(s, '2026-12-10', range(1, 20), [3, 7], { retry: [9] }) }, s);
  note('나시험', '2026-12-10', [3, 7, 9]); note('나시험', '2026-12-11', [3, 12]);
  assert.equal((await link()).linked, 1);
  const got = (await view(s)).sessions;
  assert.deepEqual(wrongs(got), ['12-10 3', '12-10 7', '12-11 12']);
  assert.deepEqual(eventsOf(got).filter((e) => e.date === '2026-12-11').length, 1);
  note('나시험', '2026-12-20', [300, 310]); await link();
  await send({ op: 'record-add', id: id(), input: typed(s, '2026-12-20', range(300, 312), [300, 305, 310]) }, s);
  assert.deepEqual(eventsOf((await view(s)).sessions).filter((e) => e.date === '2026-12-20').length, 13);
});

test('학년이 없거나 같은 이름이 둘이면 넣지 않고, 한 번 고르면 다음부터 저절로', { skip }, async () => {
  note('나시험', '2026-11-20', [1], { grade: '' });
  let got = await link();
  assert.deepEqual([got.linked, got.left.map((x) => [x.why, x.needGrade]), (await view()).students.length], [0, [['grade', true]], 0]);
  got = await link({ key: '나시험', student: 'new', grade: '고2' });
  assert.deepEqual([got.linked, got.left, (await only()).sessions[0].grade], [1, [], '고2']);
  const twin = await add('나시험', { tag: '도농' });
  note('나시험', '2026-12-01', [50]); note('나시험(도농)', '2026-12-02', [60]);
  got = await link();
  assert.deepEqual([got.linked, got.left.map((x) => [x.name, x.why, x.notes])], [1, [['나시험', 'same', 1]]]);
  assert.deepEqual((await view(twin)).sessions.map((x) => x.wrong), [[60]]);
  assert.equal((await link({ key: '나시험', student: twin })).linked, 1);
  note('나시험', '2026-12-03', [70]);
  assert.deepEqual(await link(), { linked: 1, left: [], otherBooks: 0 });
  assert.deepEqual((await view(twin)).sessions.map((x) => x.wrong), [[50], [60], [70]]);
  assert.equal((await linkRoute.POST(at('link', { key: '나시험', student: id() }))).status, 200, '이을 것이 없으면 아무 일도 없다');
  for (const bad of [{ key: 'a', student: 'x' }, { key: '', student: 'new' }, { key: 'a', student: 'new', grade: '중3' }]) assert.equal((await linkRoute.POST(at('link', bad))).status, 400);
});

test('잇지 않기로 하면 다시 묻지 않고 어디에도 보이지 않는다', { skip }, async () => {
  await add('나시험'); await add('나시험', { tag: '도농' }); note('나시험', '2026-12-01', [50]);
  assert.equal((await link()).left.length, 1);
  assert.deepEqual(await link({ key: '나시험', student: 'skip' }), { linked: 0, left: [], otherBooks: 0 });
  assert.deepEqual(await link(), { linked: 0, left: [], otherBooks: 0 });
  const now = await view(); assert.deepEqual([now.students.length, now.counts], [2, []]);
});

test('고쟁이 공통수학2: 색인이 올라오기 전에는 건수만 세고 아무것도 쓰지 않으며, 올라온 뒤 열면 저절로 이어진다', { skip }, async () => {
  const { linkNotes } = await import('../../lib/tracking/server/link.ts'), GO2 = 'gojaengi-common-math-2', ctx = { url: fake.url, secretKey: 's' };
  note('나시험', '2026-11-20', [19, 24, 700], { textbook: GO2 }); note('나시험', '2026-11-21', [3], { textbook: CM1 });
  const numbers = (book: number) => async (t: string) => (t === CM1 ? new Set(range(1, 1883)) : t === GO2 && book ? new Set(range(1, book)) : undefined);
  assert.deepEqual(await linkNotes(ctx, numbers(0)), { linked: 1, left: [], otherBooks: 1 });
  assert.deepEqual((await only()).sessions.map((s) => s.textbook), [CM1]);
  assert.deepEqual(await linkNotes(ctx, numbers(724)), { linked: 1, left: [], otherBooks: 0 });
  assert.deepEqual((await only()).sessions.filter((s) => s.textbook === GO2).map((s) => [s.date, s.wrong]), [['2026-11-20', [19, 24, 700]]]);
  assert.equal((await linkNotes(ctx, numbers(724))).linked, 0);
});

test('오답추적에 없는 교재는 건수만', { skip }, async () => {
  note('나시험', '2026-12-01', [1, 2], { textbook: 'ssen-common-math-1' }); note('나시험', '2026-12-02', [1], { textbook: 'blacklabel-middle-2-2' });
  assert.deepEqual(await link(), { linked: 0, left: [], otherBooks: 2 });
  assert.equal((await view()).students.length, 0);
});

test('오답추적에서 넘긴 번호로 만든 오답노트는 틀린 것으로 세지 않고, 뽑은 날만 남는다', { skip }, async () => {
  const s = await add('나시험'), twin = await add('나시험', { tag: '도농' });
  assert.ok(twin);
  const { handedBatch } = await import('../../lib/tracking/handoff.ts');
  note('나시험', '2026-12-05', [10, 11], { batch: handedBatch(s)! });
  note('나시험(도농)', '2026-12-06', [10]);
  assert.deepEqual(await link(), { linked: 1, left: [], otherBooks: 0 });
  assert.deepEqual((await view(s)).sessions, []);
  const dates = async (student: string) => ((await (await issuedRoute.GET(at(`issued?student=${student}&textbook=${CM1}`))).json()) as { dates: object }).dates;
  assert.deepEqual([await dates(s), await dates(twin)], [{ '0010': '2026-12-05', '0011': '2026-12-05' }, { '0010': '2026-12-06' }]);
});

test('잇다가 저장소가 끊겨도 화면은 열리고, 다음에 열 때 채워진다', { skip }, async () => {
  note('나시험', '2026-11-20', [1, 5]);
  const real = globalThis.fetch;
  globalThis.fetch = (url, init) => (init?.method === 'POST' && String(url).includes('/tracking_records') ? Promise.reject(new Error('off')) : real(url, init));
  try { assert.equal((await linkRoute.POST(at('link', {}))).status, 502); assert.equal((await records.GET(at('records'))).status, 200); } finally { globalThis.fetch = real; }
  assert.equal((await link()).linked, 1);
  assert.equal((await only()).sessions.length, 1);
});
