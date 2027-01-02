'use client';

import { useMemo, useState, type CSSProperties } from 'react';
import { printUrl, VIEW_MAX } from '@/lib/tracking/preview';
import type { Event } from '@/lib/tracking/records';
import { candidates, doneOn, FRESH_NAME, sheetBook, SHEET_MAX, type Candidate, type Pool, type Sheet } from '@/lib/tracking/sheets';
import type { WrongType } from '@/lib/tracking/wrong-types';
import { Card, MathText, shortDate, Tabs } from './parts';
import { useTracking } from './tracking-app';
import { WithView, type At } from './twin-view';

/** 처음 보이는 줄 수와 '더 보기'마다 늘어나는 수(문제와 그림을 모두 바로 그리므로 나눈다) */
const STEP = 50;
/** 자료 이름. 탭도 이 차례 */
const KIND: Record<string, string> = { B: '시너지', G: '고쟁이', N: '내신', M: '모의고사', T: '교과서' }, ALL = 'all', PICKED = 'picked';
/** '고른 문제' 탭만 호박색. 자료 탭은 과목 색이라 한눈에 갈린다(선생님 2027-01-02) */
const PICKED_COLOR = { '--subject': '#ffc857' } as CSSProperties;

type Props = { code: string; /** 번호별로 열었을 때 그 문제의 난이도 */ level?: Candidate['level']; /** 화면의 유형 차례 */ types: WrongType[]; pool: Pool; /** 이 유형에서 줄 수 있는 문항 모두. 탭의 수도 이것을 센다 */ stock: Candidate[]; /** 이 유형에서 한 번이라도 고른 것 */ touched: Candidate[]; /** 모든 유형에서 고른 것, 문제지에 실리는 차례 */ items: Candidate[]; events: Event[]; onToggle: (i: Candidate) => void };

/** 미리보기에서 누른 문제의 줄이 화면에 보이게 */
const toLine = (id: string) => document.getElementById(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });

/** 한 유형의 유사문제를 자료별 탭으로 보며 고른다. '고른 문제'에는 다른 유형에서 고른 것도 함께 */
export function Similar({ code, level, types, pool, stock, touched, items, events, onToggle }: Props) {
  const { sheets } = useTracking();
  const [tab, setTab] = useState(ALL), [limit, setLimit] = useState(STEP), [at, setAt] = useState<At>(null), [missing, setMissing] = useState<string[]>([]);
  const source = tab === ALL ? undefined : tab, picked = tab === PICKED ? items : null, chosen = new Set(items.map((i) => i.twin)), full = items.length >= SHEET_MAX;
  const tabs = Object.entries(KIND).map(([id, name]) => ({ id, name, note: String(stock.filter((i) => i.source === id).length) })).filter((t) => t.note !== '0');
  const rows = useMemo(() => {
    if (picked) return picked;
    const list = candidates(pool, code, events, sheets, { source, level, limit }), extra = touched.filter((i) => (!source || i.source === source) && !list.some((x) => x.twin === i.twin));
    return [...list, ...extra].slice(0, VIEW_MAX);
  }, [picked, pool, code, level, events, sheets, source, limit, touched]);
  /** 오른쪽 문제: 왼쪽 줄과 같은 차례, 같은 번호. '고른 문제' 말고는 화면용 번호다 */
  const shown = useMemo(() => rows.map((i, n) => ({ no: n + 1, twin: i.twin, parent: i.parent, subject: i.subject })), [rows]);
  const left = picked ? 0 : stock.filter((i) => !source || i.source === source).length - rows.length;

  function go(to: string) { setTab(to); setLimit(STEP); setAt(null); }
  function toggle(i: Candidate) { if (!chosen.has(i.twin)) setAt({ twin: i.twin }); else if (picked) setAt(null); onToggle(i); }
  /** 더 편 줄의 첫 문제로 오른쪽도 옮긴다 */
  function more() { setLimit(limit + STEP); setAt({ twin: candidates(pool, code, events, sheets, { source, level, limit: limit + 1 }).at(-1)!.twin }); }
  const line = (i: Candidate, n: number) => <li key={i.twin} id={`pick-${i.twin}`} className={at?.twin === i.twin ? 'at' : ''}><b className="no">{n}</b>
    <label className="check"><input type="checkbox" aria-label={`${i.label} 고르기`} checked={chosen.has(i.twin)} disabled={full && !chosen.has(i.twin)} onChange={() => toggle(i)} /></label>
    <button type="button" className="what" aria-pressed={at?.twin === i.twin} onClick={() => setAt({ twin: i.twin })}>{i.label} <small>난이도 {i.level}</small>{i.fresh !== 'new' && <span className="tag">{FRESH_NAME[i.fresh]}</span>}{missing.includes(i.twin) && <span className="tag">트윈에 없음</span>}</button></li>;
  const groups = picked ? types.map((t) => ({ name: t.name, code: t.code })).filter((t) => rows.some((i) => i.type === t.code)) : [{ name: '', code }];

  return <div id="sheet-maker">
    <Tabs label="유사문제 자료" panel="similar" items={[{ id: ALL, name: '전체', note: String(stock.length) }, ...(tabs.length > 1 ? tabs : []), { id: PICKED, name: '고른 문제', note: String(items.length), style: PICKED_COLOR }]} value={tab} onPick={go} />
    <div id="similar" role="tabpanel" aria-labelledby={`tab-${tab}`}><WithView items={shown} page={tab} at={at} onMissing={setMissing} onPick={(twin) => { setAt({ twin }); toLine(`pick-${twin}`); }}>
      {groups.map((g) => <section className="pick-type" key={g.code}>{g.name && <h4><MathText title>{g.name}</MathText></h4>}<ol>{rows.map((i, n) => i.type === g.code && line(i, n + 1))}</ol></section>)}
      {!rows.length && <p className="muted">고른 문제가 없습니다.</p>}
      {left > 0 && (rows.length < VIEW_MAX ? <button type="button" className="btn small plain" onClick={more}>더 보기 <span className="count">{left}개 남음</span></button> : <p className="muted">한 번에 {VIEW_MAX}문항까지 보입니다. 나머지 {left}개는 위의 자료 탭에서 보세요.</p>)}
    </WithView></div>
  </div>;
}

/** 만든 문제지. 인쇄 화면을 바로 열고, 채점한 뒤 문제지 번호로 넣는다 */
export function SheetList({ subject }: { subject: string }) {
  const { sheets, store, view, setBook, guard, ask, write, say, leaveEntry } = useTracking();
  const [opened, setOpened] = useState(''), [at, setAt] = useState<At>(null);
  const list = sheets.filter((s) => s.subject === subject && s.schoolYear === view.year).toReversed();
  if (!list.length) return null;
  const enter = (s: Sheet) => guard(async () => { if (!await leaveEntry()) return; setBook(sheetBook(s.id)); location.hash = 'record'; });
  const remove = (s: Sheet) => guard(async () => {
    if (!await ask('문제지 지우기', `${s.title}(${s.items.length}문항)를 지웁니다. 이미 인쇄한 종이가 있으면 번호를 넣을 수 없게 됩니다.`, '지우기', true)) return;
    await write({ op: 'sheet-remove', id: s.id, studentId: s.studentId });
    say('문제지를 지웠습니다.');
  });
  return <Card id="sheets" title="만든 유사문제지" right={`${list.length}개`}>
    {list.map((s) => {
      const done = doneOn(s, store.sessions);
      return <div className="sheet" key={s.id}><div><b>{s.title}</b> <span className="muted">{shortDate(s.date)} · {s.items.length}문항 · {done ? `${shortDate(done.date)} 채점: ${done.wrong.length}개 틀림` : '아직 채점 전'}</span></div>
        <div className="row"><a className="btn small" href={printUrl(s.id)} target="_blank" rel="noreferrer">인쇄</a><button type="button" className="btn small" onClick={() => enter(s)}>{done ? '다시 푼 채점결과 넣기' : '유사문제 채점결과 넣기'}</button>{!done && <button type="button" className="btn small danger" onClick={() => remove(s)}>지우기</button>}</div>
        <details className="fold" open={opened === s.id}><summary onClick={(e) => { e.preventDefault(); setAt(null); setOpened(opened === s.id ? '' : s.id); }}>문항 보기</summary>{opened === s.id && <WithView items={s.items} at={at} onPick={(twin) => { setAt({ twin }); toLine(`made-${twin}`); }}>
          <ol>{s.items.map((i) => <li key={i.no} id={`made-${i.twin}`} className={at?.twin === i.twin ? 'at' : ''}><b className="no">{i.no}</b><button type="button" className="what" aria-pressed={at?.twin === i.twin} onClick={() => setAt({ twin: i.twin })}>{i.label} <small>난이도 {i.level}</small></button></li>)}</ol></WithView>}</details></div>;
    })}
  </Card>;
}
