'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { BOOKS, bookFor } from '@/lib/tracking/books';
import { examBase, isExam, KIND_NAME, keyOf, kindOf, shortName, wholeKnown, type Exam, type Kind } from '@/lib/tracking/exams';
import { inputNumbers, isPaged, listNumbers, readNumbers, sayNumber, sayNumbers, showNumbers } from '@/lib/tracking/numbers';
import { FIRST_DATE, FIRST_SCHOOL_YEAR } from '@/lib/tracking/settings';
import { autoRange, checkEntry, eventsOf, fromNote, fullName, isDate, isFilled, missedIn, sameDayOverlap, samePeriod, schoolYearOf, type EntryText, type RecordInput, type Session, type Store } from '@/lib/tracking/records';
import { sheetBook } from '@/lib/tracking/sheets';
import { readOpen, saveOpen } from '@/lib/tracking/use';
import { wrongMarks, type LogItem } from '@/lib/tracking/wrong-types';
import { bookOf, examOf, moreIn } from './client';
import { ExamPicker } from './exam-picker';
import { Card, FoldCard, MARK, Pick, shortDate, Split, Tabs, today } from './parts';
import { subjectColor } from './subject-color';
import { Chooser, NoteButtons, useTracking } from './tracking-app';
import { Wrong } from './wrong-log';

type Entry = { /** 새 기록의 id. 저장이 될 때까지 같아서, 답을 못 받아 다시 눌러도 한 번만 들어간다 */ id: string; date: string; text: EntryText; editing: Session | null; /** 저절로 잡힌 범위 말고도 푼 것으로 둘 번호(번호 칸을 눌러 본 것, 고치는 기록에 있던 것) */ keep?: number[]; /** 번호 칸에서 맞음으로 바꾼 번호 */ right?: number[]; /** '모두 맞음'을 고른 시험. 다른 시험으로 옮기면 저절로 풀린다 */ allRight?: string };
const fresh = (date = today()): Entry => ({ id: crypto.randomUUID(), date, text: { wrong: '', skipped: '' }, editing: null });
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

/** 번호 칸이 이보다 많으면 접어 둔다. 안 풂은 입력 칸이 없어 이 칸을 눌러서만 바꾼다 */
const FOLD = 100;
const ORDER = ['wrong', 'skipped'] as const;

export function RecordPage() {
  const { student, view, store, books, setBook, openKind, subjectNow, book, exam, sheets } = useTracking(), kind = kindOf(view.textbook), more = moreIn(books);
  const mine = sheets.filter((s) => s.schoolYear === view.year).toReversed();
  const choose = (k: Kind) => (k === 'sheet' ? setBook(sheetBook(mine[0].id)) : isExam(k) ? openKind(k) : setBook(bookFor(k === 'synergy' ? BOOKS : more, subjectNow(), store.sessions)));
  return <Split side={<>
    <Chooser />
    {student && <Pick label="자료" value={kind} options={KINDS.filter((k) => (k !== 'gojaengi' || more.length > 0) && (k !== 'sheet' || mine.length > 0)).map((k) => ({ value: k, label: KIND_NAME[k] }))} onChange={(k) => choose(k as Kind)} />}
    {/* 과목을 바꿔도 적던 번호는 그대로 두고 새로 고른 책 기준으로 다시 확인한다 */}
    {student && (isExam(kind) ? <ExamPicker key={`${kind} ${student.id} ${view.grade}`} kind={kind} onPick={setBook} />
      : kind === 'sheet' ? <Pick label="유사문제" value={view.textbook} options={mine.map((s) => ({ value: sheetBook(s.id), label: `${s.title} · ${shortDate(s.date)}` }))} onChange={setBook} />
      : <Pick label="과목" value={view.textbook} options={(kind === 'synergy' ? BOOKS : more).map((b) => ({ value: b.textbook, label: b.subject }))} onChange={setBook} />)}
  </>}>
    {!student ? <p className="muted">오답노트를 만들면 학생이 저절로 등록됩니다.</p> : book || exam ? <EntryCards /> : <PastSessions />}
  </Split>;
}

function EntryCards() {
  const { sheetOf, student, view, store, period, book, exam, entry: { now: entry, dirty, set, clear }, write, say, busy, subjectOf, nameOf } = useTracking();
  const [failed, setFailed] = useState('');
  const [saved, setSaved] = useState<Session | null>(null);
  const saving = useRef(false), [unfold, setUnfold] = useState<boolean>();
  const { editing } = entry, known = (exam ?? book)!.known, subject = subjectOf(view.textbook), sheet = sheetOf(view.textbook);
    /** whole = 모든 번호가 푼 범위(시험·문제지). parts = 교과서변형: 번호가 '20쪽 8번'이고 칸을 단원으로 나눈다 */
  const whole = !!exam && wholeKnown(view.textbook), parts = exam?.parts, paged = isPaged(view.textbook), tell = (list: Iterable<number>) => sayNumbers(view.textbook, list);
  const { text } = entry, allRight = whole && !editing && entry.allRight === view.textbook;

  const all = store as unknown as Store; // 고른 학생의 기록만 들어 있다
  /** 전에 틀린 번호는 범위 안에 있다고 '맞음'으로 치지 않는다. 고칠 때는 그 기록에서 빠져 있던 번호도 그렇다 */
  const doubt = useMemo(() => {
    const out = whole ? new Set<number>() : missedIn(all.sessions, view.textbook, entry.date, editing?.id);
    if (editing) {
      const marks = new Set([...editing.wrong, ...editing.skipped]);
      for (const n of editing.solved) if (!marks.has(n)) out.delete(n);
      for (const n of whole ? known : autoRange(editing.wrong, known, parts)) if (!editing.solved.includes(n)) out.add(n);
    }
    return out;
  }, [all, whole, parts, view.textbook, entry.date, editing, known]);
  const check = checkEntry(text, known, { whole, textbook: view.textbook, parts, ...(sheet ? { where: '이 문제지' } : {}), keep: entry.keep, right: entry.right, missed: doubt }), early = isDate(entry.date) && entry.date < FIRST_DATE, dateBad = early || !isDate(entry.date), notes = allRight ? [] : [...check.notices];
  /** 저장할 것이 있는지. 시험은 처음부터 모든 번호가 범위라 넣은 것이 없을 때 저장되면 '모두 맞음'이 된다 */
  const filled = !!editing || isFilled(check, allRight), active = filled || (dirty && check.errors.length > 0);
  if (!editing && check.held.length) notes.push(`전에 틀린 ${tell(check.held)}은 안 푼 것으로 두었습니다. 이번에 맞혔으면 번호 칸을 눌러 주세요.`);
  if (!dateBad && schoolYearOf(entry.date) !== view.year) notes.push(`날짜는 ${entry.date.slice(0, 4)}년인데 ${view.year} ${view.grade} 기록으로 저장됩니다.`);
  if (!dateBad && entry.date > today()) notes.push('아직 오지 않은 날짜입니다.');
  const again = dateBad ? [] : sameDayOverlap(all, { studentId: student!.id, date: entry.date, textbook: view.textbook, solved: check.solved, skipped: check.skipped }, editing?.id);
  const before = exam && whole && !editing && all.sessions.find((x) => examBase(x.textbook) === examBase(exam.textbook) && x.date !== entry.date);
  if (again.length) notes.push(`같은 날 ${nameOf(view.textbook)} ${tell(again)} 기록이 이미 있습니다. 저장하면 다시 푼 것으로 새로 쌓입니다. 잘못 적은 것이면 아래 지난 기록에서 고치기를 눌러 주세요.`);
  else if (before) notes.push(`이 ${sheet ? '문제지는' : '시험은'} ${shortDate(before.date)}에 넣은 기록이 있습니다. 저장하면 다시 푼 것으로 새로 쌓입니다.`);
  const untyped = (exam ?? book)!.untyped.filter((n) => check.solved.includes(n) && !check.skipped.includes(n));
  if (untyped.length && book) notes.push(`${tell(untyped)}(${untyped.length}문항)은 유형 정보가 없어 유사문제 풀기에는 나오지 않습니다.`);
  else if (untyped.length) notes.push(`${tell(untyped)}은 유형 자료가 없어 오답분석에는 나오지 않습니다.`);
  const blocked = !filled || dateBad || check.errors.length > 0 || !check.solved.length;

  const [w, k] = [new Set(check.wrong), new Set(check.skipped)];
  const inRange = new Set(check.solved);
  const mark = (n: number) => (k.has(n) ? 'skip' : w.has(n) ? 'wrong' : 'right');
  /** 적은 것이 있을 때만 맞음을 적는다. 시험은 처음부터 번호가 모두 나와 있어, 적기 전에 다 맞은 것처럼 보인다 */
  const told = !!editing || allRight || dirty;
  const count = { right: 0, wrong: 0, skip: 0 };
  check.solved.forEach((n) => count[mark(n)]++);

  const change = (next: Partial<Entry>) => { setFailed(''); set({ ...entry, allRight: undefined, ...next }); };
  /** 번호를 고쳐 적으면 범위도 다시 잡는다 */
  const type = (wrong: string) => change({ text: { ...text, wrong }, keep: editing ? extraOf(editing, known, parts) : [] });
  function cycle(n: number) {
    const sets = Object.fromEntries(ORDER.map((x) => [x, new Set(readNumbers(view.textbook, text[x], known).numbers)])) as Record<(typeof ORDER)[number], Set<number>>;
    let next: (typeof ORDER)[number] | undefined = check.held.includes(n) ? undefined : ORDER[ORDER.findIndex((x) => sets[x].has(n)) + 1]; // 없으면(-1) 틀림부터, 안 풂 다음은 맞음
    // 교과서변형은 안 푼 번호도 칸이 있다. 틀림을 빼면 범위에서 나가는 번호는 안 풂을 거치지 않고 바로 빈칸으로
    if (paged && next === 'skipped' && !entry.keep?.includes(n) && !autoRange([...sets.wrong].filter((x) => x !== n), known, parts).includes(n)) next = undefined;
    const out = { ...text };
    for (const x of ORDER) { sets[x].delete(n); if (x === next) sets[x].add(n); out[x] = inputNumbers(view.textbook, sets[x]); }
    // 눌러 보는 동안 범위가 줄어 칸이 사라지지 않게 지금 보이는 칸을 그대로 둔다
    change({ text: out, keep: paged ? entry.keep : check.solved, right: [...(entry.right ?? []).filter((x) => x !== n), ...(next || (paged && !doubt.has(n)) ? [] : [n])] });
  }
  async function save() {
    if (blocked || saving.current) return;
    saving.current = true; // 두 번 눌러 두 번 저장되지 않게
    setFailed('');
    const input: RecordInput = {
      studentId: student!.id, ...period, date: entry.date, textbook: view.textbook, solved: check.solved, wrong: check.wrong, skipped: check.skipped,
      // PDF 에서 읽은 기록을 고칠 때는 읽은 방법과 ✓ 였던 번호를 그대로 둔다
      method: editing?.method ?? 'typed', ...(editing?.ticked ? { ticked: editing.ticked } : {}),
    };
    try {
      await write(editing ? { op: 'record-edit', id: editing.id, rev: editing.rev, input } : { op: 'record-add', id: entry.id, input });
      setSaved({ ...input, id: editing?.id ?? entry.id, skipped: check.skipped, createdAt: '' });
      clear(entry.date);
      scrollTo(0, 0);
      say(`${fullName(student!)} ${nameOf(view.textbook)} ${shortDate(entry.date)} 기록을 저장했습니다. 틀린 문제 ${check.wrong.length}개`);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : '');
    } finally {
      saving.current = false;
    }
  }

  return <>
    {saved && saved.studentId === student!.id && <SavedCard session={saved} />}
    <Card id="entry" title={`${subject} ${editing ? '기록 고치기' : '번호 넣기'}`} right={parts ? `${known.size}문항` : exam
      ? `${known.size}문항 · ${exam.subjects.map((s) => `${subjectOf(s.textbook)} ${s.count}`).join(', ')}`
      : `${book!.name} · 1-${known.size}번`}>
      <div className={`entry ${whole && !editing ? 'plus' : ''}`}><label className="field"><span>푼 날짜</span><input type="date" id="date" min={FIRST_DATE} value={entry.date} onChange={(e) => change({ date: e.target.value, allRight: entry.allRight })} /></label>
        <label className="field"><span>틀린 번호</span><input type="text" name="wrong" value={text.wrong} placeholder={paged ? '예) 54-8, 54-10~12' : '예) 3, 7, 12-15'} autoComplete="off" aria-invalid={active && check.errors.some((e) => e.box === 'wrong')} onChange={(e) => type(e.target.value)} /></label>
        {whole && !editing && <label className="check"><input type="checkbox" name="all-right" checked={allRight} disabled={dirty} onChange={(e) => change({ allRight: e.target.checked ? view.textbook : undefined })} /> 모두 맞음</label>}</div>
      <div aria-live="polite">{early && <div className="msg bad">{FIRST_SCHOOL_YEAR}년 1월 1일부터 푼 것만 넣을 수 있습니다.</div>}{active && <>
        {dateBad && !early && <div className="msg bad">푼 날짜를 넣어 주세요.</div>}
        {check.errors.map((e) => <div className="msg bad" key={e.message}>{e.message}</div>)}
        {notes.map((n) => <div className="msg note" key={n}>{n}</div>)}
      </>}</div>
      {!whole && (check.solved.length > 0 ? <p className="muted range">이 범위로 셉니다: <b>{listNumbers(view.textbook, check.solved)}</b></p>
        : <p className="muted">틀린 번호만 넣으면 푼 범위는 저절로 잡힙니다. 다 맞은 것은 넣지 않아도 됩니다.</p>)}
      {(parts || check.solved.length > 0) && <div>
        {told && check.solved.length > 0 && <p className="counts">{(Object.keys(count) as (keyof typeof count)[]).filter((m) => count[m] || m !== 'skip').map((m) => <span key={m}>{MARK[m][0]} {MARK[m][1]} {count[m]}{m === 'skip' && <small> ({showNumbers(view.textbook, check.skipped)})</small>}</span>)}</p>}
        {parts ? <PartCells parts={parts} subject={exam.subjects[0]?.textbook ?? ''} wrong={w} markOf={(n) => (told && inRange.has(n) ? mark(n) : undefined)} onPick={cycle} /> : <details className="fold" open={unfold ?? check.solved.length <= FOLD}><summary onClick={(e) => { e.preventDefault(); setUnfold(!(unfold ?? check.solved.length <= FOLD)); }}>번호 칸 {check.solved.length}개 <small>누르면 틀림 → 안 풂</small></summary><div className="grid">{check.solved.map((n) => { const m = mark(n); return <button type="button" key={n} className={`cell r-${m}`} aria-label={told ? `${n}번 ${MARK[m][1]}` : `${n}번`} onClick={() => cycle(n)}><b>{n}</b>{told && <>{MARK[m][0]} {MARK[m][1]}</>}</button>; })}</div></details>}</div>}
      {failed && <div className="msg bad" role="alert"><b>저장하지 못했습니다.</b> {failed}</div>}
      {/* 넣은 것이 있을 때만 화면 아래에 붙는다. 처음 화면에서는 번호 칸을 가리지 않게 */}
      <div className={`row save ${dirty || filled ? 'held' : ''}`}>
        <button type="button" className="btn main" id="save" disabled={blocked || busy} onClick={() => void save()}>{busy ? '잠깐만요' : `${subject} ${editing ? '고친 대로 저장' : '저장'}`}</button>
        {editing && <button type="button" className="btn plain" onClick={() => { setFailed(''); clear(); }}>고치기 그만두기</button>}
      </div>
    </Card>
    {/* 지난 기록을 보라고 알릴 때는 접혀 있어도 편다 */}
    <PastSessions show={(active && again.length > 0) || failed.includes('지난 기록')} onEdit={() => { setFailed(''); setSaved(null); }} onRemoved={(id) => { if (saved?.id === id) setSaved(null); }} />
  </>;
}

/** 교과서변형의 번호 칸: 단원을 고르면 그 단원의 번호가 모두 나온다(범위 밖은 빈칸). 처음에는 틀린 번호가 있는 첫 단원 */
function PartCells({ parts, subject, wrong, markOf, onPick }: { parts: NonNullable<Exam['parts']>; subject: string; wrong: ReadonlySet<number>; markOf: (n: number) => keyof typeof MARK | undefined; onPick: (n: number) => void }) {
  const [picked, setPicked] = useState(''), missed = (list: number[]) => list.filter((n) => wrong.has(n)).length, style = { '--subject': subjectColor(shortName(subject)) } as CSSProperties;
  const [name, list] = parts.find(([p]) => p === picked) ?? parts.find(([, l]) => missed(l)) ?? parts[0];
  return <div className="part-cells">
    <Tabs label="단원" panel="part" items={parts.map(([p, l]) => ({ id: p, name: p, note: missed(l) ? String(missed(l)) : '', style }))} value={name} onPick={setPicked} />
    <div className="grid" id="part" role="tabpanel" aria-labelledby={`tab-${name}`}>{list.map((n) => { const m = markOf(n), say = sayNumber('tb', n); return <button type="button" key={n} className={`cell ${m ? `r-${m}` : ''}`} aria-label={m ? `${say} ${MARK[m][1]}` : say} onClick={() => { setPicked(name); onPick(n); }}><b>{say}</b>{m && <>{MARK[m][0]} {MARK[m][1]}</>}</button>; })}</div>
  </div>;
}

/** 고치는 기록에서 저절로 잡히는 범위 밖에 있는 번호(전에 범위를 손으로 적은 기록). 고쳐도 사라지지 않게 */
const extraOf = (x: Session, known: ReadonlySet<number>, parts?: Exam['parts']) => { const auto = new Set(autoRange(x.wrong, known, parts)); return x.solved.filter((n) => !auto.has(n)); };

/** 방금 넣은 기록에서 바로 오답노트로 */
function SavedCard({ session: s }: { session: Session }) {
  const { nameOf } = useTracking(), kind = kindOf(s.textbook), fromExam = isExam(kind) || kind === 'sheet';
  return <Card title="방금 저장한 기록" right={`${nameOf(s.textbook)} · ${shortDate(s.date)}`}>
    {!s.wrong.length ? <p className="muted">{fromExam ? '틀린 번호가 없습니다.' : '틀린 번호가 없어 오답노트로 만들 번호가 없습니다.'}</p> : <>
      <div className="numbers"><span className="level">틀린 문제 {s.wrong.length}개</span>{listNumbers(s.textbook, s.wrong)}</div>
      {fromExam ? <p className="muted">{kind === 'sheet' ? '원래 문항으로 바꿔 오답분석에 더했습니다. ' : kind === 'tb' ? '' : '시험 문항은 오답노트로 뽑지 못합니다. '}<a href="#weak">오답분석 보기</a></p>
        : <div className="row"><NoteButtons textbook={s.textbook} numbers={s.wrong} count /></div>}</>}
  </Card>;
}

/** show = 이 카드를 보라는 안내가 떠 있음. 그때 저절로 편 것은 기억하지 않는다 */
function PastSessions({ show = false, onEdit, onRemoved }: { show?: boolean; onEdit?: () => void; onRemoved?: (id: string) => void }) {
  const { sheetOf, sheetKeys, link, store, view, period, student, books, exams, guard, leaveEntry, setBook, ask, write, entry, say, nameOf } = useTracking();
  const [open, setOpen] = useState(() => show || readOpen(localStorage, 'past')), [told, setTold] = useState(show);
  if (show !== told) { setTold(show); if (show) setOpen(true); }
  /** 또 틀림은 보고 있는 학년에서, 나중에 맞힘은 다음 학년까지 센다. 시너지와 시험의 똑같은 문제는 한 문제로 */
  const marks = useMemo(() => {
    const count = (sessions: Session[]) => link(eventsOf(sessions, sheetKeys));
    return wrongMarks([...books.values()].map((b) => b.catalog), count(store.sessions.filter((s) => samePeriod(s, { schoolYear: view.year, grade: view.grade }))), count(store.sessions));
  }, [store, books, link, sheetKeys, view.year, view.grade]);
  /** 적은 번호 그대로(문제지는 문제지 번호) */
  const missed = (x: Session) => x.wrong.map((number): LogItem => {
    const key = sheetKeys.get(x.textbook)?.get(number) ?? keyOf(x.textbook, number), { nth = 1, later = false } = marks.get(x.id)?.get(key) ?? {};
    return { problem: { number, textbook: x.textbook } as LogItem['problem'], nth, later };
  });
  const list = store.sessions.filter((s) => samePeriod(s, period)).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const edit = (x: Session) => guard(async () => {
    const exam = examOf(exams, x.textbook), at = bookOf(books, x.textbook) ?? exam, sheet = sheetOf(x.textbook);
    if (!at && !sheet) throw new Error('이 기록의 교재나 시험 자료를 찾을 수 없습니다.');
    if (!await leaveEntry()) return;
    setBook(x.textbook);
    onEdit?.();
    entry.set({ id: x.id, date: x.date, editing: x, keep: at ? extraOf(x, at.known, exam?.parts) : [], text: Object.fromEntries(ORDER.map((b) => [b, inputNumbers(x.textbook, x[b])])) as EntryText });
    setTimeout(() => document.getElementById('entry')?.scrollIntoView());
  });
  const remove = (x: Session) => guard(async () => {
    if (!await ask('기록 지우기', `${fullName(student!)} ${nameOf(x.textbook)} ${shortDate(x.date)} 기록(틀린 문제 ${x.wrong.length}개)을 지웁니다.`, '지우기', true)) return;
    await write({ op: 'record-remove', id: x.id, rev: x.rev, studentId: x.studentId });
    if (entry.now.editing?.id === x.id) entry.clear();
    onRemoved?.(x.id);
    const { id, rev: _rev, createdAt, updatedAt: _updatedAt, ...input } = x;
    say('기록을 지웠습니다.', { undo: () => guard(() => write({ op: 'record-add', id, input, createdAt })) });
  });
  /** 문항 수가 정해진 것. 교재의 푼 문항 수는 어림이라 보이지 않는다 */
  const whole = (x: Session) => !!sheetOf(x.textbook) || (kindOf(x.textbook) !== 'sheet' && wholeKnown(x.textbook));
  return <FoldCard id="past" title="지난 기록" right={`${view.year} ${view.grade} · ${list.length}번`} open={open} onToggle={() => { setOpen(!open); saveOpen(localStorage, 'past', !open); }}>
    {!list.length ? <p className="muted">아직 저장한 기록이 없습니다.</p> : <table className="stack past"><thead><tr><th>날짜</th><th>자료</th><th>틀린 번호</th><th className="n">틀린 개수</th><th aria-label="고치기와 지우기" /></tr></thead><tbody>
      {list.map((x) => <tr key={x.id}><td className="half"><b>{shortDate(x.date)}</b></td><td className="half">{nameOf(x.textbook)}{fromNote(x.id) && <small className="from">오답노트에서</small>}</td><td className="span"><Wrong items={missed(x)} unit="번" /></td><td className="n half">{whole(x) && `${x.solved.length - x.skipped.length}문항 중 `}<b>{x.wrong.length}개</b></td>
        <td className="n"><button type="button" className="btn plain small" onClick={() => edit(x)}>고치기</button> <button type="button" className="btn danger small" onClick={() => remove(x)}>지우기</button></td></tr>)}</tbody></table>}
  </FoldCard>;
}
