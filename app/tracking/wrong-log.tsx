'use client';

import { Fragment, useState } from 'react';
import { kindOf } from '@/lib/tracking/exams';
import { formatNumbers } from '@/lib/tracking/numbers';
import type { LogItem, WrongLog } from '@/lib/tracking/wrong-types';
import { FoldCard, numbersOf, shortDate } from './parts';
import { useTracking } from './tracking-app';

/** 처음에 보이는 줄 수 */
const FIRST = 5;

/** 틀린 번호. 또 틀린 번호는 눈에 띄게 */
function Wrong({ items, sheet }: { items: LogItem[]; sheet: boolean }) {
  if (!items.length) return <span className="muted">모두 맞음</span>;
  const list = items.toSorted((a, b) => a.problem.number - b.problem.number), runs: LogItem[][] = [];
  for (const i of list) if (runs.length && (runs.at(-1)![0].nth > 1) === (i.nth > 1)) runs.at(-1)!.push(i); else runs.push([i]);
  const say = (some: LogItem[]) => (sheet ? numbersOf(some.map((i) => i.problem)) : `${formatNumbers(some.map((i) => i.problem.number))}번`), later = list.filter((i) => i.later);
  return <>{sheet ? say(list) : runs.map((run, n) => { const text = formatNumbers(run.map((i) => i.problem.number)); return <span key={n}>{n > 0 && ', '}{run[0].nth > 1 ? <b className="twice">{text}</b> : text}</span>; })}
    {[...Map.groupBy(list.filter((i) => i.nth > 1), (i) => i.nth)].sort(([a], [b]) => a - b).map(([nth, some]) => <Fragment key={nth}>{' '}<small className="twice">{say(some)} {nth}번째 틀림</small></Fragment>)}
    {later.length > 0 && <>{' '}<small>{say(later)} 나중에 맞힘</small></>}</>;
}

/** 자료의 짧은 이름: 시너지·고쟁이·시험 이름·문제지 이름 */
export function useBookName() {
  const { sheetOf, subjectOf } = useTracking();
  return (book: string) => { const s = sheetOf(book), kind = kindOf(book); return s ? s.title.replace(`${s.subject} `, '') : kind === 'synergy' ? '시너지' : kind === 'gojaengi' ? '고쟁이' : subjectOf(book); };
}

/** 넣은 날마다 한 줄. known = 기록마다 푼 문항 수(아는 것만) */
export function LogList({ rows, known }: { rows: WrongLog['rows']; known?: Map<string, number> }) {
  const { sheetOf } = useTracking(), nameOf = useBookName();
  return <ul className="log">{rows.map((r) => <li key={r.id}><span>{shortDate(r.date)}</span><span>{nameOf(r.book)}</span><p><Wrong items={r.items} sheet={!!sheetOf(r.book)} />{known?.has(r.id) && r.items.length > 0 && <small>{known.get(r.id)}문항 중 {r.items.length}개</small>}</p></li>)}</ul>;
}

/** 오답 기록: 넣은 날마다 한 줄, 최근 것이 위. 나중에 맞혀도 지워지지 않고 쌓인다. 위의 틀린 번호와 겹치므로 늘 접힌 채 시작하고 눌러야 나온다 */
export function WrongLogCard({ log: { rows } }: { log: WrongLog }) {
  const [open, setOpen] = useState(false), [all, setAll] = useState(false);
  return <FoldCard id="log" title="오답 기록" open={open} onToggle={() => setOpen(!open)}>
    <LogList rows={all ? rows : rows.slice(0, FIRST)} />
    {!all && rows.length > FIRST && <button type="button" className="btn small plain" onClick={() => setAll(true)}>더 보기 <span className="count">{rows.length - FIRST}번 남음</span></button>}
  </FoldCard>;
}
