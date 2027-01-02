/**
 * 오답추적 화면을 처음부터 끝까지 실제로 눌러 본다(Edge, 창 안 뜸): node tests/tracking/ui-check.mjs
 * 따로 띄운 서버(4390~4392, 트윈 대신 4393)와 임시 기록 파일만 쓰고, 끝나면 띄운 것을 모두 끈다. 4320 을 켜 둔 채로는 돌지 않는다(next dev 는 폴더마다 하나).
 * PDF 는 R2 의 문제 그림을 읽기만 한다. 사진은 output/tracking-shots/.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LOCAL_TOKEN } from '../../scripts/tracking_local/fake_supabase.mjs';
import { startTwinStub, TWIN_SITE } from './twin-stub.mjs';

const ROOT = path.join(import.meta.dirname, '..', '..'), SHOTS = path.join(ROOT, 'output', 'tracking-shots'), PORT = 4390, SITE = `http://127.0.0.1:${PORT}`;
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const tmp = mkdtempSync(path.join(os.tmpdir(), 'tracking-ui-')), DB = path.join(tmp, 'db.json'), DOWN = path.join(tmp, 'down');
mkdirSync(SHOTS, { recursive: true }); mkdirSync(DOWN);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(80)) { try { const v = await fn(); if (v) return v; } catch { /* 아직 */ } }
  throw new Error(`기다렸지만 안 됨: ${what}`);
}
const db = () => { try { return JSON.parse(readFileSync(DB, 'utf8')); } catch { return { tracking_students: [], tracking_records: [], tracking_grades: [], wrong_answer_records: [] }; } };
/** 화면에서 넣은 기록 / 오답노트에서 저절로 이어진 기록 / 이 시험이 만들기 화면으로 만든 오답노트 */
const made = () => db().tracking_records.filter((x) => x.id[14] !== '8'), linked = () => db().tracking_records.filter((x) => x.id[14] === '8' && x.solved.length), mine = () => db().wrong_answer_records.filter((x) => x.student_name.startsWith('가상'));
let clock = 0;
/** 만들기 화면이 남긴 것처럼 오답노트 기록을 넣는다(이름은 지어낸 것). 버튼 한 번 = 한 묶음 */
async function note(name, date, numbers, { grade = '1학년', textbook = 'synergy-common-math-1' } = {}) {
  const batch_id = crypto.randomUUID(), created_at = new Date(Math.min(Date.parse(`${date}T03:00:00Z`), Date.now() - 864e5) + ++clock * 1000).toISOString();
  const res = await fetch(`http://127.0.0.1:${PORT + 1}/rest/v1/wrong_answer_records`, { method: 'POST', body: JSON.stringify(numbers.map((n) => ({ source: 'fix', batch_id, student_name: name, student_name_raw: name, student_key: name.replace(/\s/g, ''), grade, textbook, problem_key: String(n).padStart(4, '0'), problem_number: n, recorded_on: date, created_at }))) });
  assert.ok(res.ok);
}
const range = (a, b, step = 1) => Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => a + i * step);

const twin = await startTwinStub({ port: PORT + 3, fix: SITE, image: async (book, n) => (await (await fetch(`${SITE}/api/tracking/image?textbook=${book}&key=${n.padStart(4, '0')}`, { headers: { authorization: `Bearer ${LOCAL_TOKEN}` } })).json()).url });
const site = spawn(process.execPath, [path.join(ROOT, 'scripts', 'tracking_local', 'start.mjs')], { cwd: ROOT, env: { ...process.env, TRACKING_LOCAL_PORT: String(PORT), NEXT_PUBLIC_TWIN_URL: `http://127.0.0.1:${PORT + 3}`, TRACKING_LOCAL_DB: DB }, stdio: ['pipe', 'pipe', 'inherit'] });
let said = '';
site.stdout.on('data', (d) => { said += d; });
let edge, ws, count = 0;
const errors = [];
const ok = (name) => { count++; console.log(`  통과 ${name}`); };
const step = async (name, run) => { await run(); ok(name); };
try {
  await until('서버', () => said.includes('열 주소'), 90000);
  edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-sync', '--remote-debugging-port=0', `--user-data-dir=${path.join(tmp, 'edge')}`, 'about:blank'], { stdio: 'ignore' });
  const port = await until('브라우저', () => readFileSync(path.join(tmp, 'edge', 'DevToolsActivePort'), 'utf8').split('\n')[0]);
  const target = await until('탭', async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'));
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const waiting = new Map(), hosts = new Set();
  ws.addEventListener('message', ({ data }) => {
    const m = JSON.parse(data);
    if (m.id && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w.no(new Error(m.error.message)); else w.yes(m.result); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.description ?? a.value).join(' '));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !m.params.entry.url?.endsWith('/favicon.ico')) errors.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`);
    if (m.method === 'Network.requestWillBeSent') { const h = m.params.request.url.match(/^https?:\/\/([^/]+)/)?.[1]; if (h) hosts.add(h); }
    if (m.method === 'Page.javascriptDialogOpening') void cdp('Page.handleJavaScriptDialog', { accept: true });
  });
  const cdp = (method, params = {}) => new Promise((yes, no) => { waiting.set(++id, { yes, no }); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (code) => {
    const r = await cdp('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  for (const d of ['DOM', 'Runtime', 'Page', 'Log', 'Network']) await cdp(`${d}.enable`);
  await cdp('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWN }).catch(() => cdp('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWN }));
  const size = (width, height, mobile = false) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  const text = (sel = 'main') => js(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);
  const has = (words, sel) => until(`'${words}' 보이기`, async () => (await text(sel)).includes(words));
  /** 진짜 마우스 누르기: 가려져 있거나 화면 밖이면 실패한다 */
  const click = async (words, sel = 'button, a, summary, label, input') => {
    const p = await until(`누를 것 ${sel} ${words}`, () => js(`(() => {
      const root = document.querySelector('dialog[open]') ?? document;
      const all = [...root.querySelectorAll(${JSON.stringify(sel)})].filter((e) => e.checkVisibility() && !e.disabled), w = ${JSON.stringify(words)};
      const el = w === '' ? all[0] : all.find((e) => e.innerText.trim() === w) ?? all.find((e) => e.innerText.includes(w));
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + Math.min(r.height / 2, 24);
      const top = document.elementFromPoint(x, y);
      return top && (el === top || el.contains(top)) ? { x, y } : null; })()`));
    for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 });
    await wait(150);
  };
  const type = async (sel, value) => { await click('', sel); await js(`document.querySelector(${JSON.stringify(sel)}).select()`); await cdp(value ? 'Input.insertText' : 'Input.dispatchKeyEvent', value ? { text: value } : { type: 'keyDown', key: 'Delete', windowsVirtualKeyCode: 46 }); await wait(80); };
  /** 리스트박스에서 고르기. 글이 똑같은 것이 먼저, 없으면 그 글로 시작하는 것 */
  const pick = async (name, words) => {
    await until(`${name} 에서 ${words}`, () => js(`(() => {
      const e = [...document.querySelectorAll('main select')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(name)} && x.checkVisibility()), w = ${JSON.stringify(words)};
      if (!e || e.disabled || document.querySelector('dialog[open]')) return false;
      const all = [...e.options].filter((o) => !o.disabled), o = all.find((x) => x.text === w) ?? all.find((x) => x.text.startsWith(w));
      if (!o) return false;
      e.scrollIntoView({ block: 'center' });
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, o.value); e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`));
    await wait(150);
  };
  const picked = (name) => js(`(() => { const e = document.querySelector('main select[aria-label="${name}"]'); return e && e.selectedOptions[0]?.text; })()`);
  const student = (name) => pick('학생', name);
  /** 그 과목에서 센 틀린 문제 수. 과목 탭의 수 = 교재별 줄의 번호와 유사문제·시험의 문항 = 단원 그래프의 합. 번호를 다시 적는 칸은 눌러야 열린다 */
  const attempts = async () => {
    const x = await js(`({ tab: Number(document.querySelector(".subjects [aria-selected=true] span").innerText), units: [...document.querySelectorAll("#units b")].reduce((n, e) => n + Number(e.innerText.match(/^(\\d+)개$/)[1]), 0),
      numbers: document.querySelectorAll("#redo .item").length + [...document.querySelectorAll("#redo .numbers")].filter((e) => !e.querySelector(".item")).flatMap((e) => { const c = e.cloneNode(true); c.querySelectorAll("small").forEach((t) => t.remove()); return c.querySelector("p") ? [...c.querySelectorAll("p")].map((p) => p.textContent) : [c.textContent]; }).reduce((n, t) => n + t.split(",").reduce((m, r) => { const [a, b = a] = r.split("-").map(Number); return m + b - a + 1; }, 0), 0),
      again: document.querySelectorAll(".type-box .wrong, .log, .missed, .total").length })`);
    assert.deepEqual([x.units, x.numbers, x.again], [x.tab, x.tab, 0], JSON.stringify(x));
    // 교재·유사문제·시험 모두 한 줄 꼴: 이름은 한 번, 상자 자리는 같게
    const lines = await js('[...document.querySelectorAll("#redo .redo")].map((e) => { const r = e.querySelector(".numbers").getBoundingClientRect(); return [e.querySelector("b").textContent, Math.round(r.left), Math.round(r.right)]; })'); assert.deepEqual([new Set(lines.map((r) => r[0])).size, new Set(lines.map((r) => `${r[1]} ${r[2]}`)).size], [lines.length, lines.length && 1], JSON.stringify(lines));
    const shown = await text('.cards'), name = await picked('학생');
    assert.ok(!shown.includes(name), `이름은 왼쪽 학생 칸에만: ${name}`); assert.ok(shown.split('틀린 문제').length <= 2 + Number(shown.includes('남은 틀린')), '틀린 문제라는 말은 한 번만'); assert.ok(!/누적|나중에 맞힌/.test(shown)); return x.tab;
  };
  /** 오답분석의 과목 탭 */
  const subject = async (name) => { await click(name, '[role=tab]'); await until(`${name} 탭`, async () => (await text('[role=tab][aria-selected=true] b')) === name); };
  /** 카드 안에서 옆이 잘린 것(카드는 넘친 것을 가린다) */
  const CUT = '[...document.querySelectorAll(".tracking .card")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.innerText.slice(0, 20) + " " + (e.scrollWidth - e.clientWidth))';
  /** 2단인지, 번호 넣는 카드가 저장 단추까지 스크롤 없이 한 화면에 들어오는지 */
  const layout = async (name, fits) => {
    for (const [w, h, mobile] of [[980, 950, false], [1440, 950, false], [390, 844, true]]) {
      await size(w, h, mobile); await js('scrollTo(0, 0)'); await wait(250);
      const g = await js(`(() => { const r = (s) => { const b = document.querySelector(s)?.getBoundingClientRect(); return b && { l: b.left, r: b.right, t: b.top, b: b.bottom }; }; return { side: r('.side'), cards: r('.cards'), entry: r('#entry'), over: document.documentElement.scrollWidth - ${w}, cut: ${CUT} }; })()`);
      assert.ok(g.over <= 0, `${name} ${w}: 옆으로 ${g.over}px 넘침`); assert.deepEqual(g.cut, [], `${name} ${w}: 카드 안에서 잘림`);
      if (mobile) assert.ok(g.cards.t >= g.side.b - 1, `${name} ${w}: 1단`);
      else { assert.ok(g.cards.l >= g.side.r && Math.abs(g.cards.t - g.side.t) < 2, `${name} ${w}: 2단`); if (fits) assert.ok(g.entry.b <= h, `${name} ${w}: 저장까지 ${Math.round(g.entry.b)}px, 화면 ${h}px`); }
      await shot(`${name}_${w}`);
    }
    await size(1440, 900);
  };
  const setDate = async (d) => { await js(`(() => { const e = document.getElementById('date'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, '${d}'); e.dispatchEvent(new Event('input', { bubbles: true })); })()`); await wait(80); };
  const shot = async (name) => { const r = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: await js('({x:0,y:0,width:innerWidth,height:Math.min(document.documentElement.scrollHeight,4200),scale:1})') }); writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64')); };
  const tab = async (hash, words) => { await click({ record: '오답입력', weak: '오답분석', students: '학생 목록' }[hash], 'header nav a'); await has(words); };
  const open = async (url, words, sel = 'main') => { await cdp('Page.navigate', { url: `${SITE}${url}` }); if (words) await has(words, sel); };
  /** 머리말: 어느 폭에서나 글자와 단추가 테두리 안에 있고, 제목·메뉴·단추 묶음 사이가 8px 넘게 떨어지는지(세 탭 모두) */
  const header = async (mode) => {
    for (const w of [360, 375, 430, 480, 600, 700, 719, 720, 758, 820, 899, 900, 960, 1024, 1100, 1440]) {
      await size(w, 900, w < 640);
      for (const hash of ['record', 'weak', 'students']) {
        await js(`location.hash = '${hash}'`);
        await until(`${hash} 탭`, () => js(`document.querySelector('header nav a[aria-current]')?.hash === '#${hash}'`));
        await wait(60);
        const bad = await js(`(() => {
          const head = document.querySelector('header.generator-topbar'), box = head.getBoundingClientRect(), out = [];
          const items = [...head.querySelectorAll('img, h1, a:not(.home), button')].map((e) => {
            const range = document.createRange(); range.selectNodeContents(e);
            const a = e.getBoundingClientRect(), b = e.matches('img') ? a : range.getBoundingClientRect(); // 글자가 제 칸을 넘친 것까지
            return { name: e.innerText || '로고', group: e.closest('nav, .generator-topbar-brand, .generator-topbar-tools'), l: Math.min(a.left, b.left), r: Math.max(a.right, b.right), t: a.top, b: a.bottom };
          });
          for (const i of items) if (i.l < box.left + 6 || i.r > box.right - 6 || i.t < box.top + 4 || i.b > box.bottom - 4) out.push(i.name + ' 테두리 밖');
          items.forEach((i, n) => items.slice(n + 1).forEach((j) => {
            const space = i.group === j.group ? 2 : 8;
            if (i.l < j.r + space && j.l < i.r + space && i.t < j.b && j.t < i.b) out.push(i.name + ' / ' + j.name + ' 붙음');
          }));
          return out; })()`);
        assert.deepEqual(bad, [], `머리말 ${mode} ${hash} 폭 ${w}`);
      }
    }
    await size(1440, 900); await js(`location.hash = 'record'`);
  };
  /** 폭 1440·375 에서 옆으로 넘치는지 보고 사진을 남긴다 */
  const both = async (name) => {
    for (const w of [360, 480, 600, 768, 900, 1024, 1100, 1280]) {
      await size(w, 900, w < 640); await wait(120);
      const over = await js(`document.documentElement.scrollWidth`) - w;
      assert.ok(over <= 0, `${name} ${w}: 옆으로 ${over}px 넘침`); assert.deepEqual(await js(CUT), [], `${name} ${w}: 카드 안에서 잘림`);
    }
    for (const [w, h, mobile] of [[1440, 900, false], [375, 812, true]]) {
      await size(w, h, mobile); await js('scrollTo(0, 0)'); await wait(350);
      const over = await js(`document.documentElement.scrollWidth`) - w; // innerWidth 는 휴대폰 흉내에서 넘친 만큼 같이 늘어나 못 쓴다
      assert.ok(over <= 0, `${name} ${w}: 옆으로 ${over}px 넘침`);
      await shot(`${name}_${w}`);
    }
    await size(1440, 900);
  };
  await size(1440, 900);

  // ── 로그인 없이 ──
  for (const p of ['records', 'index/algebra', 'image?textbook=synergy-algebra&key=0001', 'issued']) assert.equal((await fetch(`${SITE}/api/tracking/${p}`)).status, 401, p);
  assert.equal((await fetch(`${SITE}/api/tracking/link`, { method: 'POST', body: '{}' })).status, 401);
  await open('/tracking');
  await until('로그인 화면으로', async () => (await js('location.pathname')) === '/' && (await text('body')).includes('로그인'));
  ok('로그인하지 않으면 API 다섯이 401, /tracking 은 로그인 화면으로');

  // ── 처음: 학생이 한 명도 없고, 없앤 연습을 켜 둔 채 나갔던 브라우저 ──
  await js(`localStorage.setItem('tracking-view', JSON.stringify({ mode: 'practice', year: 2027, grade: '고2', studentId: 'practice-가상A', textbook: 'synergy-algebra' })); localStorage.setItem('tracking-practice-3', '{}')`);
  await open('/local-login'); await has('학생이 없습니다. 학생 목록에서 넣어 주세요.', '.side'); assert.equal((await text()).split('학생이 없습니다').length, 2, '같은 말은 한 번만'); assert.equal(await js('!!document.querySelector("main input")'), false);
  assert.ok(!/연습/.test(await text('body'))); assert.equal(await js(`localStorage.getItem('tracking-practice-3')`), null);
  assert.deepEqual(await js('[...document.querySelector("select[aria-label=연도]").options].map((o) => o.text)'), ['2027', '2028']);
  await has('오답노트를 만들면 학생이 저절로 등록됩니다.');
  await both('01_학생없음');
  await click('학생 목록', '.side a'); await has('아직 학생이 없습니다.'); await tab('weak', '학생이 없습니다.'); assert.equal(await js('document.querySelector(".side p a").getAttribute("href")'), '#students'); await tab('record', '학생이 없습니다.');
  ok('학생이 없으면 학생 목록으로 가는 글만 보임. 연습은 어디에도 없고, 연습을 켜 둔 브라우저도 내 기록으로 열림');

  // ── 오답노트 기록이 저절로 이어짐 ──
  const first = range(1003, 1162, 3); // 54문항
  await note('나시험', '2027-11-20', first); await note('나시험(1)', '2027-12-04', first.slice(0, 24)); await note('나시험(2)', '2027-12-04', range(1201, 1247, 2));
  await note('나시험(평내)', '2027-12-04', [9, 12, 688, 700, 1233]); await note('다시험', '2027-12-05', [3, 5], { grade: '2학년', textbook: 'synergy-algebra' });
  await note('마시험', '2026-12-31', [1, 2]); await note('바시험', '2026-12-31', [3], { grade: '' }); // 2026 것은 잇지도 묻지도 않는다
  await note('라시험', '2027-12-06', [7, 9], { grade: '' }); await note('나시험', '2027-12-06', [1, 2], { textbook: 'ssen-common-math-1' });
  const remembered = (year, grade) => js(`localStorage.setItem('tracking-view', JSON.stringify({ year: ${year}, grade: '${grade}', textbook: 'synergy-algebra' }))`);
  await remembered(2026, '고3'); await open('/tracking'); // 2026 을 기억한 브라우저도 2027 로, 빈 화면으로 뜬 뒤 학생이 생김
  await has('오답노트에서'); assert.deepEqual([await picked('연도'), await picked('학생')], ['2027', '나시험']);
  await remembered(2028, '고3'); await cdp('Page.reload'); await wait(1500); await has('오답노트에서'); assert.deepEqual([await picked('연도'), await picked('학생')], ['2027', '나시험']); // 학생이 있는데 빈 자리를 기억함
  await pick('연도', '2028'); await wait(2500); assert.equal(await picked('연도'), '2028'); assert.equal(await js('!!document.querySelector("select[aria-label=학생]")'), false); // 직접 고르면 비어 있어도 그대로
  await pick('연도', '2027'); await has('오답노트에서'); assert.deepEqual(await js('[...document.querySelector("select[aria-label=연도]").options].map((o) => o.text)'), ['2027', '2028']);
  ok('2026 을 기억한 브라우저도 2027 로 열리고, 직접 고른 자리는 비어 있어도 그대로');
  assert.deepEqual(linked().map((x) => x.wrong.length).sort((x, y) => x - y), [2, 5, 24, 54]);
  await has('이어지지 않은 오답노트 기록 1건'); await both('02_저절로이어짐'); await layout('30_저절로이어짐');
  await student('나시험(평내)'); await has('9, 12, 688, 700, 1233번', '.past'); await has('5개', '.past');
  await tab('students', '2027 고1 학생'); assert.ok(!/올리기|마시험|바시험/.test(await text('body'))); await has('나시험(평내)', 'main table'); await has('오답추적에 없는 교재로 만든 오답노트 1건'); await both('05_학생목록'); await layout('32_학생목록');
  ok('오답노트 기록 7묶음 → 학생 3명과 기록 4개가 저절로 생김, 끝 숫자 괄호는 한 학생, 겹친 묶음은 세지 않음');
  await click('학생 고르기'); await has('학년이 적혀 있지 않습니다', 'dialog'); await shot('03_학생고르기');
  const choose = (name, value) => js(`(() => { const e = document.querySelector('dialog select[aria-label="${name}"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  assert.equal(await js('document.querySelector(\'dialog select[aria-label="라시험 이을 학생"]\').value'), 'new'); await choose('라시험 학년', '고2'); await wait(100); await click('정하기'); await has('모두 정했습니다', 'dialog'); await click('닫기');
  await pick('학년', '고2'); await has('라시험', 'main table'); assert.equal(await js('!!document.querySelector(".links")'), false);
  ok('학년이 없는 기록은 건수로 알리고, 학생을 한 번 고르면 이어짐');
  // 두 창에서 함께 열기
  await note('다시험', '2027-12-08', [40, 44], { grade: '2학년', textbook: 'synergy-algebra' });
  const tabs = await Promise.all([1, 2, 3].map(() => cdp('Target.createTarget', { url: `${SITE}/tracking` })));
  await until('두 창', () => linked().length === 6); await wait(2500);
  assert.deepEqual([linked().length, db().tracking_records.length, db().tracking_students.length], [6, 7, 4]);
  for (const t of tabs) await cdp('Target.closeTarget', t); await cdp('Page.bringToFront');
  ok('새 오답노트가 생긴 뒤 세 창에서 함께 열어도 한 번만 이어짐');
  // 지우기 → 다시 열어도 그대로, 고치기 → 덮어쓰지 않음
  await open('/tracking#record', '지난 기록'); await wait(500); await cdp('Page.reload'); await wait(1500); await has('지난 기록'); await pick('학년', '고2'); await student('다시험'); await has('오답노트에서');
  await click('지우기', 'tbody tr button'); await click('지우기'); await until('지워짐', () => linked().length === 5);
  await click('되돌리기'); await until('되돌림', () => linked().length === 6); await wait(500); await click('지우기', 'tbody tr button'); await click('지우기'); await until('다시 지워짐', () => linked().length === 5);
  await wait(400); await click('고치기', 'tbody tr button'); await has('기록 고치기'); await type('input[name=wrong]', '3, 5, 8'); await click('고친 대로 저장'); await has('방금 저장한 기록');
  await cdp('Page.reload'); await has('오답노트에서'); await wait(2000);
  assert.deepEqual(linked().filter((x) => x.textbook === 'synergy-algebra').map((x) => x.wrong), [[3, 5, 8]]);
  ok('지운 기록은 다시 열어도 살아나지 않고, 고친 것은 그대로');
  await pick('학년', '고1'); await student('나시험'); await tab('weak', '유사문제 풀기'); await until('뽑은 날', async () => /2027\. 11\. 20\. 오답노트 만듦/.test(await text('#issued'))); await both('04_이어진약점'); await layout('31_약점');

  // ── 2026 에만 있던 학생(감춰짐) 이름을 2027 에 넣기 ──
  const put = async (table, row) => assert.ok((await fetch(`http://127.0.0.1:${PORT + 1}/rest/v1/${table}`, { method: 'POST', body: JSON.stringify(row) })).ok), old = '20000000-0000-4000-8000-000000000001';
  await put('tracking_students', { id: old, name: '사시험', tag: '', name_key: '사시험', tag_key: '' }); await put('tracking_grades', { student_id: old, school_year: 2026, grade: '고1' });
  await open('/tracking#record', '학년'); await pick('학년', '고2'); assert.ok(!(await text('body')).includes('사시험'));
  await tab('students', '고2에 넣기'); await type('input[aria-label="새 학생 이름"]', '사시험'); await click('고2에 넣기'); await has('사시험', 'main table'); await tab('record', '번호 넣기'); await until('감춰진 학생', async () => (await picked('학생')) === '사시험');
  assert.deepEqual([db().tracking_students.filter((x) => x.name === '사시험').length, db().tracking_grades.filter((x) => x.student_id === old).map((x) => [x.school_year, x.grade])], [1, [[2026, '고1'], [2027, '고2']]]);
  await setDate('2026-12-31'); await has('2027년 1월 1일부터 푼 것만 넣을 수 있습니다'); await type('input[name=wrong]', '3'); assert.equal(await js('document.getElementById("save").disabled'), true); await shot('34_2026날짜');
  await type('input[name=wrong]', ''); await setDate('2027-01-01'); await wait(100); assert.ok(!(await text()).includes('1월 1일부터'));
  await tab('students', '사시험'); await js(`[...[...document.querySelectorAll('main tbody tr')].find((x) => x.innerText.includes('사시험')).querySelectorAll('button')].find((b) => b.innerText === '빼기').click()`); await click('빼기'); await until('빠짐', async () => !(await text('main table')).includes('사시험'));
  assert.deepEqual(db().tracking_grades.filter((x) => x.student_id === old).map((x) => x.school_year), [2026]);
  ok('감춰진 2026 학생 이름을 넣으면 그 학생이 나오고 2026 것은 그대로, 2026 날짜는 저장을 막음');

  // ── 새 학생: 학생 목록에서만. 넣으면 오답입력에서도 그 학생이 골라져 있다 ──
  await tab('record', '학년'); await pick('학년', '고2'); assert.equal(await js('!!document.querySelector("[aria-label=\\"새 학생 이름\\"]")'), false); await tab('students', '고2에 넣기');
  await type('input[aria-label="새 학생 이름"]', '가상 하나'); await click('고2에 넣기'); await has('가상 하나', 'main table'); await tab('record', '번호 넣기'); assert.deepEqual([await picked('연도'), (await picked('학년')).slice(0, 2), await picked('학생')], ['2027', '고2', '가상 하나']);
  await tab('students', '가상 하나');
  await type('input[aria-label="새 학생 이름"]', '가상하나'); await has('같은 이름의 학생이 이미');
  await click('고2에 넣기'); await has('구분할 말을 적어 주세요. 예) 도농');
  await type('input[aria-label="구분할 말"]', '도농'); await click('고2에 넣기'); await has('가상하나(도농)', 'main table');
  const row = () => js(`(() => { const tr = [...document.querySelectorAll('main tbody tr')].find((x) => x.innerText.includes('도농')); [...tr.querySelectorAll('button')].find((b) => b.innerText === '빼기').click(); })()`);
  await row(); await click('빼기'); await until('빠짐', async () => !(await text('main table')).includes('도농'));
  ok('새 학생은 학생 목록에서만: 넣으면 오답입력에서 그 연도·학년·학생. 구분할 말, 빼기');

  // ── 내 기록: 번호 ──
  await tab('record', '학년'); await student('가상 하나'); await header('내 기록'); await until('가상 하나', async () => (await picked('학생')) === '가상 하나');
  await pick('과목', '대수');
  await setDate('2027-01-05');
  assert.equal(await js('!!document.querySelector("input[name=solved]")'), false); await has('푼 범위는 저절로 잡힙니다');
  assert.deepEqual(await js('[...document.querySelectorAll(".entry input")].map((e) => e.name || e.id)'), ['date', 'wrong']); // 세모·안 푼 번호 칸은 없다
  await type('input[name=wrong]', '3, 7, 12, 9999'); await has('9999번은 이 교재에 없습니다');
  assert.equal(await js('document.getElementById("save").disabled'), true);
  await type('input[name=wrong]', '1, 2, 3, 7, 12, 60, 700'); await has('이 범위로 셉니다: 1-12, 60, 700');
  await type('input[name=wrong]', '1, 2, 3, 5, 7, 9, 20'); await has('이 범위로 셉니다: 1-20');
  await layout('33_오답입력', true);
  for (const [i, name] of ['안 풂', '맞음'].entries()) { await click('', '.cell[aria-label^="20번"]'); assert.equal(await js('document.querySelector(\'.cell[aria-label^="20번"]\').ariaLabel'), `20번 ${name}`, `${i + 1}번 누름`); } // 틀림 → 안 풂 → 맞음 assert.equal(await js('document.querySelectorAll(".cell").length'), 20); // 끝 번호를 눌러 봐도 칸이 사라지지 않는다
  assert.equal(await js('document.querySelector("input[name=wrong]").value'), '1-3, 5, 7, 9'); await click('', '.cell[aria-label^="20번"]'); await click('', '.cell[aria-label^="12번"]');
  assert.equal(await js('document.querySelector("input[name=wrong]").value'), '1-3, 5, 7, 9, 12, 20');
  await both('06_번호넣기');
  await cdp('Network.setBlockedURLs', { urls: ['*/api/tracking/records*'] });
  await click('대수 저장'); await has('저장하지 못했습니다');
  assert.equal(await js('document.querySelector("input[name=wrong]").value'), '1-3, 5, 7, 9, 12, 20');
  assert.equal(made().length, 0);
  await shot('07_저장실패');
  await cdp('Network.setBlockedURLs', { urls: [] });
  errors.length = 0; // 일부러 끊은 것
  await click('대수 저장'); await has('방금 저장한 기록');
  assert.deepEqual([made().length, made()[0].wrong, made()[0].solved.length, made()[0].skipped], [1, [1, 2, 3, 5, 7, 9, 12, 20], 20, []]);
  ok('저장이 안 되면 실패라고 말하고 번호가 남으며, 다시 누르면 한 번만 저장됨');
  await both('08_저장뒤');

  // ── 오답분석 → 오답노트 만들기 ──
  await tab('weak', '유사문제 풀기'); await wait(1500); assert.ok(!/만듦/.test(await text('#redo')), '뽑은 적이 없으면 아무 글도 없다'); assert.ok(!/다시 풀|틀림|번호 복사/.test(await text('#redo')));
  await both('09_약점_내기록');
  assert.equal(await js('document.querySelectorAll("#redo .check").length'), 0); assert.ok(!/문항|개/.test(await text('#redo'))); // 틀린 것은 모두 넣고, 수는 과목 탭에만
  assert.ok(!/[△]|세모/.test(await text())); assert.equal(await attempts(), 8); assert.ok(!/푼 문항|문항 중/.test(await text('.cards')));
  await click('오답노트 만들기', '#redo button');
  await has('오답추적에서 가져온 번호입니다', 'body');
  const filled = () => js('({ numbers: document.getElementById("hs-problem-numbers").value, left: sessionStorage.length, url: location.href, body: document.body.innerText })');
  const a = await filled();
  assert.equal(a.numbers, '1-3, 5, 7, 9, 12, 20'); assert.equal(a.left, 0); assert.equal(a.url, `${SITE}/`);
  assert.match(a.body, /가상 하나 · 2학년/);
  assert.ok(await js('[...document.querySelectorAll("input")].some((e) => e.value === "가상 하나")'));
  await until('미리보기', async () => (await text('body')).includes('최신 상태로 갱신되었습니다') || js('!!document.querySelector("iframe[src^=blob], object, canvas")'), 60000);
  await wait(1500);
  assert.equal(mine().length, 0);
  await both('10_만들기화면');
  ok('만들기 화면에 학생·학년·교재·번호가 채워지고, 주소와 저장소에 이름이 남지 않으며, PDF 를 받기 전에는 기록하지 않음');
  await click('다운로드', 'button');
  const pdf = await until('PDF 받기', () => readdirSync(DOWN).find((f) => f.endsWith('.pdf')), 90000);
  await wait(800);
  assert.ok(readFileSync(path.join(DOWN, pdf)).subarray(0, 5).toString() === '%PDF-');
  writeFileSync(path.join(SHOTS, '받은_오답노트.pdf'), readFileSync(path.join(DOWN, pdf)));
  await until('오답 기록', () => mine().length === 8); assert.ok(mine().every((x) => x.batch_id[14] === '8'), '오답추적이 넘긴 번호라는 표시');
  await cdp('Page.reload'); await has('고등부', 'body');
  assert.ok(!(await text('body')).includes('오답추적에서 가져온'));
  ok('PDF 가 받아지고(로컬 기록 8줄), 새로 고치면 가져온 것이 남지 않음');

  // ── 뽑은 날짜 → 다시 푼 결과 → 빠짐 ──
  await open('/tracking#weak', '유사문제 풀기'); await has('오답노트 만듦', '#issued');
  await until('뽑은 날짜', async () => { const t = await text('#issued'); return /^1-3, 5, 7, 9, 12, 20\s+\d+\. \d+\. \d+\. 오답노트 만듦$/.test(t.trim()); });
  await both('11_뽑은날');
  await tab('record', '번호 넣기');
  await setDate('2027-01-08'); await type('input[name=wrong]', '7, 41'); await has('전에 틀린 9, 12, 20번은 안 푼 것으로 두었습니다'); await shot('10_전에틀린번호');
  await click('', '.cell[aria-label^="9번"]'); await has('전에 틀린 12, 20번은'); await click('대수 저장'); await has('방금 저장한 기록');
  assert.deepEqual([made().at(-1).solved.length, made().at(-1).skipped], [35, [12, 20]]);
  await tab('weak', '유사문제 풀기');
  await until('만든 날', async () => /^1-3, 5, 7, 12, 20\s+\d+\. \d+\. \d+\. 오답노트 만듦\s+41\s+아직 안 만듦$/.test((await text('#issued')).trim())); assert.equal(await attempts(), 8); await shot('11_만든날나뉨');
  assert.match(await text('#redo'), /아직 안 만든 것만$/);
  ok('다시 풀어 맞힌 것은 다시 풀 문제에서 빠지고, 뽑은 것과 안 뽑은 것이 나뉨');

  // ── 고치기·지우기·되돌리기, 같은 이름 ──
  await tab('record', '지난 기록');
  await click('고치기', 'tbody tr button'); await has('기록 고치기');
  assert.match(await text('.range'), /7-41/); await type('input[name=wrong]', '1, 7, 41'); await click('고친 대로 저장'); await has('방금 저장한 기록');
  assert.deepEqual(made().find((r) => r.solved_on === '2027-01-08').wrong, [1, 7, 41]);
  await click('지우기', 'tbody tr button'); await click('지우기'); await until('지워짐', () => made().length === 1);
  await click('되돌리기'); await until('되돌림', () => made().length === 2);
  await tab('students', '가상 하나');
  await type('input[aria-label="새 학생 이름"]', '가상하나'); await type('input[aria-label="구분할 말"]', '도농'); await click('고2에 넣기'); await has('가상하나(도농)', 'main table');
  await both('12_학생목록');
  await tab('record', '지난 기록'); await student('가상 하나'); await has('지난 기록'); await tab('weak', '유사문제 풀기');
  await until('뽑은 날', async () => /\d+\. \d+\. \d+\. 오답노트 만듦/.test(await text('#issued')));
  await shot('13_같은이름');
  ok('고치기·지우기·되돌리기, 이름이 같은 학생이 둘이어도 뽑은 날이 제 학생에게만 보임');

  // ── 100문항 나누기, 적던 번호 지키기 ──
  // 고른 학생만 청록 테두리. 과목 색과 다르고 초점(흰 줄)과도 다르다. 두 화면에서 같다
  for (const hash of ['record', 'weak']) {
    await tab(hash, '학년'); await js('document.activeElement.blur()');
    const look = await js('[...document.querySelectorAll(".side select")].map((e) => { const c = getComputedStyle(e); return [e.ariaLabel, c.borderTopColor, c.borderTopWidth, parseFloat(c.fontSize), Number(c.fontWeight)]; })'), on = look.filter((x) => x[1] === 'rgb(94, 234, 212)');
    assert.deepEqual(on.map((x) => x[0]), ['학생']); assert.ok(on[0][2] === '2px' && on[0][3] >= 17 && on[0][4] >= 700 && look.filter((x) => x !== on[0]).every((x) => x[3] < on[0][3] && x[4] < 700), JSON.stringify(look));
  }
  // ── 로고와 '오답추적': 오답입력 맨 위로. 고른 학생과 적던 번호는 메뉴로 옮길 때처럼 그대로 ──
  await tab('record', '번호 넣기'); await type('input[name=wrong]', '3, 5'); await tab('weak', '학년'); await size(1440, 500); await js('scrollTo(0, 200)'); const who = [await picked('연도'), await picked('학년'), await picked('학생')];
  for (const sel of ['header .home img', 'header .home h1']) {
    await tab('weak', '학년'); assert.equal(await js(`document.querySelector('${sel}').closest('a').ariaLabel`), '오답추적 첫 화면'); await click('', sel);
    await until('오답입력', () => js("location.hash === '#record' && scrollY === 0 && document.querySelector('header nav a[aria-current]').hash === '#record'")); assert.deepEqual([await picked('연도'), await picked('학년'), await picked('학생')], who); assert.equal(await js('document.querySelector("input[name=wrong]").value'), '3, 5');
  }
  await js('scrollTo(0, 300)'); assert.ok(await js('scrollY') > 0); await js("document.querySelector('header .home').click()"); await until('맨 위', () => js('scrollY === 0')); await type('input[name=wrong]', ''); await size(1440, 900);
  ok('로고와 오답추적 글자를 누르면 오답입력 맨 위로, 고른 학생과 적던 번호 그대로');
  ok('고른 학생 칸만 도드라짐(오답입력·오답분석 같음), 이름은 그 칸에만');
  await tab('record', '번호 넣기'); await student('가상하나(도농)'); await until('도농', async () => (await picked('학생')) === '가상하나(도농)');
  await setDate('2027-02-01'); await type('input[name=wrong]', '1-130'); await has('번호 칸 130개'); assert.equal(await js('document.querySelector(".fold").open'), false); await click('번호 칸 130개'); await until('펼침', () => js('document.querySelector(".fold").open')); await shot('07_번호칸접힘');
  await click('', '.cell[aria-label^="130번"]'); await click('번호 칸 130개'); await until('접힘', () => js('!document.querySelector(".fold").open')); assert.match(await text('.counts'), /안 풂 1 \(130번\)/); // 접혀 있어도 보인다
  await type('input[name=wrong]', '1-130'); assert.ok(!(await text('.counts')).includes('안 풂')); // 다시 적으면 적은 쪽
  await student('가상 하나'); await has('적던 번호가 있습니다', 'dialog'); await click('그만두기');
  assert.equal(await js('document.querySelector("input[name=wrong]").value'), '1-130');
  await click('저장', '#save'); await has('방금 저장한 기록');
  assert.match(await text('main'), /오답노트 만들기 1\/2 100문항[\s\S]*오답노트 만들기 2\/2 30문항/);
  await click('오답노트 만들기 2/2'); await has('오답추적에서 가져온 번호입니다', 'body');
  assert.equal((await filled()).numbers, '101-130');
  assert.match((await filled()).body, /오답추적에서 가져온 번호입니다\(가상하나 · 2학년\)/);
  ok('100문항이 넘으면 나누어 보내고, 만들기 화면에는 구분할 말 없이 이름만 감');

  // ── 내신·모의고사 ──
  await wait(1500);
  const sent = [];
  ws.addEventListener('message', ({ data }) => { const m = JSON.parse(data); if (m.method === 'Network.requestWillBeSent') sent.push(m.params.request.url); });
  const records = made, count2 = records().length;
  await open('/tracking#record', '지난 기록'); await student('가상 하나'); await until('가상 하나', async () => (await picked('학생')) === '가상 하나');
  assert.ok(!sent.some((u) => u.includes('exams-')), '시너지만 쓰는 학생은 시험 자료를 받지 않는다');
  const t0 = Date.now(); await pick('자료', '내신'); await until('학교', async () => (await picked('학교')) === '고르기'); console.log(`  (내신 자료를 처음 여는 데 ${Date.now() - t0}ms, 누르고 기다린 150ms 포함)`);
  await pick('학교', '동화고');
  await both('16_내신고르기');
  await pick('시험', '고2 2026 1중간'); await has('동화고2 2026 1중간 번호 넣기');
  assert.equal(await js('document.querySelectorAll(".cell").length'), 20); assert.equal(await js('!!document.querySelector(".range")'), false);
  await setDate('2027-04-26'); await type('input[name=wrong]', '9, 16, 21'); await has('21번은 이 시험에 없습니다(1-20번)');
  await type('input[name=wrong]', '9, 12, 16');
  for (let i = 0; i < 2; i++) await click('', '.cell[aria-label^="5번"]'); await has('안 풂 1 (5번)', '.counts'); await both('17_내신번호');
  await type('input[name=wrong]', '5, 9, 12, 16'); assert.deepEqual([await js('document.querySelectorAll("#entry .msg.bad").length'), await js('document.getElementById("save").disabled'), await js('document.querySelector(\'.cell[aria-label^="5번"]\').ariaLabel')], [0, false, '5번 틀림']); // 눌러 둔 안 풂 때문에 막히지 않는다
  await type('input[name=wrong]', '9, 12, 16'); await has('안 풂 1 (5번)', '.counts'); await click('', '.cell[aria-label^="5번"]'); assert.ok(!(await text('.counts')).includes('안 풂'));
  await click('동화고2 2026 1중간 저장'); await has('방금 저장한 기록'); await has('시험 문항은 오답노트로 뽑지 못합니다');
  assert.equal(records().length, count2 + 1);
  const exam = records().at(-1);
  assert.deepEqual([exam.textbook, exam.solved.length, exam.wrong, exam.retry], ['naesin/동화고2_2026_1학기중간', 20, [9, 12, 16], []]);
  // 같은 시험을 본 다음 학생: 학생만 누르면 시험이 그대로
  await student('가상하나(도농)'); await until('도농', async () => (await picked('학생')) === '가상하나(도농)'); await has('동화고2 2026 1중간 번호 넣기');
  assert.equal(await js('document.querySelectorAll(".cell").length'), 20); assert.equal(await js('!!document.querySelector(".range")'), false);
  await student('가상 하나'); await type('input[name=wrong]', '9'); await has('기록이 이미 있습니다'); await type('input[name=wrong]', '');
  ok('내신: 자료 → 학교 → 시험이면 번호가 모두 채워지고, 다음 학생은 학생만 누르면 됨. 시너지만 볼 때는 시험 자료를 받지 않음');
  await pick('자료', '모의고사'); await pick('시험 학년', '고3'); await pick('시험 연도', '2026'); await pick('회차', '9월 모평');
  await has('선택과목'); assert.equal(await js('!!document.getElementById("save")'), false);
  await pick('선택과목', '미적분'); await setDate('2027-05-10');
  await type('input[name=wrong]', '12, 22, 28'); await has('23-30번은 유형 자료가 없어'); await both('18_모의번호'); await layout('33_모의고사', true);
  await click('고3 2026 9월 모평 저장'); await has('방금 저장한 기록');
  assert.equal(records().at(-1).textbook, 'mock/고3_2026-09_모평/미적분');
  await pick('회차', '6월 모평'); await has('고3 2026 6월 모평 번호 넣기'); // 선택과목을 다시 묻지 않는다
  await click('고치기', 'tbody tr button'); await has('고3 2026 9월 모평 기록 고치기');
  assert.equal(await js('document.querySelector("input[name=wrong]").value'), '12, 22, 28'); assert.equal(await picked('회차'), '9월 모평');
  await pick('시험 연도', '2025'); assert.equal(await picked('회차'), '고르기'); assert.equal(await js('!!document.getElementById("save")'), false); // 시험을 다시 고르기 전에는 저장 단추가 없다
  await pick('시험 연도', '2026'); await pick('회차', '9월 모평'); await has('고3 2026 9월 모평 기록 고치기');
  await type('input[name=wrong]', '12, 22'); await click('고친 대로 저장'); await has('방금 저장한 기록');
  assert.deepEqual(records().find((r) => r.textbook.startsWith('mock/')).wrong, [12, 22]);
  ok('모의고사: 회차 → 선택과목(학생마다 처음 한 번), 23~30번 미적분은 알려 주고 기록만, 고치기');
  await tab('weak', '볼 자료');
  /** 탭 수 = 그 과목의 틀린 번호 수. 처음 열리는 것은 가장 많은 과목(같으면 앞 과목) */
  const subjectTabs = () => js('[...document.querySelectorAll(".subjects [role=tab]")].map((e) => ({ name: e.querySelector("b").innerText, n: Number(e.querySelector("span").innerText), on: e.ariaSelected === "true", focus: e === document.activeElement, color: e.style.getPropertyValue("--subject") }))');
  const tabSums = async () => {
    const first = await subjectTabs(); assert.equal(first.findIndex((t) => t.on), first.findIndex((t) => t.n === Math.max(...first.map((x) => x.n))), JSON.stringify(first));
    for (const t of first) { await subject(t.name); assert.equal(await attempts(), t.n, t.name); }
    return first;
  };
  // 과목 탭: 글쇠로도 옮긴다
  {
  const first = await tabSums(); assert.ok(first.length > 1);
  assert.equal(new Set(first.map((t) => t.color)).size, first.length); assert.equal(await js('!!document.querySelector("select[aria-label=\\"볼 과목\\"]")'), false);
  const key = async (k) => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: { End: 35, Home: 36, ArrowLeft: 37, ArrowRight: 39 }[k] }); await wait(150); const t = await subjectTabs(), i = t.findIndex((x) => x.on); assert.ok(t[i].focus); assert.equal(await js('document.getElementById("subject").getAttribute("aria-labelledby") === document.activeElement.id'), true); return i; };
  await subject(first[0].name); assert.deepEqual([await key('ArrowRight'), await key('ArrowLeft'), await key('ArrowLeft'), await key('ArrowRight'), await key('End'), await key('Home')], [1, 0, first.length - 1, 0, first.length - 1, 0]);
  ok(`과목 탭 ${first.length}개: 틀린 문제가 많은 과목이 먼저, 탭 수 = 번호 수 = 단원 합, 이름과 수는 한 번만, 색이 모두 다름, 글쇠로 옮기기`);
  }
  // 오답 유형: 기준 없이 모두 한 칸씩, 많이 틀린 것부터. 접은 것도 판정 글도 없다
  await subject('대수'); assert.deepEqual(await js('[...document.querySelectorAll("[aria-label=\\"볼 자료\\"] label")].map((e) => e.innerText.trim())'), ['시너지', '내신', '고3 모의고사']);
  const boxes = () => js('[...document.querySelectorAll("#wrong-types .type-box:not(#untyped)")].map((e) => e.id.slice(5))');
  assert.ok((await boxes()).length > 1); assert.ok(!/오답 유형/.test(await text('#wrong-types'))); assert.equal(await js('document.querySelectorAll("#wrong-types details").length'), 0);
  assert.ok(!/약함|약한 유형|지켜보기|나아지는 중|판정한|후보로/.test(await text('body'))); assert.ok(!/자세히|처방|개 틀림|틀린 유형|풀릴 문제|이번에 풀 번호|푼 문항|더 풀 문항|단원으로 묶어/.test(await text('main')));
  ok('오답 유형: 틀린 유형이 모두 펼쳐져 한 칸씩, 판정 글 없음');
  const flip = (name) => click(name, '[aria-label="볼 자료"] label');
  const offs = () => js('[...document.querySelectorAll("[aria-label=\\"볼 자료\\"] label")].filter((e) => !e.querySelector("input").checked).map((e) => e.innerText.trim())');
  const whole = await attempts();
  await wait(1500); // 늦게 온 글이 화면을 밀면 엉뚱한 데를 누른다
  assert.deepEqual(await js('[...document.querySelectorAll("#redo-naesin .of, #redo-mock .of")].map((e) => e.textContent)'), ['동화고2 2026 1중간', '고3 2026 9월 모평']);
  await both('19_약점_합침');
  await flip('내신'); await flip('고3 모의고사'); await until('둘 끔', async () => (await offs()).join() === '내신,고3 모의고사'); assert.equal(await js('!!document.querySelector("#redo-naesin, #redo-mock")'), false); const only = await attempts();
  await flip('시너지'); await has('켜 둔 자료에는 기록이 없습니다');
  await flip('내신'); await until('내신만', async () => (await offs()).join() === '시너지,고3 모의고사'); const school = await attempts();
  await flip('내신'); await flip('고3 모의고사'); await until('모의만', async () => (await offs()).join() === '시너지,내신'); const mockN = await attempts();
  assert.equal(school, 3);
  assert.equal(only + school + mockN, whole);
  await flip('시너지'); await flip('내신'); assert.equal(await attempts(), whole);
  await click('', '#redo-naesin .item, #redo-mock .item'); await until('시험 그림', () => js('(() => { const i = document.querySelector("dialog img"); return i?.complete && i.naturalWidth > 50; })()'));
  await shot('20_시험문항'); await click('닫기');
  await tab('record', '지난 기록'); await click('지우기', 'tbody tr button'); await click('지우기'); await until('시험 기록 지워짐', () => !records().some((r) => r.textbook.startsWith('mock/')));
  await tab('weak', '볼 자료'); assert.ok(!(await text('main')).includes('고3 모의고사'));
  ok(`오답 유형: 세 자료를 합쳐 셈(대수 ${whole} = 시너지 ${only} + 내신 ${school} + 모의 ${mockN}), 자료별로 보기, 시험 문항 그림, 지우면 빠짐`);

  // 그림이 아직 R2 에 없는 시험은 문제 글로
  await tab('record', '지난 기록'); await pick('자료', '내신'); 
  await pick('학교', '와부고');
  await pick('시험', '고1 2026 1중간'); await has('와부고1 2026 1중간 번호 넣기');
  await setDate('2027-04-27'); await type('input[name=wrong]', '3'); await click('와부고1 2026 1중간 저장'); await has('방금 저장한 기록');
  await tab('weak', '볼 자료'); await subject('공통수학1'); await click('', '#redo-naesin .item, #redo-mock .item');
  await until('문제 글', () => js('document.querySelector("dialog .problem")?.innerText.length > 10')); await shot('21_시험문항_글'); await click('닫기');
  ok('그림이 없는 시험 문항은 문제 글과 수식으로 보임');

  // 시험 자료를 못 받아도(아직 올리지 않았거나 끊김) 시너지는 그대로
  await cdp('Network.setBlockedURLs', { urls: ['*/index/exams-*'] });
  await open('/tracking#weak', '가상 하나'); await cdp('Page.reload'); await wait(500); await has('가상 하나'); await student('가상 하나');
  await has('내신 자료를 읽지 못해 그 기록은 빼고 보였습니다'); await subject('대수').catch(() => undefined); await has('유사문제 풀기');
  await shot('22_시험자료없음_약점');
  await tab('record', '지난 기록'); await has('내신 자료를 읽지 못했습니다'); await shot('22_시험자료없음_기록');
  await pick('자료', '시너지'); await pick('과목', '대수'); await setDate('2027-05-20'); await type('input[name=wrong]', '60'); await click('대수 저장'); await has('방금 저장한 기록');
  await cdp('Network.setBlockedURLs', { urls: [] }); errors.length = 0; // 일부러 끊은 것
  await pick('자료', '내신'); await until('이 학생이 마지막에 넣은 학교', async () => (await picked('학교')) === '와부고'); assert.equal(await picked('시험'), '고르기');
  ok('시험 자료를 못 받아도 시너지 기록·약점은 그대로 쓰고, 까닭을 적음');

  // 고1·고2 모의고사: 학년 → 연도 → 회차, 선택과목 없음, 한 번 넣으면 과목마다 나뉘고 학년마다 켜고 끔
  await tab('students', '가상 하나'); await type('input[aria-label="새 학생 이름"]', '가상 셋'); await click('고2에 넣기'); await has('가상 셋', 'main table');
  await tab('record', '지난 기록'); await student('가상 셋'); await has('아직 저장한 기록이 없습니다');
  const mockOf = async (grade, month, date, wrong) => {
    await pick('자료', '모의고사'); await pick('시험 학년', grade); await pick('시험 연도', '2025'); await pick('회차', `${month}월 학평`);
    await has(`${grade} 2025 ${month}월 학평 번호 넣기`); assert.equal(await js('!!document.querySelector("[aria-label=선택과목]")'), false); assert.equal(await js('document.querySelectorAll(".cell").length'), 30);
    await setDate(date); await type('input[name=wrong]', wrong); if (grade === '고1') await both('27_고1모의번호');
    await click(`${grade} 2025 ${month}월 학평 저장`); await has('방금 저장한 기록'); assert.equal(records().at(-1).textbook, `mock/${grade}_2025-0${month}_학평`);
  };
  // 시험을 넣은 적 없는 학생: 다른 학생에게 넣은 시험으로 맞추지 않고, '요즘 넣은 시험' 칸도 없다
  await pick('자료', '내신'); await until('학교 고르기', async () => (await picked('학교')) === '고르기'); assert.ok(!await picked('시험'));
  await student('가상 하나'); await until('그 학생의 학교', async () => (await picked('학교')) === '와부고'); await both('34_요즘칸없음_내신');
  await student('가상 셋'); await until('다시 비어 있음', async () => (await picked('학교')) === '고르기');
  await pick('자료', '모의고사'); await has('회차'); await both('34_요즘칸없음_모의'); assert.ok(!(await text('main')).includes('요즘 넣은'));
  await mockOf('고1', 9, '2027-05-02', '1-30'); await mockOf('고2', 3, '2027-05-03', '1-30');
  const mockFile = JSON.parse(readFileSync('data/tracking/exams-mock.json', 'utf8')), tally = (grade, subject) => mockFile.exams.find((e) => e.id === `${grade}_2025-0${grade === '고1' ? 9 : 3}_학평`).problems.filter((p) => p[2] >= 0 && mockFile.subjects[p[1]] === subject).length;
  await tab('weak', '볼 자료'); const seen = [];
  for (const [name, id] of [['공통수학1', 'synergy-common-math-1'], ['공통수학2', 'synergy-common-math-2'], ['대수', 'synergy-algebra'], ['미적분Ⅰ', 'synergy-calculus']]) {
    const want = [tally('고1', id), tally('고2', id)]; if (!want[0] && !want[1]) continue;
    await subject(name); await until(`${name} 수`, async () => await attempts() === want[0] + want[1]);
    const chips = await js('[...document.querySelectorAll("[aria-label=\\"볼 자료\\"] label")].map((e) => e.innerText.trim())');
    for (const [i, grade] of ['고1', '고2'].entries()) assert.equal(chips.some((c) => c.includes(`${grade} 모의고사`)), want[i] > 0 && chips.length > 0, `${name} ${chips}`);
    assert.ok(!chips.some((c) => c.includes('고3'))); seen.push(`${name} ${want.join('+')}`);
    if (want[0] && want[1]) {
      const turn = (g) => click(`${g} 모의고사`, '[aria-label="볼 자료"] label'), now = attempts;
      await turn('고1'); assert.deepEqual(await offs(), ['고1 모의고사']); assert.equal(await now(), want[1]); await both('28_학년끄기');
      await turn('고1'); await turn('고2'); assert.equal(await now(), want[0]); await turn('고2'); assert.equal(await now(), want[0] + want[1]);
    }
  }
  await click('', '#redo-naesin .item, #redo-mock .item'); await until('고1·고2 그림', () => js('(() => { const i = document.querySelector("dialog img"); return i?.complete && i.naturalWidth > 50; })()')); await click('닫기');
  ok(`고1·고2 모의고사: 학년 → 연도 → 회차, 과목마다 나뉨(고1+고2: ${seen.join(', ')}), 학년마다 켜고 끄기, 그림`);

  // ── 고쟁이 ──
  await tab('students', '가상 하나'); await type('input[aria-label="새 학생 이름"]', '가상 둘'); await click('고2에 넣기'); await has('가상 둘', 'main table');
  await tab('record', '지난 기록'); await student('가상 둘'); await has('아직 저장한 기록이 없습니다');
  await pick('자료', '시너지'); await pick('과목', '공통수학1');
  await setDate('2027-05-23'); await type('input[name=wrong]', '3'); await click('공통수학1 저장'); await has('방금 저장한 기록');
  await pick('자료', '고쟁이'); await has('고쟁이 공통수학1 번호 넣기'); await has('1-895번');
  await setDate('2027-05-24'); await type('input[name=wrong]', '53, 896'); await has('896번은 이 교재에 없습니다(1-895번)');
  await type('input[name=wrong]', '53, 55, 79, 519'); await has('이 범위로 셉니다: 53-79, 519'); await has('은 유형 정보가 없어');
  const cm1 = JSON.parse(readFileSync('data/tracking/common-math-1.json', 'utf8')), goTyped = cm1.problems.filter((p) => cm1.sources[p[0]].textbook === 'gojaengi-common-math-1' && p[3] >= 0 && [53, 55, 79, 519].includes(Number(p[2]))).length, goAll = 4;
  await both('23_고쟁이번호'); await click('고쟁이 공통수학1 저장'); await has('방금 저장한 기록'); await has('53, 55, 79, 519');
  assert.deepEqual([records().at(-1).textbook, records().at(-1).wrong], ['gojaengi-common-math-1', [53, 55, 79, 519]]);
  await tab('weak', '볼 자료'); await has('고쟁이', '#redo'); await has('시너지', '#redo'); const both1 = await attempts(); await has('53, 55, 79, 519', '#redo');
  await flip('고쟁이'); await until('고쟁이 끔', async () => (await offs()).join() === '고쟁이'); assert.ok(!(await text('#redo')).includes('53, 55')); const synergyOnly = await attempts();
  await js('window.before = true'); await cdp('Page.reload'); await until('모두 켜짐', async () => !(await js('window.before')) && (await text('#redo')).includes('53, 55') && (await offs()).join() === ''); assert.equal(await attempts(), both1); // 새로 열면 모두 켜진다
  await flip('시너지'); await until('고쟁이만', async () => (await offs()).join() === '시너지'); assert.equal(await attempts(), goAll); assert.ok(!(await text()).includes('유형 없음')); assert.ok(!(await text('#units')).includes('단원 없음')); assert.ok(goTyped < goAll); // 유형 정보가 없는 번호도 센다
  assert.equal(synergyOnly + goAll, both1); await flip('시너지');
  await both('24_고쟁이약점');
  await click('오답노트 만들기', '.redo:has(#issued-gojaengi-common-math-1) button'); await has('오답추적에서 가져온 번호입니다', 'body');
  assert.deepEqual([(await filled()).numbers, (await filled()).left], ['53, 55, 79, 519', 0]); await has('고쟁이 공통수학1', 'body');
  await until('고쟁이 미리보기', async () => (await text('body')).includes('최신 상태로 갱신되었습니다') || js('!!document.querySelector("iframe[src^=blob], object, canvas")'), 60000); await wait(1500);
  await shot('25_고쟁이만들기'); for (const f of readdirSync(DOWN)) rmSync(path.join(DOWN, f));
  await click('다운로드', 'button'); const goPdf = await until('고쟁이 PDF', () => readdirSync(DOWN).find((f) => f.endsWith('.pdf')), 90000); await wait(800);
  writeFileSync(path.join(SHOTS, '받은_고쟁이.pdf'), readFileSync(path.join(DOWN, goPdf)));
  await until('고쟁이 오답 기록', () => mine().filter((r) => r.textbook === 'gojaengi-common-math-1').length === 4);
  await open('/tracking#weak', '볼 자료'); await until('고쟁이 뽑은 날짜', async () => /만듦/.test(await text('#issued-gojaengi-common-math-1')));
  // ── 유사문제: 단추 → 자료별 탭 → 고르기 → 저장하고 인쇄 → 문제지 ──
  await tab('record', '지난 기록'); await pick('자료', '고쟁이'); await setDate('2027-05-28'); await type('input[name=wrong]', '104-125'); await click('고쟁이 공통수학1 저장'); await has('방금 저장한 기록');
  await tab('weak', '유사문제 풀기'); await both('26_분석');
  assert.deepEqual(await js('[...document.querySelectorAll(".subject > .card h2")].map((e) => e.innerText.replace(/\\s*(접기|펼치기)$/, ""))'), ['단원별 오답분석', '월별 기록 보기', '유사문제 풀기']);
  /** 유형 칸의 단추 */
  const openType = async (code, words = '유사문제 풀기') => { await click(words, `[id="type-${code}"] .type-head button`); if (words !== '닫기') await until(`${code} 유사문제`, () => js(`document.querySelectorAll('[id="type-${code}"] #similar li').length > 0`)); };
  /** 자료 다섯이 모두 있는 첫 유형과 그다음 유형 */
  const { items: every, types: codeOf } = JSON.parse(readFileSync('data/tracking/practice-common-math-1.json', 'utf8')), codes = await boxes(), first5 = codes.findIndex((c) => new Set(every.filter((i) => codeOf[i[2]] === c).map((i) => i[4])).size === 5), [A, B] = codes.slice(first5); await openType(A);
  const kinds = () => js('[...document.querySelectorAll("[aria-label=\\"유사문제 자료\\"] button")].map((e) => [e.querySelector("b").innerText, Number(e.querySelector("span").innerText)])');
  const lines = () => js('[...document.querySelectorAll("#similar li")].map((e) => ({ id: e.id.slice(5), on: e.querySelector("input").checked, label: e.querySelector(".what").innerText, at: e.classList.contains("at") }))');
  const open2 = (name) => click(name, '[aria-label="유사문제 자료"] button'), chosen = async () => Number((await text('.pick-bar')).match(/고른 (\d+)문항/)[1]);
  /** 트윈 미리보기(진짜 preview.html) 안을 본다 */
  const inTwin = async (code) => {
    const { frameTree } = await cdp('Page.getFrameTree'), frame = frameTree.childFrames.find((f) => f.frame.url.includes('/preview.html'));
    const { executionContextId: contextId } = await cdp('Page.createIsolatedWorld', { frameId: frame.frame.id }), r = await cdp('Runtime.evaluate', { expression: code, contextId, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const real = existsSync(TWIN_SITE), CARDS = '[...document.querySelectorAll("#list > .card")].map((c) => [c.querySelector(".top b")?.innerText, c.querySelectorAll(".top span")[1]?.innerText])';
  const numbered = () => js('[...document.querySelectorAll("#similar li")].map((e) => [e.querySelector(".no").innerText, e.querySelector(".what").firstChild.nodeValue.trim()])');
  /** 오른쪽 문제가 왼쪽 줄과 번호·이름·차례까지 같고, 맨 위부터 보이는지 */
  const same = async (name, top = true) => {
    const left = await numbered(); assert.deepEqual(left.map((x) => x[0]), left.map((_, n) => String(n + 1)), name);
    if (!real) return left.length;
    const plain = left.map(([no, label]) => [no, label.replace(/ 변형 \d$/, ' 변형')]); // 트윈 미리보기는 변형에 번호를 붙이지 않는다
    try { await until(`${name}: 오른쪽`, async () => JSON.stringify((await inTwin(CARDS)).map((c, n) => [c[0], c[1]?.replace(/ · 변형$/, ' 변형') ?? plain[n][1]])) === JSON.stringify(plain), 15000); } catch (e) { const now = await inTwin(CARDS); console.log(left.length, now.length, JSON.stringify(plain.map((x, n) => [x, now[n]]).filter(([x, y]) => x.join() !== y?.join()).slice(0, 6))); throw e; }
    if (top) assert.equal(await inTwin('scrollY'), 0, `${name}: 맨 위부터`);
    return left.length;
  };
  const [[firstTab, sum], ...rest] = await kinds(), [lastTab, pickedNow] = rest.pop(), each = rest; assert.equal(firstTab, '전체'); assert.deepEqual(each.map((x) => x[0]), ['시너지', '고쟁이', '내신', '모의고사', '교과서']); assert.equal(sum, each.reduce((n, x) => n + x[1], 0));
  assert.deepEqual([lastTab, pickedNow], ['고른 문제', 3]);
  assert.equal(await chosen(), 3); assert.equal((await lines()).filter((x) => x.on).length, 3);
  /** 그 문항의 유형(유사문제 목록에서) */
  const typeMap = (subjectFile) => { const d = JSON.parse(readFileSync(`data/tracking/practice-${subjectFile}.json`, 'utf8')); return new Map(d.items.map((i) => [i[0], d.types[i[2]]])); }, typeOf = typeMap('common-math-1');
  const START = { 시너지: '시너지', 고쟁이: '고쟁이', 내신: '', 모의고사: '', 교과서: '' }, speed = [];
  await same('전체');
  for (const [name, n] of each) { // 탭에 적은 수 = 보이는 줄 + 더 보기에 남은 수
    if (real) await inTwin('scrollTo(0, 99999)');
    const from = Date.now(); await open2(name); const rows = await lines(), left = await js('[...document.querySelectorAll("#similar .count")].reduce((n, e) => n + Number(e.innerText.match(/\\d+/)[0]), 0)');
    assert.equal(rows.length + left, n, name); assert.ok(rows.length > 0 && rows.every((x) => x.label.startsWith(START[name]) && typeOf.get(x.id) === A), name);
    await same(name); const drawn = Date.now() - from;
    if (real) { await until(`${name} 그림`, () => inTwin('[...document.images].every((i) => i.complete && i.naturalWidth > 0)'), 30000); speed.push(`${name} ${rows.length}문항 ${drawn}/${Date.now() - from}ms`); }
  }
  await open2('고쟁이'); const go5 = await lines(), add = go5.find((x) => !x.on);
  await click('', `[id="pick-${add.id}"] input`); await until('4문항', async () => await chosen() === 4); await same('하나 더 고름', false);
  await open2('내신'); const look = (await lines()).find((x) => !x.on); await click('', `[id="pick-${look.id}"] .what`); await until('누른 줄', async () => (await lines()).find((x) => x.id === look.id).at); assert.equal(await chosen(), 4, '보기만 한 것은 고르지 않는다'); await same('내신 보기만', false);
  await open2('전체'); assert.ok((await lines()).find((x) => x.id === add.id).on, '다른 탭에서 고른 것도 전체에 보인다');
  const drop = (await lines()).find((x) => x.on && x.id !== add.id); await click('', `[id="pick-${drop.id}"] input`); await until('3문항', async () => await chosen() === 3); assert.equal((await lines()).find((x) => x.id === drop.id).on, false);
  await open2('고른 문제'); assert.equal(await same('고른 문제'), 3); const order = (await lines()).map((x) => x.id); assert.ok((await lines()).every((x) => x.on) && order.includes(add.id) && !order.includes(drop.id));
  await open2('고쟁이'); await same('고쟁이 다시');
  if (real) { // 왼쪽 줄 → 오른쪽 문제, 오른쪽 문제 → 왼쪽 줄
    const all = await lines(), last = all.at(-1); await click('', `[id="pick-${last.id}"] .what`);
    await until('오른쪽이 따라감', () => inTwin(`(() => { const r = document.querySelector('.card.on')?.getBoundingClientRect(); return !!r && document.querySelector('.card.on .top b').innerText === '${all.length}' && r.top >= -2 && r.top < innerHeight; })()`), 9000);
    await inTwin('document.querySelectorAll(".card")[1].click()'); await until('왼쪽 줄로', async () => (await lines())[1].at);
    await until('왼쪽 줄이 보임', () => js('(() => { const r = document.querySelectorAll("#similar li")[1].getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()'));
    await open2('전체'); await open2('고쟁이'); await same('고쟁이 사진');
  }
  for (const [w, h, mobile] of [[1440, 900, false], [375, 812, true]]) { // 저장 단추는 긴 목록 가운데에서도 화면 안에
    await size(w, h, mobile); await js('(() => { const l = document.querySelectorAll("#similar li"); l[Math.floor(l.length / 2)].scrollIntoView({ block: "center" }); })()'); await wait(300);
    const bar = await js('(() => { const r = document.querySelector(".pick-bar").getBoundingClientRect(); return [r.top, r.bottom, innerHeight, document.documentElement.scrollWidth - innerWidth]; })()'); assert.ok(bar[0] > 0 && bar[1] <= bar[2] + 1 && bar[3] <= 0, `${w}: ${bar}`);
  }
  // 보이는 화면만 찍는다(길게 찍으면 아래에 붙은 단추가 가운데로 온다)
  const view = async (name, w, h, mobile) => { await size(w, h, mobile); await js('document.querySelector("#sheet-maker").scrollIntoView()'); await wait(1500); writeFileSync(path.join(SHOTS, `${name}_${w}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  // 다른 유형을 열면 앞 것은 닫히고, 고른 것은 남고, 연 유형의 3문항만 더 담긴다
  await openType(B); assert.equal(await js('document.querySelectorAll("#similar").length'), 1); assert.ok((await lines()).every((x) => typeOf.get(x.id) === B), '다른 유형 문항이 섞이지 않는다'); assert.equal(await chosen(), 6); await same('둘째 유형');
  await openType(A); assert.equal(await chosen(), 6, '다시 열어도 더 담지 않는다'); assert.ok((await lines()).find((x) => x.id === add.id).on && !(await lines()).find((x) => x.id === drop.id).on);
  await open2('고른 문제'); await same('고른 문제, 두 유형');
  const want = (await lines()).map((x) => x.id); assert.deepEqual(want.slice(0, 3), order); assert.deepEqual([...new Set(want.map((x) => typeOf.get(x)))], [A, B], '열지 않은 유형은 없다');
  await openType(A, '닫기'); assert.equal(await chosen(), 6, '닫아도 남는다'); assert.match(await text(`[id="type-${B}"] .type-head`), /3문항 고름/); await size(1440, 900);
  await click('저장하고 인쇄'); await has('6문항 · 아직 채점 전', '#sheets');
  const made2 = db().tracking_sheets.at(-1); assert.deepEqual(made2.items.map((x) => [x.no, x.twin]), want.map((x, n) => [n + 1, x]), '고른 문제 탭의 차례와 번호 그대로 저장');
  await until('인쇄 화면', () => twin.printed.includes(`?sheet=${made2.id}&print=1`)); await cdp('Page.bringToFront'); assert.equal(await js('!!document.getElementById("sheet-maker")'), false);
  assert.equal(await js('!!document.querySelector(".pick-bar")'), false); await openType(A); assert.equal(await chosen(), 3); assert.ok((await lines()).filter((x) => x.on).every((x) => !want.includes(x.id)), '이미 뽑은 것 말고 새 문제로');
  await click('모두 빼기', '.pick-bar button'); assert.equal(await chosen(), 0); assert.equal(await js('document.querySelector("#save-sheet").disabled'), true); await openType(A, '닫기');
  for (const w of [360, 375, 390]) { // 휴대폰: 단추 글이 꺾이거나 카드 밖으로 나가지 않는다
    await size(w, 812, true); await wait(300);
    const b = await js('(() => { const row = document.querySelector("#sheets .row"), card = row.closest(".card").getBoundingClientRect(); return { n: row.children.length, tall: [...row.children].map((e) => e.getBoundingClientRect().height), out: [...row.children].some((e) => e.getBoundingClientRect().right > card.right - 8 || e.scrollWidth > e.clientWidth + 1), over: document.documentElement.scrollWidth - innerWidth }; })()');
    assert.ok(b.n === 3 && new Set(b.tall.map(Math.round)).size === 1 && b.tall[0] < 50 && !b.out && b.over <= 0, `${w}: ${JSON.stringify(b)}`);
  }
  await size(1440, 900);
  await click('유사문제 채점결과 넣기', '#sheets button'); await has('번호 넣기'); assert.equal(await picked('자료'), '유사문제');
  ok(`유사문제: 탭 ${[[firstTab, sum], ...each].map((x) => x.join(' ')).join(', ')}, 한 번에 한 유형만, 탭과 유형을 바꿔도 고른 것 그대로, 안 연 유형은 안 담김, 저장하고 인쇄, 문제지 번호 넣기`);
  if (real) ok(`트윈 preview.html: 어느 탭에서나 오른쪽 문제 = 왼쪽 줄(번호·차례), 맨 위부터, 눌러 오가기. 그린 때/그림까지 ${speed.join(', ')}`);
  await tab('record', '지난 기록'); await pick('자료', '시너지'); await has('시너지 공통수학1');
  ok('고쟁이: 번호 넣기(유형 정보 없는 번호 알림) → 공통수학1 오답 유형에 합쳐짐 → 고쟁이 오답노트 PDF → 뽑은 날');
  ok(`볼 자료 켜고 끄기(공통수학1 ${both1} = 시너지 ${synergyOnly} + 고쟁이 ${goTyped}), 새로 고치면 모두 켜짐`);

  // ── 고쟁이 공통수학2: 색인에 들어 있을 때만 나온다 ──
  const cm2 = JSON.parse(readFileSync('data/tracking/common-math-2.json', 'utf8')), GO2 = 'gojaengi-common-math-2';
  await pick('자료', '고쟁이');
  if (!cm2.sources.some((s) => s.textbook === GO2)) {
    assert.deepEqual(await js('[...document.querySelector("select[aria-label=과목]").options].map((o) => o.text)'), ['공통수학1']);
    ok('고쟁이 공통수학2: 색인에 없으면 고를 수 없음(나머지는 그대로)');
  } else {
    await pick('과목', '공통수학2'); await has('고쟁이 공통수학2 번호 넣기'); await has('1-724번');
    await setDate('2027-05-29'); await type('input[name=wrong]', '19, 725'); await has('725번은 이 교재에 없습니다(1-724번)');
    await type('input[name=wrong]', '1, 19, 24'); await has('은 유형 정보가 없어'); await both('29_고쟁이공수2번호');
    await click('고쟁이 공통수학2 저장'); await has('방금 저장한 기록'); await has('1, 19, 24');
    assert.deepEqual([records().at(-1).textbook, records().at(-1).wrong], [GO2, [1, 19, 24]]);
    await tab('weak', '볼 자료'); await subject('공통수학2'); await has('1, 19, 24', '#redo'); await both('30_고쟁이공수2약점');
    assert.equal(await attempts(), 3); assert.ok(!/유형 없음/.test(await text('#wrong-types')));
    await click('오답노트 만들기', '#redo button'); await has('오답추적에서 가져온 번호입니다', 'body');
    assert.deepEqual([(await filled()).numbers, (await filled()).left], ['1, 19, 24', 0]); await has('고쟁이 공통수학2', 'body');
    // 전에 만든 오답노트는 화면을 열 때 저절로 이어진다
    await note('가상 둘', '2027-05-30', [30, 31], { grade: '2학년', textbook: GO2 });
    await open('/tracking#record', '지난 기록'); await until('저절로 이어짐', () => linked().some((x) => x.textbook === GO2 && x.wrong.join() === '30,31'));
    ok('고쟁이 공통수학2: 번호 넣기 → 저장 → 공통수학2 오답 유형 → 만들기 화면, 전에 만든 오답노트 저절로 이어짐');
  }

  // ── 세 번에 나눠 넣은 학생: 150번은 두 번 틀림, 310번은 나중에 맞힘. 남은 것은 4개 틀린 유형 하나와 1개 틀린 유형 아홉(평면좌표 1 · 직선 7 · 원 5) ──
  const into = async (name, grade) => { await open('/', '오답추적', 'body'); await open('/tracking#record', '지난 기록'); await until(`${name} 이어짐`, () => db().tracking_students.some((x) => x.name === name)); await tab('weak', '학년'); await pick('학년', grade); await student(name); await until(name, async () => (await picked('학생')) === name); await has('틀린 문제', '.cards'); };
  const images = () => until('그림', () => inTwin('[...document.images].every((i) => i.complete && i.naturalWidth > 0)'), 30000);
  await note('가상 열', '2027-06-01', [72, 150, 220, 225, 300, 310], { textbook: 'synergy-common-math-2' }); await into('가상 열', '고1');
  await tab('record', '지난 기록'); await pick('자료', '시너지'); await pick('과목', '공통수학2');
  for (const [date, wrong, right] of [['2027-06-05', '117, 150, 209, 229'], ['2027-06-08', '309, 344, 357, 387, 429', '310']]) { await setDate(date); await type('input[name=wrong]', wrong); if (right) await click('', `.cell[aria-label^="${right}번"]`); await click('공통수학2 저장'); await has('방금 저장한 기록'); await until('빈 칸', () => js('!document.querySelector("input[name=wrong]").value')); }
  await has('117, 150, 209, 229번', '.past'); assert.ok(!/푼 범위|안에서|문항/.test(await text('.past')));
  {
  const past = () => js('[...document.querySelectorAll(".past td.span")].map((e) => e.innerText.replace(/\\s+/g, " ").trim())'), head = () => text('#past header'), THREE = ['309, 344, 357, 387, 429번', '117, 150, 209, 229번 150번 2번째 틀림', '72, 150, 220, 225, 300, 310번 310번 나중에 맞힘'];
  assert.deepEqual(await past(), THREE); await click('지난 기록', '#past h2 button'); assert.deepEqual(await past(), []); assert.match(await head(), /2027 고1 · 3번[^]*펼치기/, '접혀도 몇 번인지 보인다');
  await js('window.before = true'); await cdp('Page.reload'); await until('새로 열림', async () => !(await js('window.before')) && (await head()).includes('펼치기')); await wait(5000); assert.deepEqual(await past(), [], '새로 열어도 접힌 채'); await both('27_지난기록접힘');
  await setDate('2027-06-05'); await type('input[name=wrong]', '117'); await has('아래 지난 기록에서 고치기를 눌러 주세요', '#entry'); assert.deepEqual(await past(), THREE, '지난 기록을 보라고 할 때는 저절로 편다'); assert.equal(await js('localStorage.getItem("tracking-past")'), 'closed', '저절로 편 것은 기억하지 않는다');
  await click('지난 기록', '#past h2 button'); assert.deepEqual(await past(), [], '안내가 떠 있어도 접을 수 있다'); await type('input[name=wrong]', ''); await click('지난 기록', '#past h2 button'); assert.deepEqual(await past(), THREE); assert.equal(await js('localStorage.getItem("tracking-past")'), 'open');
  ok('지난 기록: 또 틀림·나중에 맞힘 표시, 접고 펴기와 기억, 안내가 뜨면 저절로 펴짐');
  }
  await tab('weak', '유사문제 풀기'); assert.equal(await attempts(), 13);
  assert.deepEqual(await js('[...document.querySelectorAll("#units li")].map((e) => e.innerText.replace(/\\s+/g, " "))'), ['평면좌표 1개', '직선의 방정식 7개', '원의 방정식 5개']);
  const ten = await boxes(), typeOf2 = typeMap('common-math-2'); assert.equal(ten.length, 10);
  await wait(5000); // 앞 저장 알림이 사라질 때까지
  await both('27_유형열칸');
  await openType(ten[0]); assert.match(await text(`[id="type-${ten[0]}"]`), /틀린 문제 150, 220, 225, 300번/); await same('넷 틀린 유형'); assert.ok((await lines()).every((x) => typeOf2.get(x.id) === ten[0])); if (real) await images(); await both('28_유형하나엶');
  await size(1440, 1300); await js(`document.getElementById('type-${ten[0]}').scrollIntoView()`); await wait(1200); writeFileSync(path.join(SHOTS, '28_유형하나엶_화면_1440.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64')); await size(1440, 900);
  await openType(ten[4]); await click('저장만'); await has('6문항 · 아직 채점 전', '#sheets'); assert.deepEqual([...new Set(db().tracking_sheets.at(-1).items.map((x) => typeOf2.get(x.twin)))], [ten[0], ten[4]]);
  // 내신이 섞이면: 한 줄이 늘고, 시험 이름이 보인다
  await tab('record', '지난 기록'); await pick('자료', '내신'); await pick('학교', '동화고'); await pick('시험', '고1 2026 2기말'); await has('동화고1 2026 2기말 번호 넣기'); await setDate('2027-06-12'); await type('input[name=wrong]', '5, 11, 18'); await click('동화고1 2026 2기말 저장'); await has('방금 저장한 기록');
  await has('25문항 중 3개', '.past'); assert.deepEqual(await js('[document.querySelector(".past th:nth-child(2)").textContent, ...new Set([...document.querySelectorAll(".past td:nth-child(2)")].map((e) => e.firstChild.textContent))]'), ['자료', '동화고1 2026 2기말', '시너지 공통수학2']); await open('/tracking#record', '지난 기록'); await wait(5000); await both('29_지난기록');
  await tab('weak', '유사문제 풀기'); await has('아직 안 만듦', '#redo'); /* 늦게 들어와 화면이 한 줄 밀린다 */ assert.equal(await attempts(), 16); await wait(1500); await both('30_내신섞임');
  ok('지난 기록: 내신이 섞여도 틀린 번호와 개수');
  ok('13문제: 단원 1·7·5, 유형 10칸, 연 두 유형만 한 장으로 저장');

  // ── 세 과목: 공통수학2 와 대수가 5개로 같으면(유형은 대수가 더 많음) 앞 과목인 공통수학2 가 열린다 ──
  await note('가상 셋과목', '2027-06-01', [3, 60, 120]); await note('가상 셋과목', '2027-06-02', [72, 150, 220, 225, 300], { textbook: 'synergy-common-math-2' }); await note('가상 셋과목', '2027-06-03', [1, 200, 400, 700, 1000], { textbook: 'synergy-algebra' }); await into('가상 셋과목', '고1');
  await until('세 과목', async () => (await subjectTabs()).length === 3); await wait(1500); await both('31_세과목');
  assert.deepEqual((await tabSums()).map((t) => [t.name, t.n, t.on]), [['공통수학1', 3, false], ['공통수학2', 5, true], ['대수', 5, false]]);
  ok('세 과목 탭: 3·5·5, 같으면 앞 과목이 먼저');

  // ── 단원별 오답분석 접기: 마우스·글쇠, 학생·과목을 바꾸거나 새로 열어도 그대로 ──
  {
  const folded = () => js('(() => { const b = document.querySelector("#units button"); return [b.getAttribute("aria-expanded"), document.querySelectorAll("#units li").length > 0]; })()'), SHUT = ['false', false], OPEN = ['true', true];
  assert.deepEqual(await folded(), OPEN); await click('단원별 오답분석', '#units button'); assert.deepEqual(await folded(), SHUT);
  await subject('대수'); assert.deepEqual(await folded(), SHUT, '과목'); await student('가상 열'); await until('가상 열', async () => (await picked('학생')) === '가상 열'); assert.deepEqual(await folded(), SHUT, '학생');
  await js('window.before = true'); await cdp('Page.reload'); await until('새로 열림', async () => !(await js('window.before')) && !!(await folded())); assert.deepEqual(await folded(), SHUT, '새로 열기'); await both('38_단원접힘');
  await js('document.querySelector("#units button").focus()'); for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' && { text: '\r' }) }); await wait(150); assert.deepEqual(await folded(), OPEN, '글쇠');
  assert.equal(await js('localStorage.getItem("tracking-units")'), 'open');
  ok('단원별 오답분석: 제목 줄을 누르거나 엔터로 접고 펴며, 과목·학생을 바꾸고 새로 열어도 그대로');
  }

  // ── 유사문제 번호별: 틀린 번호마다 한 줄, 고른 것은 유형별과 함께 씀, 카드 접기 ──
  {
  await note('가상 번호별', '2027-06-01', [72, 150, 220], { textbook: 'synergy-common-math-2' }); await note('가상 번호별', '2027-06-02', [1, 19], { textbook: GO2 }); await into('가상 번호별', '고1'); await has('고쟁이', '#redo');
  const mode = (name) => click(name, '.switch button'), now = () => js('document.querySelector(".switch [aria-pressed=true]")?.innerText ?? null'), rows = () => js('[...document.querySelectorAll("#wrong-types .type-box")].map((e) => e.ariaLabel)'), row = (name, words = '유사문제 풀기') => click(words, `[aria-label="${name}"] .type-head button`), on = async () => (await lines()).filter((x) => x.on).map((x) => x.id).sort();
  const ready = (name) => until(`${name} 열림`, () => js(`document.querySelectorAll('[aria-label="${name}"] #similar li').length > 0`)), same2 = ten[0];
  assert.equal(await now(), '유형별'); assert.equal(await attempts(), 5); const typed = await boxes(); assert.ok(typed.includes(same2));
  await tab('record', '지난 기록'); assert.deepEqual(await js('[...document.querySelectorAll(".past td:nth-child(2)")].map((e) => e.firstChild.textContent)'), ['고쟁이 공통수학2', '시너지 공통수학2']); await both('39_지난기록_두교재');
  await click('지우기', '.past button'); await has('가상 번호별 고쟁이 공통수학2', 'dialog'); await click('그만두기', 'dialog button'); await tab('weak', '유사문제 풀기');
  await mode('번호별'); assert.deepEqual([await now(), await rows()], ['번호별', ['시너지 72', '시너지 150', '시너지 220', '고쟁이 19']], '유형 없는 고쟁이 1번은 없다'); assert.ok((await text('#redo')).includes('1, 19'));
  assert.ok(!/\d+개|\d+문항|유형 없음/.test(await text('#wrong-types'))); await wait(1500); await both('40_번호별');
  await row('시너지 150'); await ready('시너지 150'); assert.equal(await chosen(), 3); const first3 = await on(); assert.ok((await lines()).every((x) => typeOf2.get(x.id) === same2)); await same('번호별 하나');
  await row('시너지 220'); await ready('시너지 220'); assert.equal(await js('document.querySelectorAll("#similar").length'), 1); assert.equal(await chosen(), 3, '같은 유형의 다른 번호는 더 담지 않는다'); assert.deepEqual(await on(), first3); await both('41_번호별_하나엶');
  await click('유사문제 풀기', '#wrong-types h2 button'); assert.deepEqual([await js('!!document.querySelector("#wrong-types .type-box, .pick-bar, .switch")'), await js('document.querySelector("#wrong-types h2 button").ariaExpanded')], [false, 'false']); await both('42_유사문제접힘');
  await click('유사문제 풀기', '#wrong-types h2 button'); await ready('시너지 220'); assert.equal(await chosen(), 3, '접었다 펴도 고른 것은 그대로'); assert.deepEqual(await on(), first3);
  await mode('유형별'); assert.deepEqual([await now(), await boxes(), await chosen()], ['유형별', typed, 3]); assert.match(await text(`[id="type-${same2}"] .type-head`), /3문항 고름/); await openType(same2); assert.deepEqual(await on(), first3); await openType(same2, '닫기');
  await mode('번호별'); await row('고쟁이 19'); await ready('고쟁이 19'); assert.equal(await chosen(), 6); await click('저장만'); await has('6문항 · 아직 채점 전', '#sheets'); assert.ok(first3.every((x) => db().tracking_sheets.at(-1).items.some((i) => i.twin === x)), '두 번호에서 고른 것이 한 장으로'); assert.deepEqual(Object.keys(db().tracking_sheets.at(-1).items[0]).sort(), ['key', 'label', 'level', 'no', 'parent', 'subject', 'twin', 'type']);
  // 채점 결과를 넣으면 유사문제도 한 줄로. 이름을 누르면 그 문제
  await click('유사문제 채점결과 넣기', '#sheets button'); await has('번호 넣기'); await type('input[name=wrong]', '1, 4'); await click('', '#save'); await has('방금 저장한 기록'); await tab('weak', '유사문제 풀기'); await wait(1500); assert.equal(await attempts(), 7);
  // 시너지 원본이 실렸던 것은 시너지 줄에 그 번호로, 시험 원본이 실렸던 것은 그 시험 줄에 번호로, 나머지(변형·교과서)는 유사문제 줄에 이름으로. 무엇이 실리는지는 그때 목록에 달렸다
  const made3 = db().tracking_sheets.at(-1).items.filter((i) => i.no === 1 || i.no === 4), line = async (id) => (await text(`#${id}`)).replace(/\s+/g, ' ').trim(), plain = made3.filter((i) => !i.key);
  assert.equal(made3.length, 2); assert.deepEqual((await line('redo-sheet')).split(', ').filter(Boolean).sort(), plain.map((i) => i.label).sort());
  for (const i of made3.filter((x) => x.key)) { const at = i.key.startsWith('synergy-') ? 'issued' : `redo-${i.key.split('/')[0]}`; assert.ok((await line(at)).split(/\D+/).includes(String(Number(i.key.split('/').at(-1)))), i.key); }
  assert.equal((await text('#redo')).includes('유사문제'), plain.length > 0); await both('43_유사문제줄');
  await click('', '#redo .item'); await has('난이도', 'dialog'); await click('닫기', 'dialog button');
  const again = async () => { await js('window.before = true'); await cdp('Page.reload'); await until('새로 열림', async () => !(await js('window.before')) && await js('!!document.querySelector("#wrong-types")')); };
  await again(); assert.equal(await now(), '번호별'); await click('유사문제 풀기', '#wrong-types h2 button'); await again(); assert.deepEqual([await js('document.querySelectorAll(".type-box").length'), await js('document.querySelectorAll("#units li").length > 0')], [0, true], '유사문제만 접힌 채');
  await js('document.querySelector("#wrong-types h2 button").focus()'); for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' && { text: '\r' }) }); await wait(150); assert.equal(await now(), '번호별'); await mode('유형별'); assert.equal(await js('localStorage.getItem("tracking-similar")'), 'open');
  ok('유사문제 번호별: 틀린 번호마다 한 줄(유형 없는 번호는 없음), 같은 유형 번호 둘은 고른 것을 함께 쓰고 더 담지 않음, 보기를 바꾸거나 접어도 그대로, 한 장으로 저장, 보기와 접기를 기억');
  }

  // ── 다음 연도에 같은 이름을 넣으면 새로 만들지 않고 그 학생의 학년이 된다 ──
  {
  const one = () => db().tracking_students.filter((x) => x.name_key === '가상번호별'), before = one(); assert.equal(before.length, 1);
  await tab('students', '가상 번호별'); await pick('연도', '2028'); await pick('학년', '고2'); await type('input[aria-label="새 학생 이름"]', '가상 번호별'); await has('같은 이름의 학생이 이미'); await click('고2에 넣기'); await has('가상 번호별', 'main table');
  assert.deepEqual([one().length, db().tracking_grades.filter((x) => x.student_id === before[0].id).map((x) => [x.school_year, x.grade]).sort()], [1, [[2027, '고1'], [2028, '고2']]]);
  await tab('record', '번호 넣기'); assert.deepEqual([await picked('연도'), (await picked('학년')).slice(0, 2), await picked('학생')], ['2028', '고2', '가상 번호별']); await pick('연도', '2027'); await pick('학년', '고1');
  ok('지난 연도 학생의 이름을 새 연도에 넣으면 그 학생에게 학년만 붙음');
  }

  // ── 유형을 모르는 번호뿐인 학생: 단원별에만 세고 유사문제 카드는 나오지 않는다 ──
  await note('가상 단원만', '2027-06-01', [264], { textbook: 'gojaengi-common-math-1' }); await into('가상 단원만', '고1'); await has('264', '#redo'); assert.equal(await attempts(), 1);
  await wait(800); assert.equal(await js('!!document.getElementById("wrong-types")'), false); await both('39_단원만');
  ok('유형을 모르는 번호뿐이면 단원별 오답분석에만 나오고 유사문제 카드는 없음');

  // ── 분수·적분이 든 유형 이름: 아랫줄이나 칸 밖과 겹치지 않는다(유형 칸, 연 유형, 고른 문제 탭의 작은 제목) ──
  await note('가상 분수', '2027-06-01', [45, 46, 1047, 1807]); await into('가상 분수', '고1');
  const clash = () => js(`[...document.querySelectorAll('.type-head h3, .pick-type h4')].flatMap((h) => {
    const inks = [...h.querySelectorAll('.katex *')].filter((e) => !e.closest('.katex-mathml') && ([...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim().length && n.data !== '\u200b') || /line|rule/.test(e.className))).map((e) => e.getBoundingClientRect()).filter((r) => r.width);
    const over = h.parentElement.getBoundingClientRect(), under = h.nextElementSibling ? h.nextElementSibling.getBoundingClientRect() : { top: h.closest('.type-box').getBoundingClientRect().bottom }; if (!inks.length) return [];
    const top = Math.min(...inks.map((r) => r.top)), bottom = Math.max(...inks.map((r) => r.bottom)), room = under.top - bottom;
    return [{ name: h.innerText.slice(0, 12), room: Math.round(room * 10) / 10, above: Math.round((top - over.top) * 10) / 10 }]; })`);
  const FRACTION = '공수1-다연-05', fits = async (where) => { const c = await clash(); assert.ok(c.length > 0 && c.every((x) => x.room >= 0 && x.above >= -6), `${where} ${JSON.stringify(c)}`); };
  for (const w of [1440, 1050, 375]) { await size(w, 900, w < 640); await wait(300); await fits(`유형 칸 ${w}`); }
  await size(1050, 900); await shot('32_분수이름_1050'); await openType(FRACTION); await openType('공수1-행렬-09'); await open2('고른 문제');
  for (const w of [1050, 375]) { await size(w, 900, w < 640); await wait(300); await fits(`고른 문제 ${w}`); await shot(`33_분수이름_고른문제_${w}`); }
  await size(1440, 900); ok('분수가 든 유형 이름이 아랫줄과 겹치지 않음(1440·1050·375)');

  // ── 틀린 유형이 많은 학생, 유사문제가 아주 많은 유형: 아무리 펴도 트윈이 받는 150문항까지 ──
  await note('가상 많음', '2027-06-01', [...range(1, 1500, 9), 1579], { textbook: 'synergy-algebra' }); await into('가상 많음', '고1');
  const many = await boxes(), BIG = '대-수합-01'; assert.ok(many.length > 40 && many.includes(BIG)); assert.equal(await attempts(), 168);
  const began = Date.now(); await openType(BIG); assert.equal(await same('많은 유형'), 50); if (real) await images(); const took = Date.now() - began;
  await click('더 보기', '#similar button'); assert.equal(await same('더 보기', false), 100); await click('더 보기', '#similar button'); assert.equal(await same('끝까지 폄', false), 150); await has('한 번에 150문항까지', '#similar'); if (real) await images();
  await open2('시너지'); await same('시너지만');
  for (const w of [375, 1440]) { await size(w, 812, w < 640); await wait(200); assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'), `${w} 넘침`); }
  for (const code of many.slice(0, 19)) { if (await js(`document.querySelector('[id="type-${code}"] .type-head button').innerText === '유사문제 풀기'`) && code !== BIG) await openType(code); } assert.equal(await chosen(), 50, '50문항까지만 담긴다');
  ok(`틀린 유형 ${many.length}개, 191문항 유형: 50개씩(처음 50문항 그림까지 ${took}ms), 다 펴도 150문항, 담는 것은 50문항까지`);

  // ── 듀엣 시험에서 나온 세 가지(선생님 2027-01-01): 저장이 두 번 눌림, 자료를 바꾸면 과목이 바뀜, 나중에 맞힌 유형까지 셈 ──
  const cmA = JSON.parse(readFileSync('data/tracking/common-math-1.json', 'utf8')), typeAt = new Map(cmA.problems.filter((p) => cmA.sources[p[0]].textbook === 'synergy-common-math-1').map((p) => [Number(p[1]), p[3]]));
  const mid = range(50, 400).find((n) => typeAt.get(n) >= 0 && [n - 1, n + 1].every((x) => typeAt.get(x) >= 0 && typeAt.get(x) !== typeAt.get(n)));
  await note('가상 듀엣', '2027-06-01', [mid]); await note('가상 듀엣', '2027-06-02', [1, 200], { textbook: 'synergy-algebra' }); await note('가상 듀엣', '2027-06-03', [30], { textbook: 'gojaengi-common-math-2' }); await note('가상 듀엣', '2027-06-04', [72], { textbook: 'synergy-common-math-2' });
  await into('가상 듀엣', '고1'); await tab('record', '지난 기록');
  await step('자료를 바꿔도 보던 과목 그대로', async () => {
    const at = async (kind, subjectName) => { await pick('자료', kind); await until(`${kind} ${subjectName}`, async () => (await picked('과목')) === subjectName, 3000); };
    await pick('자료', '시너지'); await pick('과목', '공통수학1'); await at('고쟁이', '공통수학1'); await at('시너지', '공통수학1');
    await pick('과목', '대수'); await pick('자료', '내신'); await pick('학교', '동화고'); await pick('시험', '고1 2026 2기말'); await has('동화고1 2026 2기말 번호 넣기'); await at('시너지', '대수'); // 시험으로 가기 전 과목
    await pick('자료', '모의고사'); await has('회차'); await tab('weak', '학년'); await tab('record', '지난 기록'); await at('시너지', '대수'); // 다른 화면에 다녀와도
    await at('고쟁이', '공통수학2'); await at('시너지', '공통수학2'); // 고쟁이에 대수가 없으면 마지막에 넣은 과목, 그 뒤로는 그 과목
  });
  await step('시험은 저장한 뒤 다시 눌리지 않음, 다 맞은 시험은 골라서만', async () => {
    const saveOff = () => js('document.getElementById("save").disabled'), all = 'input[name=all-right]', allRight = () => js(`document.querySelector('${all}').checked`), from = made().length;
    const press = async () => { await js('document.getElementById("save").scrollIntoView({ block: "center" })'); const p = await js('(() => { const r = document.getElementById("save").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()'); for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 }); };
    await pick('자료', '내신'); await pick('학교', '동화고'); await pick('시험', '고1 2026 2기말'); await has('동화고1 2026 2기말 번호 넣기'); await setDate('2027-06-12');
    await type('input[name=wrong]', '5, 11'); assert.equal(await saveOff(), false);
    await press(); await press(); await has('방금 저장한 기록'); for (let i = 0; i < 3; i++) { await press(); await wait(700); } // 저장하자마자, 그리고 저장이 끝난 뒤에도
    assert.equal(made().length, from + 1, '한 번만 저장'); assert.deepEqual(made().at(-1).wrong, [5, 11]); assert.equal(await saveOff(), true, '저장한 뒤'); assert.equal(await js('document.querySelectorAll("#entry .msg").length'), 0); await type('input[name=wrong]', ','); assert.equal(await saveOff(), true, '쉼표만'); await type('input[name=wrong]', '');
    for (let i = 0; i < 3; i++) await click('', '.cell[aria-label^="5번"]'); assert.equal(await saveOff(), true, '눌러 보고 도로 맞음으로'); await both('35_시험저장뒤');
    await pick('시험', '고1 2026 1기말'); await click('', all); assert.equal(await saveOff(), false); await pick('시험', '고1 2026 2기말'); await has('동화고1 2026 2기말 번호 넣기'); assert.deepEqual([await allRight(), await saveOff()], [false, true], '다른 시험으로 옮기면 풀린다');
    await click('', all); await has('기록이 이미 있습니다', '#entry'); await click('', '.cell[aria-label^="5번"]'); assert.equal(await allRight(), false, '번호를 넣으면 풀린다'); await type('input[name=wrong]', '');
    await pick('시험', '고1 2026 1기말'); await setDate('2027-06-13'); await click('', all); await both('36_모두맞음');
    const line = await js(`(() => { const c = (e) => { const r = e.getBoundingClientRect(); return r.y + r.height / 2; }; const q = (s) => document.querySelector(s); return { off: c(q('${all}')) - c(q('input[name=wrong]')), align: getComputedStyle(q('.entry')).alignItems, self: getComputedStyle(q('${all}').parentElement).alignSelf, h: q('${all}').parentElement.getBoundingClientRect().height, eh: q('.entry').getBoundingClientRect().height }; })()`); assert.ok(Math.abs(line.off) < 4, `모두 맞음이 입력 칸과 나란히: ${JSON.stringify(line)}`); await press(); await has('방금 저장한 기록'); await press(); await wait(700);
    assert.equal(made().length, from + 2); assert.deepEqual([made().at(-1).wrong, made().at(-1).solved.length > 10, await allRight(), await saveOff()], [[], true, false, true]); await has('모두 맞음', '.past');
    await type('input[name=wrong]', '3'); await has('기록이 이미 있습니다', '#entry'); await setDate('2027-06-20'); await has('에 넣은 기록이 있습니다', '#entry'); await press(); await until('일부러 다시 푼 기록', () => made().length === from + 3); await has('방금 저장한 기록');
    await click('고치기', '.past button'); await has('기록 고치기', '#entry'); assert.equal(await js(`!!document.querySelector('${all}')`), false); await type('input[name=wrong]', ''); await click('고친 대로 저장'); await until('모두 맞음으로 고침', () => made().at(-1).wrong.length === 0); assert.equal(made().length, from + 3);
  });
  await step('나중에 모두 맞힌 유형은 그렇게 적고, 유형 수는 적지 않음', async () => {
    await pick('자료', '시너지'); await pick('과목', '공통수학1'); await setDate('2027-06-21'); await type('input[name=wrong]', `${mid - 1}, ${mid + 1}`); await click('', `.cell[aria-label^="${mid}번"]`); await click('공통수학1 저장'); await has('방금 저장한 기록');
    await tab('weak', '학년'); await subject('공통수학1'); await wait(300);
    const look = () => js('(() => { const b = [...document.querySelectorAll(".type-box:not(#untyped)")]; return { all: b.length, left: b.filter((e) => !e.querySelector(".type-head").innerText.includes("나중에 맞힘")).length, title: document.querySelector("#wrong-types h2").innerText.trim() }; })()');
    const x = await look(); assert.ok(x.all > x.left && x.left > 0, JSON.stringify(x)); assert.equal(x.title, '유사문제 풀기'); await both('37_유형수');
  });

  // ── 사이트 메뉴 ──
  await wait(1500);
  await open('/', '오답추적', 'body'); await both('14_첫화면메뉴');
  await open('/admin/downloads', '오답추적', 'nav'); await size(1440, 900); await shot('15_관리자메뉴');
  await click('오답추적', 'nav a'); await has('오답입력', 'header');
  ok('첫 화면·만들기 화면·관리자 화면 메뉴에서 오답추적으로');

  assert.deepEqual(errors, []);
  ok('콘솔 오류 0');
  const outside = [...hosts].filter((h) => !h.startsWith('127.0.0.1'));
  assert.ok(outside.every((h) => h.endsWith('.r2.cloudflarestorage.com')), outside.join());
  ok(`브라우저가 간 바깥 주소는 R2 그림 읽기뿐(${outside.length}곳)`);
  console.log(`\n${count}가지 모두 통과. 사진: ${SHOTS}`);
} catch (error) {
  console.error(error, errors);
  if (ws) await new Promise((r) => { ws.send(JSON.stringify({ id: 1e6, method: 'Page.captureScreenshot', params: {} })); ws.addEventListener('message', ({ data }) => { const m = JSON.parse(data); if (m.id === 1e6) { if (m.result) writeFileSync(path.join(SHOTS, '실패.png'), Buffer.from(m.result.data, 'base64')); r(); } }); setTimeout(r, 4000); });
  process.exitCode = 1;
} finally {
  if (ws) { ws.send(JSON.stringify({ id: 1e6 + 1, method: 'Browser.close' })); await Promise.race([new Promise((r) => edge.once('exit', r)), wait(5000)]); }
  if (edge && edge.exitCode === null) spawnSync('taskkill', ['/pid', String(edge.pid), '/t', '/f'], { stdio: 'ignore' });
  await twin.close();
  site.stdin.write('stop\n');
  await Promise.race([new Promise((r) => site.once('exit', r)), wait(8000)]);
  await wait(500);
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { console.log(`임시 폴더가 남음: ${tmp}`); }
}
process.exit();
