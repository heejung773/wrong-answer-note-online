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
import { counted, drawFrom, FROM_NAME, inSubject, kindsIn, type From } from '@/lib/tracking/use';
import { call, light, type Books } from './client';
import { Badge, Card, Chip, MARK, MathText, PrescriptionBody, shortDate, StepChart, Tile, Toggle } from './parts';
import { Chooser, CopyButton, NoteButtons, RetryToggle, useTracking } from './tracking-app';

/** events = 보고 있는 학년, mine = 모든 학년(둘 다 켜 둔 자료만). all = 끈 자료까지 모두(안 푼 문제를 고를 때만) */
type Scope = { catalog: Catalog; events: Event[]; mine: Event[]; all: Event[] };
const typeInfo = (books: Books, code: string) => [...books.values()].map((b) => b.catalog.types.get(code)).find(Boolean);

/** 학생이나 학년을 바꾸면 고른 과목과 펼친 것을 처음으로 되돌린다. */
export function WeakPage() {
  const { view } = useTracking();
  return <Weak key={`${view.mode}${view.studentId}${view.year}${view.grade}`} />;
}

function Weak() {
  const { student, store, view, period, move, books, exams, link, use, setUse } = useTracking();
  const sessions = useMemo(() => store.sessions.filter((s) => samePeriod(s, { schoolYear: view.year, grade: view.grade })), [store, view.year, view.grade]);
  const whole = useMemo(() => eventsOf(sessions), [sessions]);
  // 켜 둔 자료의 기록만 남긴 뒤에 같은 문제를 잇는다(모의고사만 볼 때 시너지에서 푼 것이 끼어들지 않게)
  const events = useMemo(() => link(eventsOf(counted(sessions, use))), [sessions, use, link]);
  /** 다시 풀 문항·안 푼 문항은 지난 학년에 푼 것까지 보고 고른다. */
  const mine = useMemo(() => link(eventsOf(counted(store.sessions, use))), [store, use, link]);
  const all = useMemo(() => link(eventsOf(store.sessions)), [store, link]);
  // 시험 한 번이 여러 과목에 걸칠 수 있어 문항으로 과목을 찾는다. 자료를 꺼도 과목은 그대로 두어 다시 켤 수 있게 한다
  const list = useMemo(() => BOOKS.map((b) => b.textbook).filter((t) => { const { catalog } = books.get(t)!; return whole.some((e) => inSubject(catalog, e)); }), [whole, books]);
  const lost = (Object.keys(KIND_NAME) as Kind[]).filter((k) => sessions.some((s) => kindOf(s.textbook) === k)).flatMap((k) => { const x = isExam(k) ? exams[k] : undefined; return x && 'error' in x ? [`${KIND_NAME[k]} 자료를 읽지 못해 그 기록은 빼고 보였습니다. ${x.error}`] : []; });
  const [picked, setPicked] = useState<string>();
  // 고르지 않았으면 한 과목만 푼 학생은 그 과목, 여러 과목이면 전체
  const scope = picked === 'all' || (picked && list.includes(picked)) ? picked : list.length > 1 ? 'all' : list[0];
  const subject = scope && scope !== 'all' ? books.get(scope)!.catalog : undefined;
  const kinds = subject ? kindsIn(subject, whole) : (Object.keys(KIND_NAME) as Kind[]).filter((k) => sessions.some((s) => kindOf(s.textbook) === k));
  const off = kinds.filter((k) => use.off.includes(k));
  const pick = (t: string) => { setPicked(t); scrollTo(0, 0); };
  const { subjectOf } = useTracking();
  const periods = student ? periodsOf(light(store), student) : [];

  return <>
    <Card title="학년과 학생">
      <Chooser />
      {student && periods.length > 1 && <div><p className="muted under">{fullName(student)} 학년별 기록 (서로 섞이지 않습니다)</p><div className="row">{periods.map((p) => <Chip key={`${p.schoolYear}${p.grade}`} on={samePeriod(p, period)} onClick={() => move({ year: p.schoolYear, grade: p.grade })}>{p.schoolYear} {p.grade}</Chip>)}</div></div>}
      {student && list.length > 1 && <fieldset className="row" aria-label="볼 과목">{['all', ...list].map((t) => <Chip key={t} on={t === scope} onClick={() => pick(t)}>{t === 'all' ? '전체' : subjectOf(t)}</Chip>)}</fieldset>}
      {student && (kinds.length > 1 || off.length > 0) && <div className="kinds"><span className="muted">셀 자료</span><fieldset className="row" aria-label="셀 자료">{kinds.map((k) => <Toggle key={k} on={!off.includes(k)} onClick={() => setUse({ ...use, off: use.off.includes(k) ? use.off.filter((x) => x !== k) : [...use.off, k] })}>{KIND_NAME[k]}</Toggle>)}</fieldset></div>}
      {student && subject?.more && <div className="kinds"><span className="muted">풀릴 문제</span><fieldset className="row" aria-label="풀릴 문제">{(Object.keys(FROM_NAME) as From[]).map((k) => <Chip key={k} on={k === use.from} onClick={() => setUse({ ...use, from: k })}>{FROM_NAME[k]}</Chip>)}</fieldset></div>}
      {student && off.length > 0 && <p className="muted">{off.map((k) => KIND_NAME[k]).join('·')} 기록은 꺼져 있어 유형 세기·추천·다시 풀 문제에 들어가지 않습니다.</p>}
      {lost.map((x) => <div className="msg bad" key={x}>{x}</div>)}
    </Card>
    {student && (!scope ? (sessions.length ? <p className="muted">약점을 계산할 기록이 없습니다.</p> : <EmptyGuide />) : scope === 'all' ? <Overview list={list} events={events} mine={mine} onPick={pick} /> : !events.some((e) => inSubject(subject!, e)) ? <p className="muted">켜 둔 자료에는 {subjectOf(scope)} 기록이 없습니다. 위에서 셀 자료를 켜 주세요.</p> : <Subject key={scope} textbook={scope} events={events} mine={mine} all={all} />)}
  </>;
}

function EmptyGuide() {
  const { student, view, books } = useTracking();
  const total = (get: (c: Catalog) => number) => [...books.values()].reduce((n, b) => n + get(b.catalog), 0);
  return <Card title={fullName(student!)} right={`${view.year}학년도 ${view.grade}`}>
    <p><b>아직 기록이 없습니다.</b> <a href="#record">기록 넣기</a>에서 푼 범위와 틀린 번호를 넣으면 여기에 쌓입니다.</p>
    <ol className="guide">
      <li>한두 문제 틀리면 그 유형은 &apos;지켜보기&apos;가 됩니다.</li>
      <li>같은 유형에서 {SETTINGS.weakMinSignals}문항쯤 틀리면 &apos;약함&apos;이 됩니다(세모 두 개는 틀림 하나로 셈). 쉬운 문제와 최근에 틀린 것이 더 크게 반영됩니다.</li>
      <li>한 유형을 {SETTINGS.sureAttempts}문항쯤 풀면 판정이 믿을 만해집니다. 시너지 한 권에는 한 유형이 평균 {Math.round(total((c) => c.problems.length) / total((c) => c.byType.size))}문항쯤 있습니다.</li>
      <li>약함이 된 뒤 이어서 맞히면 &apos;나아지는 중&apos;, 다른 날에도 맞히면 &apos;해결&apos;로 바뀝니다.</li>
    </ol>
  </Card>;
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
  if (!rows.length) return <p className="muted">켜 둔 자료에는 기록이 없습니다. 위에서 셀 자료를 켜 주세요.</p>;
  return <>
    <Card title={`${fullName(student!)} · 전체`} right={`${view.year}학년도 ${view.grade} · ${rows.length}과목`}>
      <div className="tiles"><Tile n={sum((x) => x.weak.length)}>지금 약한 유형</Tile><Tile n={sum((x) => x.improving)}>나아지는 중</Tile><Tile n={sum((x) => x.redo)}>다시 풀 문제</Tile><Tile n={sum((x) => x.result.attempts)}>푼 문항</Tile></div>
      <p className="muted">판정은 과목마다 따로 합니다. 과목을 누르면 근거 문항과 풀 번호를 볼 수 있습니다.</p>
    </Card>
    {rows.map((x) => <Card key={x.t} title={subjectOf(x.t)} right={`${x.result.attempts}문항 풂 · 다시 풀 문제 ${x.redo}개`}>
      <div className="row"><span className={`badge s-${x.weak.length ? 'weak' : 'fine'}`}>약함 {x.weak.length}</span>{x.improving > 0 && <span className="badge s-improving">나아지는 중 {x.improving}</span>}{x.result.attempts < 100 && <span className="muted">아직 기록이 적어 후보로 봐 주세요</span>}</div>
      {x.weak.length ? <><ol className="guide">{x.weak.slice(0, 3).map((t) => <li key={t.code}><b><MathText>{t.name}</MathText></b> <span className="muted">{shortUnit(t.unit)} · {t.attempts}문항 중 ╱ {t.wrong}{t.retry ? `, △ ${t.retry}` : ''}</span><Rx type={t} /></li>)}</ol>
        {x.weak.length > 3 && <p className="muted">급한 것 셋만 보였습니다. {x.weak.length - 3}개가 더 있습니다.</p>}</> : <p className="muted">지금 약함으로 나온 유형이 없습니다.</p>}
      <button type="button" className="btn small" onClick={() => onPick(x.t)}>{subjectOf(x.t)} 자세히 보기</button>
    </Card>)}
  </>;
}

function Subject({ textbook, events, mine, all }: { textbook: string; events: Event[]; mine: Event[]; all: Event[] }) {
  const { student, view, books, subjectOf, use } = useTracking();
  const { catalog, name } = books.get(textbook)!;
  const result = useMemo(() => judge(catalog, events), [catalog, events]);
  const at: Scope = { catalog, events, mine, all };
  const of = (...states: State[]) => result.types.filter((t) => states.includes(t.state));
  const weak = of('weak'), improving = of('improving'), watch = of('watch'), resolved = of('resolved'), unknown = of('unknown');
  const cards = (list: TypeResult[]) => <div>{list.map((t, i) => <TypeCard key={t.code} type={t} at={at} first={i === 0} />)}</div>;
  const sets = drawFrom(catalog, use).map(({ name, catalog: c }) => ({ textbook: c.textbook, name, numbers: pickSet(c, all, weak.map((t) => t.code), 4, mine).map((p) => p.number) }));
  const used = new Set(events.filter((e) => catalog.byKey.has(e.key) || catalog.loose?.has(e.key)).map((e) => kindOf(e.key))), mixed = [...used].some((k) => k !== 'synergy');
  const from = mixed ? (Object.keys(KIND_NAME) as Kind[]).filter((k) => used.has(k)).map((k) => KIND_NAME[k]).join('·') : name;
  return <>
    <Card title={`${fullName(student!)} · ${subjectOf(textbook)}`} right={`${view.year}학년도 ${view.grade} · ${from} · ${result.days}일 기록`}>
      <div className="tiles"><Tile n={weak.length}>지금 약한 유형</Tile><Tile n={improving.length}>나아지는 중</Tile><Tile n={watch.length}>지켜보기</Tile><Tile n={result.attempts}>푼 문항 (╱ {result.wrong}, △ {result.retry})</Tile></div>
      <p className="muted">푼 유형 {result.types.length}개 가운데 {result.types.length - unknown.length}개를 판정했습니다.{unknown.length > 0 && ` 나머지 ${unknown.length}개는 ${SETTINGS.minAttempts}문항을 풀 때까지 '아직 모름'입니다.`}</p>
      {result.attempts < 100 && <div className="msg note">아직 기록이 적습니다({result.attempts}문항). 지금 나온 약함은 &apos;먼저 살펴볼 후보&apos;로 봐 주세요. 한 유형을 {SETTINGS.sureAttempts}문항쯤 풀면 믿을 만해집니다.</div>}
    </Card>
    <Card title="지금 약한 유형" right={`${weak.length}개 · 급한 것부터`}>
      {weak.length ? <>
        {!sets.some((s) => s.numbers.length) && <p className="muted">고른 교재에는 약한 유형의 문항이 없습니다.</p>}
        {sets.map((s) => s.numbers.length > 0 && <div key={s.textbook}><p className="strong">이번에 풀 번호 <span className="muted">{(mixed || catalog.more) && `${s.name}에서 `}약한 유형마다 4문항씩, 안 푼 것을 쉬운 것부터</span></p>
          <div className="numbers" id={s.textbook === textbook ? 'set' : `set-${s.textbook}`}>{formatNumbers(s.numbers)}</div>
          <div className="row"><NoteButtons textbook={s.textbook} numbers={s.numbers} /><CopyButton numbers={s.numbers} /></div></div>)}
        {cards(weak)}</> : <p className="muted">지금 약함으로 나온 유형이 없습니다.</p>}
    </Card>
    <RedoCard at={at} />
    {improving.length + resolved.length > 0 && <Card title="나아지는 중 · 해결" right={`${improving.length}개 · ${resolved.length}개`}>{cards([...improving, ...resolved])}</Card>}
    {watch.length > 0 && <Card title="지켜보기" right={`${watch.length}개`}><details className="fold"><summary>조금 더 풀려 볼 유형 {watch.length}개 펼치기</summary>{cards(watch)}</details></Card>}
    <Changes result={result} />
    <Units result={result} />
  </>;
}

type Issued = { dates: Record<string, string> } | { sameName: true } | { error: string } | null;
/** 문항마다 마지막으로 오답노트로 뽑은 날(만들기 화면이 남긴 기록을 읽기만). 연습 학생은 기록이 없다. */
function useIssued(textbook: string): Issued {
  const { student, view } = useTracking(), [issued, setIssued] = useState<Issued>(null), id = student!.id;
  useEffect(() => {
    if (view.mode !== 'real') return;
    let on = true;
    call<Exclude<Issued, null>>(`issued?student=${id}&textbook=${textbook}`).then((x) => { if (on) setIssued(x); }, (e: Error) => { if (on) setIssued({ error: e.message }); });
    return () => { on = false; };
  }, [id, textbook, view.mode]);
  return issued;
}

const REDO_INTRO = '틀림이나 세모였던 문제입니다. 다시 풀어 맞음으로 들어오면 여기서 빠지고, 처음 기록은 그대로 남습니다.';
type Redo = ReturnType<typeof redoList>;
function RedoCard({ at: { catalog, events, mine } }: { at: Scope }) {
  const whole = redoList(catalog, events, mine), exams = whole.filter((r) => isExam(kindOf(r.problem.textbook)));
  const books = [catalog, ...(catalog.more ?? [])].map((c) => ({ textbook: c.textbook, name: c === catalog ? '시너지' : '고쟁이', list: whole.filter((r) => r.problem.textbook === c.textbook) })).filter((b) => b.list.length > 0);
  const parts = [...books.map((b) => [b.name, b.list.length] as const), ...(exams.length ? [['시험', exams.length] as const] : [])];
  const plain = parts.length === 1 && !exams.length && books[0].textbook === catalog.textbook; // 시너지뿐이면 이름을 붙이지 않는다
  return <Card id="redo" title="다시 풀 문제" right={parts.length > 1 ? `${whole.length}개 (${parts.map(([name, n]) => `${name} ${n}`).join(', ')})` : `${whole.length}개`}>
    {!whole.length ? <p className="muted">남은 문제가 없습니다. 틀림과 세모를 모두 다시 풀어 맞혔습니다.</p>
      : !plain && <p className="muted under">{REDO_INTRO}</p>}
    {books.map((b) => <RedoBook key={b.textbook} textbook={b.textbook} title={plain ? '' : b.name} id={b.textbook === catalog.textbook ? 'issued' : `issued-${b.textbook}`} list={b.list} />)}
    {exams.length > 0 && <div id="redo-exams"><p className="strong">시험 <span className="muted">누르면 문제를 볼 수 있습니다. 시험 문항은 오답노트로 뽑지 못합니다</span></p><ExamItems list={exams} /></div>}
  </Card>;
}

/** 교재 하나의 다시 풀 번호와 오답노트로 뽑은 날 */
function RedoBook({ textbook, title, id, list }: { textbook: string; title: string; id: string; list: Redo }) {
  const { view, student, withRetry } = useTracking(), issued = useIssued(textbook);
  const part = (result: 'wrong' | 'retry') => list.filter((r) => r.result === result).map((r) => r.problem.number);
  const send = list.filter((r) => withRetry || r.result === 'wrong').map((r) => r.problem);
  const dates = issued && 'dates' in issued ? issued.dates : {};
  const byDate = Map.groupBy(send, (p) => dates[p.problemKey] ?? ''), left = (byDate.get('') ?? []).map((p) => p.number);
  const line = (result: 'wrong' | 'retry') => { const n = part(result); return n.length > 0 && <div className={result === 'retry' && !withRetry ? 'off' : ''}><span className="level">{MARK[result][0]} {MARK[result][1]} {n.length}</span>{formatNumbers(n)}</div>; };
  const numbers = send.map((p) => p.number), some = left.length > 0 && left.length < numbers.length;
  return <div>{title ? <p className="strong">{title}</p> : <p className="muted under">{REDO_INTRO}</p>}
      <div className="numbers">{line('wrong')}{line('retry')}</div>
      <div className="row"><NoteButtons textbook={textbook} numbers={numbers} />{some && <NoteButtons textbook={textbook} numbers={left} label="안 뽑은 것만 만들기" />}{part('wrong').length > 0 && <RetryToggle count={part('retry').length} />}<CopyButton numbers={numbers} /></div>
      <div className="issued" id={id}><p className="strong">오답노트로 뽑은 날</p>
        {view.mode === 'practice' ? <p className="muted">연습 학생은 오답노트를 만들어도 뽑은 날이 남지 않습니다.</p>
          : !issued ? <p className="muted">읽는 중입니다.</p>
          : 'error' in issued ? <p className="muted">뽑은 날을 읽지 못했습니다. {issued.error}</p>
          : 'sameName' in issued ? <p className="muted">이름이 {student!.name}인 학생이 둘이라 보이지 않습니다. 오답노트 기록에는 이름만 남아 누구 것인지 알 수 없습니다.</p>
          : byDate.size === (byDate.has('') ? 1 : 0) ? <p className="muted">아직 오답노트로 뽑은 문제가 없습니다.</p>
          : <div className="numbers">{[...byDate].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : b.localeCompare(a))).map(([d, ps]) => <div key={d}><span className="level">{d ? shortDate(d) : '아직 안 뽑음'} ({ps.length}문항)</span>{formatNumbers(ps.map((p) => p.number))}</div>)}</div>}
      </div>
    </div>;
}

/** 내신·모의고사 문항을 시험마다 묶어 단추로 */
function ExamItems({ list }: { list: { problem: Problem; result: Result }[] }) {
  const { setDialog } = useTracking();
  return [...Map.groupBy(list, (r) => r.problem.textbook)].map(([t, items]) => <div className="exam" key={t}><span>{shortName(t)}</span><div className="row">
    {items.sort((a, b) => a.problem.number - b.problem.number).map(({ problem: p, result }) => <button type="button" key={p.key} className={`item r-${result}`} aria-label={`${problemName(p)} ${MARK[result][1]}`} onClick={() => setDialog(<ProblemView problem={p} onClose={() => setDialog(null)} />)}>{MARK[result][0]} {p.number}{p.same && kindOf(p.same) === 'synergy' && <small> = {keyName(p.same)}</small>}</button>)}</div></div>);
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
    <section><h4>근거가 된 문항 <span className="muted">누르면 문제를 볼 수 있습니다</span></h4>
      {[...days].reverse().map(([d, list]) => <div className="day" key={d}><time>{shortDate(d)}</time><div className="row">{list.map((e) => <button type="button" key={`${e.sessionId}${e.key}`} className={`item r-${e.result}`} aria-label={`${mixed ? problemName(e.problem) : `${e.number}번`} ${MARK[e.result][1]}`} onClick={() => setDialog(<ProblemView problem={e.problem} onClose={() => setDialog(null)} />)}>{MARK[e.result][0]} {mixed ? problemName(e.problem) : e.number} <small>{e.problem.difficulty}{e.repeat ? ' · 다시' : ''}</small></button>)}</div></div>)}
      <p className="muted">○ 맞음 · ╱ 틀림 · △ 세모</p></section>
    {t.steps.length > 1 && <section><h4>약점 점수 <span className="muted">틀리면 오르고 맞히면 내려갑니다</span></h4><StepChart points={t.steps.map((s) => ({ date: s.date, value: s.score, tip: `${shortDate(s.date)} ${STATE_NAME[s.state]}, ${s.score.toFixed(1)}점` }))} line={SETTINGS.weakScore} lineName="약함 기준" /></section>}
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
  useEffect(() => {
    let on = true;
    call<{ url: string } | { text: string }>(`image?textbook=${encodeURIComponent(p.textbook)}&key=${encodeURIComponent(p.problemKey)}`).then((x) => { if (!on) return; if ('url' in x) setSrc(x.url); else setText(x.text); }, (e: Error) => { if (on) setProblem(e.message); });
    return () => { on = false; };
  }, [p]);
  return <div className="in"><h2>{p.source} {p.label}</h2>
    {/* oxlint-disable-next-line next/no-img-element -- 5분짜리 주소라 미리 줄여 둘 수 없다 */}
    {problem ? <div className="msg bad">{problem}</div> : text ? <div className="problem">{text.split('\n').map((line, i) => <p key={i}><MathText>{line}</MathText></p>)}</div> : src ? <img src={src} alt={`${p.label} 문제 그림`} onError={() => setProblem('문제 그림을 불러오지 못했습니다.')} /> : <p className="muted wait">그림을 불러오는 중입니다.</p>}
    <p><MathText>{p.typeName}</MathText><br /><span className="muted">{shortUnit(p.unit)} · 난이도 {p.difficulty}{p.topic && <> · <MathText>{p.topic}</MathText></>}{p.same && <><br />똑같은 문제: {keyName(p.same)}</>}</span></p>
    <div className="row"><button type="button" className="btn plain" data-close onClick={onClose}>닫기</button></div></div>;
}

type Judged = ReturnType<typeof judge>;
function Changes({ result }: { result: Judged }) {
  const changes = result.types.flatMap((t) => t.changes.filter((c) => ['weak', 'improving', 'resolved'].includes(c.to)).map((c) => ({ ...c, name: t.name }))).sort((a, b) => b.date.localeCompare(a.date));
  return <Card title="시간에 따른 변화" right={`${result.days}일`}>
    {result.days > 1 ? <div><p className="strong">그날 약한 유형 수</p><StepChart whole points={result.timeline.map((d) => ({ date: d.date, value: d.weak, tip: `${shortDate(d.date)} 약함 ${d.weak}, 나아지는 중 ${d.improving}, 해결 ${d.resolved}` }))} /></div> : <p className="muted">이틀 넘게 기록하면 변화가 그림으로 보입니다.</p>}
    {changes.length > 0 && <div className="changes"><table><tbody>{changes.map((c, i) => <tr key={i}><td className="date">{shortDate(c.date)}</td><td><MathText>{c.name}</MathText></td><td className="n"><Badge state={c.to} /></td></tr>)}</tbody></table></div>}
  </Card>;
}

function Units({ result }: { result: Judged }) {
  const top = Math.max(...result.units.map((u) => Math.max(u.wrong, u.expectedWrong)), 1), at = (v: number) => ((v / top) * 98).toFixed(1);
  return <Card title="단원으로 묶어 보기" right="막대 = 틀린 문항, 흰 줄 = 보통 학생이 틀릴 만한 수">
    <table className="stack"><thead><tr><th>단원</th><th className="n">푼 문항</th><th style={{ width: '32%' }}>틀림</th><th>유형 상태</th></tr></thead><tbody>
      {result.units.map((u) => <tr key={u.unit}><td><b>{shortUnit(u.unit)}</b>{u.heavy && <> <span className="badge s-weak">단원 전체에서 많이 틀림</span></>}</td><td className="n" data-name="푼 문항">{u.attempts}</td>
        <td data-tip={`틀림 ${u.wrong}, 보통이면 ${u.expectedWrong.toFixed(0)}쯤`}><svg className="bar" viewBox="0 0 100 14" preserveAspectRatio="none" aria-hidden="true"><rect y="1" width={at(u.wrong)} height="12" fill="#3f9fa5" /><path d={`M${at(u.expectedWrong)} 0v14`} stroke="#e6edf5" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg><span className="muted">{u.wrong}개 (보통 {u.expectedWrong.toFixed(0)}개)</span></td>
        <td><div className="row tight">{(['weak', 'improving', 'watch', 'resolved'] as const).some((k) => u[k]) ? (['weak', 'improving', 'watch', 'resolved'] as const).map((k) => u[k] > 0 && <span key={k} className={`badge s-${k}`}>{STATE_NAME[k]} {u[k]}</span>) : <span className="muted">{u.judged ? '괜찮음' : '아직 모름'}</span>}</div></td></tr>)}</tbody></table>
    <p className="muted">&apos;보통&apos;은 난이도로 어림한 값입니다. 실제 기록이 쌓이면 맞춰 고칩니다.</p>
  </Card>;
}
