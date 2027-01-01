/**
 * 기록을 바꾸는 일 하나하나(Op)와 그 규칙. 저장하는 곳(server/db.ts)과 떼어 둔다.
 * 통째로 덮어쓰지 않고 한 가지씩만 바꾸므로 두 창에서 함께 넣어도 서로 지우지 않는다.
 */
import {
  changeGrade, displayName, nameKey, nameProblem, promote, saveRecord,
  type RecordInput, type Session, type Store, type Student,
} from './records.ts';
import type { Grade } from './settings.ts';
import type { Sheet } from './sheets.ts';

export type Op =
  | { op: 'student-add'; id: string; name: string; tag: string; schoolYear: number; grade: Grade }
  | { op: 'student-rename'; id: string; rev?: number; name: string; tag: string }
  | { op: 'student-remove'; id: string }
  | { op: 'grade'; id: string; schoolYear: number; grade: Grade }
  | { op: 'promote'; schoolYear: number }
  /** createdAt 은 지운 기록을 되돌릴 때만(넣은 차례를 그대로 두려고) */
  | { op: 'record-add'; id: string; input: RecordInput; createdAt?: string }
  | { op: 'record-edit'; id: string; rev?: number; input: RecordInput }
  | { op: 'record-remove'; id: string; rev?: number; studentId: string };

export type OpResult = { ok: true; store: Store; session?: Session } | { ok: false; error: string };

const STALE = '다른 창에서 먼저 고쳤거나 지웠습니다. 새로 읽었으니 확인하고 다시 해 주세요.';
export const staleMessage = STALE;
export const SAME_RECORD = '같은 날 똑같은 기록이 이미 있어 저장하지 않았습니다. 아래 지난 기록을 봐 주세요.';

type Content = Pick<Session, 'studentId' | 'date' | 'textbook' | 'solved' | 'wrong' | 'skipped'>;
/**
 * 내용이 같으면 같은 글자. 같은 기록이 두 번 들어가는 것을 막는 데 쓴다(표에도 고유 색인이 있음).
 * 다섯째 칸은 세모가 있던 자리다. 늘 비우되 자리는 남겨 두어야 이미 저장된 기록의 값(content_hash)과 계속 같다.
 */
export const contentKey = (s: Content) => JSON.stringify([s.date, s.textbook, s.solved, s.wrong, [], s.skipped]);

const no = (error: string): OpResult => ({ ok: false, error });
const changed = (now: { rev?: number }, seen: number | undefined) => now.rev !== undefined && now.rev !== seen;

/** knownOf = 그 교재에 있는 번호(모르는 교재면 undefined) */
export function applyOp(store: Store, op: Op, knownOf: (textbook: string) => ReadonlySet<number> | undefined, now = new Date().toISOString()): OpResult {
  const student = (id: string) => store.students.find((s) => s.id === id);
  switch (op.op) {
    case 'student-add': {
      const name = displayName(op.name), tag = displayName(op.tag);
      const bad = nameProblem(store, name, op.id, tag);
      if (bad) return no(bad);
      if (student(op.id)) return { ok: true, store };
      const next: Student = { id: op.id, name, ...(tag ? { tag } : {}), key: nameKey(name), grades: { [op.schoolYear]: op.grade } };
      return { ok: true, store: { ...store, students: [...store.students, next] } };
    }
    case 'student-rename': {
      const old = student(op.id);
      if (!old || changed(old, op.rev)) return no(STALE);
      const name = displayName(op.name), tag = displayName(op.tag);
      const bad = nameProblem(store, name, op.id, tag);
      if (bad) return no(bad);
      const next = { ...old, name, tag: tag || undefined, key: nameKey(name) };
      return { ok: true, store: { ...store, students: store.students.map((s) => (s.id === op.id ? next : s)) } };
    }
    case 'student-remove':
      if (store.sessions.some((s) => s.studentId === op.id)) return no('기록이 있는 학생은 뺄 수 없습니다.');
      return { ok: true, store: { ...store, students: store.students.filter((s) => s.id !== op.id) } };
    case 'grade':
      if (!student(op.id)) return no(STALE);
      return { ok: true, store: changeGrade(store, op.id, op.schoolYear, op.grade) };
    case 'promote':
      return { ok: true, store: promote(store, op.schoolYear).store };
    case 'record-add':
    case 'record-edit': {
      const { input } = op, known = knownOf(input.textbook), who = student(input.studentId);
      if (!known) return no('이 교재는 오답추적에서 쓸 수 없습니다.');
      if (!who) return no('학생을 찾을 수 없습니다. 학생 목록을 확인해 주세요.');
      if (who.grades[input.schoolYear] !== input.grade) return no('이 학생의 학년이 바뀌었습니다. 학년을 다시 골라 주세요.');
      const old = store.sessions.find((s) => s.id === op.id);
      if (op.op === 'record-edit' && (!old || old.studentId !== input.studentId)) return no(STALE);
      const result = saveRecord(store, input, known, { id: op.id, now, replaceId: op.op === 'record-edit' ? op.id : undefined });
      if (!result.ok) return no(result.errors[0].message);
      const key = contentKey(result.session);
      // 답을 못 받아 다시 누른 고치기는 이미 고쳐져 있다
      if (op.op === 'record-edit' && changed(old!, op.rev)) return contentKey(old!) === key ? { ok: true, store, session: old } : no(STALE);
      if (store.sessions.some((s) => s.id !== op.id && s.studentId === input.studentId && contentKey(s) === key)) return no(SAME_RECORD);
      if (op.op === 'record-add' && old) return contentKey(old) === key ? { ok: true, store, session: old } : no('이 기록은 먼저 저장됐습니다. 아래 지난 기록에서 고치기를 눌러 주세요.');
      if (op.op === 'record-add' && op.createdAt) result.session.createdAt = op.createdAt;
      return { ok: true, store: result.store, session: result.session };
    }
    case 'record-remove': {
      const old = store.sessions.find((s) => s.id === op.id);
      if (!old) return { ok: true, store }; // 이미 지워짐
      if (changed(old, op.rev)) return no(STALE);
      return { ok: true, store: { ...store, sessions: store.sessions.filter((s) => s.id !== op.id) } };
    }
  }
}

/** 학생마다 학년도·학년별로 기록이 몇 번인지 */
export type Count = { studentId: string; schoolYear: number; grade: Grade; records: number };
/** 유사문제 문제지를 만들고 지우는 일(server/sheets.ts). 문항은 트윈 id 만 보내고 나머지는 서버가 목록에서 채운다 */
export type SheetOp =
  | { op: 'sheet-add'; id: string; studentId: string; schoolYear: number; grade: Grade; subject: string; date: string; twins: string[] }
  | { op: 'sheet-remove'; id: string; studentId: string };

/** 화면이 한 번에 받는 것: 학생 모두 + 기록 수 + 고른 학생 한 명의 기록과 문제지(표가 아직 없으면 null → 문제지 화면을 감춘다) */
export type StoreView = { students: Student[]; counts: Count[]; sessions: Session[]; sheets: Sheet[] | null };
