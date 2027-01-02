'use client';

import { Fragment } from 'react';
import { kindOf } from '@/lib/tracking/exams';
import { inputNumbers, isPaged, listNumbers, showNumbers } from '@/lib/tracking/numbers';
import type { LogItem, WrongLog } from '@/lib/tracking/wrong-types';
import { numbersOf, shortDate } from './parts';
import { useTracking } from './tracking-app';

/** 틀린 번호. 또 틀린 번호는 눈에 띄게. unit = 번호 뒤에 붙이는 말 */
export function Wrong({ items, sheet = false, unit = '' }: { items: LogItem[]; sheet?: boolean; unit?: string }) {
  if (!items.length) return <span className="muted">모두 맞음</span>;
  const list = items.toSorted((a, b) => a.problem.number - b.problem.number), runs: LogItem[][] = [], { textbook } = list[0].problem, paged = isPaged(textbook);
  for (const i of list) if (runs.length && (runs.at(-1)![0].nth > 1) === (i.nth > 1)) runs.at(-1)!.push(i); else runs.push([i]);
  const say = (some: LogItem[]) => (sheet ? numbersOf(some.map((i) => i.problem)) : showNumbers(textbook, some.map((i) => i.problem.number))), later = list.filter((i) => i.later);
  return <>{sheet ? say(list) : runs.map((run, n) => { const text = (runs.length > 1 ? inputNumbers : listNumbers)(textbook, run.map((i) => i.problem.number)); return <span key={n}>{n > 0 && ', '}{run[0].nth > 1 ? <b className="twice">{text}</b> : text}</span>; })}{!sheet && !paged && unit}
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
