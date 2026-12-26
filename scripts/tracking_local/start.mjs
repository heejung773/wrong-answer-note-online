/**
 * 오답추적을 이 컴퓨터에서 써 보기: node scripts/tracking_local/start.mjs  (또는 오답추적_로컬열기.cmd)
 *   127.0.0.1:4320 사이트 · 4321 가짜 Supabase(기록은 output/tracking-local/db.json) · 4322 PDF
 * 진짜 Supabase·노션 주소와 키는 아예 넘기지 않으므로 운영 기록·사용량에는 한 줄도 쓰이지 않는다.
 * R2 설정만 .env.local 에서 읽어 넘기고(문제 그림 읽기), 값은 화면에 보이지 않는다.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { LOCAL_TOKEN, startFakeSupabase } from './fake_supabase.mjs';

const ROOT = path.join(import.meta.dirname, '..', '..');
const SITE = Number(process.env.TRACKING_LOCAL_PORT ?? 4320), DB = SITE + 1, PDF = SITE + 2;
const FILE = process.env.TRACKING_LOCAL_DB ?? path.join(ROOT, 'output', 'tracking-local', 'db.json');
const START = `http://127.0.0.1:${SITE}/local-login`;

if (!existsSync(path.join(ROOT, 'data', 'tracking', 'algebra.json'))) { console.error('문항 색인이 없습니다. 먼저 npm run tracking:index 를 해 주세요.'); process.exit(1); }

const r2 = {};
const settings = [process.env.TRACKING_ENV_FILE, path.join(ROOT, '.env.local'), 'D:/오답노트_온라인_테스트/.env.local'].find((f) => f && existsSync(f));
for (const line of settings ? readFileSync(settings, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/) : []) {
  const [, key, value] = line.match(/^(R2_[A-Z0-9_]+|TEXTBOOK_STORAGE_BACKEND)\s*=\s*(.*)$/) ?? [];
  if (key) r2[key] = value.trim().replace(/^["']|["']$/g, '');
}
if (!r2.R2_BUCKET) console.log('R2 설정을 찾지 못해 문제 그림과 PDF 는 나오지 않습니다.');

const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/SUPABASE|NOTION|CRON_SECRET|ADMIN_EMAILS/i.test(k)));
const env = {
  ...clean, ...r2,
  NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${DB}`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'local-public', SUPABASE_SECRET_KEY: 'local-secret',
  NOTION_TOKEN: '', CRON_SECRET: '', // 비워 두면 .env.local 이 생겨도 진짜 값이 들어가지 않는다
  NEXT_PUBLIC_TRACKING_ENABLED: process.env.TRACKING_LOCAL_SWITCH ?? '1',
  PYTHON_API_DEV_URL: `http://127.0.0.1:${PDF}`, TRACKING_LOCAL_LOGIN_URL: `http://127.0.0.1:${DB}/local-login`,
  NEXT_TELEMETRY_DISABLED: '1', PYTHONIOENCODING: 'utf-8',
};

/** 로그인된 것으로 해 두고 연습 기록부터 연다 */
const page = `<!doctype html><meta charset="utf-8"><title>오답추적 열기</title><script>
localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: '${LOCAL_TOKEN}', refresh_token: 'local', token_type: 'bearer', expires_in: 315360000, expires_at: 2100000000, user: { id: 'local', email: 'local@localhost' } }));
if (!localStorage.getItem('tracking-view')) localStorage.setItem('tracking-view', JSON.stringify({ mode: 'practice' }));
location.replace('/tracking');</script>`;

// 입력 통로를 물려주면 윈도우에서 파이썬이 켜지다 멈춘다
const QUIET_IN = ['ignore', 'inherit', 'inherit'];
const fake = await startFakeSupabase({ port: DB, file: FILE, page });
const children = [
  spawn(process.env.PYTHON ?? 'python', [path.join(import.meta.dirname, 'pdf_server.py'), String(PDF)], { cwd: ROOT, env, stdio: QUIET_IN }),
  spawn(process.execPath, [path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '-H', '127.0.0.1', '-p', String(SITE)], { cwd: ROOT, env, stdio: QUIET_IN }),
];
let closing = false;
async function stop(code = 0) {
  if (closing) return;
  closing = true;
  for (const c of children) if (c.exitCode === null) process.platform === 'win32' ? spawnSync('taskkill', ['/pid', String(c.pid), '/t', '/f'], { stdio: 'ignore' }) : c.kill();
  await fake.close();
  process.exit(code);
}
for (const c of children) { c.on('error', (e) => { console.error(e.message); stop(1); }); c.on('exit', (code) => stop(code ?? 1)); }
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
process.stdin.on('data', (d) => { if (String(d).trim() === 'stop') stop(); });

for (const url of [START, `http://127.0.0.1:${PDF}/api/generate`]) for (let i = 0; i < 120 && !closing; i++) {
  try { if ((await fetch(url, { signal: AbortSignal.timeout(20000) })).ok) break; } catch { /* 아직 켜지는 중 */ }
  await new Promise((r) => setTimeout(r, 500));
}
if (!closing) {
  console.log(`\n열 주소: ${START}\n기록 파일: ${FILE}\n끄기: 이 창을 닫거나 Ctrl+C`);
  if (process.argv.includes('--open')) spawn('cmd', ['/c', 'start', '', START], { stdio: 'ignore', detached: true }).unref();
}
