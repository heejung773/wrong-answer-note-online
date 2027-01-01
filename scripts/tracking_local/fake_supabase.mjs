/**
 * 이 컴퓨터에서 써 볼 때 Supabase 대신 켜는 작은 서버(127.0.0.1 만). 진짜 Supabase 에는 닿지 않는다.
 * 기록은 파일 하나(기본 output/tracking-local/db.json)에 남는다. 시험(tests/tracking)도 같은 것을 쓴다.
 * 이 사이트가 부르는 만큼만 흉내 낸다: 로그인 확인, 표 읽기·넣기·고치기·지우기, 함수 넷. supabase/tracking.sql 의 고유 색인·이음도 지킨다.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';

export const LOCAL_TOKEN = 'local-session';
const USER = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'local@localhost', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
const TABLES = ['tracking_students', 'tracking_grades', 'tracking_records', 'tracking_sheets', 'wrong_answer_records', 'usage_events', 'solution_links'];
const UNIQUE = {
  tracking_students: [['id'], ['name_key', 'tag_key']],
  tracking_grades: [['student_id', 'school_year']],
  tracking_records: [['id'], ['student_id', 'content_hash']],
  tracking_sheets: [['id']],
  wrong_answer_records: [['source', 'student_key', 'textbook', 'problem_key', 'recorded_on']],
};
const now = () => new Date().toISOString();
const DEFAULTS = {
  tracking_students: () => ({ tag: '', tag_key: '', rev: 1, created_at: now(), updated_at: null }),
  tracking_records: () => ({ rev: 1, created_at: now(), updated_at: null }),
  tracking_sheets: () => ({ created_at: now() }),
  wrong_answer_records: () => ({ id: randomUUID(), created_at: now() }),
  usage_events: () => ({ id: randomUUID(), created_at: now() }),
};

class Refused extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }

/** 한 요청이 도는 동안 다른 요청이 끼어들지 않는다(파일도 한 번에 바꿔 놓는다). file 이 없으면 기억만 한다. */
export function openDb({ file, tracking = true } = {}) {
  /** @type {Record<string, any[]>} */
  let data = {};
  try { if (file) data = JSON.parse(readFileSync(file, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  for (const t of TABLES) data[t] ??= [];
  const save = () => {
    if (!file) return;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(data));
    // 윈도에서는 백신이나 읽는 쪽이 잡고 있으면 잠깐 막힌다(EPERM·EBUSY)
    for (let left = 20; ; left--) try { renameSync(`${file}.tmp`, file); return; } catch (error) { if (!left || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); }
  };
  const table = (name) => { if (!data[name] || (!tracking && name.startsWith('tracking_'))) throw new Refused(404, 'PGRST205'); return data[name]; };
  const same = (a, b, columns) => columns.every((c) => a[c] === b[c]);
  function insert(name, rows, { ignore } = {}) {
    const list = table(name), added = [];
    for (const raw of rows) {
      const row = { ...DEFAULTS[name]?.(), ...raw };
      if (['tracking_grades', 'tracking_records', 'tracking_sheets'].includes(name) && !data.tracking_students.some((s) => s.id === row.student_id)) throw new Refused(409, '23503');
      const clash = (columns) => [...list, ...added].some((x) => same(x, row, columns));
      if (ignore && clash(ignore)) continue; // on_conflict 에 적힌 색인만 눈감아 준다
      if ((UNIQUE[name] ?? []).some(clash)) throw new Refused(409, '23505');
      added.push(row);
    }
    list.push(...added);
    return added;
  }
  function where(params) {
    const tests = [...params].filter(([k]) => !['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)).map(([column, v]) => {
      const [, op, value] = v.match(/^(eq|gte|lte)\.(.*)$/s) ?? [];
      if (!op) throw new Refused(400, 'PGRST100');
      return (row) => { const a = Array.isArray(row[column]) ? `{${row[column]}}` : String(row[column]); return op === 'eq' ? a === value : op === 'gte' ? a >= value : a <= value; };
    });
    return (row) => tests.every((t) => t(row));
  }
  const pick = (rows, params) => {
    const columns = params.get('select')?.split(',');
    return !columns || columns[0] === '*' ? rows : rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c] ?? null])));
  };
  const rpc = {
    tracking_add_student: (p) => {
      insert('tracking_students', [{ id: p.p_id, name: p.p_name, tag: p.p_tag, name_key: p.p_name_key, tag_key: p.p_tag_key }]);
      insert('tracking_grades', [{ student_id: p.p_id, school_year: p.p_school_year, grade: p.p_grade }]);
    },
    tracking_set_grade: (p) => {
      const old = data.tracking_grades.find((g) => g.student_id === p.p_student_id && g.school_year === p.p_school_year);
      if (old) old.grade = p.p_grade; else insert('tracking_grades', [{ student_id: p.p_student_id, school_year: p.p_school_year, grade: p.p_grade }]);
      for (const r of data.tracking_records) if (r.student_id === p.p_student_id && r.school_year === p.p_school_year && r.grade !== p.p_grade) Object.assign(r, { grade: p.p_grade, rev: r.rev + 1, updated_at: now() });
    },
    tracking_record_counts: () => {
      const out = new Map();
      for (const { student_id, school_year, grade } of data.tracking_records) {
        const key = `${student_id}|${school_year}|${grade}`;
        out.set(key, { student_id, school_year, grade, records: (out.get(key)?.records ?? 0) + 1 });
      }
      return [...out.values()];
    },
    wrong_record_student_names: () => [...new Set(data.wrong_answer_records.map((r) => r.student_name))].map((student_name) => ({ student_name })),
  };
  function rest(method, name, params, body, prefer) {
    if (name.startsWith('rpc/')) {
      const fn = name.slice(4);
      if (!rpc[fn] || (!tracking && fn.startsWith('tracking_'))) throw new Refused(404, 'PGRST202');
      const result = rpc[fn](body ?? {});
      if (result === undefined) save();
      return result;
    }
    const list = table(name), match = where(params);
    if (method === 'GET') {
      const order = (params.get('order') ?? '').split(',').filter(Boolean).map((x) => x.split('.'));
      const rows = list.filter(match).sort((a, b) => {
        for (const [c, way] of order) if (a[c] !== b[c]) return (a[c] < b[c] ? -1 : 1) * (way === 'desc' ? -1 : 1);
        return 0;
      });
      const from = Number(params.get('offset') ?? 0);
      return pick(rows.slice(from, from + Math.min(1000, Number(params.get('limit') ?? 1000))), params);
    }
    let touched;
    if (method === 'POST') touched = insert(name, Array.isArray(body) ? body : [body], { ignore: prefer.includes('ignore-duplicates') && (params.get('on_conflict') ?? 'id').split(',') });
    else {
      touched = list.filter(match);
      if (method === 'PATCH') {
        for (const row of touched) if ((UNIQUE[name] ?? []).some((columns) => list.some((x) => x !== row && same(x, { ...row, ...body }, columns)))) throw new Refused(409, '23505');
        for (const row of touched) Object.assign(row, body);
      } else {
        if (name === 'tracking_students' && touched.some((s) => data.tracking_records.some((r) => r.student_id === s.id))) throw new Refused(409, '23503');
        data[name] = list.filter((x) => !touched.includes(x));
        if (name === 'tracking_students') data.tracking_grades = data.tracking_grades.filter((g) => !touched.some((s) => s.id === g.student_id));
      }
    }
    save();
    return prefer.includes('return=representation') ? pick(touched, params) : undefined;
  }
  return { data, rest };
}

/**
 * @param {{ port?: number, file?: string, tracking?: boolean, page?: string }} [options] page = 로그인된 채로 여는 쪽(/local-login) 의 html
 * @returns {Promise<{ db: { data: Record<string, any[]> }, log: { method: string, path: string, body: string }[], url: string, close(): Promise<void> }>}
 */
export function startFakeSupabase({ port = 0, file, tracking, page } = {}) {
  const db = openDb({ file, tracking });
  /** 받은 요청(시험에서 봄) */
  const log = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' });
      res.end(body === undefined ? '' : type === 'application/json' ? JSON.stringify(body) : body);
    };
    if (req.method === 'OPTIONS') return send(204);
    if (page && url.pathname === '/local-login') return send(200, page, 'text/html');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const text = Buffer.concat(chunks).toString('utf8');
    log.push({ method: req.method, path: url.pathname + url.search, body: text });
    if (url.pathname === '/auth/v1/user') return req.headers.authorization === `Bearer ${LOCAL_TOKEN}` ? send(200, USER) : send(401, { msg: 'invalid token' });
    if (url.pathname === '/auth/v1/logout') return send(204);
    if (!url.pathname.startsWith('/rest/v1/')) return send(404, { message: 'not in the local server' });
    try {
      const out = db.rest(req.method, url.pathname.slice('/rest/v1/'.length), url.searchParams, text ? JSON.parse(text) : undefined, String(req.headers.prefer ?? ''));
      return send(out === undefined ? 204 : 200, out);
    } catch (error) {
      if (error instanceof Refused) return send(error.status, { code: error.code, message: error.message });
      console.error(error);
      return send(500, { message: 'local server error' });
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ db, log, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }) }));
  });
}
