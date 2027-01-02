/** 유사문제 문제지: 고르기, 저장, 문제지 번호로 넣기, 판정. 가짜 Supabase 로만 하고 이름은 모두 지어낸 것이다. */
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { LOCAL_TOKEN, startFakeSupabase } from '../../scripts/tracking_local/fake_supabase.mjs';
import type { Catalog } from '../../lib/tracking/catalog.ts';
import { kindOf, problemName, shortName } from '../../lib/tracking/exams.ts';
import { judge } from '../../lib/tracking/judge.ts';
import { openSubject } from '../../lib/tracking/more-books.ts';
import type { StoreView } from '../../lib/tracking/ops.ts';
import { redoList } from '../../lib/tracking/recommend.ts';
import { checkEntry, eventsOf, type Event, type Result } from '../../lib/tracking/records.ts';
import type { SheetOut } from '../../lib/tracking/server/sheets.ts';
import { ALL_ON, counted, partsIn } from '../../lib/tracking/use.ts';
import { candidates, isSheetId, keysOf, newSheetId, openPool, pickItems, sheetBook, sheetItems, usable, withSheets, type Pool, type PracticeFile, type Sheet } from '../../lib/tracking/sheets.ts';

const DATA = path.join(import.meta.dirname, '..', '..', 'data', 'tracking'), file = (name: string) => path.join(DATA, `${name}.json`);
const skip = existsSync(file('practice-algebra')) ? false : 'data/tracking/practice-*.json 이 없음(node scripts/tracking_practice.mjs)';

// ── 고르기(지어낸 목록) ───────────────────────────────────────

/** 유형 둘: 가 = 원본 5(하 중 중 중상 상)와 3번 원본의 변형 둘(중), 나 = 원본 하나 */
const toy: PracticeFile = {
  version: 1, builtAt: '', subject: '대수', types: ['가', '나'],
  items: [
    ['B:a:1', '', 0, 0, 'B', 'synergy-algebra/0001', '', '시너지 대수 1번'], ['B:a:2', '', 0, 1, 'B', 'synergy-algebra/0002', '', '시너지 대수 2번'],
    ['B:a:3', '', 0, 1, 'B', 'synergy-algebra/0003', '', '시너지 대수 3번'], ['B:a:3:V:x', 'B:a:3', 0, 1, 'B', '', '', ''], ['B:a:3:V:y', 'B:a:3', 0, 1, 'B', '', '', ''],
    ['B:a:4', '', 0, 2, 'B', 'synergy-algebra/0004', '', '시너지 대수 4번'], ['N:n:1', '', 0, 1, 'N', 'naesin/x/0001', 'synergy-algebra/0002', '내신 1번'], ['T:t:9', '', 0, 3, 'T', '', '', '교과서 9번'],
    ['B:a:7', '', 1, 1, 'B', 'synergy-algebra/0007', '', '시너지 대수 7번'],
  ],
};
const pool = openPool(toy), ev = (n: number, result: Result, date = '2026-12-01'): Event => ({ date, key: `synergy-algebra/${String(n).padStart(4, '0')}`, number: n, result, sessionId: 's' });
const twins = (list: { twin: string }[]) => list.map((i) => i.twin);

test('고르기: 틀린 난이도보다 하나 아래, 같은 단계(틀린 문항의 변형), 하나 위', () => {
  assert.deepEqual(twins(pickItems(pool, ['가'], 3, [ev(3, 'wrong')], [])), ['B:a:1', 'B:a:3:V:x', 'B:a:4']);
});

test('고르기: 번호별로 열면 그 문제의 난이도가 기준', () => {
  const seen = [ev(3, 'wrong'), ev(4, 'wrong', '2026-12-02'), ev(2, 'wrong', '2026-12-03')]; // 틀린 것은 중이 많다
  assert.equal(candidates(pool, '가', seen, [])[0].level, '하');
  assert.deepEqual([candidates(pool, '가', seen, [], { level: '중' })[0].level, candidates(pool, '가', seen, [], { level: '상' })[0].level], ['하', '중']); // 안 푼 중상이 없어 가까운 것
  assert.deepEqual(twins(candidates(pool, '가', seen, [], { level: '상' })).toSorted(), twins(candidates(pool, '가', seen, [])).toSorted());
});

test('고르기: 맞힌 문항은 빼고, 안 푼 것이 떨어지면 전에 뽑은 것·틀린 것을 준다. 똑같은 문제는 한 번만 앞에 온다', () => {
  const list = candidates(pool, '가', [ev(3, 'wrong'), ev(1, 'right'), ev(2, 'right')], []);
  assert.ok(!twins(list).some((t) => ['B:a:1', 'B:a:2', 'N:n:1'].includes(t)), '맞힌 1·2번과, 2번과 똑같은 내신 1번이 빠짐');
  assert.deepEqual([list.at(-1)!.twin, list.at(-1)!.fresh], ['B:a:3', 'missed']);
  const given = { id: 'x', items: [{ twin: 'B:a:4' }] } as unknown as Sheet, after = candidates(pool, '가', [ev(3, 'wrong'), ev(1, 'right'), ev(2, 'right')], [given]);
  assert.equal(after.find((i) => i.twin === 'B:a:4')!.fresh, 'given');
  assert.ok(twins(after).indexOf('B:a:4') > twins(after).indexOf('T:t:9') && twins(after).indexOf('B:a:4') < twins(after).indexOf('B:a:3'));
});

test('자료별 탭: 그 자료 안에서 따로 차례를 매기고, 많아도 잘리지 않는다. 탭의 수 = 줄 수 있는 수', () => {
  const many = openPool({ ...toy, items: [...Array.from({ length: 60 }, (_, n): PracticeFile['items'][number] => [`B:b:${n}`, '', 0, 1, 'B', `synergy-algebra/1${String(n).padStart(3, '0')}`, '', `시너지 ${n}`]), ...toy.items] });
  const events = [ev(3, 'wrong'), ev(2, 'right')], all = candidates(many, '가', events, []), only = candidates(many, '가', events, [], { source: 'T' });
  assert.ok(twins(all).indexOf('T:t:9') >= 30, '전체에서 앞 30개만 보고 거르면 교과서는 안 보인다');
  assert.deepEqual(twins(only), ['T:t:9']);
  assert.deepEqual(twins(candidates(many, '가', events, [], { source: 'N' })), [], '똑같은 문제를 이미 맞힌 내신은 탭에도 없다');
  for (const source of ['B', 'N', 'T', 'M']) assert.equal(candidates(many, '가', events, [], { source }).length, usable(many, '가', events, []).filter((i) => i.source === source).length, source);
  assert.equal(all.length, usable(many, '가', events, []).length); assert.equal(new Set(twins(all)).size, all.length);
  for (const limit of [1, 5, 15, 40]) assert.deepEqual(twins(candidates(many, '가', events, [], { limit })), twins(all).slice(0, limit), "'더 보기'를 눌러도 앞의 줄은 그대로");
  // 난이도는 그 자료에 틀린 것이 없어도 그 유형에서 틀린 난이도를 따른다
  assert.equal(candidates(many, '가', [ev(4, 'wrong')], [], { source: 'B' })[0].level, '중');
});

test('문항이 모자란 유형: 있는 만큼만, 없으면 빈 목록', () => {
  assert.deepEqual(twins(pickItems(pool, ['나', '가'], 3, [], [])).slice(0, 1), ['B:a:7']);
  assert.equal(pickItems(pool, ['나', '가'], 3, [], []).length, 4);
  assert.deepEqual(pickItems(pool, ['나'], 3, [ev(7, 'right')], []), []);
  assert.deepEqual(candidates(pool, '없는 유형', [], []), []);
});

test('문제지 문항: 고른 차례대로 1번부터. 모르는 문항·두 번 든 문항·빈 문제지는 받지 않는다', () => {
  assert.deepEqual(sheetItems(pool, ['B:a:3:V:x', 'B:a:1']), [
    { no: 1, twin: 'B:a:3:V:x', parent: 'B:a:3', subject: '대수', key: null, type: '가', level: '중', label: '시너지 대수 3번 변형 1' },
    { no: 2, twin: 'B:a:1', parent: 'B:a:1', subject: '대수', key: 'synergy-algebra/0001', type: '가', level: '하', label: '시너지 대수 1번' },
  ]);
  for (const bad of [[], ['B:a:1', 'B:a:1'], ['없는 것']]) assert.equal(sheetItems(pool, bad), null);
  assert.ok(Array.from({ length: 50 }, newSheetId).every(isSheetId));
});

test("원본이 '문제 오류'라 목록에서 빠져도 그 변형은 이름과 원본 번호가 그대로다", () => {
  const items = toy.items.filter((i) => i[0] !== 'B:a:3').map((i): PracticeFile['items'][number] => (i[1] === 'B:a:3' ? [i[0], i[1], i[2], i[3], i[4], i[5], i[6], '시너지 대수 3번 변형'] : i));
  const less = openPool({ ...toy, items });
  assert.equal(less.byId.has('B:a:3'), false);
  for (const id of ['B:a:3:V:x', 'B:a:3:V:y']) assert.deepEqual(less.byId.get(id), pool.byId.get(id));
  assert.ok(!twins(candidates(less, '가', [ev(3, 'wrong')], [])).includes('B:a:3'));
});

test('변형 이름: 둘 이상이면 목록 차례대로 번호, 하나뿐이면 번호 없이. 키는 이름과 상관없다', () => {
  const kid = (twin: string, parent: string, name = ''): PracticeFile['items'][number] => [twin, parent, 0, 1, 'B', '', '', name];
  const some = openPool({ ...toy, items: [...toy.items, kid('B:a:4:V:z', 'B:a:4'), ...['c', 'a', 'b'].map((v) => kid(`B:x:9:V:${v}`, 'B:x:9', '시너지 대수 9번 변형')), kid('B:x:8:V:a', 'B:x:8', '시너지 대수 8번 변형')] });
  const label = (id: string) => some.byId.get(id)!.label;
  assert.deepEqual(['B:a:3', 'B:a:3:V:x', 'B:a:3:V:y', 'B:a:4:V:z'].map(label), ['시너지 대수 3번', '시너지 대수 3번 변형 1', '시너지 대수 3번 변형 2', '시너지 대수 4번 변형']);
  assert.deepEqual(['B:x:9:V:c', 'B:x:9:V:a', 'B:x:9:V:b', 'B:x:8:V:a'].map(label), ['시너지 대수 9번 변형 1', '시너지 대수 9번 변형 2', '시너지 대수 9번 변형 3', '시너지 대수 8번 변형'], "원본이 '문제 오류'라 없어도");
  // 전에 저장한 문제지는 그때 이름 그대로, 기록은 트윈 id 로 이어진다
  const old = { id: 'abcdefghijkm', items: [{ ...sheetItems(some, ['B:a:3:V:y'])![0], label: '시너지 대수 3번 변형' }] } as Sheet;
  assert.equal(keysOf([old]).get(sheetBook(old.id))!.get(1), 'twin/B:a:3:V:y');
  assert.equal(usable(some, '가', [], [old]).find((i) => i.twin === 'B:a:3:V:y')!.fresh, 'given');
});

test('이름: 문제지와 트윈 문항은 시너지로 새지 않는다', () => {
  assert.deepEqual(['sheet/abc', 'twin/B:a:1', 'sheet', 'synergy-algebra', 'gojaengi-common-math-1', 'mock/고1_2026-06_학평'].map(kindOf), ['sheet', 'sheet', 'sheet', 'synergy', 'gojaengi', 'mock']);
  assert.equal(shortName('twin'), '유사문제');
  assert.equal(problemName({ textbook: 'twin', number: 3, label: '시너지 대수 3번 변형' }), '시너지 대수 3번 변형');
});

test('문제지 번호 밖의 숫자는 어느 칸에 있어도 막고, 까닭에 문제지라고 적는다', () => {
  const known = new Set([1, 2, 3]), check = checkEntry({ wrong: '2, 9', skipped: '' }, known, { whole: true, where: '이 문제지' });
  assert.equal(check.errors[0].message, '틀린 번호: 9번은 이 문제지에 없습니다(1-3번).');
  assert.deepEqual(checkEntry({ wrong: '2', skipped: '' }, known, { whole: true }).solved, [1, 2, 3]);
});

// ── 저장부터 판정까지(진짜 목록, 가짜 표) ─────────────────────

type Handler = (request: Request) => Promise<Response>;
let fake: Awaited<ReturnType<typeof startFakeSupabase>>, records: { GET: Handler; POST: Handler }, sheet: { GET: Handler }, index: { GET: Handler };
const use = async (options = {}) => { await fake?.close(); fake = await startFakeSupabase(options); process.env.NEXT_PUBLIC_SUPABASE_URL = fake.url; };
before(async () => {
  Object.assign(process.env, { NEXT_PUBLIC_TRACKING_ENABLED: '1', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'p', SUPABASE_SECRET_KEY: 's' });
  records = await import('../../app/api/tracking/records/route.ts');
  sheet = await import('../../app/api/tracking/sheet/[id]/route.ts');
  index = await import('../../app/api/tracking/index/[file]/route.ts');
});
beforeEach(() => use());
after(() => fake.close());

const at = (p: string, body?: unknown, token: string | null = LOCAL_TOKEN) => new Request(`http://site/api/tracking/${p}`, { headers: token ? { authorization: `Bearer ${token}` } : {}, ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }) });
async function send(op: object, student: string) { const res = await records.POST(at(`records?student=${student}`, op)); return { status: res.status, ...(await res.json()) as { view: StoreView; error: string } }; }
const add = async (name: string) => { const student = crypto.randomUUID(); await send({ op: 'student-add', id: student, name, tag: '', schoolYear: 2027, grade: '고2' }, student); return student; };
const open = async (id: string, token: string | null = LOCAL_TOKEN) => { const res = await sheet.GET(at(`sheet/${id}`, undefined, token)); return { status: res.status, body: (await res.json()) as SheetOut & { error?: string } }; };
const make = (student: string, list: string[], id = newSheetId()) => send({ op: 'sheet-add', id, studentId: student, schoolYear: 2027, grade: '고2', subject: '대수', date: '2027-12-31', twins: list }, student);
const enter = (student: string, sheetId: string, more: object = {}) => send({ op: 'record-add', id: crypto.randomUUID(), input: { studentId: student, schoolYear: 2027, grade: '고2', date: '2027-12-31', textbook: sheetBook(sheetId), solved: [1, 2, 3], wrong: [2], skipped: [], method: 'typed', ...more } }, student);
const algebra = () => ({ pool: openPool(JSON.parse(readFileSync(file('practice-algebra'), 'utf8'))) as Pool, catalog: openSubject(JSON.parse(readFileSync(file('algebra'), 'utf8')), 'synergy-algebra') as Catalog });
const TYPE = '대-수합-08';
/** 원본 하나, 변형 하나, 교과서 하나 */
const three = (p: Pool) => { const all = p.byType.get(TYPE)!; return [all.find((i) => i.key?.startsWith('synergy-'))!, all.find((i) => i.variant)!, all.find((i) => i.source === 'T' && !i.variant)!].map((i) => i.twin); };

test('문제지 저장 → 트윈이 받는 모양 → 지우기. 로그인하지 않으면 401, 이름은 주소에 없다', { skip }, async () => {
  const student = await add('가상 하나'), list = three(algebra().pool), id = newSheetId();
  assert.equal((await make(student, list, id)).status, 200);
  const { status, body } = await open(id);
  assert.equal(status, 200);
  assert.deepEqual({ ...body, items: body.items.map((i) => i.twin) }, { id, title: '대수 유사문제 1회', student: '가상 하나', grade: '고2', subject: '대수', date: '2027-12-31', items: list });
  assert.deepEqual(body.items.map((i) => [i.no, i.type, i.subject, i.key === null, i.parent === i.twin]), [[1, TYPE, '대수', false, true], [2, TYPE, '대수', true, false], [3, TYPE, '대수', true, true]]);
  assert.equal((await open(id, null)).status, 401);
  assert.equal((await index.GET(at('index/practice-algebra', undefined, null))).status, 401);
  assert.equal((await index.GET(at('index/practice-algebra'))).status, 200);
  assert.equal((await index.GET(at('index/practice-없는과목'))).status, 404);
  assert.equal((await make(student, list, id)).view.sheets!.length, 1, '답을 못 받아 다시 눌러도 하나');
  assert.equal((await make(student, list.slice(1))).view.sheets![1].title, '대수 유사문제 2회');
  assert.equal((await send({ op: 'sheet-remove', id, studentId: student }, student)).view.sheets!.length, 1);
  assert.equal((await open(id)).status, 404);
  for (const bad of ['없는것', 'abcdefghijkm', '..']) assert.equal((await open(encodeURIComponent(bad))).status, 404);
});

test('이상한 문제지는 저장하지 않는다', { skip }, async () => {
  const student = await add('가상 하나'), list = three(algebra().pool);
  assert.equal((await make(student, ['B:syn-alg:9999'])).status, 409);
  assert.equal((await make(student, [list[0], list[0]])).status, 409);
  assert.equal((await make(crypto.randomUUID(), list)).status, 409);
  for (const twinsBad of [[], Array(51).fill(list[0]), [3], 'x']) assert.equal((await make(student, twinsBad as string[])).status, 400);
  assert.equal((await make(student, list, '../etc')).status, 400);
  assert.equal(fake.db.data.tracking_sheets.length, 0);
});

test('같은 문제지 두 번: 같은 날 똑같으면 막고, 다른 날이면 다시 푼 것으로 쌓인다. 기록이 있는 문제지는 못 지운다', { skip }, async () => {
  const student = await add('가상 하나'), id = newSheetId();
  await make(student, three(algebra().pool), id);
  assert.equal((await enter(student, id)).status, 200);
  const again = await enter(student, id);
  assert.equal(again.status, 409); assert.match(again.error, /똑같은 기록/);
  const later = await enter(student, id, { date: '2028-01-05', wrong: [] });
  assert.equal(later.view.sessions.length, 2);
  const events = eventsOf(later.view.sessions, keysOf(later.view.sheets!));
  assert.deepEqual(events.map((e) => e.result), ['right', 'wrong', 'right', 'right', 'right', 'right']);
  assert.equal(new Set(events.map((e) => e.key)).size, 3);
  const no = await send({ op: 'sheet-remove', id, studentId: student }, student);
  assert.equal(no.status, 409); assert.match(no.error, /채점한 기록이 있는/);
});

test('문제지 번호 밖 숫자, 지운 문제지, 다른 학생의 문제지에는 서버도 기록하지 않는다', { skip }, async () => {
  const student = await add('가상 하나'), other = await add('가상 둘'), id = newSheetId();
  await make(student, three(algebra().pool), id);
  assert.match((await enter(student, id, { solved: [1, 2, 3, 4], wrong: [4] })).error, /4번은 이 교재에 없습니다/);
  assert.equal((await enter(other, id)).status, 409);
  await send({ op: 'sheet-remove', id, studentId: student }, student);
  const gone = await enter(student, id);
  assert.equal(gone.status, 409); assert.match(gone.error, /지워졌거나/);
  assert.equal(fake.db.data.tracking_records.length, 0);
});

test('원래 문항으로 바꿔 판정: 원본은 시너지 기록과 이어지고, 변형·교과서도 유형과 난이도로 센다. 옛 기록은 그대로', { skip }, async () => {
  const { pool: p, catalog } = algebra(), student = await add('가상 하나'), list = three(p), id = newSheetId(), first = p.byId.get(list[0])!, n = Number(first.key!.slice(-4));
  await make(student, list, id);
  await send({ op: 'record-add', id: crypto.randomUUID(), input: { studentId: student, schoolYear: 2027, grade: '고2', date: '2027-12-01', textbook: 'synergy-algebra', solved: [n], wrong: [n], skipped: [], method: 'typed' } }, student);
  const { view } = await enter(student, id), keys = keysOf(view.sheets!), events = eventsOf(view.sessions, keys), full = withSheets(catalog, view.sheets!);
  const type = judge(full, events).types.find((t) => t.code === TYPE)!;
  assert.deepEqual([type.attempts, type.wrong, type.right], [4, 2, 2]);
  assert.deepEqual(type.events.map((e) => [e.problem.key.startsWith('twin/'), e.repeat]), [[false, false], [false, true], [true, false], [true, false]]);
  assert.equal(type.events[1].number, n, '문제지 1번이 아니라 시너지 번호로 보인다');
  // 시너지에서 틀렸던 문항을 문제지에서 맞혔으니 다시 풀 문제에서 빠지고, 틀린 변형이 들어온다
  assert.deepEqual(redoList(full, events).map((r) => r.problem.key), [`twin/${list[1]}`]);
  assert.deepEqual(partsIn(full, events), ['synergy', 'sheet']);
  assert.equal(counted(view.sessions, { ...ALL_ON, off: ['sheet'] }).length, 1);
  // 문제지가 없으면(또는 표를 모르는 옛 판이면) 시너지 기록만 전과 똑같이 센다
  assert.equal(judge(catalog, eventsOf(view.sessions)).attempts, 1);
  assert.equal(withSheets(catalog, []), catalog);
});

test('저장한 문제지의 문항이 나중에 목록에서 빠져도 열기·채점·판정은 전처럼 된다', { skip }, async () => {
  const { pool: p, catalog } = algebra(), student = await add('가상 하나'), id = newSheetId(), twin = 'B:syn-alg:1255', key = 'synergy-algebra/1255';
  await make(student, three(p), id);
  // 목록에 없는 문항이 든 옛 문제지를 흉내 낸다(표에 저장된 문항만 바꿈)
  const row = (fake.db.data.tracking_sheets as { items: Sheet['items'] }[])[0];
  row.items[0] = { ...row.items[0], twin: `${twin}:빠짐`, parent: `${twin}:빠짐`, key, type: catalog.byKey.get(key)!.typeCode, label: '시너지 대수 1255번' };
  assert.equal(p.byId.has(`${twin}:빠짐`), false);
  assert.equal((await open(id)).body.items[0].label, '시너지 대수 1255번');
  const { status, view } = await enter(student, id, { wrong: [1] }), events = eventsOf(view.sessions, keysOf(view.sheets!));
  assert.deepEqual([status, events.find((e) => e.result === 'wrong')!.key], [200, key]);
  assert.ok(redoList(withSheets(catalog, view.sheets!), events).some((r) => r.problem.key === key), '오답입력·분석에서는 빠지지 않는다');
});

test('문제지 표가 아직 없으면 전처럼 쓰고, 문제지만 감춘다', { skip }, async () => {
  const student = await add('가상 하나');
  delete (fake.db.data as Record<string, unknown>).tracking_sheets;
  const view = (await (await records.GET(at(`records?student=${student}`))).json()) as StoreView;
  assert.equal(view.sheets, null); assert.equal(view.students.length, 1);
  const res = await make(student, three(algebra().pool));
  assert.equal(res.status, 503); assert.match(res.error, /tracking_sheets\.sql/);
});
