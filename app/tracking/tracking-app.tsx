'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Image from 'next/image';
import { GoToMainLogin } from '@/app/admin/go-to-login';
import { BOOKS } from '@/lib/tracking/books';
import { EXAM_KINDS, examBase, isExam, KIND_NAME, kindOf, linkSame, parseExam, shortName, type ExamKind } from '@/lib/tracking/exams';
import { formatNumbers } from '@/lib/tracking/numbers';
import { putHandoff, splitForNotes } from '@/lib/tracking/handoff';
import type { Op, StoreView } from '@/lib/tracking/ops';
import { fullName, periodsOf, samePeriod, schoolYearOf, schoolYears, sessionsFor, studentsIn, textbooksOf, type Event, type Period, type Store, type Student } from '@/lib/tracking/records';
import { GRADES, type Grade } from '@/lib/tracking/settings';
import { readUse, saveUse, type Use } from '@/lib/tracking/use';
import { backendOf, bookOf, examOf, Failed, light, loadBooks, loadExams, moreIn, opened, resetPractice, supabase, withBooks, type Books, type Exams, type Mode } from './client';
import { Chip, today } from './parts';
import { RecordPage, useEntry } from './record-page';
import { StudentsPage } from './students-page';
import { WeakPage } from './weak-page';

/** textbook = 번호를 넣을 곳. 시너지·고쟁이 교재 id, 시험(naesin/…, mock/…/선택과목), 아직 덜 고른 것(naesin, mock, mock/…) */
export type View = { mode: Mode; year: number; grade: Grade; studentId?: string; textbook: string };
type Screen = { view: View; store: StoreView };
type Toast = { text: string; bad?: boolean; undo?: () => void };

/** 고른 학년도·학년·학생이 실제로 있는 것이 되게 맞춘다. */
function settle(want: Partial<View> & { mode: Mode }, store: StoreView): View {
  const all = light(store), years = schoolYears(all, today());
  const year = want.year && years.includes(want.year) ? want.year : Math.max(years[0], Math.min(schoolYearOf(today()), years.at(-1)!));
  const grade = want.grade && GRADES.includes(want.grade) ? want.grade : GRADES.find((g) => studentsIn(all, { schoolYear: year, grade: g }).length) ?? GRADES[0];
  const period = { schoolYear: year, grade }, current = store.students.find((s) => s.id === want.studentId);
  const keep = current && periodsOf(all, current).some((p) => samePeriod(p, period));
  return { mode: want.mode, year, grade, studentId: keep ? current.id : studentsIn(all, period)[0]?.id, textbook: want.textbook ?? BOOKS[0].textbook };
}
/** 이 학생의 모의고사 선택과목(마지막에 넣은 것). 넣은 적이 없으면 모른다 */
export const choiceOf = (store: StoreView, studentId?: string) =>
  studentId ? parseExam(textbooksOf(sessionsFor(store as unknown as Store, studentId)).find((t) => kindOf(t) === 'mock') ?? '')?.choice : undefined;

/** 학생을 바꾸면 그 학생이 마지막에 넣은 과목으로. 시험을 넣던 중이면 그 시험 그대로(한 반이 같은 시험을 본다), 선택과목만 그 학생 것으로 */
function lastBook(view: View, store: StoreView, exams: Exams, books: Books): View {
  const kind = kindOf(view.textbook);
  if (isExam(kind)) {
    const base = examBase(view.textbook), choice = kind === 'mock' && parseExam(base) ? choiceOf(store, view.studentId) : undefined;
    return { ...view, textbook: opened(exams).some((s) => s.list.some((e) => e.textbook === base)) ? `${base}${choice ? `/${choice}` : ''}` : kind };
  }
  const last = view.studentId && textbooksOf(sessionsFor(store as unknown as Store, view.studentId, { schoolYear: view.year, grade: view.grade })).find((t) => !isExam(kindOf(t)));
  const known = (t: string) => !!bookOf(books, t);
  return { ...view, textbook: last && known(last) ? last : known(view.textbook) ? view.textbook : BOOKS[0].textbook };
}

/** 다음에 열 때 같은 자리에서 시작하게. 이름은 적지 않는다(학생은 id 만) */
const remember = (view: View) => localStorage.setItem('tracking-view', JSON.stringify(view));

function useScreen(books: Books) {
  const [screen, setScreen] = useState<Screen | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [dialog, setDialog] = useState<ReactNode>(null);
  const [withRetry, setWithRetry] = useState(true);
  const [exams, setExams] = useState<Exams>({});
  const [use, setUse] = useState<Use>(() => readUse(localStorage));
  const turn = useRef(0);
  const entry = useEntry();
  const full = useMemo(() => withBooks(books, exams), [books, exams]);
  /** 똑같은 문제가 시너지와 시험에 함께 있으면 잇는다 */
  const link = useCallback((events: Event[]) => opened(exams).reduce((list, set) => linkSame(list, set.same), events), [exams]);

  /** 그 기록을 세는 데 필요한 시험 자료를 받아 둔다. 못 받으면 까닭을 적어 두고 시너지는 그대로 쓴다. */
  const need = useCallback(async (textbooks: string[]): Promise<Exams> => {
    const kinds = EXAM_KINDS.filter((k) => textbooks.some((t) => kindOf(t) === k));
    const got: Exams = Object.fromEntries(await Promise.all(kinds.map(async (k) => [k, await loadExams(k).catch((e: Error) => ({ error: e.message }))])));
    setExams((now) => (kinds.every((k) => now[k] === got[k]) ? now : { ...now, ...got }));
    return got;
  }, []);

  const show = (next: Screen) => { remember(next.view); setScreen(next); };
  /** 학생·학년·연습을 바꾼다. 새 학생의 기록이 온 뒤에 한꺼번에 바꿔 이름과 기록이 어긋나지 않게 한다. */
  const open = useCallback(async (want: Partial<View> & { mode: Mode }) => {
    const mine = ++turn.current;
    setBusy(true);
    try {
      const { read } = backendOf(want.mode, books);
      let store = await read(want.studentId?.length ? want.studentId : undefined);
      const view = settle(want, store);
      if (view.studentId !== want.studentId) store = await read(view.studentId);
      const got = await need([view.textbook, ...store.sessions.map((s) => s.textbook)]);
      if (mine !== turn.current) return;
      const shown = lastBook(view, store, got, books);
      remember(shown);
      setScreen({ view: shown, store });
    } finally {
      if (mine === turn.current) setBusy(false);
    }
    // oxlint-disable-next-line react/react-compiler -- books 가 바뀌면 새로 만들어야 한다
  }, [books, need]);

  const say = useCallback((text: string, more: Omit<Toast, 'text'> = {}) => setToast({ text, ...more }), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undo ? 9000 : toast.bad ? 7000 : 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  /** 누른 일이 안 되면 까닭을 보여 준다. */
  const guard = (run: () => unknown) => { void (async () => { try { await run(); } catch (error) { say(error instanceof Error ? error.message : '하지 못했습니다.', { bad: true }); } })(); };

  if (!screen) return { ready: null, open, guard, busy, toast, setToast, dialog, setDialog };
  const { view, store } = screen;

  const student = store.students.find((s) => s.id === view.studentId);
  const period: Period = { schoolYear: view.year, grade: view.grade };
  /** 하나를 바꾸고 새로 받은 목록으로 화면을 다시 그린다. 실패하면 화면의 기록은 바뀌지 않는다. */
  async function write(op: Op, next: Partial<View> = {}) {
    const mine = ++turn.current;
    const want = { ...view, ...next }, { read, write: put } = backendOf(view.mode, books);
    setBusy(true);
    try {
      let fresh = await put(op, want.studentId);
      const settled = settle(want, fresh);
      if (settled.studentId !== want.studentId) fresh = await read(settled.studentId);
      await need(fresh.sessions.map((s) => s.textbook));
      if (mine === turn.current) show({ view: settled, store: fresh });
    } catch (error) {
      // 다른 창에서 먼저 바꾼 것이면 새 목록을 보여 준다
      if (error instanceof Failed && error.status === 409) void read(view.studentId).then((fresh) => { if (mine === turn.current) show({ view, store: fresh }); }).catch(() => undefined);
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
  const move = (change: Partial<View>) => guard(async () => { if (await leaveEntry()) await open({ ...view, ...change }); });
  /** 번호를 들고 만들기 화면으로 간다. 이름은 구분할 말 없이 이름만 넘긴다. */
  const makeNote = (textbook: string, numbers: number[]) => guard(async () => {
    if (!student || !await leaveEntry()) return;
    putHandoff(sessionStorage, { student: student.name, grade: view.grade, textbook, numbers });
    location.assign('/');
  });
  const ready = {
    view, store, books: full, exams, link, student, period, busy, entry, withRetry, setWithRetry, use, setUse: (next: Use) => { saveUse(localStorage, next); setUse(next); }, write, ask, say, guard, move, leaveEntry, makeNote, setDialog,
    /** 번호를 넣을 곳이 다 골라졌는지: 시너지·고쟁이 책 또는 시험 */
    book: bookOf(books, view.textbook), exam: examOf(exams, view.textbook),
    subjectOf: shortName,
    setBook: (textbook: string) => show({ view: { ...view, textbook }, store }),
    /** 내신·모의고사 고르기를 연다(처음 한 번은 자료를 받아 온다) */
    openKind: (kind: ExamKind) => guard(async () => {
      setBusy(true);
      try {
        const got = (await need([kind]))[kind];
        if (got && 'error' in got) throw new Error(`${KIND_NAME[kind]} 자료를 읽지 못했습니다. ${got.error}`);
        show({ view: { ...view, textbook: kind }, store });
      } finally { setBusy(false); }
    }),
    switchMode: () => guard(async () => { if (await leaveEntry()) await open({ mode: view.mode === 'practice' ? 'real' : 'practice' }); }),
    reset: () => guard(async () => {
      if (!await ask('연습 처음으로', '연습 기록을 처음 상태로 되돌립니다. 내 기록은 바뀌지 않습니다.', '되돌리기')) return;
      resetPractice(); entry.clear();
      await open({ mode: 'practice' });
    }),
  };
  return { ready, open, guard, busy, toast, setToast, dialog, setDialog };
}

export type Tracking = NonNullable<ReturnType<typeof useScreen>['ready']>;
const Context = createContext<Tracking | null>(null);
export const useTracking = () => useContext(Context)!;

const PAGES = { record: ['기록 넣기', RecordPage], weak: ['학생 약점', WeakPage], students: ['학생 목록', StudentsPage] } as const;
type PageId = keyof typeof PAGES;
const pageNow = (): PageId => { const id = location.hash.slice(1); return Object.hasOwn(PAGES, id) ? (id as PageId) : 'record'; };

function Frame({ children, page, tools }: { children: ReactNode; page?: PageId; tools?: ReactNode }) {
  return (
    <div className="generator-canvas min-h-screen">
      <div className="tracking">
        <header className="generator-topbar">
          <div className="generator-topbar-brand">
            <Image src="/dasan-mirae-logo.png" alt="학원 로고" width={40} height={40} priority className="size-10 shrink-0 rounded-full" />
            <h1>오답추적</h1>
          </div>
          <nav aria-label="오답추적 화면">{(Object.keys(PAGES) as PageId[]).map((id) => <a key={id} href={`#${id}`} aria-current={id === page ? 'page' : undefined}>{PAGES[id][0]}</a>)}</nav>
          <div className="generator-topbar-tools">
            {tools}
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
  const { ready, open, busy, toast, setToast, dialog, setDialog } = useScreen(books);
  const [page, setPage] = useState<PageId>(pageNow);
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLDialogElement>(null), tip = useRef<HTMLDivElement>(null);

  const start = useCallback((mode?: Mode) => {
    let saved: Partial<View> = {};
    try { saved = (JSON.parse(localStorage.getItem('tracking-view') ?? '{}') ?? {}) as Partial<View>; } catch { /* 처음 */ }
    open(mode ? { mode } : { ...saved, mode: saved.mode === 'practice' ? 'practice' : 'real' }).catch((e: Error) => setProblem(e.message));
  }, [open]);
  useEffect(() => { start(); }, [start]);
  useEffect(() => {
    const onHash = () => { setPage(pageNow()); scrollTo(0, 0); };
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => { if (dialog && !box.current?.open) box.current?.showModal(); else if (!dialog) box.current?.close(); }, [dialog]);

  if (!ready) {
    return <Frame>{problem
      ? <div className="card"><div className="body"><div className="msg bad">{problem}</div><div className="row"><button type="button" className="btn" onClick={() => { setProblem(''); start(); }}>다시 해 보기</button><button type="button" className="btn plain" onClick={() => { setProblem(''); start('practice'); }}>연습 기록으로 보기</button></div></div></div>
      : <p className="muted loading" aria-live="polite">기록을 불러오는 중입니다.</p>}</Frame>;
  }
  const Page = PAGES[page][1], practice = ready.view.mode === 'practice', all = [...books.values()];
  const total = (get: (b: (typeof all)[number]) => number) => all.reduce((n, b) => n + get(b), 0);
  return (
    <Context.Provider value={ready}>
      <Frame page={page} tools={<button type="button" className="generator-topbar-link" onClick={ready.switchMode}>{practice ? '내 기록으로' : '연습으로'}</button>}>
        {practice && <p className="banner">연습 중입니다. 학생은 모두 가짜(가상A-E)이고 이 브라우저에만 남아, 마음껏 눌러 봐도 됩니다. <button type="button" onClick={ready.reset}>연습 처음으로</button></p>}
        <main aria-busy={busy} onPointerMove={(e) => {
          const el = (e.target as Element).closest<HTMLElement>('[data-tip]'), t = tip.current!;
          t.hidden = !el;
          if (!el) return;
          t.textContent = el.dataset.tip!;
          t.style.left = `${Math.max(8, Math.min(e.clientX + 12, innerWidth - t.offsetWidth - 8))}px`;
          t.style.top = `${Math.max(8, e.clientY - 40)}px`;
        }}><Page /></main>
        <footer>시너지 다섯 권 {total((b) => b.catalog.problems.length).toLocaleString()}문항 · 유형 {total((b) => b.catalog.byType.size)}개{moreIn(books).map((m) => ` · ${m.name} ${m.known.size}문항`)} · 문항 색인 만든 때 {new Date(all[0].catalog.builtAt).toLocaleString('ko-KR')}</footer>
        <div className={`toast ${toast?.bad ? 'bad' : ''}`} aria-live="polite" hidden={!toast}>{toast?.text}{toast?.undo && <button type="button" onClick={() => { setToast(null); toast.undo!(); }}>되돌리기</button>}</div>
        <div className="tip" ref={tip} hidden />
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
  const load = useCallback(() => { setProblem(''); loadBooks().then(setBooks, (e: Error) => setProblem(e.message)); }, []);
  useEffect(() => {
    void Promise.resolve(supabase?.auth.getSession()).then((r) => { if (r?.data.session) { setLogin('yes'); load(); } else setLogin('no'); });
  }, [load]);
  if (login === 'no') return <GoToMainLogin />;
  if (books) return <Loaded books={books} />;
  return <Frame>{problem ? <div className="card"><div className="body"><div className="msg bad">{problem}</div><button type="button" className="btn" onClick={load}>다시 해 보기</button></div></div> : <p className="muted loading" aria-live="polite">문항 목록을 불러오는 중입니다.</p>}</Frame>;
}

// ── 여러 화면이 같이 쓰는 것 ─────────────────────────────────

/** 학년 → 학생 고르기 */
export function Chooser({ students = true }: { students?: boolean }) {
  const { view, store, period, student, move } = useTracking();
  const all = light(store), list: Student[] = studentsIn(all, period);
  if (student && !list.includes(student)) list.push(student); // 학년은 바뀌었지만 이 학년 기록이 남은 학생
  return <>
    <div className="period">
      <select value={view.year} aria-label="학년도" onChange={(e) => move({ year: Number(e.target.value) })}>{schoolYears(all, today()).map((y) => <option key={y} value={y}>{y}학년도</option>)}</select>
      <fieldset className="seg" aria-label="학년">{GRADES.map((g) => (
        <button type="button" key={g} aria-pressed={g === view.grade} onClick={() => { if (g !== view.grade) move({ grade: g }); }}>{g}<small>{studentsIn(all, { schoolYear: view.year, grade: g }).length}명</small></button>
      ))}</fieldset>
    </div>
    {students && (list.length
      ? <fieldset className="row" aria-label="학생">{list.map((s) => <Chip key={s.id} on={s.id === view.studentId} onClick={() => move({ studentId: s.id })}>{fullName(s)}</Chip>)}</fieldset>
      : <p className="muted">{view.year}학년도 {view.grade} 학생이 없습니다. <a href="#students">학생 목록</a>에서 먼저 넣어 주세요.</p>)}
  </>;
}

/** [오답노트 만들기]. 100문항이 넘으면 나눈 단추 여러 개 */
export function NoteButtons({ textbook, numbers, label = '오답노트 만들기', small }: { textbook: string; numbers: number[]; label?: string; small?: boolean }) {
  const { makeNote } = useTracking(), parts = splitForNotes(numbers);
  return parts.map((part, i) => (
    <button type="button" key={i} className={`btn ${small ? 'small' : ''}`} onClick={() => makeNote(textbook, part)} title={`${part[0]}-${part.at(-1)}번 안에서 ${part.length}문항`}>
      {label}{parts.length > 1 ? ` ${i + 1}/${parts.length}` : ''} <span className="count">{part.length}문항</span>
    </button>
  ));
}

export function CopyButton({ numbers }: { numbers: number[] }) {
  const { say, guard } = useTracking();
  return <button type="button" className="btn small plain" onClick={() => guard(async () => { await navigator.clipboard.writeText(formatNumbers(numbers)); say('번호를 복사했습니다.'); })}>번호 복사</button>;
}

/** 틀림·세모 가운데 오답노트로 보낼 것 고르기 */
export function RetryToggle({ count }: { count: number }) {
  const { withRetry, setWithRetry } = useTracking();
  return count > 0 && <label className="check"><input type="checkbox" checked={withRetry} onChange={(e) => setWithRetry(e.target.checked)} /> △ 세모 {count}개도 넣기</label>;
}
