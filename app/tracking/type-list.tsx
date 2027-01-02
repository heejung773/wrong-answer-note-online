'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { BOOKS } from '@/lib/tracking/books';
import { shortUnit, type Problem } from '@/lib/tracking/catalog';
import { isExam, KIND_NAME, kindOf, shortName } from '@/lib/tracking/exams';
import { isPaged } from '@/lib/tracking/numbers';
import { printUrl } from '@/lib/tracking/preview';
import type { Picks } from '@/lib/tracking/picks';
import type { Event } from '@/lib/tracking/records';
import { candidates, easyFirst, newSheetId, SHEET_MAX, usable, type Candidate, type Pool } from '@/lib/tracking/sheets';
import { readBy, readOpen, saveBy, saveOpen } from '@/lib/tracking/use';
import { wrongNumbers, type Missed, type WrongSummary } from '@/lib/tracking/wrong-types';
import { loadPool } from './client';
import { FoldCard, MathText, numbersOf, Switch, today } from './parts';
import { Similar } from './sheet-maker';
import { useTracking } from './tracking-app';

/** 유형을 처음 열 때 골라 두는 문항 수 */
const PER = 3;

const Numbers = ({ of: { left, again }, named }: { of: Missed; named: boolean }) => <p className="wrong">{left.length > 0 && <span>틀린 문제 {numbersOf(left, named)}</span>}{again.length > 0 && <span className="muted">나중에 맞힘 {numbersOf(again, named)}</span>}</p>;

/** 번호별 줄의 이름: 시너지 33 */
const nameOf = (p: Problem) => (p.textbook === 'twin' ? p.label : `${isExam(kindOf(p.textbook)) ? shortName(p.textbook) : KIND_NAME[kindOf(p.textbook)]} ${isPaged(p.textbook) ? p.label : p.number}`);

/** 틀린 유형마다(유형별) 또는 지금 틀린 번호마다(번호별) 한 칸. 고른 문항은 유형으로 적어 두므로 두 보기가 함께 쓴다. 유형을 모르는 번호는 단원별 오답분석에만 세고 여기에는 없다(선생님 2027-01-02). 틀린 번호는 위에 이미 있어 칸을 열어야 나온다. 유사문제는 한 번에 한 칸만 열고, 고른 것은 유형을 바꿔 열어도 남아 한 장으로 뽑는다. events = 끈 자료까지 모든 기록 */
export function TypeList({ textbook, result: { types, untyped }, events }: { textbook: string; result: WrongSummary; events: Event[] }) {
  const { student, period, sheets, sheetsOn, write, busy, say, held, setHeld } = useTracking();
  const { file, subject } = BOOKS.find((b) => b.textbook === textbook)!, [pool, setPool] = useState<Pool>(), [problem, setProblem] = useState('');
  const [shown, setShown] = useState(() => readOpen(localStorage, 'similar')), [by, setBy] = useState(() => readBy(localStorage));
  /** 연 칸: 유형 코드, 번호별이면 문항 키 */
  const [open, setOpen] = useState(''), wanted = useRef('');
  /** 고른 것은 이 카드 밖(tracking-app.tsx)에 둔다: 다른 과목이나 오답입력에 다녀와도 남게 */
  const { picks = {} as Picks, id = '' } = held[textbook] ?? {}, [failed, setFailed] = useState(''), saving = useRef(false);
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

  /** hand = 직접 고르거나 뺐다(학생을 바꿀 때 먼저 묻는다). 저장하거나 모두 빼면 다시 거짓. 적지 않으면 그대로 */
  function change(next: (old: Picks) => Picks, hand?: boolean) {
    const fresh = newSheetId();
    setFailed('');
    setHeld((old) => { const was = old[textbook]; return { ...old, [textbook]: { picks: next(was?.picks ?? {}), hand: hand ?? was?.hand ?? false, id: fresh } }; });
  }
  function peek(at: string) { wanted.current = at; setOpen(at); setProblem(''); }
  /** at = 여는 칸, code = 그 칸의 유형, level = 번호별이면 그 문제의 난이도. 이미 고른 적이 있는 유형은 그대로 두고 더 담지 않는다 */
  async function show(at: string, code = at, level?: Candidate['level']) {
    peek(at);
    if (!at) return;
    setTimeout(() => document.getElementById(`type-${at}`)?.scrollIntoView({ block: 'start' }));
    try {
      const all = pool ?? await loadPool(file);
      setPool(all);
      if (wanted.current !== at) return;
      change((old) => {
        if (old[code]) return old;
        const taken = itemsOf(old), touched = candidates(all, code, events, sheets, { taken, level, limit: Math.min(PER, SHEET_MAX - taken.length) });
        return { ...old, [code]: { touched, on: touched.map((i) => i.twin) } };
      });
    } catch (error) { setProblem(error instanceof Error ? error.message : ''); }
  }
  const toggle = (i: Candidate) => change((old) => {
    const { touched, on } = old[i.type] ?? { touched: [], on: [] };
    return { ...old, [i.type]: { touched: touched.some((x) => x.twin === i.twin) ? touched : [...touched, i], on: on.includes(i.twin) ? on.filter((x) => x !== i.twin) : [...on, i.twin] } };
  }, true);
  const clear = () => change((old) => Object.fromEntries(Object.entries(old).map(([code, p]) => [code, { ...p, on: [] }])), false);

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
      void show(''); change(() => ({}), false);
      setTimeout(() => document.getElementById('sheets')?.scrollIntoView({ block: 'start' }));
    } catch (error) { page?.close(); setFailed(error instanceof Error ? error.message : ''); } finally { saving.current = false; }
  }

  /** 시너지 말고 다른 자료도 섞였으면 모든 번호에 자료 이름을 붙인다 */
  const mixed = [...types, untyped].some((m) => [...m.left, ...m.again].some((p) => kindOf(p.textbook) !== 'synergy'));
  if (!types.length) return null;
  const numbers = sheetsOn ? wrongNumbers(types) : [], byNumber = by === 'number' && numbers.length > 0;
  /** 칸마다: at = 여는 이름, t = 그 유형, p = 번호별이면 그 문항 */
  const rows = byNumber ? numbers.map(({ problem: p, type: t }) => ({ at: p.key, t, p })) : types.map((t) => ({ at: t.code, t, p: undefined })), now = rows.find((r) => r.at === open);
  return <FoldCard id="wrong-types" title={sheetsOn ? '유사문제 풀기' : '오답 유형'} open={shown} onToggle={() => { setShown(!shown); saveOpen(localStorage, 'similar', !shown); }}
    extra={numbers.length > 0 && <Switch label="유사문제 보기" items={[{ value: 'type', label: '유형별' }, { value: 'number', label: '번호별' }]} value={byNumber ? 'number' : 'type'} onPick={(v) => { if (v !== by) { peek(''); setBy(v); saveBy(localStorage, v); } }} />}>
    <div>
      {rows.map(({ at, t, p }) => {
        // 문제지나 시험의 똑같은 문제로 유형을 안 번호는 제 난이도가 없다
        const mine = stock?.get(t.code), n = picks[t.code]?.on.length ?? 0, here = open === at, none = !sheetsOn || mine?.length === 0, to = here ? '' : at, level = p?.typeCode ? p.difficulty : undefined;
        return <section className="type-box" key={at} id={`type-${at}`} aria-label={p ? nameOf(p) : t.name}>
          <div className="type-head"><div><h3>{p && <span className="num">{nameOf(p)}</span>}<MathText title>{t.name}</MathText> <small>{shortUnit(t.unit)}</small></h3></div>
            {!p && !t.left.length && <span className="muted">나중에 맞힘</span>}
            {!p && n > 0 && <span className="muted">{n}문항 고름</span>}
            {sheetsOn && none && <span className="muted">유사문제 없음</span>}
            {!(p && none) && <button type="button" className={`btn small ${here || none ? 'plain' : ''}`} aria-expanded={here} onClick={() => (none ? peek(to) : void show(to, t.code, level))}>{here ? '닫기' : none ? '틀린 번호' : '유사문제 풀기'}</button>}</div>
          {here && !p && <Numbers of={t} named={mixed} />}
          {here && !none && (pool && mine ? <Similar key={at} code={t.code} level={level} types={types} pool={pool} stock={mine} touched={picks[t.code]?.touched ?? []} items={items} events={events} onToggle={toggle} /> : problem ? <div className="msg bad">{problem}</div> : <p className="muted">문제를 불러오는 중입니다.</p>)}
        </section>;
      })}
    </div>
    {(items.length > 0 || (!!now && !!stock?.get(now.t.code)?.length)) && <div className="pick-bar">{failed && <div className="msg bad" role="alert"><b>저장하지 못했습니다.</b> {failed}</div>}
      <div className="row"><span aria-live="polite">고른 <b>{items.length}</b>문항{items.length >= SHEET_MAX && ` (${SHEET_MAX}문항까지)`}</span><button type="button" className="btn main" id="save-sheet" disabled={!items.length || busy} onClick={() => void save(true)}>저장하고 인쇄</button><button type="button" className="btn plain" id="save-only" disabled={!items.length || busy} onClick={() => void save(false)}>저장만</button><button type="button" className="btn plain" id="pick-none" disabled={!items.length || busy} onClick={clear}>모두 빼기</button></div></div>}
  </FoldCard>;
}
