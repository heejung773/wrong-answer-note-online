/**
 * 기록 모양과 규칙. 한 번 저장 = Session 하나(푼 범위 + 틀림 + 안 푼 것). 맞음은 저장하지 않고 계산한다.
 * 틀림과 세모(애매해서 다시 풀어야 함)를 나누지 않는다(선생님 2027-01-01). 표에 남은 옛 세모는 읽을 때 틀림에 합치고(server/db.ts toSession),
 * 세모를 나눠 보내는 것(나중의 채점 PDF 읽기)은 저장할 때 틀림으로 모은다(server/parse-op.ts).
 * 학년도·학년은 학생뿐 아니라 기록마다 그때 값을 남긴다 → 학년이 올라가도 지난 학년 기록이 그대로 따로 보인다.
 */
import { isPaged, readNumbers, sayNumbers } from './numbers.ts';
import { examBase, keyOf, type Exam } from './exams.ts';
import type { SheetKeys } from './sheets.ts';
import { GRADES, FIRST_SCHOOL_YEAR, RANGE_GAP, SCHOOL_YEAR_START_MONTH, type Grade } from './settings.ts';

export type Student = {
  id: string;
  name: string;
  /** 같은 이름이 있을 때만 적는 구분할 말(예: 도농). 화면에는 이름(도농)으로 보인다 */
  tag?: string;
  /** 이름만으로 만든 키. wrong_answer_records.student_key 와 같은 규칙(구분할 말은 넣지 않음) */
  key: string;
  /** 학년도별 학년: { 2027: '고1', 2028: '고2' } */
  grades: Record<string, Grade>;
  /** 고칠 때마다 1씩 커지는 수. 두 창에서 동시에 고치는 것을 막는 데만 쓴다 */
  rev?: number;
};

export type Session = {
  id: string;
  /** Student.rev 와 같음 */
  rev?: number;
  studentId: string;
  date: string; // YYYY-MM-DD
  schoolYear: number;
  grade: Grade;
  textbook: string;
  solved: number[]; // 푼 범위(안 푼 것 빼기 전)
  wrong: number[]; // 틀림(옛 세모까지)
  skipped: number[];
  /** wrong 가운데 ✓(다시 볼 문제)로 채점한 것. 틀림과 똑같이 세고, 나중에 나눌 수 있게 남긴다. 없으면 칸도 없음 */
  ticked?: number[];
  /** 어떻게 넣었는지: typed = 선생님이 번호를 넣음, pdf = 채점한 PDF 에서 읽음 */
  method: InputMethod;
  createdAt: string;
  updatedAt?: string;
};

export type Store = { version: 1; rev: number; students: Student[]; sessions: Session[] };
export type Result = 'right' | 'wrong';
export type InputMethod = 'typed' | 'pdf';
/** same = 똑같은 문제가 다른 자료에도 있을 때 둘을 잇는 키(exams.ts linkSame 이 넣는다). book = 문제지로 푼 것이면 그 문제지('sheet/…'), key·number 는 원래 문항 */
export type Event = { date: string; key: string; number: number; result: Result; sessionId: string; same?: string; book?: string };
export type Period = { schoolYear: number; grade: Grade };

export const emptyStore = (): Store => ({ version: 1, rev: 0, students: [], sessions: [] });

export const displayName = (raw: string) => (raw ?? '').normalize('NFC').trim().split(/\s+/).filter(Boolean).join(' ');
export const nameKey = (raw: string) => (raw ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

/** 진짜 있는 날짜인지(2027-02-30 같은 것 막기) */
export function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

export const schoolYearOf = (date: string) => {
  const [y, m] = date.split('-').map(Number);
  return m >= SCHOOL_YEAR_START_MONTH ? y : y - 1;
};

export const samePeriod = (a: Period, b: Period) => a.schoolYear === b.schoolYear && a.grade === b.grade;

/** 오답노트를 만들 때 저절로 이어진 기록인지. 그 기록의 id 만 UUID 8판이다(server/link.ts noteId). 화면에서 넣은 것은 4판 */
export const fromNote = (id: string) => id[14] === '8';

/** 틀림과 옛 세모를 하나로: 번호 차례, 겹침 없이 */
export const allWrong = (wrong: readonly number[], retry: readonly number[]) => [...new Set([...wrong, ...retry])].sort((a, b) => a - b);

// ── 범위 잡기 ────────────────────────────────────────────────

/** 교재는 범위를 묻지 않는다: 틀린 번호가 가까이 이어진 덩어리마다 첫 번호~끝 번호가 푼 범위다. known = 그 교재에 있는 번호.
 * parts = 교과서변형의 단원마다 번호: 시험지를 단원으로 뽑으므로 한 단원 안에서만, 인쇄된 차례로 이어 채운다 */
export function autoRange(marked: Iterable<number>, known: ReadonlySet<number>, parts?: Exam['parts']): number[] {
  if (parts) {
    const on = new Set(marked);
    return parts.flatMap(([, list]) => list.slice(Math.max(0, list.findIndex((n) => on.has(n))), list.findLastIndex((n) => on.has(n)) + 1)).sort((a, b) => a - b);
  }
  const at = [...new Set(marked)].filter((n) => known.has(n)).sort((a, b) => a - b), out: number[] = [];
  for (const [i, n] of at.entries()) {
    if (i && n - at[i - 1] <= RANGE_GAP) for (let k = at[i - 1] + 1; k < n; k++) if (known.has(k)) out.push(k);
    out.push(n);
  }
  return out;
}

/** 그 교재에서 이 날짜까지 마지막 결과가 틀림인 번호. 범위 안에 있다고 저절로 '다시 맞힘'이 되지 않게 한다 */
export function missedIn(sessions: Session[], textbook: string, date: string, exceptId?: string): Set<number> {
  const last = new Map(eventsOf(sessions.filter((s) => s.textbook === textbook && s.id !== exceptId && s.date <= date)).map((e) => [e.number, e.result]));
  return new Set([...last].filter(([, result]) => result !== 'right').map(([n]) => n));
}

// ── 저장 전 확인 ─────────────────────────────────────────────

/** 번호 글자. skipped 는 화면에 입력 칸이 없고 번호 칸을 눌러서만 바뀐다(선생님 2026-12-31) */
export type EntryText = { wrong: string; skipped: string };
export type EntryNumbers = Record<keyof EntryText | 'solved', number[]>;
export type EntryIssue = { box: keyof EntryNumbers | 'date' | 'student'; message: string };
export type EntryCheck = EntryNumbers & {
  errors: EntryIssue[]; // 고치기 전에는 저장할 수 없음
  notices: string[]; // 알려만 줌
};

const BOX_NAME: Record<keyof EntryNumbers, string> = { solved: '푼 범위', wrong: '틀린 번호', skipped: '안 푼 번호' };
const BOXES = Object.keys(BOX_NAME) as (keyof EntryNumbers)[], TYPED = ['wrong', 'skipped'] as const;

/** 번호 목록 확인. 손으로 넣든 PDF 에서 읽어 넣든 저장 전에 모두 이것을 거친다. known = 그 교재(시험)에 있는 번호, textbook = 번호를 읽는 꼴(교과서변형은 20쪽 8번) */
export function checkNumbers(entry: EntryNumbers, known: ReadonlySet<number>, where?: string, textbook = ''): EntryCheck {
  const errors: EntryIssue[] = [];
  const notices: string[] = [];
  const last = Math.max(0, ...known);
  const out = {} as EntryNumbers;
  for (const box of BOXES) {
    const numbers = [...new Set(entry[box])].sort((a, b) => a - b);
    const missing = numbers.filter((n) => !known.has(n));
    if (missing.length) errors.push({ box, message: `${BOX_NAME[box]}: ${sayNumbers(textbook, missing)}은 ${isPaged(textbook) ? '이 교과서에 없습니다.' : `${where ?? '이 교재'}에 없습니다(1-${last}번).`}` });
    out[box] = numbers.filter((n) => known.has(n));
  }
  const { solved, wrong, skipped } = out;
  if (!solved.length && !errors.some((e) => e.box === 'solved')) errors.push({ box: 'solved', message: '틀린 번호를 넣어 주세요.' });
  const inRange = new Set(solved);
  for (const box of TYPED) {
    const outside = solved.length ? out[box].filter((n) => !inRange.has(n)) : [];
    if (outside.length) errors.push({ box, message: `${BOX_NAME[box]} ${sayNumbers(textbook, outside)}이 푼 범위 밖에 있습니다.` });
  }
  const skippedSet = new Set(skipped), clash = wrong.filter((n) => skippedSet.has(n));
  if (clash.length) errors.push({ box: 'skipped', message: `${sayNumbers(textbook, clash)}이 안 푼 번호에도 있고 틀린 번호에도 있습니다.` });
  if (!errors.length) {
    const left = solved.length - skipped.length;
    if (left === 0) errors.push({ box: 'skipped', message: '푼 문항이 하나도 남지 않았습니다.' });
    else if (!wrong.length) notices.push(`틀린 번호가 없어 ${left}문항을 모두 맞음으로 저장합니다.`);
  }
  return { ...out, errors, notices };
}

export type EntryHelp = {
  /** 시험: 번호 모두가 푼 범위. 교재는 틀린 번호로 잡는다 */
  whole?: boolean;
  /** 번호가 없을 때 적는 말: '이 시험', '이 문제지' */
  where?: string;
  /** 잡힌 범위 말고도 푼 것으로 둘 번호(고치는 기록에 있던 것, 번호 칸을 눌러 본 것) */
  keep?: readonly number[];
  /** 맞음이라고 눌러 준 번호 */
  right?: readonly number[];
  /** 전에 틀린 번호(missedIn)처럼 저절로 맞음이 되면 안 되는 것. 이번에 틀림·맞음으로 넣지 않았으면 안 푼 것으로 둔다 */
  missed?: ReadonlySet<number>;
  textbook?: string;
  parts?: Exam['parts'];
};
/**
 * 선생님이 쳐 넣은 글자 확인: 범위를 잡고, 읽을 수 없는 글자까지 함께 알려 준다. held = 전에 틀려서 안 푼 것으로 둔 번호.
 * 안 푼 번호(skipped)는 칸이 보이지 않으므로 그것 때문에 저장이 막히면 풀 길이 없다: 틀린 번호에도 적었으면 틀림이 이기고,
 * 푼 범위 밖이거나 이 교재에 없는 번호는 없는 것으로 본다. 글자에는 그대로 남아 틀린 번호를 지우면 다시 안 푼 것이 된다.
 */
export function checkEntry(text: EntryText, known: ReadonlySet<number>, { whole, where, keep = [], right = [], missed, textbook = '', parts }: EntryHelp = {}): EntryCheck & { held: number[] } {
  const parsed = Object.fromEntries(TYPED.map((box) => [box, readNumbers(textbook, text[box], known)])) as Record<keyof EntryText, ReturnType<typeof readNumbers>>;
  const unreadable: EntryIssue[] = TYPED.filter((box) => parsed[box].bad.length).map((box) => ({
    box, message: `${BOX_NAME[box]}: '${parsed[box].bad.join("', '")}' 은(는) 읽을 수 없습니다. ${isPaged(textbook) ? '54-8, 54-10~12' : '3, 7, 12-15'} 처럼 적어 주세요.`,
  }));
  const { numbers: wrong } = parsed.wrong, typed = new Set(wrong);
  const solved = whole ? [...known] : [...new Set([...autoRange(wrong, known, parts), ...[...keep, ...right].filter((n) => known.has(n))])];
  const inRange = new Set(solved), skipped = parsed.skipped.numbers.filter((n) => inRange.has(n) && !typed.has(n));
  const told = new Set([...wrong, ...skipped, ...right]), held = solved.filter((n) => missed?.has(n) && !told.has(n)).sort((a, b) => a - b);
  const check = checkNumbers({ solved, wrong, skipped: [...skipped, ...held] }, known, where ?? (whole ? '이 시험' : undefined), textbook);
  // 번호를 아직 넣지 않은 것은 잘못이 아니다(solved 가 빈 채로 돌아간다)
  const errors = [...unreadable, ...check.errors.filter((e) => solved.length || e.box !== 'solved' && !e.message.endsWith('밖에 있습니다.'))];
  const repeated = TYPED.filter((box) => parsed[box].repeated.length)
    .map((box) => `${BOX_NAME[box]}에 ${sayNumbers(textbook, parsed[box].repeated)}이 두 번 적혀 있어 한 번만 셉니다.`);
  return { ...check, errors, held, notices: [...repeated, ...(errors.length ? [] : check.notices)] };
}

/** 새 기록으로 저장할 만큼 넣었는지: 틀린 번호나 안 푼 번호가 있거나 '모두 맞음'을 골랐다. 시험은 번호가 없어도 범위가 있어 이것으로 막는다 */
export const isFilled = ({ wrong, skipped, held }: Pick<ReturnType<typeof checkEntry>, 'wrong' | 'skipped' | 'held'>, allRight: boolean) => allRight || wrong.length > 0 || skipped.length > held.length;

// ── 저장(화면과 상관없음) ─────────────────────────────────────

/** 한 번의 기록. 화면에서 손으로 넣을 때도, 나중에 채점한 PDF 를 읽어 넣을 때도 같은 꼴이다. */
export type RecordInput = {
  studentId: string;
  schoolYear: number;
  grade: Grade;
  date: string;
  textbook: string;
  solved: number[]; // 푼 번호
  wrong: number[]; // 틀림
  skipped?: number[];
  /** wrong 가운데 ✓ 였던 것 */
  ticked?: number[];
  method: InputMethod;
};

/** 기록 하나를 더하거나(replaceId 가 있으면) 그 기록을 고친 새 Store 를 돌려준다. 문제가 있으면 저장하지 않고 까닭을 준다. */
export function saveRecord(
  store: Store, input: RecordInput, known: ReadonlySet<number>,
  { replaceId, id = crypto.randomUUID(), now = new Date().toISOString() }: { replaceId?: string; id?: string; now?: string } = {},
): { ok: true; store: Store; session: Session } | { ok: false; errors: EntryIssue[] } {
  const check = checkNumbers({ solved: input.solved, wrong: input.wrong, skipped: input.skipped ?? [] }, known, undefined, input.textbook);
  const errors = [...check.errors];
  if (!store.students.some((s) => s.id === input.studentId)) errors.push({ box: 'student', message: '학생을 골라 주세요.' });
  if (!GRADES.includes(input.grade) || !Number.isInteger(input.schoolYear)) errors.push({ box: 'student', message: '학년을 골라 주세요.' });
  if (!isDate(input.date)) errors.push({ box: 'date', message: '푼 날짜를 넣어 주세요.' });
  const old = replaceId ? store.sessions.find((s) => s.id === replaceId) : undefined;
  if (replaceId && !old) errors.push({ box: 'date', message: '고치려던 기록이 없어졌습니다.' });
  if (errors.length) return { ok: false, errors };
  const ticked = (input.ticked ?? []).filter((n) => check.wrong.includes(n)).sort((a, b) => a - b);
  const session: Session = {
    id: old?.id ?? id, studentId: input.studentId, date: input.date, schoolYear: input.schoolYear, grade: input.grade, textbook: input.textbook,
    solved: check.solved, wrong: check.wrong, skipped: check.skipped, ...(ticked.length ? { ticked } : {}), method: input.method,
    createdAt: old?.createdAt ?? now, ...(old ? { updatedAt: now } : {}),
  };
  const sessions = old ? store.sessions.map((s) => (s.id === old.id ? session : s)) : [...store.sessions, session];
  return { ok: true, store: { ...store, sessions }, session };
}

// ── 기록 → 문항별 결과 ───────────────────────────────────────

/**
 * 기록 → 문항별 결과(날짜 → 저장한 순서). 저장 한 번이 곧 한 번 푼 것이라, 같은 날 다시 푼 것도 새 결과로 쌓이고 처음 결과는 남는다.
 * (잘못 적은 것은 '고치기'로 그 기록 자체를 바꾼다.)
 * 오답노트에서 이어진 기록은 직접 넣은 기록에 자리를 내준다: 같은 번호의 틀림이 그날이나 그 전에 직접 넣은 기록에 있으면 세지 않고,
 * 범위로 어림한 '맞음'은 직접 넣은 결과가 같은 날 있거나 어느 날이든 틀린 번호로 드러나면 세지 않는다.
 * sheets = 문제지 번호를 원래 문항으로 바꾸는 표(sheets.ts keysOf). 여기에 없는(지운) 문제지의 기록은 어느 과목에도 들지 않는다.
 */
export function eventsOf(sessions: Session[], sheets?: SheetKeys): Event[] {
  const ordered = [...sessions].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const out = ordered.flatMap((s) => {
    const wrong = new Set(s.wrong), skipped = new Set(s.skipped), sheet = sheets?.get(s.textbook);
    return s.solved.filter((n) => !skipped.has(n)).sort((a, b) => a - b).map((number): Event => {
      const key = sheet?.get(number) ?? keyOf(s.textbook, number);
      return {
        date: s.date, key, number: sheet && !key.startsWith('twin/') ? Number(key.slice(key.lastIndexOf('/') + 1)) : number, sessionId: s.id,
        result: wrong.has(number) ? 'wrong' : 'right', ...(sheet ? { book: s.textbook } : {}),
      };
    });
  });
  if (!sessions.some((s) => fromNote(s.id))) return out;
  /** 문항마다 직접 넣은 날들, 직접 넣은 틀림의 첫날, 어디서든 틀린 문항 */
  const typed = new Set<string>(), typedMiss = new Map<string, string>(), missed = new Set<string>();
  for (const e of out) {
    if (e.result !== 'right') missed.add(e.key);
    if (fromNote(e.sessionId)) continue;
    typed.add(`${e.date}|${e.key}`);
    if (e.result !== 'right' && !typedMiss.has(e.key)) typedMiss.set(e.key, e.date);
  }
  const edited = new Set(sessions.filter((s) => s.updatedAt).map((s) => s.id)); // 선생님이 고친 기록의 맞음은 어림이 아니다
  return out.filter((e) => {
    if (!fromNote(e.sessionId)) return true;
    if (e.result !== 'right') return !(typedMiss.has(e.key) && typedMiss.get(e.key)! <= e.date);
    return !typed.has(`${e.date}|${e.key}`) && (edited.has(e.sessionId) || !missed.has(e.key));
  });
}

/** 그 학생이 푼 교재들, 마지막에 저장한 것부터 */
export function textbooksOf(sessions: Session[]): string[] {
  const latest = [...sessions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return [...new Set(latest.map((s) => s.textbook))];
}

export const sessionsFor = (store: Store, studentId: string, period?: Period) =>
  store.sessions.filter((s) => s.studentId === studentId && (!period || samePeriod(s, period)));

/** 새로 저장하려는 것과 같은 날 겹치는 번호(저장하면 다시 푼 것으로 새로 쌓임). 오답노트에서 이어진 기록은 겹쳐도 한 번만 세므로 뺀다 */
export function sameDayOverlap(store: Store, next: Pick<Session, 'studentId' | 'date' | 'textbook' | 'solved' | 'skipped'>, editingId?: string): number[] {
  const skipped = new Set(next.skipped);
  const now = new Set(next.solved.filter((n) => !skipped.has(n)));
  const hit = new Set<number>();
  for (const s of store.sessions) {
    if (s.id === editingId || fromNote(s.id) || s.studentId !== next.studentId || s.date !== next.date || examBase(s.textbook) !== examBase(next.textbook)) continue;
    const old = new Set(s.skipped);
    for (const n of s.solved) if (now.has(n) && !old.has(n)) hit.add(n);
  }
  return [...hit].sort((a, b) => a - b);
}

// ── 학생과 학년 ──────────────────────────────────────────────

export const studentsIn = (store: Store, p: Period) =>
  store.students.filter((s) => s.grades[p.schoolYear] === p.grade).sort((a, b) => a.name.localeCompare(b.name, 'ko'));

/** 그 학생의 학년 기간들(등록된 것 + 기록이 있는 것), 옛것부터 */
export function periodsOf(store: Store, student: Student): Period[] {
  const found = new Map<string, Period>();
  for (const [y, grade] of Object.entries(student.grades)) found.set(`${y}|${grade}`, { schoolYear: Number(y), grade });
  for (const s of sessionsFor(store, student.id)) found.set(`${s.schoolYear}|${s.grade}`, { schoolYear: s.schoolYear, grade: s.grade });
  return [...found.values()].sort((a, b) => a.schoolYear - b.schoolYear || a.grade.localeCompare(b.grade));
}

export function schoolYears(store: Store, today: string): number[] {
  const now = Math.max(FIRST_SCHOOL_YEAR, schoolYearOf(today)), years = new Set([FIRST_SCHOOL_YEAR, now, now + 1]); // 다음 해 학생도 미리 넣을 수 있게
  for (const s of store.students) for (const y of Object.keys(s.grades)) years.add(Number(y));
  for (const s of store.sessions) years.add(s.schoolYear);
  return [...years].sort((a, b) => a - b);
}

/**
 * 화면을 열 때 볼 자리. 전에 보던 연도·학년에 아무도 없고 다른 데는 있으면 학생이 있는 자리로: 올해 학년도 먼저, 없으면 가장 최근 학년도.
 * 학생이 아예 없으면 전에 보던 자리 그대로.
 */
export function openAt(store: Store, want: Partial<Period>, today: string): Partial<Period> {
  const { schoolYear, grade } = want, has = (y: number, g: Grade) => studentsIn(store, { schoolYear: y, grade: g }).length > 0;
  if (schoolYear && grade && has(schoolYear, grade)) return want;
  const now = schoolYearOf(today), years = [...new Set(store.students.flatMap((s) => Object.keys(s.grades).map(Number)))].sort((a, b) => Number(b === now) - Number(a === now) || b - a);
  if (!years.length) return want;
  return { schoolYear: years[0], grade: grade && has(years[0], grade) ? grade : GRADES.find((g) => has(years[0], g))! };
}

/** 시작 학년도(settings.ts) 전에만 있던 학생. 화면에는 나오지 않고, 같은 이름을 넣으면 이 학생에게 새 학년이 붙는다 */
export const isPast = (s: Pick<Student, 'grades'>) => !Object.keys(s.grades).some((y) => Number(y) >= FIRST_SCHOOL_YEAR);

/** 화면에 보이는 이름: 김민정, 같은 이름이 있으면 김민정(도농) */
export const fullName = (s: Pick<Student, 'name' | 'tag'>) => (s.tag ? `${s.name}(${s.tag})` : s.name);

/** 이름이 비었거나 이미 있으면 까닭을 돌려준다. 같은 이름은 구분할 말(tag)로 가른다. */
export function nameProblem(store: Store, name: string, exceptId?: string, tag = ''): string | null {
  const key = nameKey(name);
  if (!key) return '이름을 적어 주세요.';
  if (key.length > 40) return '이름이 너무 깁니다.';
  if (nameKey(tag).length > 20) return '구분할 말이 너무 깁니다.';
  if (store.students.some((s) => s.key === key && nameKey(s.tag ?? '') === nameKey(tag) && s.id !== exceptId)) {
    return `'${fullName({ name: displayName(name), tag: displayName(tag) })}' 학생이 이미 있습니다. 다른 학생이면 구분할 말을 ${tag ? '다르게 ' : ''}적어 주세요. 예) 도농`;
  }
  return null;
}

/** 다음 학년도 학년을 채운다. 고3은 졸업이라 올리지 않고, 이미 정해진 학생은 건드리지 않는다. 지난 학년은 그대로. */
export function promote(store: Store, fromYear: number): { store: Store; moved: Student[]; graduated: Student[] } {
  const moved: Student[] = [], graduated: Student[] = [];
  const students = store.students.map((s) => {
    const now = s.grades[fromYear];
    if (!now || s.grades[fromYear + 1]) return s;
    const next = GRADES[GRADES.indexOf(now) + 1];
    if (!next) { graduated.push(s); return s; }
    const up = { ...s, grades: { ...s.grades, [fromYear + 1]: next } };
    moved.push(up);
    return up;
  });
  return { store: { ...store, students }, moved, graduated };
}

/** 학년을 잘못 넣은 것 고치기: 그 학년도의 학생 학년과 그 학년도 기록의 학년을 함께 바꾼다. */
export function changeGrade(store: Store, studentId: string, year: number, grade: Grade): Store {
  return {
    ...store,
    students: store.students.map((s) => (s.id === studentId ? { ...s, grades: { ...s.grades, [year]: grade } } : s)),
    sessions: store.sessions.map((s) => (s.studentId === studentId && s.schoolYear === year ? { ...s, grade } : s)),
  };
}
