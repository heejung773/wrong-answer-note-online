'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { shortUnit, type Catalog } from '@/lib/tracking/catalog';
import { changeOf, type Change, type Mark, type Month, type TypeStory } from '@/lib/tracking/months';
import { isPaged, showNumbers } from '@/lib/tracking/numbers';
import type { Event, Session } from '@/lib/tracking/records';
import { readOpen, saveOpen } from '@/lib/tracking/use';
import { wrongLog, wrongTypes } from '@/lib/tracking/wrong-types';
import { FoldCard, MathText, numbersOf, shortDate } from './parts';
import { LogList, useBookName } from './wrong-log';

/** 처음에 보이는 유형 수 */
const FIRST = 5;
const say = (id: string) => { const [y, m] = id.split('-').map(Number); return `${y}년 ${m}월`; };

/**
 * 학생 한 명의 첫 기록부터 마지막 기록까지, 지금 고른 과목만. 이 카드는 고른 해와 상관없이 모든 학년을 잇는다.
 * events = 모든 학년 기록(켜 둔 자료만), sessions = 이 학생의 기록 모두
 */
export function MonthsCard({ catalog, events, sessions }: { catalog: Catalog; events: Event[]; sessions: Session[] }) {
  const [open, setOpen] = useState(() => readOpen(localStorage, 'months'));
  return <FoldCard id="months" title="월별 기록 보기" open={open} onToggle={() => { setOpen(!open); saveOpen(localStorage, 'months', !open); }}>
    <Months catalog={catalog} events={events} sessions={sessions} />
  </FoldCard>;
}

function Months({ catalog, events, sessions }: { catalog: Catalog; events: Event[]; sessions: Session[] }) {
  const change = useMemo(() => changeOf(catalog, events, sessions), [catalog, events, sessions]), { months } = change;
  const [at, setAt] = useState('');
  const rows = useMemo(() => (at ? wrongLog(catalog, events, wrongTypes(catalog, events)).rows.filter((r) => r.date.startsWith(at)) : []), [at, catalog, events]);
  const recorded = months.filter((m) => m.recorded);
  // 한 달치로는 견줄 것이 없다. 빈 그래프 대신 언제부터 보이는지만
  if (recorded.length < 2) return <p className="muted">{recorded.length ? `${say(recorded[0].id)} 기록만 있습니다. 다른 달 기록이 생기면 견주어 보입니다.` : '아직 기록이 없습니다.'}</p>;
  return <>
    <Bars months={months} at={at} onPick={(id) => setAt(id === at ? '' : id)} />
    {rows.length > 0 && <section className="month-log" aria-label={`${say(at)} 기록`}><h3>{say(at)}</h3><LogList rows={rows} known={change.known} /></section>}
    {change.later.length + change.often.length + change.unknown.length > 0 && <p className="key types-key"><span><Sign of="wrong" />틀린 달</span><span><Sign of="right" />맞힌 달</span><span><Sign of={null} />기록 없는 달</span></p>}
    <Types title="마지막에 맞힌 유형" list={change.later} months={months} />
    <Types title="여러 달 틀린 유형" list={change.often} months={months} />
    <Types title="틀린 뒤로 기록이 없는 유형" list={change.unknown} months={months} />
  </>;
}

/** 달마다 틀린 문제. 진한 것 = 아직 틀림, 옅은 것 = 나중에 맞힘. 누르면 그 달의 기록이 나온다 */
function Bars({ months, at, onPick }: { months: Month[]; at: string; onPick: (id: string) => void }) {
  const top = Math.max(1, ...months.map((m) => m.left + m.again)), box = useRef<HTMLDivElement>(null);
  /** 위의 숫자 자리 24px 를 뺀 나머지에서 수에 비례 */
  const tall = (n: number) => ({ height: `calc((100% - 24px) * ${(n / top).toFixed(4)})` });
  // 좁은 화면에서 옆으로 밀리면 요즘 것부터 보이게
  useEffect(() => { if (box.current) box.current.scrollLeft = box.current.scrollWidth; }, []);
  /** 이어진 같은 학년끼리 */
  const years: { name: string; span: number }[] = [];
  for (const m of months) { const name = m.period ? `${m.period.schoolYear} ${m.period.grade}` : m.id.slice(0, 4); if (years.at(-1)?.name === name) years.at(-1)!.span++; else years.push({ name, span: 1 }); }
  return <section className="months" aria-label="달마다 틀린 문제">
    <div className="months-head"><h3>달마다 틀린 문제</h3><p className="key"><span><i className="left" />아직 틀림</span><span><i className="again" />나중에 맞힘</span></p></div>
    <div className="months-box" ref={box}><div className="bars" style={{ '--n': months.length } as CSSProperties}>
      {months.map((m) => { const n = m.left + m.again, label = `${say(m.id)} ${m.recorded ? `틀린 문제 ${n}개${m.again ? `, 나중에 맞힘 ${m.again}개` : ''}` : '기록 없음'}`; return (
        <button type="button" key={m.id} disabled={!m.recorded} aria-pressed={m.id === at} aria-label={label} title={label} onClick={() => onPick(m.id)}>
          <span className="bar">{m.recorded && <b>{n}</b>}{m.again > 0 && <i className="again" style={tall(m.again)} />}{m.left > 0 && <i className="left" style={tall(m.left)} />}</span>
          <small>{Number(m.id.slice(5))}<span className="wide">월</span></small></button>); })}
      {years.map((y, i) => <span className="year" key={i} style={{ gridColumn: `span ${y.span}` }}>{y.name}</span>)}
    </div></div>
  </section>;
}

const MARK_NAME: Record<Exclude<Mark, null>, string> = { wrong: '틀림', right: '맞힘' };
/** ✕ 틀림 / ○ 맞힘 / · 기록 없음. 글꼴마다 모양이 달라 그려서 쓴다. 이름은 곁의 글이 읽어 준다 */
const Sign = ({ of }: { of: Mark }) => <svg className={`sign ${of ?? 'none'}`} viewBox="0 0 12 12" aria-hidden="true">{of === 'wrong' ? <path d="M2 2 10 10M10 2 2 10" /> : of === 'right' ? <circle cx="6" cy="6" r="4.4" /> : <circle cx="6" cy="6" r="1.2" />}</svg>;
/** 달 이름: 열두 달까지는 모두 '3월', 많으면 첫 칸만 '3월'이고 나머지는 숫자, 두 해가 넘으면 석 달에 한 번 */
const monthName = (m: Month, i: number, all: number) => (i > 0 && all > 24 && i % 3 ? '' : `${Number(m.id.slice(5))}${i === 0 || all <= 12 ? '월' : ''}`);

/** 유형마다 한 줄: 이름과 달마다의 표시. 누르면 날짜와 문제 번호 */
function Types({ title, list, months }: { title: string; list: TypeStory[]; months: Month[] }) {
  const [all, setAll] = useState(false), [open, setOpen] = useState(''), nameOf = useBookName();
  if (!list.length) return null;
  const grid = { '--n': months.length } as CSSProperties;
  return <section className="stories" aria-label={title} style={grid}>
    <div className="story-head"><h3>{title}</h3><div className="dots" aria-hidden="true">{months.map((m, i) => <small key={m.id}>{monthName(m, i, months.length)}</small>)}</div></div>
    <ul>{(all ? list : list.slice(0, FIRST)).map((t) => <li key={t.code}>
      <button type="button" aria-expanded={open === t.code} onClick={() => setOpen(open === t.code ? '' : t.code)}>
        <span className="name"><MathText title>{t.name}</MathText> <small>{shortUnit(t.unit)}</small></span>
        <span className="dots">{t.marks.map((m, i) => <span key={months[i].id} title={m ? `${say(months[i].id)} ${MARK_NAME[m]}` : undefined}><Sign of={m} /></span>)}<span className="sr">{t.marks.flatMap((m, i) => (m ? `${say(months[i].id)} ${MARK_NAME[m]}` : [])).join(', ')}</span></span></button>
      {open === t.code && <ul className="log">{t.days.map((d) => <li key={d.id}><span>{shortDate(d.date)}</span><span>{nameOf(d.book)}</span><p>{d.wrong.length > 0 && <span className="miss">{numbersIn(d.wrong, d.book)} 틀림</span>}{d.right.length > 0 && <span className="hit">{numbersIn(d.right, d.book)} 맞힘</span>}</p></li>)}</ul>}
    </li>)}</ul>
    {!all && list.length > FIRST && <button type="button" className="btn small plain" onClick={() => setAll(true)}>더 보기 <span className="count">{list.length - FIRST}개 남음</span></button>}
  </section>;
}
const numbersIn = (list: Change['later'][number]['days'][number]['wrong'], book: string) => (book.startsWith('sheet/') ? numbersOf(list, true) : isPaged(book) ? showNumbers(book, list.map((p) => p.number)) : `${list.map((p) => p.number).sort((a, b) => a - b).join(', ')}번`);
