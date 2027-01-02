'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import Image from 'next/image';
import { GoToMainLogin } from '@/app/admin/go-to-login';
import { BOOKS, subjectIn } from '@/lib/tracking/books';
import { kindsIn, kindsToWarm } from '@/lib/tracking/early';
import { examBase, isExam, keptExam, KIND_NAME, kindOf, linkSame, needsChoice, parseExam, recordName, shortName, type ExamKind } from '@/lib/tracking/exams';
import { putHandoff, splitForNotes } from '@/lib/tracking/handoff';
import type { Op, SheetOp, StoreView } from '@/lib/tracking/ops';
import type { LinkChoice, LinkResult } from '@/lib/tracking/server/link';
import { fullName, nameKey, openAt, periodsOf, samePeriod, schoolYearOf, schoolYears, sessionsFor, studentsIn, textbooksOf, type Event, type Period, type Store, type Student } from '@/lib/tracking/records';
import { GRADES, type Grade } from '@/lib/tracking/settings';
import { keysOf, sheetIdOf, type Sheet } from '@/lib/tracking/sheets';
import { isHeld, type Held } from '@/lib/tracking/picks';
import { parseTextbook, textbookFor } from '@/lib/tracking/textbooks';
import { ALL_ON } from '@/lib/tracking/use';
import { bookOf, call, examOf, Failed, firstStore, light, loadBooks, loadExams, opened, readStore, sheetExam, supabase, withBooks, writeStore, type Books, type Exams } from './client';
import { Unlinked } from './unlinked';
import { Pick, today } from './parts';
import { RecordPage, useEntry } from './record-page';
import { StudentsPage } from './students-page';
import { WeakPage } from './weak-page';

/** textbook = 번호를 넣을 곳. 시너지·고쟁이 교재 id, 교과서변형(tb/…), 시험(naesin/…, mock/…/선택과목), 아직 덜 고른 것(naesin, mock, mock/…) */
export type View = { year: number; grade: Grade; studentId?: string; textbook: string };
type Screen = { view: View; store: StoreView };
const NO_SHEETS: Sheet[] = [];
/** 처음 고를 교과서변형 */
const firstTextbook = (exams: Exams, subject: string | undefined, store: StoreView) => textbookFor(opened(exams).filter((s) => s.kind === 'tb').flatMap((s) => s.list.map((e) => e.textbook)), BOOKS.map((b) => b.subject), subject, store.sessions);
/** 이 기록들을 세는 데 필요한 자료: 넣은 교재·시험과, 문제지에 든 문항이 온 곳 */
const sourcesOf = (store: StoreView) => [...store.sessions.map((s) => s.textbook), ...(store.sheets ?? []).flatMap((s) => s.items.flatMap((i) => i.key ?? []))];
type Toast = { text: string; bad?: boolean; undo?: () => void };

/** 고른 연도·학년·학생이 실제로 있는 것이 되게 맞춘다. */
function settle(want: Partial<View>, store: StoreView): View {
  const all = light(store), years = schoolYears(all, today());
  const year = want.year && years.includes(want.year) ? want.year : Math.max(years[0], Math.min(schoolYearOf(today()), years.at(-1)!));
  const grade = want.grade && GRADES.includes(want.grade) ? want.grade : GRADES.find((g) => studentsIn(all, { schoolYear: year, grade: g }).length) ?? GRADES[0];
  const period = { schoolYear: year, grade }, current = store.students.find((s) => s.id === want.studentId);
  const keep = current && periodsOf(all, current).some((p) => samePeriod(p, period));
  return { year, grade, studentId: keep ? current.id : studentsIn(all, period)[0]?.id, textbook: want.textbook ?? BOOKS[0].textbook };
}
/** 화면을 열 때(연도·학년을 직접 고르기 전): 고른 자리에 아무도 없으면 학생이 있는 자리로 */
function settleOpen(want: Partial<View>, store: StoreView): View {
  const view = settle(want, store);
  if (view.studentId) return view;
  const { schoolYear: year, grade } = openAt(light(store), { schoolYear: view.year, grade: view.grade }, today());
  return settle({ ...want, year, grade }, store);
}
/** 이 학생의 고3 모의고사 선택과목(마지막에 넣은 것). 넣은 적이 없으면 모른다 */
export const choiceOf = (store: StoreView, studentId?: string) =>
  studentId ? textbooksOf(sessionsFor(store as unknown as Store, studentId)).map((t) => parseExam(t)?.choice).find(Boolean) : undefined;

/**
 * 학생을 바꾸면 그 학생이 마지막에 넣은 과목으로. 시험을 넣던 중이면 그 시험 그대로(한 반이 같은 시험을 본다), 선택과목만 그 학생 것으로.
 * moved = 학생이나 학년을 바꾼 것: 그 학년의 시험이 아니면 비운다. 화면을 새로 열 때는 일부러 고른 것일 수 있어 그대로 둔다
 */
function lastBook(view: View, store: StoreView, exams: Exams, books: Books, moved: boolean): View {
  const kind = kindOf(view.textbook);
  if (isExam(kind)) {
    const base = examBase(moved ? keptExam(view.textbook, view.grade) : view.textbook), choice = needsChoice(base) ? choiceOf(store, view.studentId) : undefined;
    return { ...view, textbook: opened(exams).some((s) => s.list.some((e) => e.textbook === base)) ? `${base}${choice ? `/${choice}` : ''}` : (kind === 'tb' && firstTextbook(exams, parseTextbook(base)?.subject, store)) || kind };
  }
  if (kind === 'sheet' && store.sheets?.some((s) => s.id === sheetIdOf(view.textbook) && s.studentId === view.studentId)) return view;
  const last = view.studentId && textbooksOf(sessionsFor(store as unknown as Store, view.studentId, { schoolYear: view.year, grade: view.grade })).find((t) => !isExam(kindOf(t)) && kindOf(t) !== 'sheet');
  const known = (t: string) => !!bookOf(books, t);
  return { ...view, textbook: last && known(last) ? last : known(view.textbook) ? view.textbook : BOOKS[0].textbook };
}

/** 다음에 열 때 같은 자리에서 시작하게. 이름은 적지 않는다(학생은 id 만). kinds = 이 화면에 필요했던 시험 자료(다음에 미리 부르려고) */
const remember = (view: View, store: StoreView) => localStorage.setItem('tracking-view', JSON.stringify({ ...view, kinds: kindsIn([view.textbook, ...sourcesOf(store)]) }));
function remembered(): Partial<View> & { kinds?: unknown } {
  let saved: Partial<View> & { mode?: string; kinds?: unknown } = {};
  try {
    saved = (JSON.parse(localStorage.getItem('tracking-view') ?? '{}') ?? {}) as typeof saved;
    localStorage.removeItem('tracking-practice-3');
    localStorage.removeItem('tracking-use'); // 01-02 까지 모든 학생에게 남던 '볼 자료' 끄기
  } catch { /* 처음 */ }
  // 12-28 에 없앤 연습을 켜 둔 채 나갔던 브라우저: 가짜 학생을 고른 것은 버리고 내 기록을 연다
  return saved.mode === 'practice' ? {} : saved;
}

/** 보고 있는 학생(key)이 바뀌면 처음 값으로 돌아가는 상태. 늦게 끝난 앞 학생의 일이 지금 학생 것을 건드리지 않는다 */
function useFor<T>(key: string, start: T) {
  const [now, set] = useState({ key, value: start });
  if (now.key !== key) set({ key, value: start });
  const change = useCallback((next: (old: T) => T) => set((old) => (old.key === key ? { key, value: next(old.value) } : old)), [key]);
  return [now.key === key ? now.value : start, change] as const;
}
const NONE: Held = {};

function useScreen(books: Books) {
  const [screen, setScreen] = useState<Screen | null>(null);
  const [busy, showBusy] = useState(false), working = useRef(false);
  const setBusy = useCallback((on: boolean) => { working.current = on; showBusy(on); }, []);
  /** 오답노트 기록을 이은 결과. at 은 이을 때마다 달라진다(뽑은 날을 다시 읽으려고) */
  const [links, setLinks] = useState<{ left: LinkResult['left']; otherBooks: number; at: number }>({ left: [], otherBooks: 0, at: 0 });
  const [toast, setToast] = useState<Toast | null>(null);
  const [dialog, setDialog] = useState<ReactNode>(null);
  const [exams, setExams] = useState<Exams>({});
  const { studentId: who = '', year, grade } = screen?.view ?? {};
  const [use, setUse] = useFor(who, ALL_ON);
  /** 골라 둔 유사문제. 적던 번호처럼 다른 화면이나 과목에 다녀와도 남고, 학생·학년을 바꾸면 비운다 */
  const [held, setHeld] = useFor(`${who} ${year} ${grade}`, NONE), choosing = isHeld(held);
  useEffect(() => {
    if (!choosing) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [choosing]);
  const turn = useRef(0);
  /** 연도·학년을 직접 골랐는지. 고른 뒤에는 비어 있어도 그 자리에 둔다(새 학생을 넣으려고) */
  const picked = useRef(false);
  const entry = useEntry();
  /** 학생마다 마지막에 보던 번호 교재. 시험·문제지에서 돌아올 때 그 과목으로 */
  const seen = useRef(new Map<string, string>());
  useEffect(() => { const { studentId, textbook } = screen?.view ?? {}; if (studentId && subjectIn(textbook)) seen.current.set(studentId, textbook!); }, [screen]);
  const sheets = screen?.store.sheets ?? NO_SHEETS;
  const full = useMemo(() => withBooks(books, exams, sheets), [books, exams, sheets]);
  /** 문제지 번호 → 원래 문항 */
  const sheetKeys = useMemo(() => keysOf(sheets), [sheets]);
  /** 똑같은 문제가 시너지와 시험에 함께 있으면 잇는다 */
  const joinSame = useCallback((events: Event[]) => opened(exams).reduce((list, set) => linkSame(list, set.same), events), [exams]);

  /** 그 기록을 세는 데 필요한 시험 자료를 받아 둔다. 못 받으면 까닭을 적어 두고 시너지는 그대로 쓴다. */
  const need = useCallback(async (textbooks: string[]): Promise<Exams> => {
    const kinds = kindsIn(textbooks);
    const got: Exams = Object.fromEntries(await Promise.all(kinds.map(async (k) => [k, await loadExams(k).catch((e: Error) => ({ error: e.message }))])));
    setExams((now) => (kinds.every((k) => now[k] === got[k]) ? now : { ...now, ...got }));
    return got;
  }, []);

  const show = (next: Screen) => { remember(next.view, next.store); setScreen(next); };
  /** 학생·학년을 바꾼다. 새 학생의 기록이 온 뒤에 한꺼번에 바꿔 이름과 기록이 어긋나지 않게 한다. */
  const open = useCallback(async (want: Partial<View>, moved = false) => {
    const mine = ++turn.current;
    setBusy(true);
    try {
      let store = await firstStore.take(want.studentId);
      const view = (picked.current ? settle : settleOpen)(want, store);
      if (view.studentId !== want.studentId) store = await readStore(view.studentId);
      const got = await need([view.textbook, ...sourcesOf(store)]);
      if (mine !== turn.current) return;
      const shown = lastBook(view, store, got, books, moved || view.studentId !== want.studentId);
      remember(shown, store);
      setScreen({ view: shown, store });
    } finally {
      if (mine === turn.current) setBusy(false);
    }
    // oxlint-disable-next-line react/react-compiler -- books 가 바뀌면 새로 만들어야 한다
  }, [books, need, setBusy]);

  const refresh = useRef<(() => void) | null>(null);
  /**
   * 오답노트를 만들 때 남은 기록을 잇는다. 새로 이은 것이 있으면 목록만 다시 읽는다(적던 번호와 고른 것은 그대로).
   * 되지 않아도 화면은 그대로 쓰고 다음에 열 때 다시 한다.
   */
  const link = useCallback(async (choice?: LinkChoice) => {
    const got = await call<LinkResult>('link', choice ?? {});
    setLinks((now) => ({ left: got.left, otherBooks: got.otherBooks, at: now.at + 1 }));
    if (!got.linked && !choice) return got;
    while (working.current) await new Promise((r) => setTimeout(r, 200)); // 저장이나 옮기기가 끝난 뒤에
    refresh.current?.();
    return got;
  }, []);

  const say = useCallback((text: string, more: Omit<Toast, 'text'> = {}) => setToast({ text, ...more }), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undo ? 9000 : toast.bad ? 7000 : 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  /** 누른 일이 안 되면 까닭을 보여 준다. */
  const guard = (run: () => unknown) => { void (async () => { try { await run(); } catch (error) { say(error instanceof Error ? error.message : '하지 못했습니다.', { bad: true }); } })(); };

  useEffect(() => {
    refresh.current = screen && (() => {
      const { view, store } = screen, mine = ++turn.current;
      void (async () => {
        let next = await readStore(view.studentId);
        const settled = (picked.current ? settle : settleOpen)(view, next); // 비어 있던 화면이면 새로 이어진 학생이 있는 자리로
        if (settled.studentId !== view.studentId) next = await readStore(settled.studentId);
        const got = await need(sourcesOf(next));
        const shown = settled.studentId === view.studentId || store.sessions.length ? settled : lastBook(settled, next, got, books, true);
        if (mine === turn.current) { remember(shown, next); setScreen({ view: shown, store: next }); }
      })().catch(() => undefined);
    });
  }, [screen, need, books]);

  if (!screen) return { ready: null, open, link, guard, busy, toast, setToast, dialog, setDialog };
  const { view, store } = screen;

  const student = store.students.find((s) => s.id === view.studentId);
  const period: Period = { schoolYear: view.year, grade: view.grade };
  /** 하나를 바꾸고 새로 받은 목록으로 화면을 다시 그린다. 실패하면 화면의 기록은 바뀌지 않는다. */
  async function write(op: Op | SheetOp, next: Partial<View> = {}) {
    const mine = ++turn.current;
    const want = { ...view, ...next };
    setBusy(true);
    try {
      let fresh = await writeStore(op, want.studentId);
      // 시작 전에 있던 학생이면 새로 만들지 않고 그 학생이 나온다(server/db.ts). 보낸 id 대신 그 학생을 고른다
      const added = op.op === 'student-add' && !fresh.students.some((s) => s.id === op.id) ? fresh.students.find((s) => s.key === nameKey(op.name) && nameKey(s.tag ?? '') === nameKey(op.tag))?.id : undefined;
      const settled = settle({ ...want, ...(added ? { studentId: added } : {}) }, fresh);
      if (settled.studentId !== want.studentId) fresh = await readStore(settled.studentId);
      await need(sourcesOf(fresh));
      if (mine === turn.current) show({ view: settled, store: fresh });
    } catch (error) {
      // 다른 창에서 먼저 바꾼 것이면 새 목록을 보여 준다
      if (error instanceof Failed && error.status === 409) void readStore(view.studentId).then((fresh) => { if (mine === turn.current) show({ view, store: fresh }); }).catch(() => undefined);
      throw error;
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  }
  const ask = (title: string, text: string, yes: string, danger = false) => new Promise<boolean>((resolve) => {
    const done = (v: boolean) => { setDialog(null); resolve(v); };
    setDialog(<div className="in"><h2>{title}</h2><p>{text}</p><div className="row">
      <button type="button" className="btn plain" data-close onClick={() => done(false)}>그만두기</button>
      <button type="button" className={`btn ${danger ? 'danger' : 'main'}`} onClick={() => done(true)}>{yes}</button></div></div>);
  });
  /** 적던 번호가 있으면 다른 학생·학년으로 옮길 때 먼저 묻는다(다른 학생에게 저장되는 일 막기). */
  async function leaveEntry() {
    if (entry.dirty && !await ask('적던 번호가 있습니다', '저장하지 않은 번호가 지워집니다. 그래도 옮길까요?', '지우고 옮기기', true)) return false;
    entry.clear(entry.now.date);
    return true;
  }
  /** 학생·학년을 바꾸거나 만들기 화면으로 갈 때: 골라 둔 유사문제도 지워지므로 함께 묻는다 */
  async function leaveAll() {
    if (!choosing) return leaveEntry();
    if (!await ask(entry.dirty ? '적던 번호와 고른 유사문제가 있습니다' : '고른 유사문제가 있습니다', `저장하지 않은 ${entry.dirty ? '번호와 문제가' : '문제가'} 지워집니다. 그래도 옮길까요?`, '지우고 옮기기', true)) return false;
    if (entry.dirty) entry.clear(entry.now.date);
    return true;
  }
  const move = (change: Partial<View>) => guard(async () => { if (!await leaveAll()) return; if (change.year || change.grade) picked.current = true; await open({ ...view, ...change }, true); });
  /** 번호를 들고 만들기 화면으로 간다. 이름은 구분할 말 없이 이름만 넘긴다. */
  const makeNote = (textbook: string, numbers: number[]) => guard(async () => {
    if (!student || !await leaveAll()) return;
    flushSync(() => setHeld(() => NONE)); // 이미 물었으니 브라우저가 또 묻지 않게
    putHandoff(sessionStorage, { student: student.name, studentId: student.id, grade: view.grade, textbook, numbers });
    location.assign('/');
  });
  const sheetOf = (textbook: string) => sheets.find((s) => s.id === sheetIdOf(textbook)), sheet = sheetOf(view.textbook), exam = sheet ? sheetExam(sheet) : examOf(exams, view.textbook);
  const subjectNow = () => subjectIn(view.textbook) ?? parseTextbook(view.textbook)?.subject ?? subjectIn(seen.current.get(view.studentId ?? '')) ?? (exam?.subjects.length === 1 ? subjectIn(exam.subjects[0].textbook) : undefined);
  const ready = {
    view, store, books: full, exams, link: joinSame, links, linkNotes: link, student, period, busy, entry, use, setUse, held, setHeld, write, ask, say, guard, move, leaveEntry, leaveAll, makeNote, setDialog,
    /** 번호를 넣을 곳이 다 골라졌는지: 시너지·고쟁이 책 또는 시험 */
    book: bookOf(books, view.textbook), exam,
    /** 지금 과목. 시험·문제지에서는 오기 전에 보던 과목, 그것도 없으면 한 과목짜리 시험의 과목 */
    subjectNow,
    /** 이 학생의 문제지. 문제지 표가 아직 없으면 sheetsOn 이 거짓이고 단추도 감춘다 */
    sheets, sheetsOn: store.sheets !== null, sheetKeys, sheetOf,
    subjectOf: (textbook: string) => sheetOf(textbook)?.title ?? shortName(textbook),
    /** 기록을 부르는 이름(교재까지) */
    nameOf: (textbook: string) => sheetOf(textbook)?.title ?? recordName(textbook),
    setBook: (textbook: string) => show({ view: { ...view, textbook }, store }),
    /** 교과서변형·내신·모의고사 고르기를 연다(처음 한 번은 자료를 받아 온다) */
    openKind: (kind: ExamKind) => guard(async () => {
      setBusy(true);
      try {
        const all = await need([kind]), got = all[kind];
        if (got && 'error' in got) throw new Error(`${KIND_NAME[kind]} 자료를 읽지 못했습니다. ${got.error}`);
        show({ view: { ...view, textbook: (kind === 'tb' && firstTextbook(all, subjectNow(), store)) || kind }, store });
      } finally { setBusy(false); }
    }),
  };
  return { ready, open, link, guard, busy, toast, setToast, dialog, setDialog };
}

export type Tracking = NonNullable<ReturnType<typeof useScreen>['ready']>;
const Context = createContext<Tracking | null>(null);
export const useTracking = () => useContext(Context)!;

const PAGES = { record: ['오답입력', RecordPage], weak: ['오답분석', WeakPage], students: ['학생 목록', StudentsPage] } as const;
type PageId = keyof typeof PAGES;
const pageNow = (): PageId => { const id = location.hash.slice(1); return Object.hasOwn(PAGES, id) ? (id as PageId) : 'record'; };

function Frame({ children, page }: { children: ReactNode; page?: PageId }) {
  return (
    <div className="generator-canvas min-h-screen">
      <div className="tracking">
        <header className="generator-topbar">
          <div className="generator-topbar-brand">
            {/* 메뉴의 오답입력과 같다(고른 학생도 적던 번호도 그대로). 이미 그 화면이면 주소가 안 바뀌므로 맨 위로만 */}
            <a href="#record" className="home" aria-label="오답추적 첫 화면" onClick={() => scrollTo(0, 0)}>
              <Image src="/dasan-mirae-logo.png" alt="" width={40} height={40} priority className="size-10 shrink-0 rounded-full" />
              <h1>오답추적</h1>
            </a>
          </div>
          <nav aria-label="오답추적 화면">{(Object.keys(PAGES) as PageId[]).map((id) => <a key={id} href={`#${id}`} aria-current={id === page ? 'page' : undefined}>{PAGES[id][0]}</a>)}</nav>
          <div className="generator-topbar-tools">
            {/* 적던 번호가 있으면 브라우저가 먼저 묻도록 보통 링크로 둔다 */}
            {/* oxlint-disable-next-line next/no-html-link-for-pages */}
            <a href="/" className="generator-topbar-link">← <span className="wide">오답노트 </span>만들기</a>
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}

function Loaded({ books }: { books: Books }) {
  const { ready, open, link, busy, toast, setToast, dialog, setDialog } = useScreen(books);
  const [page, setPage] = useState<PageId>(pageNow);
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLDialogElement>(null);

  const start = useCallback(() => {
    const { year, grade, studentId, textbook } = remembered();
    open({ year, grade, studentId, textbook }).catch((e: Error) => setProblem(e.message));
  }, [open]);
  useEffect(() => { start(); }, [start]);
  const shown = !!ready;
  useEffect(() => {
    if (!shown) return;
    let last = 0;
    const again = () => { if (document.visibilityState !== 'visible' || Date.now() - last < 15_000) return; last = Date.now(); link().catch(() => undefined); };
    again();
    // 다른 창에서 오답노트를 만들고 돌아왔을 때
    document.addEventListener('visibilitychange', again); addEventListener('focus', again);
    return () => { document.removeEventListener('visibilitychange', again); removeEventListener('focus', again); };
  }, [shown, link]);
  useEffect(() => {
    const onHash = () => { setPage(pageNow()); scrollTo(0, 0); };
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => { if (dialog && !box.current?.open) box.current?.showModal(); else if (!dialog) box.current?.close(); }, [dialog]);

  if (!ready) {
    return <Frame>{problem
      ? <div className="card"><div className="body"><div className="msg bad">{problem}</div><div className="row"><button type="button" className="btn" onClick={() => { setProblem(''); start(); }}>다시 해 보기</button></div></div></div>
      : <p className="muted loading" aria-live="polite">기록을 불러오는 중입니다.</p>}</Frame>;
  }
  const Page = PAGES[page][1];
  return (
    <Context.Provider value={ready}>
      <Frame page={page}>
        <main aria-busy={busy}><Unlinked /><Page /></main>
        <div className={`toast ${toast?.bad ? 'bad' : ''}`} aria-live="polite" hidden={!toast}>{toast?.text}{toast?.undo && <button type="button" onClick={() => { setToast(null); toast.undo!(); }}>되돌리기</button>}</div>
        {/* Esc 로 닫으면 '그만두기'를 누른 것과 같다 */}
        <dialog ref={box} onCancel={(e) => { e.preventDefault(); const no = box.current?.querySelector<HTMLElement>('[data-close]'); if (no) no.click(); else setDialog(null); }}>{dialog}</dialog>
      </Frame>
    </Context.Provider>
  );
}

export function TrackingApp() {
  const [login, setLogin] = useState<'checking' | 'yes' | 'no'>('checking');
  const [books, setBooks] = useState<Books | null>(null);
  const [problem, setProblem] = useState('');
  const load = useCallback(() => {
    setProblem('');
    loadBooks().then(setBooks, (e: Error) => setProblem(e.message));
    // 지난번 자리의 기록과 시험 자료도 함께 부른다. 안 되면 Loaded 가 차례가 왔을 때 전처럼 알린다
    const saved = remembered();
    firstStore.start(saved.studentId);
    for (const kind of kindsToWarm(saved)) loadExams(kind).catch(() => undefined);
  }, []);
  useEffect(() => {
    void Promise.resolve(supabase?.auth.getSession()).then((r) => { if (r?.data.session) { setLogin('yes'); load(); } else setLogin('no'); });
  }, [load]);
  if (login === 'no') return <GoToMainLogin />;
  if (books) return <Loaded books={books} />;
  return <Frame>{problem ? <div className="card"><div className="body"><div className="msg bad">{problem}</div><button type="button" className="btn" onClick={load}>다시 해 보기</button></div></div> : <p className="muted loading" aria-live="polite">문항 목록을 불러오는 중입니다.</p>}</Frame>;
}

// ── 여러 화면이 같이 쓰는 것 ─────────────────────────────────

/** 연도·학년 → 학생 고르기. 새 학생은 학생 목록에서만 넣는다 */
export function Chooser({ students = true }: { students?: boolean }) {
  const { view, store, period, student, move } = useTracking();
  const all = light(store), list: Student[] = studentsIn(all, period);
  if (student && !list.includes(student)) list.push(student); // 학년은 바뀌었지만 이 학년 기록이 남은 학생
  return <>
    <div className="pair">
      <Pick label="연도" value={String(view.year)} options={schoolYears(all, today()).map((y) => ({ value: String(y), label: String(y) }))} onChange={(y) => move({ year: Number(y) })} />
      <Pick label="학년" value={view.grade} options={GRADES.map((g) => ({ value: g, label: `${g} · ${studentsIn(all, { schoolYear: view.year, grade: g }).length}명` }))} onChange={(g) => move({ grade: g as Grade })} />
    </div>
    {students && (list.length
      ? <Pick label="학생" chosen value={view.studentId ?? ''} options={list.map((s) => ({ value: s.id, label: fullName(s) }))} onChange={(studentId) => move({ studentId })} />
      : <p className="muted">학생이 없습니다. <a href="#students">학생 목록</a>에서 넣어 주세요.</p>)}
  </>;
}

/** [오답노트 만들기]. 100문항이 넘으면 나눈 단추 여러 개. count = 문항 수도 적기(번호 옆에 이미 수가 있는 화면에서는 끔) */
export function NoteButtons({ textbook, numbers, label = '오답노트 만들기', count = false }: { textbook: string; numbers: number[]; label?: string; count?: boolean }) {
  const { makeNote } = useTracking(), parts = splitForNotes(numbers);
  return parts.map((part, i) => (
    <button type="button" key={i} className="btn" onClick={() => makeNote(textbook, part)} title={parts.length > 1 ? `${part[0]}-${part.at(-1)}번` : undefined}>
      {label}{parts.length > 1 ? ` ${i + 1}/${parts.length}` : ''}{count && <> <span className="count">{part.length}문항</span></>}
    </button>
  ));
}
