/** 저장·읽기 API 를 가짜 Supabase 로 끝까지 불러 본다. 진짜 Supabase 에는 닿지 않는다. */
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { LOCAL_TOKEN, startFakeSupabase } from '../../scripts/tracking_local/fake_supabase.mjs';
import type { Op, StoreView } from '../../lib/tracking/ops.ts';
import { openCatalog, type IndexFile } from '../../lib/tracking/catalog.ts';
import { judge } from '../../lib/tracking/judge.ts';
import { eventsOf, missedIn, type RecordInput } from '../../lib/tracking/records.ts';
import { redoList } from '../../lib/tracking/recommend.ts';

const skip = existsSync(path.join(import.meta.dirname, '..', '..', 'data', 'tracking', 'algebra.json')) ? false : 'data/tracking 이 없음(npm run tracking:index)';
type Fake = Awaited<ReturnType<typeof startFakeSupabase>>;
type Handler = (request: Request) => Promise<Response>;
let fake: Fake, records: { GET: Handler; POST: Handler }, index: { GET: Handler }, image: { GET: Handler }, issued: { GET: Handler };

const use = async (options: Parameters<typeof startFakeSupabase>[0] = {}) => {
  await fake?.close();
  fake = await startFakeSupabase(options);
  process.env.NEXT_PUBLIC_SUPABASE_URL = fake.url;
};
before(async () => {
  Object.assign(process.env, {
    NEXT_PUBLIC_TRACKING_ENABLED: '1', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'p', SUPABASE_SECRET_KEY: 's',
    R2_ENDPOINT_URL: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com', R2_BUCKET: 'textbook-problems', R2_ACCESS_KEY_ID: 'AKIDEXAMPLE', R2_SECRET_ACCESS_KEY: 'example-secret',
  });
  records = await import('../../app/api/tracking/records/route.ts');
  index = await import('../../app/api/tracking/index/[file]/route.ts');
  image = await import('../../app/api/tracking/image/route.ts');
  issued = await import('../../app/api/tracking/issued/route.ts');
});
beforeEach(() => use());
after(() => fake.close());

const at = (p: string, init: RequestInit = {}, token: string | null = LOCAL_TOKEN) => new Request(`http://site/api/tracking/${p}`, { ...init, headers: token ? { authorization: `Bearer ${token}`, ...init.headers } : {} });
const view = async (student = ''): Promise<StoreView> => (await records.GET(at(`records${student && `?student=${student}`}`))).json();
async function send(op: Op | object, student = '') {
  const res = await records.POST(at(`records${student && `?student=${student}`}`, { method: 'POST', body: JSON.stringify(op) }));
  const body = (await res.json()) as { view: StoreView; error: string };
  return { status: res.status, ...body };
}
const id = () => crypto.randomUUID();
async function add(name: string, tag = '', grade = '고2') {
  const student = id();
  const res = await send({ op: 'student-add', id: student, name, tag, schoolYear: 2027, grade }, student);
  return { student, ...res };
}
const input = (studentId: string, more: Partial<RecordInput> = {}): RecordInput =>
  ({ studentId, schoolYear: 2027, grade: '고2', date: '2027-12-26', textbook: 'synergy-algebra', solved: [1, 2, 3, 4, 5], wrong: [2, 3], skipped: [5], method: 'typed', ...more });

test('로그인하지 않으면 모든 주소가 막히고, 표는 부르지도 않는다', async () => {
  for (const token of [null, 'someone-else']) {
    const calls = [records.GET(at('records', {}, token)), records.POST(at('records', { method: 'POST', body: '{}' }, token)), index.GET(at('index/algebra', {}, token)), image.GET(at('image?textbook=synergy-algebra&key=0001', {}, token)), issued.GET(at('issued', {}, token))];
    for (const res of await Promise.all(calls)) { assert.equal(res.status, 401); assert.doesNotMatch(await res.text(), /problems|X-Amz/); }
  }
  assert.ok(fake.log.every((x) => x.path === '/auth/v1/user'));
});

test('내신·모의고사: 표는 그대로, 시험 이름으로 저장하고 없는 시험·선택과목 없는 모의고사는 막는다', { skip }, async () => {
  const { student } = await add('가상 시험');
  const save = (textbook: string, solved: number[], wrong: number[]) => send({ op: 'record-add', id: id(), input: input(student, { textbook, solved, wrong, skipped: [] }) }, student);
  const good = await save('naesin/동화고2_2026_1학기중간', [1, 2, 3], [3]);
  assert.deepEqual([good.status, good.view.sessions[0].textbook, good.view.sessions[0].wrong], [200, 'naesin/동화고2_2026_1학기중간', [3]]);
  assert.equal((await save('mock/고3_2026-09_모평/기하', [1, 30], [30])).status, 200);
  assert.equal((await save('mock/고1_2022-06_학평', [1, 30], [30])).status, 200);
  for (const [name, n] of [['mock/고1_2022-06_학평/확통', 1], ['mock/고1_2026-03_학평', 1], ['naesin/없는고1_2026_1학기중간', 1], ['naesin/동화고2_2026_1학기중간', 99], ['mock/고3_2026-09_모평', 1], ['mock/고3_2026-09_모평/국어', 1], ['naesin', 1], ['mock', 1]] as const) assert.equal((await save(name, [n], [])).status, 409, `${name} ${n}`);
  assert.equal((await view(student)).sessions.length, 3);
});

test('시험 색인은 문제 글과 함께 주지 않고, 시험 문항은 그림 주소나 문제 글로', { skip }, async () => {
  for (const p of ['index/exams-naesin', 'index/exams-mock']) assert.equal((await index.GET(at(p, {}, null))).status, 401);
  const file = await (await index.GET(at('index/exams-naesin'))).json() as { texts?: object; exams: { id: string; image: string }[] };
  assert.equal(file.texts, undefined);
  const get = async (textbook: string, key: string) => { const res = await image.GET(at(`image?textbook=${encodeURIComponent(textbook)}&key=${key}`)); return { status: res.status, ...(await res.json()) as { url?: string; text?: string } }; };
  assert.match((await get('naesin/동화고2_2026_1학기중간', '0007')).url!, /\/textbook-problems\/naesin\/twin\/donghwa2-2026-1mid\/q07\.png\?/);
  assert.match((await get('mock/고3_2026-09_모평', '0012')).url!, /\/mock\/g3_2026-09_mo\/common_12\.png\?/);
  assert.match((await get('mock/고3_2026-09_모평', '0025')).url!, /stat_25\.png\?/);
  assert.match((await get('mock/고1_2022-06_학평', '0028')).url!, /\/mock\/g1_2022-06_hp\/common_28\.png\?/);
  const bare = file.exams.find((e) => !e.image);
  if (bare) assert.ok((await get(`naesin/${bare.id}`, '0001')).text!.length > 10);
  assert.equal((await get('naesin/동화고2_2026_1학기중간', '0099')).status, 404);
  assert.equal((await get('naesin/../0001', '0001')).status, 404);
});

test('학생 → 기록 → 고치기 → 지우기, 맞음은 저장하지 않는다', { skip }, async () => {
  const { student, view: first } = await add('가상 하나');
  assert.deepEqual([first.students[0].name, first.students[0].key, first.students[0].grades], ['가상 하나', '가상하나', { 2027: '고2' }]);
  const record = id();
  const saved = await send({ op: 'record-add', id: record, input: input(student) }, student);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.view.counts, [{ studentId: student, schoolYear: 2027, grade: '고2', records: 1 }]);
  const [s] = saved.view.sessions;
  assert.deepEqual([s.solved, s.wrong, s.skipped, s.method, s.rev, 'ticked' in s, 'retry' in s], [[1, 2, 3, 4, 5], [2, 3], [5], 'typed', 1, false, false]);
  const fixed = await send({ op: 'record-edit', id: record, rev: 1, input: input(student, { wrong: [2, 4] }) }, student);
  assert.deepEqual([fixed.view.sessions[0].wrong, fixed.view.sessions[0].rev, fixed.view.sessions[0].createdAt], [[2, 4], 2, s.createdAt]);
  assert.equal((await send({ op: 'student-remove', id: student })).error, '기록이 있는 학생은 뺄 수 없습니다.');
  const gone = await send({ op: 'record-remove', id: record, rev: 2, studentId: student }, student);
  assert.equal(gone.view.sessions.length, 0);
  // 되돌리기: 처음 넣은 때를 그대로 살린다
  const back = await send({ op: 'record-add', id: record, input: input(student), createdAt: s.createdAt }, student);
  assert.equal(back.view.sessions[0].createdAt, s.createdAt);
});

test('채점 PDF 로 읽은 기록(method pdf, ticked)도 같은 모양으로 들어간다', { skip }, async () => {
  const { student } = await add('가상A');
  const res = await send({ op: 'record-add', id: id(), input: { ...input(student, { method: 'pdf', wrong: [2], ticked: [4] }), retry: [3, 4] } }, student);
  const [s] = res.view.sessions, [row] = fake.db.data.tracking_records;
  assert.deepEqual([s.method, s.ticked, s.wrong], ['pdf', [4], [2, 3, 4]], '세모로 읽은 것도 틀림으로 모인다');
  assert.deepEqual([row.wrong, row.retry, row.ticked], [[2, 3, 4], [], [4]]);
});

/** 2027-01-01 전에 저장된 줄: 세모가 따로 있다. content_hash 도 그때 셈 그대로 */
const oldRow = (student: string, n: number, more: object = {}) => {
  const r = { solved_on: '2027-12-26', textbook: 'synergy-algebra', solved: [1, 2, 3, 4, 5], wrong: [4], retry: [2, 3], skipped: [5], ...more };
  return { id: `10000000-0000-4000-8000-00000000000${n}`, student_id: student, rev: 1, school_year: 2027, grade: '고2', ticked: null, method: 'typed', created_at: '2027-12-26T00:00:00+00:00', updated_at: null,
    content_hash: createHash('sha256').update(JSON.stringify([r.solved_on, r.textbook, r.solved, r.wrong, r.retry, r.skipped])).digest('hex'), ...r };
};

test('옛 세모 기록: 읽을 때 틀림 하나로 합치고, 표의 줄은 고칠 때까지 그대로 둔다', { skip }, async () => {
  const { student } = await add('가상A'), old = oldRow(student, 1), untouched = oldRow(student, 2, { solved_on: '2027-12-27', retry: [2, 4] });
  fake.db.data.tracking_records.push(structuredClone(old) as never, structuredClone(untouched) as never);
  const { sessions } = await view(student);
  assert.deepEqual(sessions.map((s) => s.wrong), [[2, 3, 4], [2, 4]], '번호 차례, 겹침 없이');
  assert.ok(sessions.every((s) => !('retry' in s)));
  assert.deepEqual(fake.db.data.tracking_records, [old, untouched], '읽기만 해서는 표가 바뀌지 않는다');
  // 합치면 똑같은 기록을 새로 넣는 것은 막는다
  const again = await send({ op: 'record-add', id: id(), input: input(student, { wrong: [2, 3, 4] }) }, student);
  assert.deepEqual([again.status, /똑같은 기록/.test(again.error)], [409, true]);
  // 고치면 그 줄만 틀림 하나로 바뀐다
  const fixed = await send({ op: 'record-edit', id: old.id, rev: 1, input: input(student, { wrong: [2, 3] }) }, student);
  assert.equal(fixed.status, 200);
  const [now, other] = fake.db.data.tracking_records;
  assert.deepEqual([now.wrong, now.retry, now.rev], [[2, 3], [], 2]); assert.deepEqual(other, untouched);
});

test('세모가 없던 옛 기록은 content_hash 가 새 셈과 같아, 같은 기록이 표에서도 한 번만 들어간다', { skip }, async () => {
  const { student } = await add('가상A'), old = oldRow(student, 1, { wrong: [2, 3], retry: [] });
  await send({ op: 'record-add', id: id(), input: input(student) }, student);
  assert.equal(fake.db.data.tracking_records[0].content_hash, old.content_hash);
});

test('합치기 전과 판정이 똑같다: 옛 코드(224f18b)가 낸 결과와 견줌', async () => {
  const { index: file, students } = JSON.parse(readFileSync(path.join(import.meta.dirname, 'before-merge.json'), 'utf8')) as Golden;
  const catalog = openCatalog(file, 'synergy-algebra');
  let states = new Set<string>();
  for (const [i, { rows, expected }] of students.entries()) {
    const { student } = await add(`가상 ${i}`);
    assert.ok(rows.some((r) => r.retry.length) && rows.some((r) => r.wrong.length));
    fake.db.data.tracking_records.push(...rows.map((r, n) => ({ ...oldRow(student, n, r), id: `1000000${i}-0000-4000-8000-00000000000${n}`, created_at: `${r.solved_on}T00:00:0${n}+00:00` })) as never[]);
    const events = eventsOf((await view(student)).sessions), j = judge(catalog, events);
    const r = (v: number) => Number(v.toFixed(9));
    assert.deepEqual({
      types: j.types.map((t) => [t.code, t.state, t.relapsed, r(t.score), r(t.recovery), t.attempts, t.wrong, t.changes.map((c) => `${c.date} ${c.to}`).join(', ')]),
      units: j.units.map((u) => [u.unit, u.attempts, u.wrong, r(u.expectedWrong), u.weak, u.improving, u.watch, u.resolved, u.heavy]),
      timeline: j.timeline.map((t) => [t.date, t.weak, t.improving, t.resolved]), all: [j.attempts, j.wrong, j.days, r(j.expectedWrong)],
      redo: redoList(catalog, events).map((x) => x.problem.number), missed: [...missedIn((await view(student)).sessions, 'synergy-algebra', '2028-12-31')].sort((a, b) => a - b),
    }, expected, `학생 ${i}`);
    states = states.union(new Set(j.types.map((t) => t.state)));
  }
  assert.ok(['weak', 'improving', 'watch', 'resolved', 'fine'].every((s) => states.has(s)), `여러 상태로 견준다: ${[...states]}`);
});
type Golden = { index: IndexFile; students: { rows: { solved_on: string; solved: number[]; wrong: number[]; retry: number[]; skipped: number[] }[]; expected: object }[] };

test('같은 저장이 두 번 와도 한 줄, 다른 창에서 똑같은 기록을 넣으면 막는다', { skip }, async () => {
  const { student } = await add('가상A');
  const op = { op: 'record-add', id: id(), input: input(student) };
  const both = await Promise.all([send(op, student), send(op, student)]);
  assert.deepEqual(both.map((r) => r.status), [200, 200]);
  const race = await Promise.all([1, 2].map(() => send({ op: 'record-add', id: id(), input: input(student, { solved: [10, 11], wrong: [10], skipped: [] }) }, student)));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const again = await send({ op: 'record-add', id: id(), input: input(student) }, student);
  assert.equal(again.status, 409);
  assert.match(again.error, /똑같은 기록/);
  assert.equal((await view(student)).sessions.length, 2);
});

test('두 창에서 서로 다른 것을 함께 넣어도 모두 남고, 같은 기록을 함께 고치면 하나만 된다', { skip }, async () => {
  const { student } = await add('가상A');
  const many = await Promise.all(Array.from({ length: 8 }, (_, i) => send({ op: 'record-add', id: id(), input: input(student, { solved: [i + 1], wrong: [], skipped: [] }) }, student)));
  assert.ok(many.every((r) => r.status === 200));
  const { sessions } = await view(student);
  assert.equal(sessions.length, 8);
  const [first] = sessions, change = (n: number) => ({ op: 'record-edit', id: first.id, rev: 1, input: input(student, { solved: [n], wrong: [], skipped: [] }) });
  const edits = await Promise.all([send(change(101), student), send(change(102), student)]);
  assert.deepEqual(edits.map((r) => r.status).sort(), [200, 409]);
  assert.match(edits.find((r) => r.status === 409)!.error, /다른 창에서 먼저/);
  // 답을 못 받아 같은 고치기를 다시 누르면 성공
  const won = (await view(student)).sessions.find((s) => s.id === first.id)!;
  assert.equal((await send(change(won.solved[0]), student)).status, 200);
  assert.equal((await send({ op: 'record-remove', id: first.id, rev: 1, studentId: student }, student)).status, 409);
});

test('저장 전 확인은 서버에서도 한다', { skip }, async () => {
  const { student } = await add('가상A');
  const bad: [Partial<RecordInput>, number, RegExp][] = [
    [{ solved: [1, 9999] }, 409, /이 교재에 없습니다/], [{ wrong: [30] }, 409, /푼 범위 밖/], [{ skipped: [3, 5] }, 409, /안 푼 번호에도 있고 틀린 번호에도/], [{ date: '2027-02-30' }, 409, /날짜/],
    [{ textbook: 'ssen-common-math-1' }, 409, /쓸 수 없습니다/], [{ grade: '고1' }, 409, /학년이 바뀌었습니다/], [{ studentId: id() }, 409, /학생을 찾을 수/],
    [{ solved: ['1'] as unknown as number[] }, 400, /모양/], [{ solved: [1.5] }, 400, /모양/], [{ schoolYear: 1999 }, 400, /모양/], [{ method: 'x' as 'typed' }, 400, /모양/],
  ];
  for (const [more, status, text] of bad) {
    const res = await send({ op: 'record-add', id: id(), input: input(student, more) }, student);
    assert.equal(res.status, status, JSON.stringify(more));
    assert.match(res.error, text);
  }
  for (const op of [null, {}, { op: 'drop' }, { op: 'student-remove', id: 'x' }]) assert.equal((await send(op as object)).status, 400);
  assert.equal((await records.GET(at('records?student=1%20or%201'))).status, 400);
  assert.equal(fake.db.data.tracking_records.length, 0);
});

test('같은 이름은 구분할 말을 적어야 하고, 이름 고치기도 같은 규칙', async () => {
  const { student } = await add('가상A');
  assert.match((await add(' 가상 a ')).error, /구분할 말을 적어 주세요/);
  const second = await add('가상A', '도농');
  assert.deepEqual([second.status, second.view.students.find((s) => s.id === second.student)?.tag], [200, '도농']);
  assert.equal((await send({ op: 'student-rename', id: second.student, rev: 1, name: '가상A', tag: '' })).status, 409);
  assert.equal((await send({ op: 'student-rename', id: second.student, rev: 1, name: '가상A', tag: '다산' })).status, 200);
  assert.equal((await send({ op: 'student-rename', id: second.student, rev: 1, name: '가상Z', tag: '' })).status, 409); // 옛 번호
  assert.equal((await send({ op: 'student-remove', id: student })).status, 200);
  const same = await Promise.all([add('가상Q'), add('가상Q')]);
  assert.deepEqual(same.map((r) => r.status).sort(), [200, 409]);
});

test('학년 고치기는 그해 기록도, 새 학년도로 올리기는 학년만 바꾼다', { skip }, async () => {
  const { student } = await add('가상A');
  const senior = await add('가상B', '', '고3');
  await send({ op: 'record-add', id: id(), input: input(student) }, student);
  const fixed = await send({ op: 'grade', id: student, schoolYear: 2027, grade: '고1' }, student);
  assert.deepEqual([fixed.view.sessions[0].grade, fixed.view.sessions[0].rev], ['고1', 2]);
  await Promise.all([send({ op: 'promote', schoolYear: 2027 }), send({ op: 'promote', schoolYear: 2027 })]);
  const next = await view(student);
  assert.deepEqual(next.students.find((s) => s.id === student)?.grades, { 2027: '고1', 2028: '고2' });
  assert.deepEqual(next.students.find((s) => s.id === senior.student)?.grades, { 2027: '고3' });
  assert.equal(next.sessions[0].grade, '고1');
});

test('1000줄이 넘어도 끝까지 읽는다', async () => {
  const { student } = await add('가상A');
  for (let i = 0; i < 2300; i++) fake.db.data.tracking_records.push({ id: String(i).padStart(5, '0'), student_id: student, rev: 1, solved_on: '2027-12-01', school_year: 2027, grade: '고2', textbook: 'synergy-algebra', solved: [i + 1], wrong: [], retry: [], skipped: [], ticked: null, method: 'typed', content_hash: String(i), created_at: '2027-12-01T00:00:00+00:00', updated_at: null } as never);
  assert.equal(new Set((await view(student)).sessions.map((s) => s.id)).size, 2300);
});

test('표가 아직 없으면 무엇을 하면 되는지 말하고, 저장소가 꺼지면 저장 못 했다고 말한다', { skip }, async () => {
  await use({ tracking: false });
  const res = await records.GET(at('records'));
  assert.equal(res.status, 503);
  assert.match(((await res.json()) as { error: string }).error, /supabase\/tracking\.sql/);
  assert.equal((await add('가상A')).status, 503);
  const real = globalThis.fetch;
  globalThis.fetch = (url, init) => (String(url).includes('/rest/') ? Promise.reject(new Error('off')) : real(url, init));
  try { const off = await add('가상A'); assert.equal(off.status, 502); assert.match(off.error, /닿지 않/); } finally { globalThis.fetch = real; }
});

test('색인은 과목별로, 바뀌지 않았으면 304', { skip }, async () => {
  const res = await index.GET(at('index/algebra'));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control')!, /private/);
  assert.equal(((await res.json()) as { problems: unknown[] }).problems.length, 1968);
  assert.equal((await index.GET(at('index/algebra', { headers: { 'if-none-match': res.headers.get('etag')! } }))).status, 304);
  assert.equal((await index.GET(at('index/..%2Fpackage'))).status, 404);
});

test('고쟁이: 책 번호 1~895 를 저장하고, 그림과 뽑은 날도 읽는다. 없는 번호와 다른 고쟁이 책은 막는다', { skip }, async () => {
  const { student } = await add('가상 고쟁이'), GO = 'gojaengi-common-math-1';
  const save = (textbook: string, solved: number[], wrong: number[]) => send({ op: 'record-add', id: id(), input: input(student, { textbook, solved, wrong, skipped: [] }) }, student);
  const good = await save(GO, [1, 53, 895], [1, 53]);
  assert.deepEqual([good.status, good.view.sessions[0].textbook, good.view.sessions[0].wrong], [200, GO, [1, 53]]);
  for (const [name, n] of [[GO, 896], ['gojaengi-algebra', 1]] as const) assert.equal((await save(name, [n], [])).status, 409, `${name} ${n}`);
  const { url } = (await (await image.GET(at(`image?textbook=${GO}&key=0053`))).json()) as { url: string };
  assert.equal(new URL(url).pathname, `/textbook-problems/${GO}/0053.png`);
  assert.equal((await image.GET(at(`image?textbook=${GO}&key=0896`))).status, 404);
  assert.deepEqual(await (await issued.GET(at(`issued?student=${student}&textbook=${GO}`))).json(), { dates: {} });
  assert.equal((await issued.GET(at(`issued?student=${student}&textbook=gojaengi-algebra`))).status, 400);
});

test('그림 주소는 색인에 있는 시너지 문항만', { skip }, async () => {
  const get = (q: string) => image.GET(at(`image?${q}`));
  const { url } = (await (await get('textbook=synergy-algebra&key=0040')).json()) as { url: string };
  const u = new URL(url);
  assert.deepEqual([u.pathname, u.searchParams.get('X-Amz-Expires')], ['/textbook-problems/synergy-algebra/0040.png', '300']);
  for (const q of ['textbook=synergy-algebra&key=9999', 'textbook=synergy-algebra&key=../answers', 'textbook=tracking/index&key=algebra', 'textbook=synergy-algebra&key=40', '']) assert.equal((await get(q)).status, 404, q);
});

test('서명한 주소가 boto3 가 만든 것과 같다', async () => {
  const { signedGet } = await import('../../lib/tracking/server/r2.ts');
  assert.equal(new URL(signedGet('synergy-algebra/0040.png', 300, new Date('2026-12-26T01:02:03Z'))!).searchParams.get('X-Amz-Signature'), '8182ea321043e65b242f2b89e78ec46dfe3728f4b9a08810495e290e2fb4b4b1');
});
