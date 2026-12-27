'use client';

import { useEffect, useRef, useState } from 'react';
import { BOOKS } from '@/lib/tracking/books';
import { examBase, isExam, KIND_NAME, kindOf, type Kind } from '@/lib/tracking/exams';
import { formatNumbers, parseNumbers } from '@/lib/tracking/numbers';
import { checkEntry, eventsOf, fixEntry, fullName, isDate, sameDayOverlap, schoolYearOf, type EntryIssue, type EntryText, type RecordInput, type Session, type Store } from '@/lib/tracking/records';
import { redoList } from '@/lib/tracking/recommend';
import { bookOf, examOf, moreIn, usedExam } from './client';
import { ExamPicker } from './exam-picker';
import { Card, Chip, MARK, shortDate, today } from './parts';
import { Chooser, NoteButtons, RetryToggle, useTracking } from './tracking-app';

type Entry = { /** 새 기록의 id. 저장이 될 때까지 같아서, 답을 못 받아 다시 눌러도 한 번만 들어간다 */ id: string; date: string; text: EntryText; editing: Session | null; /** 푼 범위를 손으로 적었는지. 시험을 고르면 그 전에는 시험 번호 모두가 저절로 들어간다 */ own?: boolean };
const fresh = (date = today()): Entry => ({ id: crypto.randomUUID(), date, text: { solved: '', wrong: '', retry: '', skipped: '' }, editing: null });
const typed = (e: Entry) => Object.values(e.text).some((t) => t.trim());
const KINDS = Object.keys(KIND_NAME) as Kind[];

export function useEntry() {
  const [now, setNow] = useState<Entry>(fresh);
  const dirty = useRef(false);
  const set = (next: Entry) => { dirty.current = typed(next); setNow(next); };
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty.current) e.preventDefault(); };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, []);
  return { now, dirty: typed(now), set, clear: (date?: string) => set(fresh(date)) };
}

const BOXES = [
  ['solved', '푼 범위', '예) 1-40 또는 1-20, 31-40'],
  ['wrong', '╱ 틀린 번호', '예) 3, 7, 12-15'],
  ['retry', '△ 세모 번호', '애매해서 다시 풀어야 할 번호'],
  ['skipped', '안 푼 번호', '범위 안에서 건너뛴 번호(없으면 비움)'],
] as const;
const FIX = { extend: '푼 범위에 넣기', 'overlap-wrong': '틀림으로 하기', 'overlap-skipped': '푼 것으로 하기' } as const;
const ORDER = ['wrong', 'retry', 'skipped'] as const;

export function RecordPage() {
  const { student, view, store, books, setBook, openKind, book, exam, entry } = useTracking(), kind = kindOf(view.textbook), more = moreIn(books);
  const openBooks = (k: Kind, first: string) => setBook(store.sessions.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)).find((s) => kindOf(s.textbook) === k && bookOf(books, s.textbook))?.textbook ?? first);
  const choose = (k: Kind) => (isExam(k) ? openKind(k) : openBooks(k, k === 'synergy' ? BOOKS[0].textbook : more[0].textbook));
  /** 다른 시험을 고르면 푼 범위는 그 시험 번호로 새로 채운다(틀린 번호는 그대로) */
  const pickExam = (textbook: string) => {
    if (examBase(textbook) !== examBase(view.textbook) && !entry.now.editing) entry.set({ ...entry.now, own: false, text: { ...entry.now.text, solved: '' } });
    setBook(textbook);
  };
  return <>
    <Card num={1} title="학년, 학생, 푼 것">
      <Chooser />
      {student && <div><p className="muted under">무엇을 풀었나요</p>
        <fieldset className="row" aria-label="자료">{KINDS.filter((k) => k !== 'gojaengi' || more.length > 0).map((k) => <Chip key={k} on={k === kind} onClick={() => choose(k)}>{KIND_NAME[k]}</Chip>)}</fieldset></div>}
      {student && (isExam(kind) ? <ExamPicker key={kind} kind={kind} onPick={pickExam} /> : <div><p className="muted under">과목 (학년과 상관없이 고를 수 있습니다)</p>
        {/* 적던 번호는 그대로 두고 새로 고른 책 기준으로 다시 확인한다 */}
        <fieldset className="row" aria-label="과목">{kind === 'synergy'
          ? BOOKS.map((b) => <Chip key={b.textbook} on={b.textbook === view.textbook} onClick={() => setBook(b.textbook)}>{b.subject}</Chip>)
          : more.map((b) => <Chip key={b.textbook} on={b.textbook === view.textbook} onClick={() => setBook(b.textbook)}>{b.subject}</Chip>)}</fieldset></div>)}
    </Card>
    {student && (book || exam ? <EntryCards /> : <PastSessions />)}
  </>;
}

function EntryCards() {
  const { student, view, store, period, book, exam, link, entry: { now: entry, dirty, set, clear }, write, say, busy, subjectOf } = useTracking();
  const [failed, setFailed] = useState('');
  const [saved, setSaved] = useState<Session | null>(null);
  const saving = useRef(false);
  const { editing } = entry, known = (exam ?? book)!.known, subject = subjectOf(view.textbook);
  // 시험은 번호가 모두 '푼 범위'로 들어간 채 시작한다. 손으로 고치면 그대로 둔다
  const text = exam && !entry.own && !editing ? { ...entry.text, solved: formatNumbers(known) } : entry.text, active = dirty || !!exam;

  const all = store as unknown as Store; // 고른 학생의 기록만 들어 있다
  const check = checkEntry(text, known, exam && '이 시험'), dateBad = !isDate(entry.date), notes = [...check.notices];
  if (!dateBad && schoolYearOf(entry.date) !== view.year) notes.push(`날짜는 ${entry.date.slice(0, 4)}년인데 ${view.year}학년도 ${view.grade} 기록으로 저장됩니다.`);
  if (!dateBad && entry.date > today() && view.mode === 'real') notes.push('아직 오지 않은 날짜입니다.');
  const again = dateBad ? [] : sameDayOverlap(all, { studentId: student!.id, date: entry.date, textbook: view.textbook, solved: check.solved, skipped: check.skipped }, editing?.id);
  const before = exam && !editing && all.sessions.find((x) => examBase(x.textbook) === examBase(exam.textbook) && x.date !== entry.date);
  if (again.length) notes.push(`같은 날 ${subject} ${formatNumbers(again)}번 기록이 이미 있습니다. 저장하면 다시 푼 것으로 새로 쌓입니다. 잘못 적은 것이면 아래 지난 기록에서 고치기를 눌러 주세요.`);
  else if (before) notes.push(`이 시험은 ${shortDate(before.date)}에 넣은 기록이 있습니다. 저장하면 다시 푼 것으로 새로 쌓입니다.`);
  const untyped = (exam ?? book)!.untyped.filter((n) => check.solved.includes(n) && !check.skipped.includes(n));
  if (untyped.length && book) notes.push(`유형 정보가 없는 ${untyped.length}문항(${formatNumbers(untyped)}번)은 기록과 다시 풀 문제에는 남고, 약점 계산에는 들어가지 않습니다.`);
  else if (untyped.length) notes.push(`${formatNumbers(untyped)}번은 유형 자료가 없어 기록만 남고, 약점 계산에는 들어가지 않습니다.`);
  const blocked = !active || dateBad || check.errors.length > 0;
  const redo = book ? redoList(book.catalog, link(eventsOf(all.sessions.filter((x) => x.schoolYear === period.schoolYear && x.grade === period.grade))), link(eventsOf(all.sessions))).filter((r) => r.problem.textbook === book.textbook).length : 0;

  const [w, r, k] = [new Set(check.wrong), new Set(check.retry), new Set(check.skipped)];
  const mark = (n: number) => (k.has(n) ? 'skip' : w.has(n) ? 'wrong' : r.has(n) ? 'retry' : 'right');
  const count = { right: 0, wrong: 0, retry: 0, skip: 0 };
  check.solved.forEach((n) => count[mark(n)]++);

  const change = (next: Partial<Entry>) => { setFailed(''); set({ ...entry, ...next }); };
  function cycle(n: number) {
    const sets = Object.fromEntries(ORDER.map((x) => [x, new Set(parseNumbers(text[x]).numbers)])) as Record<(typeof ORDER)[number], Set<number>>;
    const next = ORDER[ORDER.findIndex((x) => sets[x].has(n)) + 1]; // 없으면(-1) 틀림부터, 안 풂 다음은 맞음
    const out = { ...text };
    for (const x of ORDER) { sets[x].delete(n); if (x === next) sets[x].add(n); out[x] = formatNumbers(sets[x]); }
    change({ text: { ...out, solved: entry.text.solved } });
  }
  async function save() {
    if (blocked || saving.current) return;
    saving.current = true; // 두 번 눌러 두 번 저장되지 않게
    setFailed('');
    const input: RecordInput = {
      studentId: student!.id, ...period, date: entry.date, textbook: view.textbook, solved: check.solved, wrong: check.wrong, retry: check.retry, skipped: check.skipped,
      // PDF 에서 읽은 기록을 고칠 때는 읽은 방법과 ✓ 였던 번호를 그대로 둔다
      method: editing?.method ?? 'typed', ...(editing?.ticked ? { ticked: editing.ticked } : {}),
    };
    try {
      await write(editing ? { op: 'record-edit', id: editing.id, rev: editing.rev, input } : { op: 'record-add', id: entry.id, input });
      setSaved({ ...input, id: editing?.id ?? entry.id, skipped: check.skipped, createdAt: '' });
      if (exam) usedExam(exam.textbook);
      clear(entry.date);
      scrollTo(0, 0);
      say(`${fullName(student!)} ${subject} ${shortDate(entry.date)} ${check.solved.length - check.skipped.length}문항을 저장했습니다.`);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : '');
    } finally {
      saving.current = false;
    }
  }

  return <>
    {saved && saved.studentId === student!.id && <SavedCard session={saved} />}
    <Card num={2} id="entry" title={`${fullName(student!)} · ${subject} ${editing ? '기록 고치기' : '번호 넣기'}`} right={exam
      ? `${known.size}문항 · ${exam.subjects.map((s) => `${subjectOf(s.textbook)} ${s.count}`).join(', ')}`
      : `${book!.name} · 1-${known.size}번`}>
      <label className="field"><span>푼 날짜</span><input type="date" id="date" value={entry.date} onChange={(e) => change({ date: e.target.value })} /></label>
      <div className="two">{BOXES.map(([b, label, hint]) => (
        <label className="field" key={b}><span>{label}</span><input type="text" name={b} value={text[b]} placeholder={hint} autoComplete="off" aria-invalid={active && check.errors.some((e) => e.box === b)} onChange={(e) => change(b === 'solved' ? { own: true, text: { ...text, solved: e.target.value } } : { text: { ...entry.text, [b]: e.target.value } })} /></label>
      ))}</div>
      <p className="muted">{exam && !editing && '시험 번호가 모두 푼 범위로 들어가 있습니다. 틀린 번호와 세모만 적으면 됩니다. '}쉼표나 띄어쓰기로 나누고, 이어진 번호는 12-15처럼 적습니다. 적지 않은 나머지는 모두 맞음이 됩니다.{redo > 0 && !editing && ` ${subject}에서 다시 풀 문제 ${redo}개를 풀고 왔으면 푼 범위에 그 번호를 적으면 됩니다.`}</p>
      <div aria-live="polite">{active && <>
        {dateBad && <div className="msg bad">푼 날짜를 넣어 주세요.</div>}
        {check.errors.map((e) => <Issue key={e.message} issue={e} onFix={(fix) => change({ own: true, text: fixEntry(text, fix) })} />)}
        {notes.map((n) => <div className="msg note" key={n}>{n}</div>)}
      </>}</div>
    </Card>
    <Card num={3} title="확인하고 저장" right="번호를 누를 때마다 ○ → ╱ → △ → 안 풂">
      {!check.solved.length ? <p className="muted">푼 범위를 적으면 번호가 여기에 나옵니다.</p> : <div>
        <p className="counts">{(Object.keys(count) as (keyof typeof count)[]).filter((m) => count[m] || m !== 'skip').map((m) => <span key={m}>{MARK[m][0]} {MARK[m][1]} {count[m]}</span>)}</p>
        <div className="grid">{check.solved.map((n) => { const m = mark(n); return <button type="button" key={n} className={`cell r-${m}`} aria-label={`${n}번 ${MARK[m][1]}`} onClick={() => cycle(n)}><b>{n}</b>{MARK[m][0]} {MARK[m][1]}</button>; })}</div></div>}
      {failed && <div className="msg bad" role="alert"><b>저장하지 못했습니다.</b> {failed}</div>}
      <div className="row save">
        <button type="button" className="btn main" id="save" disabled={blocked || busy} onClick={() => void save()}>{busy ? '잠깐만요' : `${subject} ${editing ? '고친 대로 저장' : '저장'}`}</button>
        {editing && <button type="button" className="btn plain" onClick={() => { setFailed(''); clear(); }}>고치기 그만두기</button>}
      </div>
    </Card>
    <PastSessions onEdit={() => { setFailed(''); setSaved(null); }} onRemoved={(id) => { if (saved?.id === id) setSaved(null); }} />
  </>;
}

const Issue = ({ issue, onFix }: { issue: EntryIssue; onFix: (fix: NonNullable<EntryIssue['fix']>) => void }) => (
  <div className="msg bad"><span>{issue.message}</span>{issue.fix && <button type="button" className="btn small plain" onClick={() => onFix(issue.fix!)}>{FIX[issue.fix]}</button>}</div>
);

/** 방금 넣은 기록에서 바로 오답노트로 */
function SavedCard({ session: s }: { session: Session }) {
  const { subjectOf, withRetry } = useTracking(), fromExam = isExam(kindOf(s.textbook)), numbers = [...s.wrong, ...(withRetry ? s.retry : [])];
  return <Card title="방금 저장한 기록" right={`${subjectOf(s.textbook)} · ${shortDate(s.date)}`}>
    {!s.wrong.length && !s.retry.length ? <p className="muted">{fromExam ? '틀림과 세모가 없습니다.' : '틀림과 세모가 없어 오답노트로 만들 번호가 없습니다.'}</p> : <>
      <div className="numbers">{s.wrong.length > 0 && <div><span className="level">╱ 틀림 {s.wrong.length}</span>{formatNumbers(s.wrong)}</div>}{s.retry.length > 0 && <div className={withRetry ? '' : 'off'}><span className="level">△ 세모 {s.retry.length}</span>{formatNumbers(s.retry)}</div>}</div>
      {fromExam ? <p className="muted">시험 문항은 오답노트로 뽑지 못합니다. <a href="#weak">학생 약점</a>에서 문항을 다시 보고, 약한 유형의 시너지 번호로 오답노트를 만들 수 있습니다.</p>
        : <div className="row"><NoteButtons textbook={s.textbook} numbers={numbers} /><RetryToggle count={s.retry.length} /></div>}</>}
  </Card>;
}

const spanText = (numbers: number[]) => { const t = formatNumbers(numbers); return t.length > 30 ? `${numbers[0]}-${numbers.at(-1)}번 안에서` : `${t}번`; };

function PastSessions({ onEdit, onRemoved }: { onEdit?: () => void; onRemoved?: (id: string) => void }) {
  const { store, view, period, student, books, exams, guard, leaveEntry, setBook, ask, write, entry, say, subjectOf } = useTracking();
  const list = store.sessions.filter((s) => s.schoolYear === period.schoolYear && s.grade === period.grade).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const edit = (x: Session) => guard(async () => {
    if (!bookOf(books, x.textbook) && !examOf(exams, x.textbook)) throw new Error('이 기록의 교재나 시험 자료를 찾을 수 없습니다.');
    if (!await leaveEntry()) return;
    setBook(x.textbook);
    onEdit?.();
    entry.set({ id: x.id, date: x.date, editing: x, own: true, text: Object.fromEntries(BOXES.map(([b]) => [b, formatNumbers(x[b])])) as EntryText });
    setTimeout(() => document.getElementById('entry')?.scrollIntoView());
  });
  const remove = (x: Session) => guard(async () => {
    if (!await ask('기록 지우기', `${fullName(student!)} ${subjectOf(x.textbook)} ${shortDate(x.date)} 기록 ${x.solved.length - x.skipped.length}문항을 지웁니다.`, '지우기', true)) return;
    await write({ op: 'record-remove', id: x.id, rev: x.rev, studentId: x.studentId });
    if (entry.now.editing?.id === x.id) entry.clear();
    onRemoved?.(x.id);
    const { id, rev: _rev, createdAt, updatedAt: _updatedAt, ...input } = x;
    say('기록을 지웠습니다.', { undo: () => guard(() => write({ op: 'record-add', id, input, createdAt })) });
  });
  return <Card title="지난 기록" right={`${view.year}학년도 ${view.grade} · ${list.length}번`}>
    {!list.length ? <p className="muted">아직 저장한 기록이 없습니다.</p> : <table className="stack"><thead><tr><th>날짜</th><th>{list.some((x) => isExam(kindOf(x.textbook))) ? '과목·시험' : '과목'}</th><th>푼 범위</th><th className="n">푼 문항</th><th className="n">╱ 틀림</th><th className="n">△ 세모</th><th aria-label="고치기와 지우기" /></tr></thead><tbody>
      {list.map((x) => <tr key={x.id}><td className="half"><b>{shortDate(x.date)}</b></td><td className="half">{subjectOf(x.textbook)}</td><td>{spanText(x.solved)}</td><td className="n half" data-name="푼 문항">{x.solved.length - x.skipped.length}</td><td className="n half" data-name="╱">{x.wrong.length}</td><td className="n half" data-name="△">{x.retry.length}</td>
        <td className="n"><button type="button" className="btn plain small" onClick={() => edit(x)}>고치기</button> <button type="button" className="btn danger small" onClick={() => remove(x)}>지우기</button></td></tr>)}</tbody></table>}
  </Card>;
}
