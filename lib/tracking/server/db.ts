/** 오답추적 표(supabase/tracking.sql)를 읽고 쓴다. 서버 비밀 키로만 쓰고 브라우저에서는 부르지 않는다. */
import { createHash } from 'node:crypto';
import { serviceHeaders, type AdminContext } from '../../admin-auth.ts';
import { applyOp, contentKey, SAME_RECORD, staleMessage, type Count, type Op, type StoreView } from '../ops.ts';
import { allWrong, displayName, emptyStore, fromNote, fullName, isPast, nameKey, promote, type InputMethod, type Session, type Store, type Student } from '../records.ts';
import { FIRST_SCHOOL_YEAR, type Grade } from '../settings.ts';
import type { Sheet } from '../sheets.ts';
import { ApiError } from './api.ts';

export type Ctx = Pick<AdminContext, 'url' | 'secretKey'>;
type StudentRow = { id: string; name: string; tag: string; name_key: string; tag_key: string; rev: number };
type GradeRow = { student_id: string; school_year: number; grade: Grade };
type RecordRow = {
  id: string; student_id: string; rev: number; solved_on: string; school_year: number; grade: Grade; textbook: string;
  solved: number[]; wrong: number[]; /** 옛 세모. 새로 저장할 때는 늘 빈 목록 */ retry: number[]; skipped: number[]; ticked: number[] | null;
  method: InputMethod; created_at: string; updated_at: string | null;
};
type CountRow = { student_id: string; school_year: number; grade: Grade; records: number };

const TIMEOUT_MS = 8000;
const PAGE = 1000; // Supabase 가 한 번에 주는 가장 많은 줄 수
const NO_TABLE = '오답추적 표가 아직 없습니다. Supabase SQL Editor 에서 supabase/tracking.sql 을 한 번 실행해 주세요.';
const STUDENT_COLUMNS = 'id,name,tag,name_key,tag_key,rev';
const RECORD_COLUMNS = 'id,student_id,rev,solved_on,school_year,grade,textbook,solved,wrong,retry,skipped,ticked,method,created_at,updated_at';

export class DbError extends Error {
  readonly code: string;
  constructor(status: number, code: string) {
    super(`db ${status} ${code}`);
    this.code = code;
  }
}

export async function call<T>(ctx: Ctx, path: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<T> {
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

/** 표의 줄 → 기록. 옛 세모(retry)를 틀림에 합치는 자리는 여기 하나다: 표는 그대로 두고, 이 뒤로는 모두 틀림만 본다(선생님 2027-01-01) */
const toSession = (r: RecordRow): Session => ({
  id: r.id, rev: r.rev, studentId: r.student_id, date: r.solved_on, schoolYear: r.school_year, grade: r.grade, textbook: r.textbook,
  solved: r.solved, wrong: r.retry.length ? allWrong(r.wrong, r.retry) : r.wrong, skipped: r.skipped, ...(r.ticked?.length ? { ticked: r.ticked } : {}), method: r.method,
  // 표의 시각 글자는 자릿수가 들쭉날쭉해(…44+00:00, …44.5+00:00) 차례를 글자로 견줄 수 있게 맞춘다
  createdAt: new Date(r.created_at).toISOString(), ...(r.updated_at ? { updatedAt: new Date(r.updated_at).toISOString() } : {}),
});

/**
 * 뺀 학생은 줄을 지우지 않고 tag_key 에 이 표시만 한다. 그래야 그 이름의 오답노트 기록이 저절로 다시 들어오지 않는다(link.ts).
 * 구분할 말은 20자까지라 겹치지 않고, 같은 이름을 새로 넣을 수도 있다.
 */
const REMOVED = '~removed~';
export const removedKey = (id: string) => `${REMOVED}${id}`;

export async function readStudents(ctx: Ctx): Promise<{ students: Student[]; removed: Student[] }> {
  const [students, grades] = await Promise.all([
    readAll<StudentRow>(ctx, 'tracking_students', { select: STUDENT_COLUMNS, order: 'id' }),
    readAll<GradeRow>(ctx, 'tracking_grades', { select: 'student_id,school_year,grade', order: 'student_id,school_year' }),
  ]);
  const gone = new Set(students.filter((s) => s.tag_key.startsWith(REMOVED)).map((s) => s.id));
  const byId = new Map(students.map((s): [string, Student] => [s.id, { id: s.id, rev: s.rev, name: s.name, ...(s.tag ? { tag: s.tag } : {}), key: s.name_key, grades: {} }]));
  for (const g of grades) { const s = byId.get(g.student_id); if (s) s.grades[g.school_year] = g.grade; }
  return { students: [...byId.values()].filter((s) => !gone.has(s.id)), removed: [...byId.values()].filter((s) => gone.has(s.id)) };
}

/** 빈 기록 = 오답노트에서 이어졌지만 셀 것이 없거나 선생님이 지운 것. 다시 이어지지 않게 자리만 남긴다. 화면에는 보이지 않는다 */
const isBlank = (s: Session) => !s.solved.length;
export const readEvery = async (ctx: Ctx, studentId: string) =>
  (await readAll<RecordRow>(ctx, 'tracking_records', { select: RECORD_COLUMNS, student_id: `eq.${studentId}`, order: 'solved_on,created_at,id' })).map(toSession);
/** 세는 기록: 시작 학년도 전의 것은 표에 그대로 두고 읽지 않은 것으로 친다 */
const isLive = (s: Session) => s.schoolYear >= FIRST_SCHOOL_YEAR && !isBlank(s);
const readSessions = async (ctx: Ctx, studentId: string) => (await readEvery(ctx, studentId)).filter(isLive);

/** 기록 수에서 빈 기록을 뺀다 */
async function readCounts(ctx: Ctx): Promise<Count[]> {
  const [counts, blanks] = await Promise.all([
    call<CountRow[]>(ctx, 'rpc/tracking_record_counts', { method: 'POST', body: {} }),
    readAll<Omit<CountRow, 'records'>>(ctx, 'tracking_records', { select: 'student_id,school_year,grade', solved: 'eq.{}', order: 'id' }),
  ]);
  const key = (r: Omit<CountRow, 'records'>) => `${r.student_id}|${r.school_year}|${r.grade}`, blank = Map.groupBy(blanks, key);
  return counts.map((c): Count => ({ studentId: c.student_id, schoolYear: c.school_year, grade: c.grade, records: Number(c.records) - (blank.get(key(c))?.length ?? 0) })).filter((c) => c.records > 0);
}

type SheetRow = { id: string; student_id: string; school_year: number; grade: Grade; subject: string; title: string; made_on: string; items: Sheet['items']; created_at: string };
export const SHEET_COLUMNS = 'id,student_id,school_year,grade,subject,title,made_on,items,created_at';
export const toSheet = (r: SheetRow): Sheet => ({ id: r.id, studentId: r.student_id, schoolYear: r.school_year, grade: r.grade, subject: r.subject, title: r.title, date: r.made_on, items: r.items, createdAt: new Date(r.created_at).toISOString() });
/** 문제지 표(supabase/tracking_sheets.sql)가 아직 없으면 null. 오답추적은 전처럼 쓸 수 있어야 한다 */
export async function readSheets(ctx: Ctx, where: Record<string, string>): Promise<Sheet[] | null> {
  try {
    return (await readAll<SheetRow>(ctx, 'tracking_sheets', { select: SHEET_COLUMNS, order: 'created_at,id', ...where })).map(toSheet);
  } catch (error) {
    if (error instanceof ApiError && error.status === 503) return null;
    throw error;
  }
}

/** 학생 모두 + 기록 수 + 고른 학생의 기록과 문제지. 시작 학년도부터만(그 전 학년·기록·문제지는 여기서 빠지고 표에는 그대로 있다) */
export async function readView(ctx: Ctx, studentId?: string): Promise<StoreView> {
  const [people, counts, sessions, sheets] = await Promise.all([readStudents(ctx), readCounts(ctx), studentId ? readSessions(ctx, studentId) : [], studentId ? readSheets(ctx, { student_id: `eq.${studentId}` }) : []]);
  const since = (year: unknown) => Number(year) >= FIRST_SCHOOL_YEAR;
  const students = people.students.filter((s) => !isPast(s)).map((s) => ({ ...s, grades: Object.fromEntries(Object.entries(s.grades).filter(([y]) => since(y))) }));
  // 뺀 학생에게 남은 것은 세지 않는다
  const here = students.some((s) => s.id === studentId);
  return { students, sessions: here ? sessions : [], sheets: here ? sheets && sheets.filter((s) => since(s.schoolYear)) : sheets && [], counts: counts.filter((c) => since(c.schoolYear) && students.some((s) => s.id === c.studentId)) };
}

export const sha = (text: string) => createHash('sha256').update(text).digest('hex');
/** 오답노트에서 이어진 기록의 content_hash. 화면에서 넣은 기록의 것과 겹치지 않는다 */
export const noteHash = (id: string) => sha(`note|${id}`);
const contentRow = (s: Session) => ({
  solved_on: s.date, textbook: s.textbook, solved: s.solved, wrong: s.wrong, retry: [], skipped: s.skipped, ticked: s.ticked ?? null,
  method: s.method, content_hash: sha(contentKey(s)),
});

/** 규칙을 확인하고 표를 바꾼다. 되지 않으면 까닭이 담긴 ApiError */
export async function writeOp(ctx: Ctx, op: Op, knownOf: (textbook: string) => ReadonlySet<number> | undefined): Promise<void> {
  const studentId = op.op === 'record-add' || op.op === 'record-edit' ? op.input.studentId : op.op === 'record-remove' ? op.studentId : op.op === 'promote' ? undefined : op.id;
  const [{ students }, every] = await Promise.all([readStudents(ctx), studentId ? readEvery(ctx, studentId) : []]);
  const sessions = every.filter(isLive), store: Store = { ...emptyStore(), students, sessions };
  if (op.op === 'student-add' || op.op === 'student-rename') {
    const past = students.find((s) => s.id !== op.id && isPast(s) && s.key === nameKey(op.name) && nameKey(s.tag ?? '') === nameKey(op.tag));
    // 시작 전에 있던 학생과 이름이 같으면 새로 만들지 않고 그 학생에게 이 학년을 붙인다
    if (past && op.op === 'student-add') {
      await call(ctx, 'tracking_grades?on_conflict=student_id,school_year', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: { student_id: past.id, school_year: op.schoolYear, grade: op.grade } });
      return;
    }
    if (past) throw new ApiError(409, `'${fullName(past)}'은 ${FIRST_SCHOOL_YEAR - 1}년 학생에게 있는 이름입니다. 구분할 말을 적어 주세요. 예) 도농`);
  }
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
      case 'student-remove': {
        const me = students.find((s) => s.id === op.id);
        if (me && Object.keys(me.grades).some((y) => Number(y) < FIRST_SCHOOL_YEAR)) {
          // 시작 전부터 있던 학생은 붙인 학년만 떼어 다시 감춘다. 옛 학년과 기록은 건드리지 않는다
          const taken = await call<GradeRow[]>(ctx, `tracking_grades?student_id=eq.${op.id}&school_year=gte.${FIRST_SCHOOL_YEAR}&select=student_id,school_year,grade`, { method: 'DELETE', prefer: 'return=representation' });
          if ((await readSessions(ctx, op.id)).length) {
            await call(ctx, 'tracking_grades?on_conflict=student_id,school_year', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: taken });
            throw new ApiError(409, '기록이 있는 학생은 뺄 수 없습니다.');
          }
          break;
        }
        await call(ctx, `tracking_students?id=eq.${op.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { tag_key: removedKey(op.id), updated_at: new Date().toISOString() } });
        // 읽고 빼는 사이에 다른 창이 기록을 넣었으면 되돌린다
        if ((await readSessions(ctx, op.id)).length) {
          if (me) await call(ctx, `tracking_students?id=eq.${op.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { tag_key: nameKey(me.tag ?? '') } });
          throw new ApiError(409, '기록이 있는 학생은 뺄 수 없습니다.');
        }
        break;
      }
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
        const s = checked.session!, blank = every.find((x) => x.id === op.id && isBlank(x));
        // 오답노트에서 이어진 기록을 지웠다가 되돌림: 남겨 둔 빈 기록을 채운다
        if (blank) { one(await call(ctx, `tracking_records?id=eq.${op.id}&rev=eq.${blank.rev}&select=id`, { method: 'PATCH', prefer: 'return=representation', body: { ...contentRow(s), rev: Number(blank.rev) + 1, updated_at: null } })); break; }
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
        if (checked.store === store) break; // 이미 지워짐
        one(await call(ctx, `tracking_records?id=eq.${op.id}&rev=eq.${op.rev}&select=id`, fromNote(op.id)
          ? { method: 'PATCH', prefer: 'return=representation', body: { solved: [], wrong: [], retry: [], skipped: [], ticked: null, content_hash: noteHash(op.id), rev: Number(op.rev) + 1, updated_at: new Date().toISOString() } }
          : { method: 'DELETE', prefer: 'return=representation' }));
        break;
    }
  } catch (error) {
    if (!(error instanceof DbError)) throw error;
    // 읽고 쓰는 사이에 다른 창이 먼저 넣은 경우: 표의 고유 색인·이음이 마지막으로 막는다
    if (error.code === '23505') {
      if (op.op === 'record-add' && (await readSessions(ctx, op.input.studentId)).some((s) => s.id === op.id && contentKey(s) === contentKey(checked.session!))) return; // 같은 저장이 두 번 온 것
      throw new ApiError(409, op.op.startsWith('record') ? SAME_RECORD : '같은 이름의 학생이 방금 들어갔습니다. 구분할 말을 적어 주세요.');
    }
    if (error.code === '23503') throw new ApiError(409, '학생을 찾을 수 없습니다. 다른 창에서 뺐는지 봐 주세요.');
    console.error('[tracking] write failed', error.message);
    throw new ApiError(502, '저장하지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
  }
}
