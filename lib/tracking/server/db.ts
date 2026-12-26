/** 오답추적 표(supabase/tracking.sql)를 읽고 쓴다. 서버 비밀 키로만 쓰고 브라우저에서는 부르지 않는다. */
import { createHash } from 'node:crypto';
import { serviceHeaders, type AdminContext } from '../../admin-auth.ts';
import { applyOp, contentKey, SAME_RECORD, staleMessage, type Count, type Op, type StoreView } from '../ops.ts';
import { displayName, emptyStore, nameKey, promote, type InputMethod, type Session, type Store, type Student } from '../records.ts';
import type { Grade } from '../settings.ts';
import { ApiError } from './api.ts';

type Ctx = Pick<AdminContext, 'url' | 'secretKey'>;
type StudentRow = { id: string; name: string; tag: string; name_key: string; rev: number; created_at: string };
type GradeRow = { student_id: string; school_year: number; grade: Grade };
type RecordRow = {
  id: string; student_id: string; rev: number; solved_on: string; school_year: number; grade: Grade; textbook: string;
  solved: number[]; wrong: number[]; retry: number[]; skipped: number[]; ticked: number[] | null;
  method: InputMethod; created_at: string; updated_at: string | null;
};
type CountRow = { student_id: string; school_year: number; grade: Grade; records: number };

const TIMEOUT_MS = 8000;
const PAGE = 1000; // Supabase 가 한 번에 주는 가장 많은 줄 수
const NO_TABLE = '오답추적 표가 아직 없습니다. Supabase SQL Editor 에서 supabase/tracking.sql 을 한 번 실행해 주세요.';
const STUDENT_COLUMNS = 'id,name,tag,name_key,rev,created_at';
const RECORD_COLUMNS = 'id,student_id,rev,solved_on,school_year,grade,textbook,solved,wrong,retry,skipped,ticked,method,created_at,updated_at';

class DbError extends Error {
  readonly code: string;
  constructor(status: number, code: string) {
    super(`db ${status} ${code}`);
    this.code = code;
  }
}

async function call<T>(ctx: Ctx, path: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${ctx.url}/rest/v1/${path}`, {
      method: init.method ?? 'GET',
      headers: serviceHeaders(ctx.secretKey, init.prefer ? { Prefer: init.prefer } : {}),
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ApiError(502, init.method ? '저장소에 닿지 않아 저장하지 못했습니다. 잠시 뒤 다시 눌러 주세요.' : '저장소에 닿지 않습니다. 잠시 뒤 다시 해 주세요.');
  }
  const text = await response.text().catch(() => '');
  if (response.ok) return (text ? JSON.parse(text) : null) as T;
  let code = '';
  try { code = (JSON.parse(text) as { code?: string }).code ?? ''; } catch { /* 글이 JSON 이 아님 */ }
  // PGRST205 표 없음, PGRST202 함수 없음, 42P01 표 없음(옛 판)
  if (['PGRST205', 'PGRST202', '42P01'].includes(code)) throw new ApiError(503, NO_TABLE);
  throw new DbError(response.status, code);
}

export async function readAll<T>(ctx: Ctx, table: string, params: Record<string, string>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const query = new URLSearchParams({ ...params, limit: String(PAGE), offset: String(rows.length) });
    const page = await call<T[]>(ctx, `${table}?${query}`);
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

const toSession = (r: RecordRow): Session => ({
  id: r.id, rev: r.rev, studentId: r.student_id, date: r.solved_on, schoolYear: r.school_year, grade: r.grade, textbook: r.textbook,
  solved: r.solved, wrong: r.wrong, retry: r.retry, skipped: r.skipped, ...(r.ticked?.length ? { ticked: r.ticked } : {}), method: r.method,
  // 표의 시각 글자는 자릿수가 들쭉날쭉해(…44+00:00, …44.5+00:00) 차례를 글자로 견줄 수 있게 맞춘다
  createdAt: new Date(r.created_at).toISOString(), ...(r.updated_at ? { updatedAt: new Date(r.updated_at).toISOString() } : {}),
});

async function readStudents(ctx: Ctx): Promise<Student[]> {
  const [students, grades] = await Promise.all([
    readAll<StudentRow>(ctx, 'tracking_students', { select: STUDENT_COLUMNS, order: 'id' }),
    readAll<GradeRow>(ctx, 'tracking_grades', { select: 'student_id,school_year,grade', order: 'student_id,school_year' }),
  ]);
  const byId = new Map(students.map((s): [string, Student] => [s.id, { id: s.id, rev: s.rev, name: s.name, ...(s.tag ? { tag: s.tag } : {}), key: s.name_key, grades: {} }]));
  for (const g of grades) { const s = byId.get(g.student_id); if (s) s.grades[g.school_year] = g.grade; }
  return [...byId.values()];
}

const readSessions = async (ctx: Ctx, studentId: string) =>
  (await readAll<RecordRow>(ctx, 'tracking_records', { select: RECORD_COLUMNS, student_id: `eq.${studentId}`, order: 'solved_on,created_at,id' })).map(toSession);

/** 학생 모두 + 기록 수 + 고른 학생의 기록 */
export async function readView(ctx: Ctx, studentId?: string): Promise<StoreView> {
  const [students, counts, sessions] = await Promise.all([
    readStudents(ctx),
    call<CountRow[]>(ctx, 'rpc/tracking_record_counts', { method: 'POST', body: {} }),
    studentId ? readSessions(ctx, studentId) : [],
  ]);
  return { students, sessions, counts: counts.map((c): Count => ({ studentId: c.student_id, schoolYear: c.school_year, grade: c.grade, records: Number(c.records) })) };
}

const hashOf = (s: Session) => createHash('sha256').update(contentKey(s)).digest('hex');
const contentRow = (s: Session) => ({
  solved_on: s.date, textbook: s.textbook, solved: s.solved, wrong: s.wrong, retry: s.retry, skipped: s.skipped, ticked: s.ticked ?? null,
  method: s.method, content_hash: hashOf(s),
});

/** 규칙을 확인하고 표를 바꾼다. 되지 않으면 까닭이 담긴 ApiError */
export async function writeOp(ctx: Ctx, op: Op, knownOf: (textbook: string) => ReadonlySet<number> | undefined): Promise<void> {
  const studentId = op.op === 'record-add' || op.op === 'record-edit' ? op.input.studentId : op.op === 'record-remove' ? op.studentId : op.op === 'promote' ? undefined : op.id;
  const [students, sessions] = await Promise.all([readStudents(ctx), studentId ? readSessions(ctx, studentId) : []]);
  const store: Store = { ...emptyStore(), students, sessions };
  const checked = applyOp(store, op, knownOf);
  if (!checked.ok) throw new ApiError(409, checked.error);
  /** 읽은 뒤에 다른 창이 먼저 바꿨으면 고쳐지는 줄이 없다 */
  const one = (rows: unknown[]) => { if (!rows.length) throw new ApiError(409, staleMessage); };

  try {
    switch (op.op) {
      case 'student-add': {
        if (checked.store === store) break; // 먼저 저장된 것을 다시 누름
        const name = displayName(op.name), tag = displayName(op.tag);
        await call(ctx, 'rpc/tracking_add_student', { method: 'POST', body: { p_id: op.id, p_name: name, p_tag: tag, p_name_key: nameKey(name), p_tag_key: nameKey(tag), p_school_year: op.schoolYear, p_grade: op.grade } });
        break;
      }
      case 'student-rename': {
        const name = displayName(op.name), tag = displayName(op.tag);
        one(await call(ctx, `tracking_students?id=eq.${op.id}&rev=eq.${op.rev}&select=id`, {
          method: 'PATCH', prefer: 'return=representation',
          body: { name, tag, name_key: nameKey(name), tag_key: nameKey(tag), rev: Number(op.rev) + 1, updated_at: new Date().toISOString() },
        }));
        break;
      }
      case 'student-remove':
        await call(ctx, `tracking_students?id=eq.${op.id}`, { method: 'DELETE' });
        break;
      case 'grade':
        await call(ctx, 'rpc/tracking_set_grade', { method: 'POST', body: { p_student_id: op.id, p_school_year: op.schoolYear, p_grade: op.grade } });
        break;
      case 'promote': {
        const rows = promote(store, op.schoolYear).moved.map((s) => ({ student_id: s.id, school_year: op.schoolYear + 1, grade: s.grades[op.schoolYear + 1] }));
        if (rows.length) await call(ctx, 'tracking_grades?on_conflict=student_id,school_year', { method: 'POST', body: rows, prefer: 'resolution=ignore-duplicates,return=minimal' });
        break;
      }
      case 'record-add': {
        if (checked.store === store) break;
        const s = checked.session!;
        await call(ctx, 'tracking_records', { method: 'POST', prefer: 'return=minimal', body: { id: s.id, student_id: s.studentId, school_year: s.schoolYear, grade: s.grade, created_at: s.createdAt, ...contentRow(s) } });
        break;
      }
      case 'record-edit': {
        if (checked.store === store) break; // 이미 고쳐짐
        const s = checked.session!;
        one(await call(ctx, `tracking_records?id=eq.${op.id}&rev=eq.${op.rev}&select=id`, { method: 'PATCH', prefer: 'return=representation', body: { ...contentRow(s), rev: Number(op.rev) + 1, updated_at: s.updatedAt } }));
        break;
      }
      case 'record-remove':
        if (checked.store !== store) one(await call(ctx, `tracking_records?id=eq.${op.id}&rev=eq.${op.rev}&select=id`, { method: 'DELETE', prefer: 'return=representation' }));
        break;
    }
  } catch (error) {
    if (!(error instanceof DbError)) throw error;
    // 읽고 쓰는 사이에 다른 창이 먼저 넣은 경우: 표의 고유 색인·이음이 마지막으로 막는다
    if (error.code === '23505') {
      if (op.op === 'record-add' && (await readSessions(ctx, op.input.studentId)).some((s) => s.id === op.id && contentKey(s) === contentKey(checked.session!))) return; // 같은 저장이 두 번 온 것
      throw new ApiError(409, op.op.startsWith('record') ? SAME_RECORD : '같은 이름의 학생이 방금 들어갔습니다. 구분할 말을 적어 주세요.');
    }
    if (error.code === '23503') throw new ApiError(409, op.op === 'student-remove' ? '기록이 있는 학생은 뺄 수 없습니다.' : '학생을 찾을 수 없습니다. 다른 창에서 뺐는지 봐 주세요.');
    console.error('[tracking] write failed', error.message);
    throw new ApiError(502, '저장하지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
  }
}

const kstDate = (iso: string) => new Date(Date.parse(iso) + 9 * 3600e3).toISOString().slice(0, 10);

/**
 * 문항마다 마지막으로 오답노트로 뽑은 날(wrong_answer_records 는 읽기만). 이름으로 잇는다.
 * - 같은 이름의 학생이 둘이면 누구 것인지 알 수 없어 돌려주지 않는다.
 * - 이 학생을 등록하기 전의 옛 기록은 잇지 않는다(12-26 선생님: 새로 시작).
 */
export async function readIssued(ctx: Ctx, studentId: string, textbook: string): Promise<{ sameName: true } | { dates: Record<string, string> }> {
  const [me] = await call<StudentRow[]>(ctx, `tracking_students?select=${STUDENT_COLUMNS}&id=eq.${studentId}`);
  if (!me) throw new ApiError(404, '학생을 찾을 수 없습니다.');
  const same = await call<{ id: string }[]>(ctx, `tracking_students?${new URLSearchParams({ select: 'id', name_key: `eq.${me.name_key}`, limit: '2' })}`);
  if (same.length > 1) return { sameName: true };
  const rows = await readAll<{ problem_key: string; recorded_on: string }>(ctx, 'wrong_answer_records', {
    select: 'problem_key,recorded_on', source: 'eq.fix', student_key: `eq.${me.name_key}`, textbook: `eq.${textbook}`,
    recorded_on: `gte.${kstDate(me.created_at)}`, order: 'recorded_on,id',
  });
  return { dates: Object.fromEntries(rows.map((r) => [r.problem_key, r.recorded_on])) }; // 날짜 차례라 마지막 것이 남는다
}
