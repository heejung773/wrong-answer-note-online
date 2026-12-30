'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { BOOKS } from '@/lib/tracking/books';
import { examBase, isExam, KIND_NAME, kindOf, type Kind } from '@/lib/tracking/exams';
import { formatNumbers, parseNumbers } from '@/lib/tracking/numbers';
import { autoRange, checkEntry, fixEntry, fromNote, fullName, isDate, missedIn, sameDayOverlap, schoolYearOf, type EntryIssue, type EntryText, type RecordInput, type Session, type Store } from '@/lib/tracking/records';
import { sheetBook } from '@/lib/tracking/sheets';
import { bookOf, examOf, moreIn, usedExam } from './client';
import { ExamPicker } from './exam-picker';
import { Card, MARK, Pick, shortDate, Split, today } from './parts';
import { Chooser, NoteButtons, RetryToggle, useTracking } from './tracking-app';

type Entry = { /** 새 기록의 id. 저장이 될 때까지 같아서, 답을 못 받아 다시 눌러도 한 번만 들어간다 */ id: string; date: string; text: EntryText; editing: Session | null; /** 저절로 잡힌 범위 말고도 푼 것으로 둘 번호(번호 칸을 눌러 본 것, 고치는 기록에 있던 것) */ keep?: number[]; /** 번호 칸에서 맞음으로 바꾼 번호 */ right?: number[] };
const fresh = (date = today()): Entry => ({ id: crypto.randomUUID(), date, text: { wrong: '', retry: '', skipped: '' }, editing: null });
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
  ['wrong', '╱ 틀린 번호', '예) 3, 7, 12-15'],
  ['retry', '△ 세모 번호', ''],
  ['skipped', '안 푼 번호', ''],
] as const;
/** 번호 칸이 이보다 많으면 접어 둔다 */
const FOLD = 100;
const FIX = { 'overlap-wrong': '틀림으로 하기', 'overlap-skipped': '푼 것으로 하기' } as const;
const ORDER = ['wrong', 'retry', 'skipped'] as const;

export function RecordPage() {
  const { student, view, store, books, setBook, openKind, book, exam, sheets } = useTracking(), kind = kindOf(view.textbook), more = moreIn(books);
  const openBooks = (k: Kind, first: string) => setBook(store.sessions.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)).find((s) => kindOf(s.textbook) === k && bookOf(books, s.textbook))?.textbook ?? first);
  const mine = sheets.filter((s) => s.schoolYear === view.year).toReversed();
  const choose = (k: Kind) => (k === 'sheet' ? setBook(sheetBook(mine[0].id)) : isExam(k) ? openKind(k) : openBooks(k, k === 'synergy' ? BOOKS[0].textbook : more[0].textbook));
  return <Split side={<>
    <Chooser add />
    {student && <Pick label="자료" value={kind} options={KINDS.filter((k) => (k !== 'gojaengi' || more.length > 0) && (k !== 'sheet' || mine.length > 0)).map((k) => ({ value: k, label: KIND_NAME[k] }))} onChange={(k) => choose(k as Kind)} />}
    {/* 과목을 바꿔도 적던 번호는 그대로 두고 새로 고른 책 기준으로 다시 확인한다 */}
    {student && (isExam(kind) ? <ExamPicker key={kind} kind={kind} onPick={setBook} />
      : kind === 'sheet' ? <Pick label="문제지" value={view.textbook} options={mine.map((s) => ({ value: sheetBook(s.id), label: `${s.title} · ${shortDate(s.date)}` }))} onChange={setBook} />
      : <Pick label="과목" value={view.textbook} options={(kind === 'synergy' ? BOOKS : more).map((b) => ({ value: b.textbook, label: b.subject }))} onChange={setBook} />)}
  </>}>
    {student && (book || exam ? <EntryCards /> : <PastSessions />)}
  </Split>;
}

function EntryCards() {
  const { sheetOf, student, view, store, period, book, exam, entry: { now: entry, dirty, set, clear }, write, say, busy, subjectOf } = useTracking();
  const [failed, setFailed] = useState('');
  const [saved, setSaved] = useState<Session | null>(null);
  const saving = useRef(false), [unfold, setUnfold] = useState<boolean>();
  const { editing } = entry, known = (exam ?? book)!.known, subject = subjectOf(view.textbook), sheet = sheetOf(view.textbook);
  const { text } = entry, active = dirty || !!exam || !!editing;

  const all = store as unknown as Store; // 고른 학생의 기록만 들어 있다
  /** 전에 틀린 번호는 범위 안에 있다고 '맞음'으로 치지 않는다. 고칠 때는 그 기록에서 빠져 있던 번호도 그렇다 */
  const doubt = useMemo(() => {
    const out = exam ? new Set<number>() : missedIn(all.sessions, view.textbook, entry.date, editing?.id);
    if (editing) {
      const marks = new Set([...editing.wrong, ...editing.retry, ...editing.skipped]);
      for (const n of editing.solved) if (!marks.has(n)) out.delete(n);
      for (const n of exam ? known : autoRange([...editing.wrong, ...editing.retry], known)) if (!editing.solved.includes(n)) out.add(n);
    }
    return out;
  }, [all, exam, view.textbook, entry.date, editing, known]);
  const check = checkEntry(text, known, { whole: !!exam, ...(sheet ? { where: '이 문제지' } : {}), keep: entry.keep, right: entry.right, missed: doubt }), dateBad = !isDate(entry.date), notes = [...check.notices];
  if (!editing && check.held.length) notes.push(`전에 틀린 ${formatNumbers(check.held)}번은 안 푼 것으로 두었습니다. 이번에 맞혔으면 번호 칸을 눌러 주세요.`);
  if (!dateBad && schoolYearOf(entry.date) !== view.year) notes.push(`날짜는 ${entry.date.slice(0, 4)}년인데 ${view.year} ${view.grade} 기록으로 저장됩니다.`);
  if (!dateBad && entry.date > today()) notes.push('아직 오지 않은 날짜입니다.');
  const again = dateBad ? [] : sameDayOverlap(all, { studentId: student!.id, date: entry.date, textbook: view.textbook, solved: check.solved, skipped: check.skipped }, editing?.id);
  const before = exam && !editing && all.sessions.find((x) => examBase(x.textbook) === examBase(exam.textbook) && x.date !== entry.date);
  if (again.length) notes.push(`같은 날 ${subject} ${formatNumbers(again)}번 기록이 이미 있습니다. 저장하면 다시 푼 것으로 새로 쌓입니다. 잘못 적은 것이면 아래 지난 기록에서 고치기를 눌러 주세요.`);
  else if (before) notes.push(`이 ${sheet ? '문제지는' : '시험은'}${shortDate(before.date)}에 넣은 기록이 있습니다. 저장하면 다시 푼 것으로 새로 쌓입니다.`);
  const untyped = (exam ?? book)!.untyped.filter((n) => check.solved.includes(n) && !check.skipped.includes(n));
  if (untyped.length && book) notes.push(`${formatNumbers(untyped)}번(${untyped.length}문항)은 유형 정보가 없어 약점 계산에서 빠집니다.`);
  else if (untyped.length) notes.push(`${formatNumbers(untyped)}번은 유형 자료가 없어 약점 계산에서 빠집니다.`);
  const blocked = !active || dateBad || check.errors.length > 0 || !check.solved.length;

  const [w, r, k] = [new Set(check.wrong), new Set(check.retry), new Set(check.skipped)];
  const mark = (n: number) => (k.has(n) ? 'skip' : w.has(n) ? 'wrong' : r.has(n) ? 'retry' : 'right');
  const count = { right: 0, wrong: 0, retry: 0, skip: 0 };
  check.solved.forEach((n) => count[mark(n)]++);

  const change = (next: Partial<Entry>) => { setFailed(''); set({ ...entry, ...next }); };
  /** 번호를 고쳐 적으면 범위도 다시 잡는다 */
  const type = (box: keyof EntryText, value: string) => change({ text: { ...text, [box]: value }, keep: editing ? extraOf(editing, known) : [] });
  function cycle(n: number) {
    const sets = Object.fromEntries(ORDER.map((x) => [x, new Set(parseNumbers(text[x]).numbers)])) as Record<(typeof ORDER)[number], Set<number>>;
    const next = check.held.includes(n) ? undefined : ORDER[ORDER.findIndex((x) => sets[x].has(n)) + 1]; // 없으면(-1) 틀림부터, 안 풂 다음은 맞음
    const out = { ...text };
    for (const x of ORDER) { sets[x].delete(n); if (x === next) sets[x].add(n); out[x] = formatNumbers(sets[x]); }
    // 눌러 보는 동안 범위가 줄어 칸이 사라지지 않게 지금 보이는 칸을 그대로 둔다
    change({ text: out, keep: check.solved, right: [...(entry.right ?? []).filter((x) => x !== n), ...(next ? [] : [n])] });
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
      if (exam && !sheet) usedExam(exam.textbook);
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
    <Card id="entry" title={`${fullName(student!)} · ${subject} ${editing ? '기록 고치기' : '번호 넣기'}`} right={exam
      ? `${known.size}문항 · ${exam.subjects.map((s) => `${subjectOf(s.textbook)} ${s.count}`).join(', ')}`
      : `${book!.name} · 1-${known.size}번`}>
      <div className="entry"><label className="field"><span>푼 날짜</span><input type="date" id="date" value={entry.date} onChange={(e) => change({ date: e.target.value })} /></label>
      {BOXES.map(([b, label, hint]) => (
        <label className={`field f-${b}`} key={b}><span>{label}</span><input type="text" name={b} value={text[b]} placeholder={hint || undefined} autoComplete="off" aria-invalid={active && check.errors.some((e) => e.box === b)} onChange={(e) => type(b, e.target.value)} /></label>
      ))}</div>
      <div aria-live="polite">{active && <>
        {dateBad && <div className="msg bad">푼 날짜를 넣어 주세요.</div>}
        {check.errors.map((e) => <Issue key={e.message} issue={e} onFix={(fix) => change({ text: fixEntry(text, fix) })} />)}
        {notes.map((n) => <div className="msg note" key={n}>{n}</div>)}
      </>}</div>
      {!exam && (check.solved.length > 0 ? <p className="muted range">이 범위로 셉니다: <b>{formatNumbers(check.solved)}</b></p>
        : <p className="muted">틀린 번호나 세모만 넣으면 푼 범위는 저절로 잡힙니다. 다 맞은 것은 넣지 않아도 됩니다.</p>)}
      {check.solved.length > 0 && <div>
        <p className="counts">{(Object.keys(count) as (keyof typeof count)[]).filter((m) => count[m] || m !== 'skip').map((m) => <span key={m}>{MARK[m][0]} {MARK[m][1]} {count[m]}</span>)}</p>
        <details className="fold" open={unfold ?? check.solved.length <= FOLD}><summary onClick={(e) => { e.preventDefault(); setUnfold(!(unfold ?? check.solved.length <= FOLD)); }}>번호 칸 {check.solved.length}개</summary><div className="grid" title="누를 때마다 맞음 → 틀림 → 세모 → 안 풂">{check.solved.map((n) => { const m = mark(n); return <button type="button" key={n} className={`cell r-${m}`} aria-label={`${n}번 ${MARK[m][1]}`} onClick={() => cycle(n)}><b>{n}</b>{MARK[m][0]} {MARK[m][1]}</button>; })}</div></details></div>}
      {failed && <div className="msg bad" role="alert"><b>저장하지 못했습니다.</b> {failed}</div>}
      {/* 넣은 것이 있을 때만 화면 아래에 붙는다. 처음 화면에서는 번호 칸을 가리지 않게 */}
      <div className={`row save ${dirty || editing ? 'held' : ''}`}>
        <button type="button" className="btn main" id="save" disabled={blocked || busy} onClick={() => void save()}>{busy ? '잠깐만요' : `${subject} ${editing ? '고친 대로 저장' : '저장'}`}</button>
        {editing && <button type="button" className="btn plain" onClick={() => { setFailed(''); clear(); }}>고치기 그만두기</button>}
      </div>
    </Card>
    <PastSessions onEdit={() => { setFailed(''); setSaved(null); }} onRemoved={(id) => { if (saved?.id === id) setSaved(null); }} />
  </>;
}

/** 고치는 기록에서 저절로 잡히는 범위 밖에 있는 번호(전에 범위를 손으로 적은 기록). 고쳐도 사라지지 않게 */
const extraOf = (x: Session, known: ReadonlySet<number>) => { const auto = new Set(autoRange([...x.wrong, ...x.retry], known)); return x.solved.filter((n) => !auto.has(n)); };

const Issue = ({ issue, onFix }: { issue: EntryIssue; onFix: (fix: NonNullable<EntryIssue['fix']>) => void }) => (
  <div className="msg bad"><span>{issue.message}</span>{issue.fix && <button type="button" className="btn small plain" onClick={() => onFix(issue.fix!)}>{FIX[issue.fix]}</button>}</div>
);

/** 방금 넣은 기록에서 바로 오답노트로 */
function SavedCard({ session: s }: { session: Session }) {
  const { subjectOf, withRetry } = useTracking(), kind = kindOf(s.textbook), fromExam = isExam(kind) || kind === 'sheet', numbers = [...s.wrong, ...(withRetry ? s.retry : [])];
  return <Card title="방금 저장한 기록" right={`${subjectOf(s.textbook)} · ${shortDate(s.date)}`}>
    {!s.wrong.length && !s.retry.length ? <p className="muted">{fromExam ? '틀림과 세모가 없습니다.' : '틀림과 세모가 없어 오답노트로 만들 번호가 없습니다.'}</p> : <>
      <div className="numbers">{s.wrong.length > 0 && <div><span className="level">╱ 틀림 {s.wrong.length}</span>{formatNumbers(s.wrong)}</div>}{s.retry.length > 0 && <div className={withRetry ? '' : 'off'}><span className="level">△ 세모 {s.retry.length}</span>{formatNumbers(s.retry)}</div>}</div>
      {fromExam ? <p className="muted">{kind === 'sheet' ? '원래 문항으로 바꿔 오답분석에 더했습니다.' : '시험 문항은 오답노트로 뽑지 못합니다.'} <a href="#weak">오답분석 보기</a></p>
        : <div className="row"><NoteButtons textbook={s.textbook} numbers={numbers} /><RetryToggle count={s.retry.length} /></div>}</>}
  </Card>;
}

const spanText = (numbers: number[]) => { const t = formatNumbers(numbers); return t.length > 30 ? `${numbers[0]}-${numbers.at(-1)}번 안에서` : `${t}번`; };

function PastSessions({ onEdit, onRemoved }: { onEdit?: () => void; onRemoved?: (id: string) => void }) {
  const { sheetOf, store, view, period, student, books, exams, guard, leaveEntry, setBook, ask, write, entry, say, subjectOf } = useTracking();
  const list = store.sessions.filter((s) => s.schoolYear === period.schoolYear && s.grade === period.grade).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const edit = (x: Session) => guard(async () => {
    const at = bookOf(books, x.textbook) ?? examOf(exams, x.textbook), sheet = sheetOf(x.textbook);
    if (!at && !sheet) throw new Error('이 기록의 교재나 시험 자료를 찾을 수 없습니다.');
    if (!await leaveEntry()) return;
    setBook(x.textbook);
    onEdit?.();
    entry.set({ id: x.id, date: x.date, editing: x, keep: at ? extraOf(x, at.known) : [], text: Object.fromEntries(BOXES.map(([b]) => [b, formatNumbers(x[b])])) as EntryText });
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
  return <Card title="지난 기록" right={`${view.year} ${view.grade} · ${list.length}번`}>
    {!list.length ? <p className="muted">아직 저장한 기록이 없습니다.</p> : <table className="stack past"><thead><tr><th>날짜</th><th>{list.some((x) => isExam(kindOf(x.textbook)) || sheetOf(x.textbook)) ? '과목·시험' : '과목'}</th><th>푼 범위</th><th className="n">문항</th><th className="n" aria-label="틀림">╱</th><th className="n" aria-label="세모">△</th><th aria-label="고치기와 지우기" /></tr></thead><tbody>
      {list.map((x) => <tr key={x.id}><td className="half"><b>{shortDate(x.date)}</b></td><td className="half">{subjectOf(x.textbook)}{fromNote(x.id) && <small className="from">오답노트에서</small>}</td><td className="span">{spanText(x.solved)}</td><td className="n half" data-name="푼 문항">{x.solved.length - x.skipped.length}</td><td className="n half" data-name="╱">{x.wrong.length}</td><td className="n half" data-name="△">{x.retry.length}</td>
        <td className="n"><button type="button" className="btn plain small" onClick={() => edit(x)}>고치기</button> <button type="button" className="btn danger small" onClick={() => remove(x)}>지우기</button></td></tr>)}</tbody></table>}
  </Card>;
}
