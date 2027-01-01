'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { BOOKS } from '@/lib/tracking/books';
import { shortUnit } from '@/lib/tracking/catalog';
import { kindOf } from '@/lib/tracking/exams';
import { printUrl } from '@/lib/tracking/preview';
import type { Event } from '@/lib/tracking/records';
import { candidates, easyFirst, newSheetId, SHEET_MAX, usable, type Candidate, type Pool } from '@/lib/tracking/sheets';
import { openTypes, type Missed, type WrongSummary } from '@/lib/tracking/wrong-types';
import { loadPool } from './client';
import { Card, MathText, numbersOf, today } from './parts';
import { Similar } from './sheet-maker';
import { useTracking } from './tracking-app';

/** 유형을 처음 열 때 골라 두는 문항 수 */
const PER = 3;
/** 유형을 모르는 칸을 열었을 때의 이름 */
const UNTYPED = 'untyped';
/** 유형마다: 한 번이라도 고른 문항(고르기를 풀어도 줄이 남게)과 지금 고른 것. 연 유형만 들어 있다 */
type Picks = Record<string, { touched: Candidate[]; on: string[] }>;

const Numbers = ({ of: { left, again }, named }: { of: Missed; named: boolean }) => <p className="wrong">{left.length > 0 && <span>틀린 문제 {numbersOf(left, named)}</span>}{again.length > 0 && <span className="muted">나중에 맞힘 {numbersOf(again, named)}</span>}</p>;

/** 틀린 유형마다 한 칸. 틀린 번호는 위에 이미 있어 칸을 열어야 나온다. 유사문제는 한 번에 한 유형만 열고, 고른 것은 유형을 바꿔 열어도 남아 한 장으로 뽑는다. events = 끈 자료까지 모든 기록 */
export function TypeList({ textbook, result: { types, untyped }, events }: { textbook: string; result: WrongSummary; events: Event[] }) {
  const { student, period, sheets, sheetsOn, write, busy, say } = useTracking();
  const { file, subject } = BOOKS.find((b) => b.textbook === textbook)!, [pool, setPool] = useState<Pool>(), [problem, setProblem] = useState('');
  const [open, setOpen] = useState(''), wanted = useRef(''), [picks, setPicks] = useState<Picks>({});
  const [id, setId] = useState(newSheetId), [failed, setFailed] = useState(''), saving = useRef(false);
  // 유사문제가 없는 유형에는 단추를 두지 않으려고 미리 받는다. 못 받으면 단추를 누를 때 다시 받고 그때 알린다
  useEffect(() => {
    if (!sheetsOn || !types.length) return;
    let on = true;
    loadPool(file).then((p) => { if (on) setPool(p); }, () => {});
    return () => { on = false; };
  }, [sheetsOn, types.length, file]);
  /** 유형마다 줄 수 있는 문항 모두 */
  const stock = useMemo(() => pool && new Map(types.map((t) => [t.code, usable(pool, t.code, events, sheets)])), [pool, types, events, sheets]);
  /** 문제지에 실리는 차례: 화면의 유형 차례, 그 안에서는 쉬운 것부터 */
  const itemsOf = (all: Picks) => types.flatMap((t) => { const p = all[t.code]; return p ? easyFirst(p.touched.filter((i) => p.on.includes(i.twin))) : []; });
  const items = itemsOf(picks);

  function change(next: (old: Picks) => Picks) { setPicks(next); setFailed(''); setId(newSheetId()); }
  function peek(code: string) { wanted.current = code; setOpen(code); setProblem(''); }
  async function show(code: string) {
    peek(code);
    if (!code) return;
    setTimeout(() => document.getElementById(`type-${code}`)?.scrollIntoView({ block: 'start' }));
    try {
      const all = pool ?? await loadPool(file);
      setPool(all);
      if (wanted.current !== code) return;
      change((old) => {
        if (old[code]) return old;
        const taken = itemsOf(old), touched = candidates(all, code, events, sheets, { taken, limit: Math.min(PER, SHEET_MAX - taken.length) });
        return { ...old, [code]: { touched, on: touched.map((i) => i.twin) } };
      });
    } catch (error) { setProblem(error instanceof Error ? error.message : ''); }
  }
  const toggle = (i: Candidate) => change((old) => {
    const { touched, on } = old[i.type] ?? { touched: [], on: [] };
    return { ...old, [i.type]: { touched: touched.some((x) => x.twin === i.twin) ? touched : [...touched, i], on: on.includes(i.twin) ? on.filter((x) => x !== i.twin) : [...on, i.twin] } };
  });
  const clear = () => change((old) => Object.fromEntries(Object.entries(old).map(([code, p]) => [code, { ...p, on: [] }])));

  async function save(print: boolean) {
    if (saving.current) return;
    saving.current = true;
    setFailed('');
    // 저장을 기다렸다 열면 브라우저가 새 창을 막으므로, 누른 순간 빈 창을 먼저 연다
    const page = print ? window.open('', '_blank') : null;
    if (page) { page.document.title = '인쇄 준비'; page.document.body.textContent = '문제지를 저장하고 있습니다.'; }
    try {
      await write({ op: 'sheet-add', id, studentId: student!.id, schoolYear: period.schoolYear, grade: period.grade, subject, date: today(), twins: items.map((i) => i.twin) });
      if (page) { page.opener = null; page.location.replace(printUrl(id)); }
      say(print && !page ? '저장했습니다. 새 창이 막혀 있어 아래 목록에서 인쇄를 눌러 주세요.' : `${items.length}문항 문제지를 저장했습니다.`);
      void show(''); change(() => ({}));
      setTimeout(() => document.getElementById('sheets')?.scrollIntoView({ block: 'start' }));
    } catch (error) { page?.close(); setFailed(error instanceof Error ? error.message : ''); } finally { saving.current = false; }
  }

  /** 시너지 말고 다른 자료도 섞였으면 모든 번호에 자료 이름을 붙인다 */
  const mixed = [...types, untyped].some((m) => [...m.left, ...m.again].some((p) => kindOf(p.textbook) !== 'synergy'));
  const loose = untyped.left.length + untyped.again.length > 0, count = openTypes(types).length;
  return <Card id="wrong-types" title={sheetsOn ? '유사문제 풀기' : '오답 유형'} right={count ? `오답 유형 ${count}개` : types.length || loose ? undefined : '틀린 유형이 없습니다'}>
    {types.length + Number(loose) > 0 && <div>
      {types.map((t) => {
        const mine = stock?.get(t.code), n = picks[t.code]?.on.length ?? 0, here = open === t.code, none = !sheetsOn || mine?.length === 0, to = here ? '' : t.code;
        return <section className="type-box" key={t.code} id={`type-${t.code}`} aria-label={t.name}>
          <div className="type-head"><div><h3><MathText title>{t.name}</MathText> <small>{shortUnit(t.unit)}</small></h3></div>
            {!t.left.length && <span className="muted">나중에 맞힘</span>}
            {n > 0 && <span className="muted">{n}문항 고름</span>}
            {sheetsOn && none && <span className="muted">유사문제 없음</span>}
            <button type="button" className={`btn small ${here || none ? 'plain' : ''}`} aria-expanded={here} onClick={() => (none ? peek(to) : void show(to))}>{here ? '닫기' : none ? '틀린 번호' : '유사문제 풀기'}</button></div>
          {here && <Numbers of={t} named={mixed} />}
          {here && !none && (pool && mine ? <Similar key={t.code} code={t.code} types={types} pool={pool} stock={mine} touched={picks[t.code]?.touched ?? []} items={items} events={events} onToggle={toggle} /> : problem ? <div className="msg bad">{problem}</div> : <p className="muted">문제를 불러오는 중입니다.</p>)}
        </section>;
      })}
      {loose && <section className="type-box" id="untyped"><div className="type-head"><div><h3>유형 없음</h3></div>
        <button type="button" className="btn small plain" aria-expanded={open === UNTYPED} onClick={() => peek(open === UNTYPED ? '' : UNTYPED)}>{open === UNTYPED ? '닫기' : '틀린 번호'}</button></div>
        {open === UNTYPED && <Numbers of={untyped} named={mixed} />}</section>}
    </div>}
    {(items.length > 0 || !!stock?.get(open)?.length) && <div className="pick-bar">{failed && <div className="msg bad" role="alert"><b>저장하지 못했습니다.</b> {failed}</div>}
      <div className="row"><span aria-live="polite">고른 <b>{items.length}</b>문항{items.length >= SHEET_MAX && ` (${SHEET_MAX}문항까지)`}</span><button type="button" className="btn main" id="save-sheet" disabled={!items.length || busy} onClick={() => void save(true)}>저장하고 인쇄</button><button type="button" className="btn plain" id="save-only" disabled={!items.length || busy} onClick={() => void save(false)}>저장만</button><button type="button" className="btn plain" id="pick-none" disabled={!items.length || busy} onClick={clear}>모두 빼기</button></div></div>}
  </Card>;
}
