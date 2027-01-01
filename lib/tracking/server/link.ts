/**
 * 오답노트를 만들 때 남는 기록(wrong_answer_records, source = fix)을 오답추적 기록으로 잇는다. 선생님이 할 일은 없다.
 * 오답추적을 열 때마다 아직 잇지 않은 것만 잇는다(app/api/tracking/link). 오답노트 만들기 쪽은 이 일을 모르므로 느려지거나 실패하지 않는다.
 *
 * - 한 묶음(버튼 한 번)·학생·교재 = 기록 한 줄. id 가 묶음에서 정해져 몇 번을 열어도, 두 창에서 함께 열어도 한 줄이다.
 * - 이은 묶음은 셀 것이 없어도 빈 기록을 남긴다. 지운 기록도 빈 기록으로 남아(db.ts) 다시 살아나지 않고, 고친 기록은 덮어쓰지 않는다.
 * - 시작 날(FIRST_DATE)부터 만든 오답노트만 읽는다. 처음 보는 이름은 오답노트에 적은 학년의 새 학생이 되고,
 *   시작 전에만 있던 학생과 이름이 같으면 둘로 만들지 않고 그 학생에게 그 학년을 붙인다.
 * - wrong_answer_records 는 읽기만 한다. source = test 는 출제한 번호라 읽지 않는다.
 */
import { isHanded, handedTo } from '../handoff.ts';
import { autoRange, displayName, fromNote, fullName, isPast, nameKey, schoolYearOf, type Session, type Student } from '../records.ts';
import { FIRST_DATE, GRADES, type Grade } from '../settings.ts';
import { ApiError } from './api.ts';
import { call, DbError, noteHash, readAll, readEvery, readStudents, removedKey, sha, type Ctx } from './db.ts';

type NoteRow = { batch_id: string; student_name: string; student_key: string; grade: string | null; textbook: string; problem_number: number | null; recorded_on: string; created_at: string };
type Batch = { ids: { auto: string; chosen: string }; batchId: string; studentKey: string; name: string; grade?: Grade; textbook: string; numbers: number[]; date: string; at: string };
type KnownOf = (textbook: string) => Promise<ReadonlySet<number> | undefined>;

/** 까닭: 학년이 적혀 있지 않음 / 같은 이름이 둘 / 뺀 학생 */
export type Unlinked = { key: string; name: string; why: 'grade' | 'same' | 'removed'; notes: number; numbers: number; from: string; to: string; needGrade: boolean; studentId?: string; /** 화면 목록에는 없는, 시작 전에만 있던 같은 이름의 학생 */ past?: { id: string; name: string }[] };
export type LinkResult = { /** 새로 이은 기록 수 */ linked: number; /** 학생을 정하지 못한 것 */ left: Unlinked[]; /** 오답추적에 없는 교재의 오답노트 수 */ otherBooks: number };
/** student = 학생 id, 'new' 새 학생, 'skip' 잇지 않기 */
export type LinkChoice = { key: string; student: string; grade?: Grade };

/** '잇지 않기'로 한 묶음이 매달리는 보이지 않는 학생 */
const NOBODY = '잇지 않은 오답노트';

/** 글에서 정해지는 UUID 8판. variant 9 = 선생님이 학생을 골라 준 것 */
export function stableId(text: string, variant: '8' | '9' = '8'): string {
  const h = sha(text);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(12, 15)}-${variant}${h.slice(15, 18)}-${h.slice(18, 30)}`;
}
export function noteIds(batchId: string, studentKey: string, textbook: string) {
  const text = `note|${batchId}|${studentKey}|${textbook}`;
  return { auto: stableId(text), chosen: stableId(text, '9') };
}
/** 이름 끝의 (1)(2) 는 같은 학생의 몇 번째 오답노트라는 뜻이다. (평내) 같은 글자 괄호는 다른 학생일 수 있어 그대로 둔다 */
const dropCount = (name: string) => name.replace(/(\s*\(\d+\))+$/, '').trim() || name;
const gradeOf = (text: string | null) => GRADES[['1학년', '2학년', '3학년'].indexOf(text ?? '')];

function batchesOf(rows: NoteRow[]): Batch[] {
  const groups = Map.groupBy(rows, (r) => `${r.batch_id}|${r.student_key}|${r.textbook}`);
  return [...groups.values()].map((list) => {
    const [r] = list;
    return {
      ids: noteIds(r.batch_id, r.student_key, r.textbook), batchId: r.batch_id, studentKey: r.student_key, name: r.student_name, grade: gradeOf(r.grade), textbook: r.textbook,
      numbers: [...new Set(list.flatMap((x) => (x.problem_number === null ? [] : [x.problem_number])))], date: r.recorded_on, at: r.created_at,
    };
  }).sort((a, b) => a.date.localeCompare(b.date) || Date.parse(a.at) - Date.parse(b.at) || a.batchId.localeCompare(b.batchId));
}

const readNotes = (ctx: Ctx, more: Record<string, string> = {}) => readAll<NoteRow>(ctx, 'wrong_answer_records', {
  select: 'batch_id,student_name,student_key,grade,textbook,problem_number,recorded_on,created_at', source: 'eq.fix', recorded_on: `gte.${FIRST_DATE}`, order: 'recorded_on,created_at,id', ...more,
});

const quiet = (error: unknown) => { if (!(error instanceof DbError) || error.code !== '23505') throw error; }; // 다른 창이 먼저 넣음

/** 새 학생. 두 창에서 함께 만들어도 한 명이다. 이미 다른 데 쓰인 id 면(뺀 학생을 다시 넣음) 새 id 로 */
async function addStudent(ctx: Ctx, name: string, year: number, grade: Grade, id: string): Promise<Student | undefined> {
  const key = nameKey(name);
  await call(ctx, 'rpc/tracking_add_student', { method: 'POST', body: { p_id: id, p_name: name, p_tag: '', p_name_key: key, p_tag_key: '', p_school_year: year, p_grade: grade } }).catch(quiet);
  return (await readStudents(ctx)).students.find((s) => s.key === key && !s.tag);
}

export async function linkNotes(ctx: Ctx, knownOf: KnownOf, choice?: LinkChoice): Promise<LinkResult> {
  const [rows, marks, people] = await Promise.all([
    readNotes(ctx),
    readAll<{ id: string; student_id: string }>(ctx, 'tracking_records', { select: 'id,student_id', order: 'id' }),
    readStudents(ctx),
  ]);
  const owner = new Map(marks.filter((m) => fromNote(m.id)).map((m) => [m.id, m.student_id])), all = batchesOf(rows);
  let { students } = people;

  // 교재마다 번호. 색인을 못 읽은 교재는 이번에는 건너뛰고 다음에 열 때 다시 한다
  const known = new Map<string, ReadonlySet<number> | null | undefined>();
  await Promise.all([...new Set(all.map((b) => b.textbook))].map(async (t) => { known.set(t, await knownOf(t).catch(() => null)); }));
  const ownerOf = (b: Batch) => owner.get(b.ids.auto) ?? owner.get(b.ids.chosen);
  const waiting = all.filter((b) => known.get(b.textbook) && !ownerOf(b));
  const otherBooks = new Set(all.filter((b) => known.get(b.textbook) === undefined).map((b) => b.batchId + b.studentKey + b.textbook)).size;

  /** 이 이름으로 전에 이은 학생: 선생님이 골라 준 것과 저절로 이은 것 */
  const chosenFor = new Map<string, string>(), linkedTo = new Map<string, string>();
  for (const b of all) {
    const picked = owner.get(b.ids.chosen), auto = owner.get(b.ids.auto);
    if (picked) chosenFor.set(b.studentKey, picked);
    if (auto) linkedTo.set(b.studentKey, auto);
  }
  const active = (id: string | undefined) => students.find((s) => s.id === id);

  type Found = { student: Student } | { make: string } | { why: Unlinked['why'] };
  function find(b: Batch): Found {
    if (isHanded(b.batchId)) { const s = students.find((x) => handedTo(b.batchId, x.id)); if (s) return { student: s }; }
    const picked = active(chosenFor.get(b.studentKey));
    if (picked) return { student: picked };
    const name = dropCount(displayName(b.name)), key = nameKey(name);
    const everyone = students.filter((s) => s.key === key || nameKey(fullName(s)) === key), now = everyone.filter((s) => !isPast(s)), same = now.length ? now : everyone;
    if (same.length > 1) return { why: 'same' };
    // 이름을 고친 학생은 전에 이은 기록으로 찾는다
    const student = same[0] ?? active(linkedTo.get(b.studentKey));
    if (student) return { student };
    return people.removed.some((s) => s.key === key && !isPast(s)) ? { why: 'removed' } : { make: name };
  }

  /** 고르는 창에 보탤, 화면 목록에 없는 같은 이름의 학생 */
  const pastOf = (name: string) => {
    const key = nameKey(dropCount(displayName(name))), past = students.filter((s) => isPast(s) && (s.key === key || nameKey(fullName(s)) === key));
    return past.length ? { past: past.map((s) => ({ id: s.id, name: fullName(s) })) } : {};
  };

  let linked = 0;
  const left = new Map<string, Unlinked>(), sessions = new Map<string, Session[]>();
  for (const [studentKey, mine] of Map.groupBy(waiting, (b) => b.studentKey)) {
    const told = choice?.key === studentKey ? choice : undefined;
    const rowsToAdd: Record<string, unknown>[] = [], nobody = stableId(`student|${NOBODY}`), skip = told?.student === 'skip';
    if (skip) await call(ctx, 'tracking_students?on_conflict=id', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: { id: nobody, name: NOBODY, tag: '', name_key: nameKey(NOBODY), tag_key: removedKey(nobody) } });
    for (const b of mine) {
      const year = schoolYearOf(b.date);
      if (skip) { rowsToAdd.push(row(b, b.ids.auto, nobody, year, b.grade ?? GRADES[0], [], [])); continue; }
      let found: Found = find(b), picked = false;
      if (told && !('student' in found && isHanded(b.batchId))) {
        if (told.student === 'new') { if (!('student' in found)) found = { make: dropCount(displayName(b.name)) }; }
        else { const s = active(told.student); if (!s) throw new ApiError(409, '고른 학생을 찾을 수 없습니다. 화면을 새로 고쳐 주세요.'); found = { student: s }; picked = true; }
      }
      // 학년: 그 학년도에 정해진 것 → (이듬해 학생으로 미리 넣어 둔 예비 학년) → 오답노트에 적힌 것 → 골라 준 것
      const s = 'student' in found ? found.student : undefined, wanted = b.grade ?? told?.grade;
      const early = s && !s.grades[year] && s.grades[year + 1] && s.grades[year + 1] === wanted;
      const at = early ? year + 1 : year, grade = s?.grades[at] ?? wanted;
      const why = 'why' in found ? found.why : grade ? undefined : 'grade';
      if (why) {
        const now = left.get(studentKey) ?? { key: studentKey, name: dropCount(displayName(b.name)), why, notes: 0, numbers: 0, from: b.date, to: b.date, needGrade: false, ...(s ? { studentId: s.id } : {}), ...pastOf(b.name) };
        left.set(studentKey, { ...now, notes: now.notes + 1, numbers: now.numbers + b.numbers.length, to: b.date, needGrade: now.needGrade || !wanted });
        continue;
      }
      let student = s;
      if (!student && 'make' in found) {
        const id = stableId(`student|${nameKey(found.make)}`);
        student = await addStudent(ctx, found.make, at, grade!, told || [...students, ...people.removed].some((x) => x.id === id) ? crypto.randomUUID() : id);
        if (!student) continue; // 다른 창에서 바꾸는 중. 다음에 열 때 다시
        students = [...students.filter((x) => x.id !== student!.id), student];
      }
      if (!student!.grades[at]) {
        await call(ctx, 'tracking_grades?on_conflict=student_id,school_year', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: { student_id: student!.id, school_year: at, grade } });
        student!.grades[at] = grade!;
      }
      const had = sessions.get(student!.id) ?? await readEvery(ctx, student!.id), seen = new Set<number>(), missed = new Set<number>();
      sessions.set(student!.id, had);
      for (const x of had) if (x.textbook === b.textbook) {
        const skipped = new Set(x.skipped);
        for (const n of x.solved) if (!skipped.has(n)) seen.add(n);
        // 같은 번호는 먼저 틀린 날에 한 번만. 직접 넣은 기록은 이 오답노트보다 뒤의 것이면 다시 틀린 것이다
        if (fromNote(x.id) || x.date <= b.date) for (const n of x.wrong) missed.add(n);
      }
      const book = known.get(b.textbook)!, wrong = isHanded(b.batchId) ? [] : b.numbers.filter((n) => book.has(n) && !missed.has(n)).sort((x, y) => x - y), bad = new Set(wrong);
      const solved = autoRange(wrong, book).filter((n) => bad.has(n) || !seen.has(n)), id = picked ? b.ids.chosen : b.ids.auto;
      rowsToAdd.push(row(b, id, student!.id, at, grade!, solved, wrong));
      had.push({ id, studentId: student!.id, date: b.date, schoolYear: at, grade: grade!, textbook: b.textbook, solved, wrong, skipped: [], method: 'typed', createdAt: b.at });
    }
    if (!rowsToAdd.length) continue;
    const added = await call<{ id: string }[]>(ctx, 'tracking_records?on_conflict=id&select=id', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=representation', body: rowsToAdd });
    linked += added.filter((x) => rowsToAdd.some((r) => r.id === x.id && (r.solved as number[]).length)).length;
  }
  return { linked, left: [...left.values()], otherBooks };
}

const row = (b: Batch, id: string, studentId: string, year: number, grade: Grade, solved: number[], wrong: number[]) => ({
  id, student_id: studentId, solved_on: b.date, school_year: year, grade, textbook: b.textbook, solved, wrong, retry: [], skipped: [], ticked: null,
  method: 'typed', content_hash: noteHash(id), created_at: b.at,
});

/**
 * 문항마다 마지막으로 오답노트로 뽑은 날. 이 학생에게 이어진 오답노트로 본다(빈 기록까지).
 * 이름이 같은 학생이 있어도 이을 때 정해진 학생 것만 나온다.
 */
export async function readIssued(ctx: Ctx, studentId: string, textbook: string): Promise<{ dates: Record<string, string> }> {
  const mine = new Set((await readAll<{ id: string }>(ctx, 'tracking_records', { select: 'id', student_id: `eq.${studentId}`, textbook: `eq.${textbook}`, order: 'id' })).map((r) => r.id).filter(fromNote));
  if (!mine.size) return { dates: {} };
  const rows = await readAll<Pick<NoteRow, 'batch_id' | 'student_key' | 'recorded_on'> & { problem_key: string }>(ctx, 'wrong_answer_records', {
    select: 'batch_id,student_key,problem_key,recorded_on', source: 'eq.fix', textbook: `eq.${textbook}`, recorded_on: `gte.${FIRST_DATE}`, order: 'recorded_on,id',
  });
  const ofMine = rows.filter((r) => { const { auto, chosen } = noteIds(r.batch_id, r.student_key, textbook); return mine.has(auto) || mine.has(chosen); });
  return { dates: Object.fromEntries(ofMine.map((r) => [r.problem_key, r.recorded_on])) }; // 날짜 차례라 마지막 것이 남는다
}
