/**
 * 화면 시험을 짧게 돌리는 틀: 따로 띄운 서버와 임시 기록 파일, 창 안 뜨는 Edge. 끝나면 띄운 것을 모두 끈다.
 * db = 처음에 넣어 둘 기록(지어낸 학생). 처음부터 끝까지 눌러 보는 것은 ui-check.mjs.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTwinStub } from './twin-stub.mjs';

export const ROOT = path.join(import.meta.dirname, '..', '..');
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(what, fn, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(60)) { try { const v = await fn(); if (v) return v; } catch { /* 아직 */ } }
  throw new Error(`기다렸지만 안 됨: ${what}`);
}

export async function screen({ port = 4410, db = {} }, run) {
  const SITE = `http://127.0.0.1:${port}`, EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tracking-quick-')), DB = path.join(tmp, 'db.json'), errors = [];
  writeFileSync(DB, JSON.stringify(db));
  const twin = await startTwinStub({ port: port + 3, fix: SITE, image: async () => null });
  const site = spawn(process.execPath, [path.join(ROOT, 'scripts', 'tracking_local', 'start.mjs')], { cwd: ROOT, env: { ...process.env, TRACKING_LOCAL_PORT: String(port), NEXT_PUBLIC_TWIN_URL: `http://127.0.0.1:${port + 3}`, TRACKING_LOCAL_DB: DB }, stdio: ['pipe', 'pipe', 'inherit'] });
  let said = '', edge, ws;
  site.stdout.on('data', (d) => { said += d; });
  try {
    await until('서버', () => said.includes('열 주소'), 90000);
    edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-sync', '--remote-debugging-port=0', `--user-data-dir=${path.join(tmp, 'edge')}`, 'about:blank'], { stdio: 'ignore' });
    const debug = await until('브라우저', () => readFileSync(path.join(tmp, 'edge', 'DevToolsActivePort'), 'utf8').split('\n')[0]);
    const target = await until('탭', async () => (await (await fetch(`http://127.0.0.1:${debug}/json`)).json()).find((t) => t.type === 'page'));
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => { ws.addEventListener('open', r, { once: true }); });
    let id = 0;
    const waiting = new Map(), prompts = [];
    const cdp = (method, params = {}) => new Promise((yes, no) => { waiting.set(++id, { yes, no }); ws.send(JSON.stringify({ id, method, params })); });
    ws.addEventListener('message', ({ data }) => {
      const m = JSON.parse(data);
      if (m.id && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w.no(new Error(m.error.message)); else w.yes(m.result); }
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.description ?? a.value).join(' '));
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !m.params.entry.url?.endsWith('/favicon.ico')) errors.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`);
      if (m.method === 'Page.javascriptDialogOpening') { prompts.push(m.params.type); void cdp('Page.handleJavaScriptDialog', { accept: true }); }
    });
    const js = async (code) => {
      const r = await cdp('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
      return r.result.value;
    };
    for (const d of ['DOM', 'Runtime', 'Page', 'Log']) await cdp(`${d}.enable`);
    const size = (width, height = 900) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 640 });
    const text = (sel = 'main') => js(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);
    const has = (words, sel) => until(`'${words}' 보이기`, async () => (await text(sel)).includes(words));
    /** 진짜 마우스 누르기: 가려져 있거나 화면 밖이면 실패한다 */
    const click = async (words, sel = 'button, a, summary, label, input') => {
      const p = await until(`누를 것 ${sel} ${words}`, () => js(`(() => {
        const root = document.querySelector('dialog[open]') ?? document, w = ${JSON.stringify(words)};
        const all = [...root.querySelectorAll(${JSON.stringify(sel)})].filter((e) => e.checkVisibility() && !e.disabled);
        const el = w === '' ? all[0] : all.find((e) => e.innerText.trim() === w) ?? all.find((e) => e.innerText.includes(w));
        if (!el) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + Math.min(r.height / 2, 24), top = document.elementFromPoint(x, y);
        return top && (el === top || el.contains(top)) ? { x, y } : null; })()`));
      for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 });
      await wait(120);
    };
    const type = async (sel, value) => { await click('', sel); await js(`document.querySelector(${JSON.stringify(sel)}).select()`); await cdp(value ? 'Input.insertText' : 'Input.dispatchKeyEvent', value ? { text: value } : { type: 'keyDown', key: 'Delete', windowsVirtualKeyCode: 46 }); await wait(80); };
    const pick = async (name, words) => {
      await until(`${name} 에서 ${words}`, () => js(`(() => {
        const e = [...document.querySelectorAll('main select')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(name)} && x.checkVisibility()), w = ${JSON.stringify(words)};
        if (!e || e.disabled || document.querySelector('dialog[open]') || document.querySelector('main[aria-busy=true]')) return false;
        const all = [...e.options].filter((o) => !o.disabled), o = all.find((x) => x.text === w) ?? all.find((x) => x.text.startsWith(w));
        if (!o) return false;
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, o.value); e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`));
      await wait(150);
    };
    const picked = (name) => js(`(() => { const e = document.querySelector('main select[aria-label="${name}"]'); return e && e.selectedOptions[0]?.text; })()`);
    const student = async (name) => { await pick('학생', name); await until(name, async () => (await picked('학생')) === name); };
    const open = async (url, words) => { await cdp('Page.navigate', { url: `${SITE}${url}` }); if (words) await has(words); };
    const shot = async (file) => { mkdirSync(path.dirname(file), { recursive: true }); const r = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: await js('({x:0,y:0,width:innerWidth,height:Math.min(document.documentElement.scrollHeight,4200),scale:1})') }); writeFileSync(file, Buffer.from(r.data, 'base64')); };
    /** 어느 폭에서도 옆으로 넘치지 않고 카드 안에서 잘리지 않는지 */
    const fits = async (name, widths = [1440, 1024, 768, 390, 360]) => {
      for (const w of widths) {
        await size(w); await wait(120);
        const g = await js(`({ over: document.documentElement.scrollWidth - ${w}, cut: [...document.querySelectorAll('.tracking .card')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.innerText.slice(0, 20)) })`);
        if (g.over > 0 || g.cut.length) throw new Error(`${name} ${w}: 옆으로 ${g.over}px, 잘림 ${g.cut}`);
      }
      await size(1440);
    };
    await size(1440);
    await open('/local-login'); await has('지난 기록');
    await run({ SITE, cdp, js, size, text, has, click, type, pick, picked, student, open, shot, fits, errors, prompts, db: () => JSON.parse(readFileSync(DB, 'utf8')) });
    if (errors.length) throw new Error(`콘솔 오류 ${errors.length}개: ${errors.slice(0, 3).join(' | ')}`);
  } finally {
    ws?.close();
    if (edge && edge.exitCode === null) spawnSync('taskkill', ['/pid', String(edge.pid), '/t', '/f'], { stdio: 'ignore' });
    if (site.exitCode === null) { site.stdin.write('stop\n'); await Promise.race([new Promise((r) => { site.once('exit', r); }), wait(8000)]); }
    if (site.exitCode === null) spawnSync('taskkill', ['/pid', String(site.pid), '/t', '/f'], { stdio: 'ignore' });
    await twin.close?.();
    await wait(300);
    try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 잠긴 것은 임시 폴더에 남김 */ }
  }
}
