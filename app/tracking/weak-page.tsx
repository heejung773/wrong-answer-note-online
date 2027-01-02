'use client';

import { Fragment, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { BOOKS } from '@/lib/tracking/books';
import { shortUnit, type Catalog, type Problem } from '@/lib/tracking/catalog';
import { isExam, KIND_NAME, keyName, kindOf, problemName, shortName, type Kind } from '@/lib/tracking/exams';
import { formatNumbers } from '@/lib/tracking/numbers';
import { redoList } from '@/lib/tracking/recommend';
import { eventsOf, periodsOf, samePeriod, type Event } from '@/lib/tracking/records';
import { counted, inSubject, PART_NAME, partOf, partsIn, readOpen, saveOpen, type Part } from '@/lib/tracking/use';
import { wrongLog, wrongTypes, type WrongSummary } from '@/lib/tracking/wrong-types';
import { call, light } from './client';
import { Checks, FoldCard, MARK, MathText, Pick, shortDate, Split, Tabs } from './parts';
import { MonthsCard } from './months';
import { SheetList } from './sheet-maker';
import { subjectColor } from './subject-color';
import { Chooser, NoteButtons, useTracking } from './tracking-app';
import { TypeList } from './type-list';
import { WrongLogCard } from './wrong-log';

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
  // 처음에는 틀린 문제가 가장 많은 과목, 같으면 과목 차례
  const row = rows.find((x) => x.textbook === picked) ?? rows.toSorted((a, b) => b.redo - a.redo)[0];
  const scope = row?.textbook, subject = scope ? books.get(scope)!.catalog : undefined;
  const parts = subject ? partsIn(subject, whole) : (Object.keys(PART_NAME) as Part[]).filter((k) => sessions.some((s) => partOf(s.textbook) === k));
  const off = parts.filter((k) => use.off.includes(k));
  const { subjectOf } = useTracking();
  const periods = student ? periodsOf(light(store), student) : [];

  return <Split side={<>
    <Chooser />
    {student && periods.length > 1 && <Pick label="기록이 있는 해" value={`${view.year} ${view.grade}`} options={periods.map((p) => ({ value: `${p.schoolYear} ${p.grade}`, label: `${p.schoolYear} ${p.grade}` }))} onChange={(v) => { const p = periods.find((x) => `${x.schoolYear} ${x.grade}` === v)!; move({ year: p.schoolYear, grade: p.grade }); }} />}
    {student && (parts.length > 1 || off.length > 0) && <Checks label="볼 자료" items={parts.map((k) => ({ value: k, label: PART_NAME[k], on: !off.includes(k) }))} onToggle={(v) => { const k = v as Part; setPicked(scope); /* 자료를 꺼도 보던 과목에 머문다 */ setUse(({ off: old }) => ({ off: old.includes(k) ? old.filter((x) => x !== k) : [...old, k] })); }} />}
    {lost.map((x) => <div className="msg bad" key={x}>{x}</div>)}
  </>}>
    {/* 같은 사실은 한 번만(선생님 2027-01-02): 이름·학년은 왼쪽 고르기 칸, 틀린 개수는 과목 단추, 번호는 교재별 줄에만 */}
    {student && (!row ? <section className="card"><div className="body">{sessions.length ? <p className="muted">보여 줄 기록이 없습니다.</p> : <p>아직 기록이 없습니다. <a href="#record">오답입력</a></p>}</div></section> : <>
        <div className="subjects"><span>{counted(sessions, use).length < sessions.length && '켜 둔 자료의 '}틀린 문제</span><Tabs label="과목별 틀린 문제" panel="subject" items={rows.map((x) => { const name = subjectOf(x.textbook); return { id: x.textbook, name, note: String(x.redo), style: colorOf(name) }; })} value={row.textbook} onPick={setPicked} /></div>
        <div className="subject" id="subject" style={colorOf(subjectOf(row.textbook))} role="tabpanel" aria-labelledby={`tab-${row.textbook}`}>
          {row.result.solved + row.redo ? <Subject key={row.textbook} row={row} events={events} mine={mine} all={all} some={off.length > 0} /> : <p className="muted">켜 둔 자료에는 기록이 없습니다.</p>}</div></>)}
  </Split>;
}

type Row = { textbook: string; result: WrongSummary; redo: number };

const colorOf = (subject: string) => ({ '--subject': subjectColor(subject) }) as CSSProperties;

/** events = 보고 있는 학년, mine = 모든 학년(둘 다 켜 둔 자료만). all = 끈 자료까지 모두(이미 푼 문제를 권하지 않으려고). some = 이 과목에 끈 자료가 있음 */
function Subject({ row: { textbook, result }, events, mine, all, some }: { row: Row; events: Event[]; mine: Event[]; all: Event[]; some: boolean }) {
  const { student, store, books, sheetsOn } = useTracking();
  const { catalog } = books.get(textbook)!;
  return <>
    <section className="card" id="redo" aria-label="틀린 번호"><div className="body"><Redo catalog={catalog} list={redoList(catalog, events, mine)} some={some} /></div></section>
    <Units units={result.units} />
    <MonthsCard catalog={catalog} events={mine} sessions={store.sessions} />
    <WrongLogCard key={student!.id} log={wrongLog(catalog, events, result)} />
    <TypeList textbook={textbook} result={result} events={all} />
    {sheetsOn && <SheetList subject={catalog.subject} />}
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

type RedoItems = ReturnType<typeof redoList>;
/** 아직 틀린 문제 모두와 오답노트 만들기. 오답노트는 교재마다 따로 뽑는다 */
function Redo({ catalog, list: whole, some }: { catalog: Catalog; list: RedoItems; some: boolean }) {
  const books = [catalog, ...(catalog.more ?? [])].map((c) => ({ textbook: c.textbook, name: c === catalog ? '시너지' : '고쟁이', list: whole.filter((r) => r.problem.textbook === c.textbook) })).filter((b) => b.list.length > 0);
  if (!whole.length) return <p className="muted">{some && '켜 둔 자료에는 '}남은 틀린 문제가 없습니다.</p>;
  return <>
    {books.map((b) => <RedoBook key={b.textbook} textbook={b.textbook} title={b.name} id={b.textbook === catalog.textbook ? 'issued' : `issued-${b.textbook}`} list={b.list} />)}
    {(['sheet', 'naesin', 'mock'] as const).map((k) => { const list = whole.filter((r) => kindOf(r.problem.textbook) === k); return list.length > 0 && <RedoOther key={k} id={`redo-${k}`} title={KIND_NAME[k]} list={list} />; })}
  </>;
}

/** 교재 하나의 틀린 번호. 오답노트를 만든 적이 있으면 만든 날마다 줄을 나눈다(번호는 여기 한 번만) */
function RedoBook({ textbook, title, id, list }: { textbook: string; title: string; id: string; list: RedoItems }) {
  const issued = useIssued(textbook), dates = issued && 'dates' in issued ? issued.dates : {};
  const byDate = [...Map.groupBy(list.map((r) => r.problem), (p) => dates[p.problemKey] ?? '')].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : b.localeCompare(a)));
  const numbers = list.map((r) => r.problem.number), left = byDate.find(([d]) => !d)?.[1].map((p) => p.number) ?? [], picked = left.length < numbers.length;
  return <div className="redo"><b>{title}</b>
    <div className="numbers" id={id}>{picked ? byDate.map(([d, ps]) => <p key={d}>{formatNumbers(ps.map((p) => p.number))} <small>{d ? `${shortDate(d)} 오답노트 만듦` : '아직 안 만듦'}</small></p>) : formatNumbers(numbers)}</div>
    <div className="row"><NoteButtons textbook={textbook} numbers={numbers} />{picked && left.length > 0 && <NoteButtons textbook={textbook} numbers={left} label="아직 안 만든 것만" />}</div>
    {issued && 'error' in issued && <p className="muted">오답노트 만든 날을 읽지 못했습니다. {issued.error}</p>}
  </div>;
}

/** 오답노트로 뽑지 못하는 것(유사문제·내신·모의고사)의 줄. 교재 줄과 같은 모양이고 단추만 없다. 시험은 시험마다 이름 한 번, 번호나 문제 이름을 누르면 그 문제가 열린다 */
function RedoOther({ id, title, list }: { id: string; title: string; list: RedoItems }) {
  const { setDialog } = useTracking();
  return <div className="redo"><b>{title}</b><div className="numbers" id={id}>{[...Map.groupBy(list, (r) => r.problem.textbook)].map(([t, items]) => <p key={t}>{t !== 'twin' && <span className="of">{shortName(t)}</span>}<span>
    {items.toSorted((a, b) => a.problem.number - b.problem.number).map(({ problem: p, result }, n) => <Fragment key={p.key}>{n > 0 && ', '}<button type="button" className="item" aria-label={`${problemName(p)} ${MARK[result][1]}`} onClick={() => setDialog(<ProblemView problem={p} onClose={() => setDialog(null)} />)}>{t === 'twin' ? p.label : p.number}</button></Fragment>)}</span></p>)}</div></div>;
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
    {/* 유형을 모르는 번호의 유형 이름·난이도는 채워 둔 기본값이라 보이지 않는다 */}
    <p>{p.typeCode && <><MathText>{p.typeName}</MathText><br /></>}<span className="muted">{shortUnit(p.unit)}{p.typeCode && ` · 난이도 ${p.difficulty}`}{p.topic && <> · <MathText>{p.topic}</MathText></>}{p.same && <><br />똑같은 문제: {keyName(p.same)}</>}</span></p>
    <div className="row"><button type="button" className="btn plain" data-close onClick={onClose}>닫기</button></div></div>;
}

/** 단원마다 아직 틀린 문제 수. 막대는 가장 많이 틀린 단원이 가득. 접어 둔 것은 이 브라우저에 남는다 */
function Units({ units }: { units: WrongSummary['units'] }) {
  const top = Math.max(...units.map((u) => u.count)), [open, setOpen] = useState(() => readOpen(localStorage, 'units'));
  if (!units.length) return null;
  return <FoldCard id="units" title="단원별 오답분석" open={open} onToggle={() => { setOpen(!open); saveOpen(localStorage, 'units', !open); }}><ul className="units">{units.map((u) => <li key={u.unit}><span>{u.unit ? shortUnit(u.unit) : '단원 없음'}</span><div><i style={{ width: `calc((100% - 52px) * ${(u.count / top).toFixed(3)})` }} /><b>{u.count}개</b></div></li>)}</ul></FoldCard>;
}
