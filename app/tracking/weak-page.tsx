'use client';

import { useEffect, useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { BOOKS } from '@/lib/tracking/books';
import { shortUnit, type Catalog, type Problem } from '@/lib/tracking/catalog';
import { isExam, KIND_NAME, keyName, kindOf, problemName, shortName, type Kind } from '@/lib/tracking/exams';
import { formatNumbers } from '@/lib/tracking/numbers';
import { pickSet, practiceFor, redoList } from '@/lib/tracking/recommend';
import { eventsOf, fullName, periodsOf, samePeriod, type Event, type Result } from '@/lib/tracking/records';
import { DIFFICULTIES } from '@/lib/tracking/settings';
import { counted, drawFrom, FROM_NAME, inSubject, PART_NAME, partOf, partsIn, type From, type Part } from '@/lib/tracking/use';
import { wrongTypes, type WrongItem, type WrongSummary, type WrongType } from '@/lib/tracking/wrong-types';
import { call, light, type Books } from './client';
import { Card, Checks, MARK, MathText, Pick, PrescriptionBody, shortDate, Split } from './parts';
import { SheetMaker, SheetList } from './sheet-maker';
import { subjectColor } from './subject-color';
import { Chooser, CopyButton, NoteButtons, useTracking } from './tracking-app';

/** 이번에 풀 번호와 유사문제를 고를 때 처음에 넣는 유형 수(많이 틀린 것부터) */
const TOP = 3;
/** events = 보고 있는 학년, mine = 모든 학년(둘 다 켜 둔 자료만). all = 끈 자료까지 모두(안 푼 문제를 고를 때만) */
type Scope = { catalog: Catalog; events: Event[]; mine: Event[]; all: Event[] };
const typeInfo = (books: Books, code: string) => [...books.values()].map((b) => b.catalog.types.get(code)).find(Boolean);

/** 학생이나 학년을 바꾸면 고른 과목과 펼친 것을 처음으로 되돌린다. */
export function WeakPage() {
  const { view } = useTracking();
  return <Weak key={`${view.studentId}${view.year}${view.grade}`} />;
}

function Weak() {
  const { student, store, view, move, books, exams, link, use, setUse, sheetKeys } = useTracking();
  const sessions = useMemo(() => store.sessions.filter((s) => samePeriod(s, { schoolYear: view.year, grade: view.grade })), [store, view.year, view.grade]);
  const whole = useMemo(() => eventsOf(sessions, sheetKeys), [sessions, sheetKeys]);
  // 켜 둔 자료의 기록만 남긴 뒤에 같은 문제를 잇는다(모의고사만 볼 때 시너지에서 푼 것이 끼어들지 않게)
  const events = useMemo(() => link(eventsOf(counted(sessions, use), sheetKeys)), [sessions, use, link, sheetKeys]);
  /** 다시 풀 문항·안 푼 문항은 지난 학년에 푼 것까지 보고 고른다. */
  const mine = useMemo(() => link(eventsOf(counted(store.sessions, use), sheetKeys)), [store, use, link, sheetKeys]);
  const all = useMemo(() => link(eventsOf(store.sessions, sheetKeys)), [store, link, sheetKeys]);
  // 시험 한 번이 여러 과목에 걸칠 수 있어 문항으로 과목을 찾는다. 자료를 꺼도 과목은 그대로 두어 다시 켤 수 있게 한다
  const list = useMemo(() => BOOKS.map((b) => b.textbook).filter((t) => { const { catalog } = books.get(t)!; return whole.some((e) => inSubject(catalog, e)); }), [whole, books]);
  const lost = (Object.keys(KIND_NAME) as Kind[]).filter((k) => sessions.some((s) => kindOf(s.textbook) === k)).flatMap((k) => { const x = isExam(k) ? exams[k] : undefined; return x && 'error' in x ? [`${KIND_NAME[k]} 자료를 읽지 못해 그 기록은 빼고 보였습니다. ${x.error}`] : []; });
  const [picked, setPicked] = useState<string>();
  const rows = useMemo(() => list.map((t): Row => {
    const { catalog } = books.get(t)!;
    return { textbook: t, result: wrongTypes(catalog, events, mine), redo: redoList(catalog, events, mine).length };
  }), [list, books, events, mine]);
  // 처음에는 오답 유형이 가장 많은 과목(같으면 다시 풀 문제가 많은 과목)
  const row = rows.find((x) => x.textbook === picked) ?? rows.toSorted((a, b) => b.result.types.length - a.result.types.length || b.redo - a.redo)[0];
  const scope = row?.textbook, subject = scope ? books.get(scope)!.catalog : undefined;
  const parts = subject ? partsIn(subject, whole) : (Object.keys(PART_NAME) as Part[]).filter((k) => sessions.some((s) => partOf(s.textbook) === k));
  const off = parts.filter((k) => use.off.includes(k));
  const { subjectOf } = useTracking();
  const periods = student ? periodsOf(light(store), student) : [];

  return <Split side={<>
    <Chooser />
    {student && periods.length > 1 && <Pick label="기록이 있는 해" value={`${view.year} ${view.grade}`} options={periods.map((p) => ({ value: `${p.schoolYear} ${p.grade}`, label: `${p.schoolYear} ${p.grade}` }))} onChange={(v) => { const p = periods.find((x) => `${x.schoolYear} ${x.grade}` === v)!; move({ year: p.schoolYear, grade: p.grade }); }} />}
    {student && (parts.length > 1 || off.length > 0) && <Checks label="셀 자료" items={parts.map((k) => ({ value: k, label: PART_NAME[k], on: !off.includes(k) }))} onToggle={(v) => { const k = v as Part; setPicked(scope); /* 자료를 꺼도 보던 과목에 머문다 */ setUse({ ...use, off: use.off.includes(k) ? use.off.filter((x) => x !== k) : [...use.off, k] }); }} />}
    {student && subject?.more && <Pick label="풀릴 문제" value={use.from} options={(Object.keys(FROM_NAME) as From[]).map((k) => ({ value: k, label: FROM_NAME[k] }))} onChange={(k) => setUse({ ...use, from: k as From })} />}
    {lost.map((x) => <div className="msg bad" key={x}>{x}</div>)}
  </>}>
    {student && (!row ? (sessions.length ? <p className="muted">보여 줄 기록이 없습니다.</p> : <EmptyGuide />) : <>
      {rows.length > 1 && <><Total rows={rows} /><SubjectTabs rows={rows} value={row.textbook} onPick={setPicked} /></>}
      <div className="subject" id="subject" style={colorOf(subjectOf(row.textbook))} {...(rows.length > 1 && { role: 'tabpanel', 'aria-labelledby': `tab-${row.textbook}` })}>
        {row.result.solved + row.redo ? <Subject key={row.textbook} row={row} events={events} mine={mine} all={all} /> : <p className="muted">켜 둔 자료에는 {subjectOf(row.textbook)} 기록이 없습니다.</p>}</div></>)}
  </Split>;
}

function EmptyGuide() {
  const { student, view } = useTracking();
  return <Card title={fullName(student!)} right={`${view.year} ${view.grade}`}><p>아직 기록이 없습니다. <a href="#record">오답입력</a></p></Card>;
}

/** 한 줄짜리 요약: 이름과 수 */
const Stats = ({ items }: { items: [string, number, string?][] }) => <ul className="stats">{items.map(([name, n, more]) => <li key={name}>{name} <b>{n}</b>{more && ` ${more}`}</li>)}</ul>;

type Row = { textbook: string; result: WrongSummary; redo: number };

/** 모든 과목을 더한 수. 과목이 하나면 과목 제목과 같은 수라 나오지 않는다 */
function Total({ rows }: { rows: Row[] }) {
  const { student, view } = useTracking();
  const sum = (get: (x: Row) => number) => rows.reduce((n, x) => n + get(x), 0);
  return <section className="card total" aria-label="전체 요약"><h2>{fullName(student!)} · 전체</h2>
    <Stats items={[['오답 유형', sum((x) => x.result.types.length)], ['다시 풀 문제', sum((x) => x.redo)], ['푼 문항', sum((x) => x.result.solved), `(틀림 ${sum((x) => x.result.wrong)})`]]} />
    <span className="muted">{view.year} {view.grade} · {rows.length}과목</span></section>;
}

/** 과목 탭. 글쇠: ← → Home End */
function SubjectTabs({ rows, value, onPick }: { rows: Row[]; value: string; onPick: (textbook: string) => void }) {
  const { subjectOf } = useTracking();
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = rows.findIndex((x) => x.textbook === value), last = rows.length - 1;
    const to = ({ ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at ? at - 1 : last, Home: 0, End: last } as Record<string, number>)[e.key];
    if (to === undefined) return;
    e.preventDefault(); onPick(rows[to].textbook); (e.currentTarget.children[to] as HTMLElement).focus();
  };
  return <div className="tabs" role="tablist" aria-label="과목" tabIndex={-1} onKeyDown={move}>{rows.map((x) => { const on = x.textbook === value, name = subjectOf(x.textbook); return (
    <button key={x.textbook} type="button" role="tab" id={`tab-${x.textbook}`} aria-selected={on} aria-controls="subject" tabIndex={on ? 0 : -1} style={colorOf(name)} onClick={() => onPick(x.textbook)}><b>{name}</b> <span>오답 유형 {x.result.types.length}</span></button>); })}</div>;
}
const colorOf = (subject: string) => ({ '--subject': subjectColor(subject) }) as CSSProperties;

function Subject({ row: { textbook, result, redo }, events, mine, all }: { row: Row; events: Event[]; mine: Event[]; all: Event[] }) {
  const { student, view, books, subjectOf, use, sheetsOn } = useTracking();
  const { catalog, name } = books.get(textbook)!;
  const at: Scope = { catalog, events, mine, all };
  const cards = (list: WrongType[]) => <div>{list.map((t) => <TypeCard key={t.code} type={t} at={at} />)}</div>;
  const many = result.types.filter((t) => t.wrong > 1), once = result.types.filter((t) => t.wrong === 1), codes = result.types.slice(0, TOP).map((t) => t.code);
  const sets = drawFrom(catalog, use).map(({ name, catalog: c }) => ({ textbook: c.textbook, name, numbers: pickSet(c, all, codes, 4, mine).map((p) => p.number) }));
  const used = partsIn(catalog, events), mixed = used.some((k) => k !== 'synergy');
  const [making, setMaking] = useState<string[] | null>(null);
  const make = (list: string[]) => { setMaking(list); setTimeout(() => document.getElementById('sheet-maker')?.scrollIntoView({ block: 'start' })); };
  const from = mixed ? used.map((k) => PART_NAME[k]).join('·') : name;
  return <>
    <Card title={`${fullName(student!)} · ${subjectOf(textbook)}`} right={`${view.year} ${view.grade} · ${from} · ${result.days}일 기록`}>
      <Stats items={[['오답 유형', result.types.length], ['다시 풀 문제', redo], ['푼 문항', result.solved, `(틀림 ${result.wrong})`]]} />
    </Card>
    <Card id="wrong-types" title="오답 유형" right={result.types.length ? `${result.types.length}개 · 많이 틀린 것부터` : '0개 · 틀린 유형이 없습니다'}>
      {result.types.length > 0 && <>
        {sheetsOn && <div className="row"><button type="button" className="btn main" onClick={() => make(codes)}>유사문제 풀기</button><span className="muted">많이 틀린 유형 {codes.length}개에서 3문항씩. 유형은 넣고 뺄 수 있습니다</span></div>}
        {!sets.some((s) => s.numbers.length) && <p className="muted">고른 교재에는 이 유형의 문항이 없습니다.</p>}
        {sets.map((s) => s.numbers.length > 0 && <div key={s.textbook}><p className="strong">이번에 풀 번호 <span className="muted">{(mixed || catalog.more) && `${s.name} · `}많이 틀린 유형 {codes.length}개에서 4문항씩</span></p>
          <div className="numbers" id={s.textbook === textbook ? 'set' : `set-${s.textbook}`}>{formatNumbers(s.numbers)}</div>
          <div className="row"><NoteButtons textbook={s.textbook} numbers={s.numbers} /><CopyButton numbers={s.numbers} /></div></div>)}
        {many.length > 0 && cards(many)}
        {once.length > 0 && <details className="fold" id="once"><summary>1개 틀린 유형 {once.length}개</summary>{cards(once)}</details>}</>}
      {result.untyped > 0 && <p className="muted">유형 정보가 없는 틀린 문제 {result.untyped}개는 여기에 나오지 않습니다.</p>}
    </Card>
    {making && <SheetMaker key={making.join()} textbook={textbook} types={result.types} start={making} events={all} onClose={() => setMaking(null)} />}
    {sheetsOn && <SheetList subject={catalog.subject} />}
    <RedoCard at={at} />
    <Units result={result} />
  </>;
}

type Issued = { dates: Record<string, string> } | { error: string } | null;
/** 문항마다 마지막으로 오답노트로 뽑은 날(만들기 화면이 남긴 기록을 읽기만) */
function useIssued(textbook: string): Issued {
  const { student, links } = useTracking(), [issued, setIssued] = useState<Issued>(null), id = student!.id;
  useEffect(() => {
    let on = true;
    call<Exclude<Issued, null>>(`issued?student=${id}&textbook=${textbook}`).then((x) => { if (on) setIssued(x); }, (e: Error) => { if (on) setIssued({ error: e.message }); });
    return () => { on = false; };
  }, [id, textbook, links.at]); // 새로 이은 뒤에는 다시 읽는다
  return issued;
}

type Redo = ReturnType<typeof redoList>;
function RedoCard({ at: { catalog, events, mine } }: { at: Scope }) {
  const whole = redoList(catalog, events, mine), exams = whole.filter((r) => isExam(kindOf(r.problem.textbook)));
  const books = [catalog, ...(catalog.more ?? [])].map((c) => ({ textbook: c.textbook, name: c === catalog ? '시너지' : '고쟁이', list: whole.filter((r) => r.problem.textbook === c.textbook) })).filter((b) => b.list.length > 0);
  const extra = whole.filter((r) => r.problem.textbook === 'twin');
  const parts = [...books.map((b) => [b.name, b.list.length] as const), ...(extra.length ? [['유사문제', extra.length] as const] : []), ...(exams.length ? [['시험', exams.length] as const] : [])];
  const plain = parts.length === 1 && !exams.length && books[0].textbook === catalog.textbook; // 시너지뿐이면 이름을 붙이지 않는다
  return <Card id="redo" title="다시 풀 문제" right={parts.length > 1 ? `${whole.length}개 (${parts.map(([name, n]) => `${name} ${n}`).join(', ')})` : `${whole.length}개`}>
    {!whole.length ? <p className="muted">남은 문제가 없습니다.</p>
      : null}
    {books.map((b) => <RedoBook key={b.textbook} textbook={b.textbook} title={plain ? '' : b.name} id={b.textbook === catalog.textbook ? 'issued' : `issued-${b.textbook}`} list={b.list} />)}
    {extra.length > 0 && <div id="redo-extra"><p className="strong">유사문제 <span className="muted">문제지에서 틀린 변형·교과서 문항. 문제지로 다시 뽑습니다</span></p><ExamItems list={extra} /></div>}
    {exams.length > 0 && <div id="redo-exams"><p className="strong">시험 <span className="muted">오답노트로는 못 뽑음</span></p><ExamItems list={exams} /></div>}
  </Card>;
}

/** 교재 하나의 다시 풀 번호와 오답노트로 뽑은 날 */
function RedoBook({ textbook, title, id, list }: { textbook: string; title: string; id: string; list: Redo }) {
  const issued = useIssued(textbook);
  const dates = issued && 'dates' in issued ? issued.dates : {};
  const byDate = Map.groupBy(list.map((r) => r.problem), (p) => dates[p.problemKey] ?? ''), left = (byDate.get('') ?? []).map((p) => p.number), picked = [...byDate.keys()].some(Boolean);
  const numbers = list.map((r) => r.problem.number), some = left.length > 0 && left.length < numbers.length;
  return <div>{title && <p className="strong">{title}</p>}
      <div className="numbers"><span className="level">{MARK.wrong[0]} {MARK.wrong[1]} {numbers.length}</span>{formatNumbers(numbers)}</div>
      <div className="row"><NoteButtons textbook={textbook} numbers={numbers} />{some && <NoteButtons textbook={textbook} numbers={left} label="안 뽑은 것만 만들기" />}<CopyButton numbers={numbers} /></div>
      <div className="issued" id={id}><p className="strong">오답노트로 뽑은 날 <span className="muted">{!issued ? '읽는 중입니다.' : 'error' in issued ? `뽑은 날을 읽지 못했습니다. ${issued.error}` : !picked && '아직 오답노트로 뽑은 문제가 없습니다.'}</span></p>
        {picked && <div className="numbers">{[...byDate].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : b.localeCompare(a))).map(([d, ps]) => <div key={d}><span className="level">{d ? shortDate(d) : '아직 안 뽑음'} ({ps.length}문항)</span>{formatNumbers(ps.map((p) => p.number))}</div>)}</div>}</div>
    </div>;
}

/** 내신·모의고사 문항을 시험마다 묶어 단추로 */
function ExamItems({ list }: { list: { problem: Problem; result: Result }[] }) {
  const { setDialog } = useTracking();
  return [...Map.groupBy(list, (r) => r.problem.textbook)].map(([t, items]) => <div className="exam" key={t}><span>{shortName(t)}</span><div className="row">
    {items.sort((a, b) => a.problem.number - b.problem.number).map(({ problem: p, result }) => <button type="button" key={p.key} className={`item r-${result}`} aria-label={`${problemName(p)} ${MARK[result][1]}`} onClick={() => setDialog(<ProblemView problem={p} onClose={() => setDialog(null)} />)}>{MARK[result][0]} {p.textbook === 'twin' ? p.label : p.number}{p.same && kindOf(p.same) === 'synergy' && <small> = {keyName(p.same)}</small>}</button>)}</div></div>);
}

/** 틀린 문제 번호. 시너지뿐이면 번호만, 다른 자료가 섞이면 어디 것인지 함께 */
function wrongNumbers(items: WrongItem[]): string {
  const books = [...Map.groupBy(items, (i) => i.problem.textbook)], plain = books.length === 1 && kindOf(books[0][0]) === 'synergy';
  return books.map(([t, list]) => t === 'twin' ? list.map((i) => i.problem.label).join(', ') : `${plain ? '' : `${isExam(kindOf(t)) ? shortName(t) : KIND_NAME[kindOf(t)]} `}${formatNumbers(list.map((i) => i.problem.number))}번`).join(' · ');
}

function TypeCard({ type: t, at }: { type: WrongType; at: Scope }) {
  const [open, setOpen] = useState(false), left = t.items.filter((i) => !i.again), again = t.items.filter((i) => i.again);
  return <div className="type-box"><details className="type" onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary><p className="missed"><b>{t.wrong}개 틀림</b><small>푼 {t.solved}문항 중</small></p><h3><MathText>{t.name}</MathText><small>{shortUnit(t.unit)}</small></h3><span className="more" />
      <p className="why">{left.length > 0 && <span>╱ {wrongNumbers(left)}</span>}{again.length > 0 && <span className="muted">○ 다시 맞힘 {wrongNumbers(again)}</span>}</p></summary>
    <div className="inner">{open && <TypeDetail type={t} at={at} />}</div></details><Rx type={t} /></div>;
}

/** 그 유형의 처방. 목록이 한눈에 보이게 모두 접어 둔다. 처방이 없는 유형은 자리도 없다. */
function Rx({ type: t }: { type: WrongType }) {
  const { books } = useTracking(), [open, setOpen] = useState(false);
  const rx = typeInfo(books, t.code)?.prescription;
  if (!rx) return null;
  const before = rx.before.flatMap((c) => { const b = typeInfo(books, c); return b ? [{ name: b.name, unit: shortUnit(b.unit) }] : []; });
  return <details className="rx" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}><summary>처방 <span className="more" /></summary><div className="inner">{open && <PrescriptionBody rx={rx} before={before} />}</div></details>;
}

function TypeDetail({ type: t, at }: { type: WrongType; at: Scope }) {
  const { catalog, mine, all } = at;
  const { setDialog, use } = useTracking();
  const { redo, exams } = practiceFor(catalog, all, t.code, mine), mixed = t.events.some((e) => e.problem.textbook !== catalog.textbook);
  const days = Map.groupBy(t.events, (e) => e.date), redoNumbers = redo.map((r) => r.problem.number);
  const more = (catalog.more ?? []).map((c) => ({ textbook: c.textbook, redo: practiceFor(c, all, t.code, mine).redo.map((r) => r.problem.number) }));
  const draws = drawFrom(catalog, use).map(({ name, catalog: c }) => ({ name, textbook: c.textbook, fresh: practiceFor(c, all, t.code).fresh })).filter((d) => d.fresh.length > 0);
  return <>
    <section><h4>푼 문항</h4>
      {[...days].reverse().map(([d, list]) => <div className="day" key={d}><time>{shortDate(d)}</time><div className="row">{list.map((e) => <button type="button" key={`${e.sessionId}${e.key}`} className={`item r-${e.result}`} aria-label={`${mixed ? problemName(e.problem) : `${e.number}번`} ${MARK[e.result][1]}`} onClick={() => setDialog(<ProblemView problem={e.problem} onClose={() => setDialog(null)} />)}>{MARK[e.result][0]} {mixed ? problemName(e.problem) : e.number} <small>{e.problem.difficulty}{e.repeat ? ' · 다시' : ''}</small></button>)}</div></div>)}</section>
    <section><h4>이 유형에서 더 풀 문항</h4>
      {redo.length > 0 && <><p className="muted">다시 풀 문제 {redo.length}개</p><div className="numbers">{formatNumbers(redoNumbers)}</div><div className="row"><NoteButtons textbook={catalog.textbook} numbers={redoNumbers} small /><CopyButton numbers={redoNumbers} /></div></>}
      {more.map((m) => m.redo.length > 0 && <div key={m.textbook}><p className="muted gap">고쟁이에서 다시 풀 문제 {m.redo.length}개</p><div className="numbers">{formatNumbers(m.redo)}</div><div className="row"><NoteButtons textbook={m.textbook} numbers={m.redo} small /><CopyButton numbers={m.redo} /></div></div>)}
      {exams.length > 0 && <><p className="muted gap">시험에서 다시 풀 문제 {exams.length}개</p><ExamItems list={exams} /></>}
      {draws.map((d) => <Fresh key={d.textbook} textbook={d.textbook} from={mixed || catalog.more ? `${d.name}에서 ` : ''} fresh={d.fresh} />)}
      {!draws.length && <p className="muted gap">{catalog.more ? '고른 교재에는 안 푼 같은 유형 문항이 없습니다.' : catalog.byType.has(t.code) ? '이 유형은 교재 문항을 모두 풀었습니다.' : '시너지에는 이 유형 문항이 없습니다.'}</p>}
    </section></>;
}

/** 아직 안 푼 같은 유형 문항 */
function Fresh({ textbook, from, fresh }: { textbook: string; from: string; fresh: Problem[] }) {
  const shown = fresh.slice(0, 12), numbers = shown.map((p) => p.number);
  return <><p className="muted gap">{from}아직 안 푼 같은 유형 {fresh.length}개{fresh.length > 12 ? ' 중 쉬운 것부터 12개' : ', 쉬운 것부터'}</p>
    <div className="numbers">{DIFFICULTIES.map((d) => { const l = shown.filter((p) => p.difficulty === d); return l.length > 0 && <div key={d}><span className="level">{d}</span>{l.map((p) => p.number).join(', ')}</div>; })}</div>
    <div className="row"><NoteButtons textbook={textbook} numbers={numbers} small /><CopyButton numbers={numbers} /></div></>;
}

/** 문제 그림은 비공개 저장소에 있어, 누를 때마다 5분짜리 주소를 받아 보여 준다. */
function ProblemView({ problem: p, onClose }: { problem: Problem; onClose: () => void }) {
  const [src, setSrc] = useState(''), [text, setText] = useState(''), [problem, setProblem] = useState('');
  const outside = p.textbook === 'twin';
  useEffect(() => {
    if (outside) return;
    let on = true;
    call<{ url: string } | { text: string }>(`image?textbook=${encodeURIComponent(p.textbook)}&key=${encodeURIComponent(p.problemKey)}`).then((x) => { if (!on) return; if ('url' in x) setSrc(x.url); else setText(x.text); }, (e: Error) => { if (on) setProblem(e.message); });
    return () => { on = false; };
  }, [p, outside]);
  return <div className="in"><h2>{p.source} {p.label}</h2>
    {/* oxlint-disable-next-line next/no-img-element -- 5분짜리 주소라 미리 줄여 둘 수 없다 */}
    {outside ? <p className="muted">트윈의 문항이라 여기에는 그림이 없습니다. 문제지를 트윈에서 열어 봐 주세요.</p> : problem ? <div className="msg bad">{problem}</div> : text ? <div className="problem">{text.split('\n').map((line, i) => <p key={i}><MathText>{line}</MathText></p>)}</div> : src ? <img src={src} alt={`${p.label} 문제 그림`} onError={() => setProblem('문제 그림을 불러오지 못했습니다.')} /> : <p className="muted wait">그림을 불러오는 중입니다.</p>}
    <p><MathText>{p.typeName}</MathText><br /><span className="muted">{shortUnit(p.unit)} · 난이도 {p.difficulty}{p.topic && <> · <MathText>{p.topic}</MathText></>}{p.same && <><br />똑같은 문제: {keyName(p.same)}</>}</span></p>
    <div className="row"><button type="button" className="btn plain" data-close onClick={onClose}>닫기</button></div></div>;
}

/** 막대 = 푼 문항, 색칠한 곳 = 틀린 문항 */
function Units({ result }: { result: WrongSummary }) {
  const top = Math.max(...result.units.map((u) => u.solved), 1), at = (v: number) => ((v / top) * 100).toFixed(1);
  return <Card title="단원으로 묶어 보기" right="막대 = 푼 문항, 색칠 = 틀림">
    <table className="stack"><thead><tr><th>단원</th><th className="n">오답 유형</th><th style={{ width: '42%' }}>틀림</th></tr></thead><tbody>
      {result.units.map((u) => <tr key={u.unit}><td><b>{shortUnit(u.unit)}</b></td><td className="n" data-name="오답 유형">{u.types}</td>
        <td><svg className="bar" viewBox="0 0 100 14" preserveAspectRatio="none" aria-hidden="true"><rect className="whole" y="1" width={at(u.solved)} height="12" /><rect y="1" width={at(u.wrong)} height="12" /></svg><span className="muted">푼 {u.solved}문항 중 틀림 {u.wrong}</span></td></tr>)}</tbody></table>
  </Card>;
}
