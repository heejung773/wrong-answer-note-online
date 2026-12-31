'use client';

import { useEffect, useMemo, useState } from 'react';
import { BOOKS } from '@/lib/tracking/books';
import { shortUnit, type Catalog, type Problem } from '@/lib/tracking/catalog';
import { isExam, KIND_NAME, keyName, kindOf, problemName, shortName, type Kind } from '@/lib/tracking/exams';
import { reason } from '@/lib/tracking/explain';
import { judge, STATE_NAME, type State, type TypeResult } from '@/lib/tracking/judge';
import { formatNumbers } from '@/lib/tracking/numbers';
import { pickSet, practiceFor, redoList } from '@/lib/tracking/recommend';
import { eventsOf, fullName, periodsOf, samePeriod, type Event, type Result } from '@/lib/tracking/records';
import { DIFFICULTIES, SETTINGS } from '@/lib/tracking/settings';
import { counted, drawFrom, FROM_NAME, inSubject, PART_NAME, partOf, partsIn, type From, type Part } from '@/lib/tracking/use';
import { call, light, type Books } from './client';
import { Badge, Card, Checks, MARK, MathText, Pick, PrescriptionBody, shortDate, Split, StepChart, Tile } from './parts';
import { SheetMaker, SheetList } from './sheet-maker';
import { Chooser, CopyButton, NoteButtons, RetryToggle, useTracking } from './tracking-app';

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
  // 고르지 않았으면 한 과목만 푼 학생은 그 과목, 여러 과목이면 전체
  const scope = picked === 'all' || (picked && list.includes(picked)) ? picked : list.length > 1 ? 'all' : list[0];
  const subject = scope && scope !== 'all' ? books.get(scope)!.catalog : undefined;
  const parts = subject ? partsIn(subject, whole) : (Object.keys(PART_NAME) as Part[]).filter((k) => sessions.some((s) => partOf(s.textbook) === k));
  const off = parts.filter((k) => use.off.includes(k));
  const pick = (t: string) => { setPicked(t); scrollTo(0, 0); };
  const { subjectOf } = useTracking();
  const periods = student ? periodsOf(light(store), student) : [];

  return <Split side={<>
    <Chooser />
    {student && periods.length > 1 && <Pick label="기록이 있는 해" value={`${view.year} ${view.grade}`} options={periods.map((p) => ({ value: `${p.schoolYear} ${p.grade}`, label: `${p.schoolYear} ${p.grade}` }))} onChange={(v) => { const p = periods.find((x) => `${x.schoolYear} ${x.grade}` === v)!; move({ year: p.schoolYear, grade: p.grade }); }} />}
    {student && list.length > 1 && <Pick label="과목" name="볼 과목" value={scope ?? ''} options={['all', ...list].map((t) => ({ value: t, label: t === 'all' ? '전체' : subjectOf(t) }))} onChange={pick} />}
    {student && (parts.length > 1 || off.length > 0) && <Checks label="셀 자료" items={parts.map((k) => ({ value: k, label: PART_NAME[k], on: !off.includes(k) }))} onToggle={(v) => { const k = v as Part; setUse({ ...use, off: use.off.includes(k) ? use.off.filter((x) => x !== k) : [...use.off, k] }); }} />}
    {student && subject?.more && <Pick label="풀릴 문제" value={use.from} options={(Object.keys(FROM_NAME) as From[]).map((k) => ({ value: k, label: FROM_NAME[k] }))} onChange={(k) => setUse({ ...use, from: k as From })} />}
    {lost.map((x) => <div className="msg bad" key={x}>{x}</div>)}
  </>}>
    {student && (!scope ? (sessions.length ? <p className="muted">약점을 계산할 기록이 없습니다.</p> : <EmptyGuide />) : scope === 'all' ? <Overview list={list} events={events} mine={mine} onPick={pick} /> : !events.some((e) => inSubject(subject!, e)) ? <p className="muted">켜 둔 자료에는 {subjectOf(scope)} 기록이 없습니다.</p> : <Subject key={scope} textbook={scope} events={events} mine={mine} all={all} />)}
  </Split>;
}

function EmptyGuide() {
  const { student, view } = useTracking();
  return <Card title={fullName(student!)} right={`${view.year} ${view.grade}`}><p>아직 기록이 없습니다. <a href="#record">오답입력</a></p></Card>;
}

/** 전체: 과목마다 약한 유형 수와 급한 유형 셋 */
function Overview({ list, events, mine, onPick }: { list: string[]; events: Event[]; mine: Event[]; onPick: (t: string) => void }) {
  const { student, view, books, subjectOf } = useTracking();
  const key = list.join();
  const rows = useMemo(() => key.split(',').map((t) => {
    const { catalog } = books.get(t)!, result = judge(catalog, events);
    return { t, result, weak: result.types.filter((x) => x.state === 'weak'), improving: result.types.filter((x) => x.state === 'improving').length, redo: redoList(catalog, events, mine).length };
  }).filter((x) => x.result.attempts + x.redo > 0), [key, books, events, mine]);
  const sum = (get: (x: (typeof rows)[number]) => number) => rows.reduce((n, x) => n + get(x), 0);
  if (!rows.length) return <p className="muted">켜 둔 자료에는 기록이 없습니다.</p>;
  return <>
    <Card title={`${fullName(student!)} · 전체`} right={`${view.year} ${view.grade} · ${rows.length}과목`}>
      <div className="tiles"><Tile n={sum((x) => x.weak.length)}>지금 약한 유형</Tile><Tile n={sum((x) => x.improving)}>나아지는 중</Tile><Tile n={sum((x) => x.redo)}>다시 풀 문제</Tile><Tile n={sum((x) => x.result.attempts)}>푼 문항</Tile></div>
    </Card>
    {rows.map((x) => <Card key={x.t} title={subjectOf(x.t)} right={`${x.result.attempts}문항 풂 · 다시 풀 문제 ${x.redo}개`}>
      <div className="row"><span className={`badge s-${x.weak.length ? 'weak' : 'fine'}`}>약함 {x.weak.length}</span>{x.improving > 0 && <span className="badge s-improving">나아지는 중 {x.improving}</span>}{x.result.attempts < 100 && <span className="muted">기록이 적어 아직은 후보로 봐 주세요</span>}</div>
      {x.weak.length ? <><ol className="guide">{x.weak.slice(0, 3).map((t) => <li key={t.code}><b><MathText>{t.name}</MathText></b> <span className="muted">{shortUnit(t.unit)} · {t.attempts}문항 중 ╱ {t.wrong}{t.retry ? `, △ ${t.retry}` : ''}</span><Rx type={t} /></li>)}</ol>
        {x.weak.length > 3 && <p className="muted">외 {x.weak.length - 3}개</p>}</> : <p className="muted">지금 약함으로 나온 유형이 없습니다.</p>}
      <button type="button" className="btn small" onClick={() => onPick(x.t)}>{subjectOf(x.t)} 자세히 보기</button>
    </Card>)}
  </>;
}

function Subject({ textbook, events, mine, all }: { textbook: string; events: Event[]; mine: Event[]; all: Event[] }) {
  const { student, view, books, subjectOf, use, sheetsOn } = useTracking();
  const { catalog, name } = books.get(textbook)!;
  const result = useMemo(() => judge(catalog, events), [catalog, events]);
  const at: Scope = { catalog, events, mine, all };
  const of = (...states: State[]) => result.types.filter((t) => states.includes(t.state));
  const weak = of('weak'), improving = of('improving'), watch = of('watch'), resolved = of('resolved'), unknown = of('unknown');
  const cards = (list: TypeResult[]) => <div>{list.map((t, i) => <TypeCard key={t.code} type={t} at={at} first={i === 0} />)}</div>;
  const sets = drawFrom(catalog, use).map(({ name, catalog: c }) => ({ textbook: c.textbook, name, numbers: pickSet(c, all, weak.map((t) => t.code), 4, mine).map((p) => p.number) }));
  const used = partsIn(catalog, events), mixed = used.some((k) => k !== 'synergy');
  const [making, setMaking] = useState<string[] | null>(null), codes = weak.map((t) => t.code);
  const make = (list: string[]) => { setMaking(list); setTimeout(() => document.getElementById('sheet-maker')?.scrollIntoView({ block: 'start' })); };
  const from = mixed ? used.map((k) => PART_NAME[k]).join('·') : name;
  return <>
    <Card title={`${fullName(student!)} · ${subjectOf(textbook)}`} right={`${view.year} ${view.grade} · ${from} · ${result.days}일 기록`}>
      <div className="tiles"><Tile n={weak.length}>지금 약한 유형</Tile><Tile n={improving.length}>나아지는 중</Tile><Tile n={watch.length}>지켜보기</Tile><Tile n={result.attempts}>푼 문항 (╱ {result.wrong}, △ {result.retry})</Tile></div>
      <p className="muted">판정한 유형 {result.types.length - unknown.length}/{result.types.length}{result.attempts < 100 && ` · 기록이 적어(${result.attempts}문항) 아직은 후보로 봐 주세요`}</p>
    </Card>
    <Card title="지금 약한 유형" right={`${weak.length}개 · 급한 것부터`}>
      {weak.length ? <>
        {sheetsOn && <div className="row"><button type="button" className="btn main" onClick={() => make(codes.slice(0, 3))}>유사문제 풀기</button><span className="muted">급한 유형 {Math.min(3, codes.length)}개에서 3문항씩 골라 문제지를 만듭니다</span></div>}
        {!sets.some((s) => s.numbers.length) && <p className="muted">고른 교재에는 약한 유형의 문항이 없습니다.</p>}
        {sets.map((s) => s.numbers.length > 0 && <div key={s.textbook}><p className="strong">이번에 풀 번호 <span className="muted">{(mixed || catalog.more) && s.name}</span></p>
          <div className="numbers" id={s.textbook === textbook ? 'set' : `set-${s.textbook}`}>{formatNumbers(s.numbers)}</div>
          <div className="row"><NoteButtons textbook={s.textbook} numbers={s.numbers} /><CopyButton numbers={s.numbers} /></div></div>)}
        {cards(weak)}</> : <p className="muted">지금 약함으로 나온 유형이 없습니다.</p>}
    </Card>
    {making && <SheetMaker key={making.join()} textbook={textbook} result={result} start={making} events={all} onClose={() => setMaking(null)} />}
    {sheetsOn && <SheetList subject={catalog.subject} />}
    <RedoCard at={at} />
    {improving.length + resolved.length > 0 && <Card title="나아지는 중 · 해결" right={`${improving.length}개 · ${resolved.length}개`}>{cards([...improving, ...resolved])}</Card>}
    {watch.length > 0 && <Card title="지켜보기" right={`${watch.length}개`}><details className="fold"><summary>펼치기</summary>{cards(watch)}</details></Card>}
    <Changes result={result} />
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
  const { withRetry } = useTracking(), issued = useIssued(textbook);
  const part = (result: 'wrong' | 'retry') => list.filter((r) => r.result === result).map((r) => r.problem.number);
  const send = list.filter((r) => withRetry || r.result === 'wrong').map((r) => r.problem);
  const dates = issued && 'dates' in issued ? issued.dates : {};
  const byDate = Map.groupBy(send, (p) => dates[p.problemKey] ?? ''), left = (byDate.get('') ?? []).map((p) => p.number);
  const line = (result: 'wrong' | 'retry') => { const n = part(result); return n.length > 0 && <div className={result === 'retry' && !withRetry ? 'off' : ''}><span className="level">{MARK[result][0]} {MARK[result][1]} {n.length}</span>{formatNumbers(n)}</div>; };
  const numbers = send.map((p) => p.number), some = left.length > 0 && left.length < numbers.length;
  return <div>{title && <p className="strong">{title}</p>}
      <div className="numbers">{line('wrong')}{line('retry')}</div>
      <div className="row"><NoteButtons textbook={textbook} numbers={numbers} />{some && <NoteButtons textbook={textbook} numbers={left} label="안 뽑은 것만 만들기" />}{part('wrong').length > 0 && <RetryToggle count={part('retry').length} />}<CopyButton numbers={numbers} /></div>
      <div className="issued" id={id}><p className="strong">오답노트로 뽑은 날</p>
        {!issued ? <p className="muted">읽는 중입니다.</p>
          : 'error' in issued ? <p className="muted">뽑은 날을 읽지 못했습니다. {issued.error}</p>
          : byDate.size === (byDate.has('') ? 1 : 0) ? <p className="muted">아직 오답노트로 뽑은 문제가 없습니다.</p>
          : <div className="numbers">{[...byDate].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : b.localeCompare(a))).map(([d, ps]) => <div key={d}><span className="level">{d ? shortDate(d) : '아직 안 뽑음'} ({ps.length}문항)</span>{formatNumbers(ps.map((p) => p.number))}</div>)}</div>}
      </div>
    </div>;
}

/** 내신·모의고사 문항을 시험마다 묶어 단추로 */
function ExamItems({ list }: { list: { problem: Problem; result: Result }[] }) {
  const { setDialog } = useTracking();
  return [...Map.groupBy(list, (r) => r.problem.textbook)].map(([t, items]) => <div className="exam" key={t}><span>{shortName(t)}</span><div className="row">
    {items.sort((a, b) => a.problem.number - b.problem.number).map(({ problem: p, result }) => <button type="button" key={p.key} className={`item r-${result}`} aria-label={`${problemName(p)} ${MARK[result][1]}`} onClick={() => setDialog(<ProblemView problem={p} onClose={() => setDialog(null)} />)}>{MARK[result][0]} {p.textbook === 'twin' ? p.label : p.number}{p.same && kindOf(p.same) === 'synergy' && <small> = {keyName(p.same)}</small>}</button>)}</div></div>);
}

function TypeCard({ type: t, at, first }: { type: TypeResult; at: Scope; first: boolean }) {
  const [open, setOpen] = useState(false);
  return <div className="type-box"><details className="type" onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary><Badge state={t.state} /><h3><MathText>{t.name}</MathText><small>{shortUnit(t.unit)} · {t.attempts}문항 풂 · ╱ {t.wrong} · △ {t.retry}</small></h3><span className="more" /><p className="why">{reason(t)}</p></summary>
    <div className="inner">{open && <TypeDetail type={t} at={at} />}</div></details><Rx type={t} first={first} /></div>;
}

/** 약한 유형의 처방. 과목 화면은 가장 급한 것 하나만 펼쳐 두고, 전체 화면은 모두 접어 둔다. 처방이 없는 유형은 자리도 없다. */
function Rx({ type: t, first = false }: { type: TypeResult; first?: boolean }) {
  const { books } = useTracking(), [open, setOpen] = useState(first);
  const rx = t.state === 'weak' ? typeInfo(books, t.code)?.prescription : undefined;
  if (!rx) return null;
  const before = rx.before.flatMap((c) => { const b = typeInfo(books, c); return b ? [{ name: b.name, unit: shortUnit(b.unit) }] : []; });
  return <details className="rx" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}><summary>처방 <span className="more" /></summary><div className="inner">{open && <PrescriptionBody rx={rx} before={before} />}</div></details>;
}

function TypeDetail({ type: t, at }: { type: TypeResult; at: Scope }) {
  const { catalog, mine, all } = at;
  const { setDialog, use } = useTracking();
  const { redo, exams } = practiceFor(catalog, all, t.code, mine), mixed = t.events.some((e) => e.problem.textbook !== catalog.textbook);
  const days = Map.groupBy(t.events, (e) => e.date), redoNumbers = redo.map((r) => r.problem.number);
  const more = (catalog.more ?? []).map((c) => ({ textbook: c.textbook, redo: practiceFor(c, all, t.code, mine).redo.map((r) => r.problem.number) }));
  const draws = drawFrom(catalog, use).map(({ name, catalog: c }) => ({ name, textbook: c.textbook, fresh: practiceFor(c, all, t.code).fresh })).filter((d) => d.fresh.length > 0);
  return <>
    <section><h4>근거가 된 문항</h4>
      {[...days].reverse().map(([d, list]) => <div className="day" key={d}><time>{shortDate(d)}</time><div className="row">{list.map((e) => <button type="button" key={`${e.sessionId}${e.key}`} className={`item r-${e.result}`} aria-label={`${mixed ? problemName(e.problem) : `${e.number}번`} ${MARK[e.result][1]}`} onClick={() => setDialog(<ProblemView problem={e.problem} onClose={() => setDialog(null)} />)}>{MARK[e.result][0]} {mixed ? problemName(e.problem) : e.number} <small>{e.problem.difficulty}{e.repeat ? ' · 다시' : ''}</small></button>)}</div></div>)}</section>
    {t.steps.length > 1 && <section><h4>약점 점수</h4><StepChart points={t.steps.map((s) => ({ date: s.date, value: s.score, tip: `${shortDate(s.date)} ${STATE_NAME[s.state]}, ${s.score.toFixed(1)}점` }))} line={SETTINGS.weakScore} lineName="약함 기준" /></section>}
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

type Judged = ReturnType<typeof judge>;
function Changes({ result }: { result: Judged }) {
  const changes = result.types.flatMap((t) => t.changes.filter((c) => ['weak', 'improving', 'resolved'].includes(c.to)).map((c) => ({ ...c, name: t.name }))).sort((a, b) => b.date.localeCompare(a.date));
  if (result.days < 2 && !changes.length) return null;
  return <Card title="시간에 따른 변화" right={`${result.days}일`}>
    {result.days > 1 && <div><p className="strong">그날 약한 유형 수</p><StepChart whole points={result.timeline.map((d) => ({ date: d.date, value: d.weak, tip: `${shortDate(d.date)} 약함 ${d.weak}, 나아지는 중 ${d.improving}, 해결 ${d.resolved}` }))} /></div>}
    {changes.length > 0 && <div className="changes"><table><tbody>{changes.map((c, i) => <tr key={i}><td className="date">{shortDate(c.date)}</td><td><MathText>{c.name}</MathText></td><td className="n"><Badge state={c.to} /></td></tr>)}</tbody></table></div>}
  </Card>;
}

function Units({ result }: { result: Judged }) {
  const top = Math.max(...result.units.map((u) => Math.max(u.wrong + u.retry, u.expectedWrong)), 1), at = (v: number) => ((v / top) * 98).toFixed(1);
  return <Card title="단원으로 묶어 보기" right="흰 줄 = 보통(난이도로 어림)">
    <table className="stack"><thead><tr><th>단원</th><th className="n">푼 문항</th><th style={{ width: '32%' }}>틀림·세모</th><th>유형 상태</th></tr></thead><tbody>
      {result.units.map((u) => <tr key={u.unit}><td><b>{shortUnit(u.unit)}</b>{u.heavy && <> <span className="badge s-weak">단원 전체에서 많이 틀림</span></>}</td><td className="n" data-name="푼 문항">{u.attempts}</td>
        <td data-tip={`틀림 ${u.wrong}, 세모 ${u.retry}, 보통이면 ${u.expectedWrong.toFixed(0)}쯤`}><svg className="bar" viewBox="0 0 100 14" preserveAspectRatio="none" aria-hidden="true"><rect y="1" width={at(u.wrong + u.retry)} height="12" fill="#3f9fa5" /><path d={`M${at(u.expectedWrong)} 0v14`} stroke="#e6edf5" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg><span className="muted">╱ {u.wrong} · △ {u.retry} (보통 {u.expectedWrong.toFixed(0)}개)</span></td>
        <td><div className="row tight">{(['weak', 'improving', 'watch', 'resolved'] as const).some((k) => u[k]) ? (['weak', 'improving', 'watch', 'resolved'] as const).map((k) => u[k] > 0 && <span key={k} className={`badge s-${k}`}>{STATE_NAME[k]} {u[k]}</span>) : <span className="muted">{u.judged ? '괜찮음' : '아직 모름'}</span>}</div></td></tr>)}</tbody></table>
  </Card>;
}
