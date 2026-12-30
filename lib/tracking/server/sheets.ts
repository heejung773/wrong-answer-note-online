/** 유사문제 문제지 표(supabase/tracking_sheets.sql)를 읽고 쓴다. 문항의 유형·난이도·원래 키는 브라우저를 믿지 않고 목록에서 채운다. */
import { BOOKS } from '../books.ts';
import type { SheetOp } from '../ops.ts';
import { fullName, isDate, type RecordInput } from '../records.ts';
import { isSheetId, sheetBook, sheetIdOf, sheetItems, SHEET_MAX, type Pool, type Sheet } from '../sheets.ts';
import { ApiError } from './api.ts';
import { call, DbError, readAll, readSheets, readStudents, type Ctx } from './db.ts';
import { loadPractice } from './index-files.ts';
import { checkWho, isId } from './parse-op.ts';

const NO_TABLE = '문제지 표가 아직 없습니다. Supabase SQL Editor 에서 supabase/tracking_sheets.sql 을 한 번 실행해 주세요.';
const GONE = '이 문제지는 지워졌거나 이 학생 것이 아닙니다. 화면을 새로 고쳐 주세요.';
const bad = (): never => { throw new ApiError(400, '문제지 내용의 모양이 이상해 저장하지 않았습니다. 화면을 새로 고쳐 주세요.'); };

/** 문제지 일이 아니면 null */
export function parseSheetOp(v: unknown): SheetOp | null {
  const r = (v ?? {}) as Record<string, unknown>;
  if (r.op !== 'sheet-add' && r.op !== 'sheet-remove') return null;
  if (!isSheetId(r.id) || !isId(r.studentId)) return bad();
  if (r.op === 'sheet-remove') return { op: r.op, id: r.id, studentId: r.studentId };
  const { schoolYear, grade } = checkWho(r), twins = r.twins;
  if (typeof r.date !== 'string' || !isDate(r.date) || !BOOKS.some((b) => b.subject === r.subject)) return bad();
  if (!Array.isArray(twins) || !twins.length || twins.length > SHEET_MAX || twins.some((t) => typeof t !== 'string' || t.length > 80)) return bad();
  return { op: r.op, id: r.id, studentId: r.studentId, schoolYear, grade, subject: r.subject as string, date: r.date, twins: twins as string[] };
}

const poolFor = async (subject: string): Promise<Pool> => {
  const found = await loadPractice(BOOKS.find((b) => b.subject === subject)!.file)!.catch(() => { throw new ApiError(503, '유사문제 목록을 읽지 못해 저장하지 않았습니다. 잠시 뒤 다시 눌러 주세요.'); });
  return found.pool;
};

export async function writeSheet(ctx: Ctx, op: SheetOp, poolOf: (subject: string) => Promise<Pool> = poolFor): Promise<void> {
  const [{ students }, sheets] = await Promise.all([readStudents(ctx), readSheets(ctx, { student_id: `eq.${op.studentId}` })]);
  if (!sheets) throw new ApiError(503, NO_TABLE);
  const old = sheets.find((s) => s.id === op.id);
  if (op.op === 'sheet-remove') {
    if (!old) return; // 이미 지워짐
    // 채점 기록이 남은 문제지를 지우면 그 기록이 무슨 문항이었는지 알 수 없게 된다
    if ((await readAll(ctx, 'tracking_records', { select: 'id', student_id: `eq.${op.studentId}`, textbook: `eq.${sheetBook(op.id)}` })).length) throw new ApiError(409, '채점한 기록이 있는 문제지는 지울 수 없습니다. 오답입력의 지난 기록에서 그 기록을 먼저 지워 주세요.');
    await call(ctx, `tracking_sheets?id=eq.${op.id}&student_id=eq.${op.studentId}`, { method: 'DELETE', prefer: 'return=minimal' });
    return;
  }
  if (students.find((s) => s.id === op.studentId)?.grades[op.schoolYear] !== op.grade) throw new ApiError(409, '이 학생을 찾을 수 없거나 학년이 바뀌었습니다. 학생을 다시 골라 주세요.');
  const items = sheetItems(await poolOf(op.subject), op.twins);
  if (!items) throw new ApiError(409, '문항 가운데 목록에서 빠졌거나 두 번 든 것이 있습니다. 문항을 다시 골라 주세요.');
  const same = (s: Sheet) => s.items.length === items.length && s.items.every((i, n) => i.twin === items[n].twin);
  if (old) { if (same(old)) return; throw new ApiError(409, '이 문제지는 먼저 저장됐습니다. 화면을 새로 고쳐 주세요.'); } // 답을 못 받아 다시 누른 것
  const nth = Math.max(0, ...sheets.filter((s) => s.subject === op.subject).map((s) => Number(s.title.match(/(\d+)회$/)?.[1] ?? 0))) + 1;
  try {
    await call(ctx, 'tracking_sheets', { method: 'POST', prefer: 'return=minimal', body: { id: op.id, student_id: op.studentId, school_year: op.schoolYear, grade: op.grade, subject: op.subject, title: `${op.subject} 유사문제 ${nth}회`, made_on: op.date, items } });
  } catch (error) {
    if (!(error instanceof DbError)) throw error;
    if (error.code === '23505') throw new ApiError(409, '방금 저장한 문제지입니다. 화면을 새로 고쳐 주세요.');
    console.error('[tracking] sheet write failed', error.message);
    throw new ApiError(502, '문제지를 저장하지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
  }
}

/** 문제지에 기록을 넣을 때 쓸 수 있는 번호. 그 학생의 문제지여야 한다 */
export async function sheetNumbers(ctx: Ctx, input: Pick<RecordInput, 'studentId' | 'textbook'>): Promise<ReadonlySet<number>> {
  const id = sheetIdOf(input.textbook);
  const [sheet] = (isSheetId(id) && (await readSheets(ctx, { id: `eq.${id}`, student_id: `eq.${input.studentId}` }))) || [];
  if (!sheet) throw new ApiError(409, GONE);
  return new Set(sheet.items.map((i) => i.no));
}

export type SheetOut = { id: string; title: string; student: string; grade: string; subject: string; date: string; items: Sheet['items'] };
/** 트윈에 주는 모양. 없거나 지운 문제지면 null */
export async function sheetOut(ctx: Ctx, id: string): Promise<SheetOut | null> {
  if (!isSheetId(id)) return null;
  const [sheet] = (await readSheets(ctx, { id: `eq.${id}` })) ?? [];
  const who = sheet && (await readStudents(ctx)).students.find((s) => s.id === sheet.studentId);
  if (!sheet || !who) return null;
  return { id, title: sheet.title, student: fullName(who), grade: who.grades[sheet.schoolYear] ?? sheet.grade, subject: sheet.subject, date: sheet.date, items: sheet.items };
}
