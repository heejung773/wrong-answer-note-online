/**
 * 오답추적을 여는 차례를 실제 화면으로 본다(Edge, 창 안 뜸): node tests/tracking/open-check.mjs
 * 가짜 학생과 가짜 저장소만 쓴다. 요청마다 일부러 늦추거나 실패시켜, 답이 어떤 차례로 와도 학생과 기록이 맞는지와 안내 글을 확인한다.
 *   --before      미리 부르기 전 코드에서도 돌릴 때(동시에 부르는지는 보지 않음)
 *   --skip-build  방금 이 시험으로 빌드한 .next 를 그대로 쓸 때
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LOCAL_TOKEN, startFakeSupabase } from '../../scripts/tracking_local/fake_supabase.mjs';

const ROOT = path.join(import.meta.dirname, '..', '..'), PORT = 4380, SITE = `http://127.0.0.1:${PORT}`, BEFORE = process.argv.includes('--before');
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const NEXT = path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'tracking-open-')), DB = path.join(tmp, 'db.json');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(20)) { try { const v = await fn(); if (v) return v; } catch { /* 아직 */ } }
  throw new Error(`기다렸지만 안 됨: ${what}`);
}

const uuid = (n) => `00000000-0000-4000-8000-00000000000${n}`, [A, B, C] = [1, 2, 3].map(uuid);
const NAMES = { [A]: '가상하나', [B]: '가상둘', [C]: '가상셋' }, WRONG = { [A]: 101, [B]: 202, [C]: 303 };
const record = (n, student_id, textbook, wrong) => ({ id: `10000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`, student_id, rev: 1, solved_on: '2026-12-01', school_year: 2026, grade: '고2', textbook, solved: wrong, wrong, retry: [], skipped: [], ticked: null, method: 'typed', content_hash: String(n), created_at: '2026-12-01T00:00:00Z', updated_at: null });
const exam = (kind) => { const e = JSON.parse(readFileSync(path.join(ROOT, 'data', 'tracking', `exams-${kind}.json`), 'utf8')).exams.find((x) => !x.id.startsWith('고3')); return [`${kind}/${e.id}`, e.problems[0][0]]; };
const [naesin, naesinNo] = exam('naesin'), [mock, mockNo] = exam('mock');
writeFileSync(DB, JSON.stringify({
  tracking_students: [A, B, C].map((id) => ({ id, name: NAMES[id], tag: '', name_key: NAMES[id], tag_key: '', rev: 1, created_at: '2026-12-01T00:00:00Z', updated_at: null })),
  tracking_grades: [A, B, C].map((student_id) => ({ student_id, school_year: 2026, grade: '고2' })),
  tracking_records: [...[A, B, C].map((s, i) => record(i + 1, s, 'synergy-algebra', [WRONG[s]])), record(4, A, naesin, [naesinNo]), record(5, A, mock, [mockNo])],
}));

const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/SUPABASE|NOTION|CRON_SECRET|ADMIN_EMAILS|^R2_|^NODE_ENV$/i.test(k)));
const env = { ...clean, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${PORT + 1}`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'local-public', SUPABASE_SECRET_KEY: 'local-secret', NOTION_TOKEN: '', CRON_SECRET: '', NEXT_PUBLIC_TRACKING_ENABLED: '1', NEXT_TELEMETRY_DISABLED: '1' };
if (!process.argv.includes('--skip-build')) { const r = spawnSync(process.execPath, [NEXT, 'build'], { cwd: ROOT, env, encoding: 'utf8' }); if (r.status) { console.error(r.stdout, r.stderr); process.exit(1); } }

const fake = await startFakeSupabase({ port: PORT + 1, file: DB });
const site = spawn(process.execPath, [NEXT, 'start', '-H', '127.0.0.1', '-p', String(PORT)], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'inherit'] });
let edge, ws, count = 0;
const ok = (name) => { count++; console.log(`  통과 ${name}`); };
try {
  await until('서버', async () => (await fetch(`${SITE}/tracking`)).ok, 60000);
  edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-sync', '--remote-debugging-port=0', `--user-data-dir=${path.join(tmp, 'edge')}`, 'about:blank'], { stdio: 'ignore' });
  const port = await until('브라우저', () => readFileSync(path.join(tmp, 'edge', 'DevToolsActivePort'), 'utf8').split('\n')[0]);
  const target = await until('탭', async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'));
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const waiting = new Map(), errors = [];
  const cdp = (method, params = {}) => new Promise((yes, no) => { waiting.set(++id, { yes, no }); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (code) => { const r = await cdp('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };

  /** 이번 시험의 규칙: 주소 → { ms 늦추기, fail: [상태, 까닭] }. seen = 부른 차례와 시각 */
  let rule = () => ({}), seen = [];
  async function hold({ requestId, request }) {
    const what = request.url.split('/api/tracking/')[1], row = { what, method: request.method, at: Date.now() };
    seen.push(row);
    const { ms = 0, fail } = rule(what, seen) ?? {};
    await wait(ms);
    row.done = Date.now();
    if (fail) await cdp('Fetch.fulfillRequest', { requestId, responseCode: fail[0], responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ error: fail[1] })).toString('base64') });
    else await cdp('Fetch.continueRequest', { requestId });
  }
  ws.addEventListener('message', ({ data }) => {
    const m = JSON.parse(data);
    if (m.id && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w.no(new Error(m.error.message)); else w.yes(m.result); }
    if (m.method === 'Fetch.requestPaused') void hold(m.params).catch(() => undefined); // 화면을 옮겨 끊긴 요청
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  });
  for (const d of ['Runtime', 'Page']) await cdp(`${d}.enable`);
  await cdp('Page.navigate', { url: `${SITE}/dasan-mirae-logo.png` });
  await until('첫 주소', () => js(`location.origin === '${SITE}'`));
  await js(`localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: '${LOCAL_TOKEN}', refresh_token: 'local', token_type: 'bearer', expires_in: 315360000, expires_at: 2100000000, user: { id: 'local', email: 'local@localhost' } }))`);
  await cdp('Fetch.enable', { patterns: [{ urlPattern: '*/api/tracking/*' }] });

  const text = () => js(`document.querySelector('.tracking')?.innerText ?? ''`);
  const has = (words) => until(`'${words}' 보이기`, async () => (await text()).includes(words));
  const view = (more) => js(`localStorage.setItem('tracking-view', ${JSON.stringify(JSON.stringify({ year: 2026, grade: '고2', textbook: 'synergy-algebra', ...more }))})`);
  const saved = () => js(`JSON.parse(localStorage.getItem('tracking-view'))`);
  /** 새로 연다. 여는 데 걸린 시간을 돌려준다(학생을 고르는 칸이 보일 때까지) */
  async function open(next, ready = `!!document.querySelector('select[aria-label=학생]')`) {
    await cdp('Page.navigate', { url: 'about:blank' }); await wait(150);
    rule = next; seen = [];
    await cdp('Page.navigate', { url: `${SITE}/tracking` });
    const at = await until('첫 요청', () => seen[0]?.at);
    await until('화면', () => js(ready));
    return Date.now() - at;
  }
  const picked = () => js(`document.querySelector('select[aria-label=학생]').selectedOptions[0].text`);
  const pick = (student) => js(`(() => { const e = document.querySelector('select[aria-label=학생]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, '${student}'); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  /** 고른 학생의 이름과 기록만 보이고 다른 학생의 기록은 없다 */
  async function matches(student) {
    await until(`${NAMES[student]} 고름`, async () => (await picked()) === NAMES[student]);
    const all = await text();
    for (const s of [A, B, C]) assert.equal(new RegExp(`(?<!\\d)${WRONG[s]}번`).test(all), s === student, `${NAMES[student]} 화면에 ${WRONG[s]}번`);
    assert.equal((await saved()).studentId, student);
  }
  const kind = (what) => (what.startsWith('index/exams') ? 'exams' : what.startsWith('index') ? 'index' : what.split('?')[0]);
  const delays = (d) => (what) => ({ ms: d[kind(what)] ?? 0 });

  const usual = delays({ index: 900, records: 1500, exams: 800, link: 1800 });
  await view({ studentId: A }); await open(usual); // 처음 한 번: 시험 자료 종류를 적어 둔다
  const times = [];
  for (let i = 0; i < 3; i++) { times.push(await open(usual)); await matches(A); }
  console.log(`  여는 시간(색인 0.9 · 기록 1.5 · 시험 0.8초): ${times.map((t) => (t / 1000).toFixed(2)).join(' · ')}초`);
  if (!BEFORE) {
    const start = seen[0].at, main = seen.filter((r) => kind(r.what) !== 'link');
    assert.ok(main.every((r) => r.at - start < 400), '모두 함께 부름'); assert.equal(main.length, 8, '부르는 수는 그대로(색인 5, 시험 2, 기록 1)');
    assert.deepEqual((await saved()).kinds, ['naesin', 'mock']);
  }
  assert.ok(!(await js(`JSON.stringify(localStorage)`)).includes('가상'), '브라우저에 이름을 남기지 않음');
  ok('지난번 자리로 열기: 학생과 기록이 맞고, 이름은 남기지 않음');

  await open(delays({ index: 1500, records: 50, exams: 2200 })); await matches(A);
  await open(delays({ index: 50, records: 1500, exams: 700 })); await matches(A);
  await open(delays({ index: 700, records: 1000, exams: 50 })); await matches(A);
  await view({ studentId: B }); await open(usual); await matches(B);
  ok('색인·기록·시험 자료가 어떤 차례로 와도 학생과 기록이 맞음');

  // 색인을 기다리는 사이에 다른 창이 다른 학생으로 옮김: 미리 부른 하나의 기록을 둘의 화면에 쓰지 않는다
  await view({ studentId: A });
  seen = [];
  const opening = open(delays({ index: 1200, records: 300 }));
  opening.catch(() => undefined); // 실패는 아래에서 기다릴 때 알린다
  await until('색인을 부름', () => seen.filter((r) => kind(r.what) === 'index').length >= 5 && !seen.some((r) => kind(r.what) === 'link')); await view({ studentId: B });
  await opening; await matches(B);
  // 지난번 학생이 없어졌거나 처음 쓰는 브라우저
  await view({ studentId: uuid(9) }); await open(delays({ records: 300 })); await until('학생을 고름', async () => Object.values(NAMES).includes(await picked())); await matches((await saved()).studentId);
  await js(`localStorage.removeItem('tracking-view')`); await open(delays({ index: 300 })); await matches((await saved()).studentId);
  ok('미리 부른 학생과 달라졌거나 없는 학생이면 새로 읽음');

  // 하나 → 둘(느림) → 셋(빠름): 늦게 온 둘의 답이 화면을 바꾸지 않는다
  await view({ studentId: A }); await open(delays({}));
  rule = (what) => ({ ms: what.includes(B) ? 1500 : 100 });
  await pick(B); await wait(200); await pick(C); await until('셋', async () => (await picked()) === NAMES[C]); await matches(C);
  await wait(1800); await matches(C);
  ok('느린 답이 뒤늦게 와도 마지막에 고른 학생 그대로');

  const retry = () => js(`[...document.querySelectorAll('button')].find((b) => b.innerText === '다시 해 보기').click()`);
  const says = `!!document.querySelector('.msg.bad')`, message = () => js(`document.querySelector('.msg.bad').innerText`);
  await view({ studentId: A });
  const fails = {
    '기록 실패': [(what) => (kind(what) === 'records' ? { fail: [502, '저장소에 닿지 않습니다. 잠시 뒤 다시 해 주세요.'] } : { ms: 300 }), '저장소에 닿지 않습니다. 잠시 뒤 다시 해 주세요.'],
    '색인 실패': [(what) => (what === 'index/algebra' ? { ms: 300, fail: [503, '문항 색인을 읽지 못했습니다. 강비에게 알려 주세요.'] } : {}), '문항 색인을 읽지 못했습니다. 강비에게 알려 주세요.'],
    '로그인 끝남': [() => ({ ms: 100, fail: [401, '로그인 세션이 만료되었습니다.'] }), '로그인이 끝났습니다. 새 창에서 다시 로그인한 뒤 눌러 주세요.'],
    '기록만 로그인 끝남': [(what) => (kind(what) === 'records' ? { fail: [401, 'x'] } : { ms: 200 }), '로그인이 끝났습니다. 새 창에서 다시 로그인한 뒤 눌러 주세요.'],
  };
  for (const [name, [how, words]] of Object.entries(fails)) {
    await open(how, says); assert.equal(await message(), words, name);
    rule = delays({ index: 200, records: 400 }); await retry(); await until('다시 열림', () => js(`!!document.querySelector('select[aria-label=학생]')`)); await matches(A);
    ok(`${name}: 전과 같은 안내, 다시 해 보기로 열림`);
  }
  await open((what) => (kind(what) === 'exams' ? { fail: [503, '이 자료의 문항 색인이 아직 없거나 읽지 못했습니다. 강비에게 알려 주세요.'] } : { ms: 200 })); await matches(A);
  ok('시험 자료 실패: 화면은 열리고 시너지는 그대로');
  assert.deepEqual(errors, []);
  assert.deepEqual(fake.log.filter((r) => r.method !== 'GET' && !r.path.includes('tracking_record_counts')), [], '여는 동안 쓴 것이 없음');
  ok('콘솔 오류 0, 여는 동안 저장소에 쓴 것 0');
  console.log(`\n모두 통과 ${count}`);
} finally {
  await Promise.race([(async () => { if (ws?.readyState === 1) ws.send(JSON.stringify({ id: 999999, method: 'Browser.close' })); await wait(700); })(), wait(1500)]);
  for (const c of [edge, site]) if (c && c.exitCode === null) spawnSync('taskkill', ['/pid', String(c.pid), '/t', '/f'], { stdio: 'ignore' });
  await fake.close(); ws?.close(); await wait(300);
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* 브라우저가 아직 쥐고 있음 */ }
}
