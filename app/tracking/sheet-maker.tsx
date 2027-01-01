'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { BOOKS } from '@/lib/tracking/books';
import { printUrl } from '@/lib/tracking/preview';
import type { Event } from '@/lib/tracking/records';
import { candidates, doneOn, easyFirst, FRESH_NAME, newSheetId, pickItems, sheetBook, SHEET_MAX, usable, type Candidate, type Pool, type Sheet } from '@/lib/tracking/sheets';
import type { WrongType } from '@/lib/tracking/wrong-types';
import { loadPool } from './client';
import { Card, MathText, shortDate, Tabs, today } from './parts';
import { useTracking } from './tracking-app';
import { WithView, type At } from './twin-view';

/** 유형마다 처음에 골라 두는 수, 처음 보이는 줄 수, '더 보기'마다 늘어나는 수 */
const PER = 3, FIRST = 5, STEP = 10;
/** 자료 이름. 탭도 이 차례 */
const KIND: Record<string, string> = { B: '시너지', G: '고쟁이', N: '내신', M: '모의고사', T: '교과서' }, ALL = 'all';

type Props = { textbook: string; /** 오답 유형, 많이 틀린 것부터 */ types: WrongType[]; /** 처음에 골라 둘 유형 */ start: string[]; /** 끈 자료까지 모든 기록 */ events: Event[]; onClose: () => void };

/** 미리보기에서 누른 문제의 줄이 화면에 보이게 */
const toLine = (id: string) => document.getElementById(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });

/** 틀린 유형의 유사문제를 자료별 탭으로 보며 골라 문제지로 저장하고, 바로 인쇄 화면을 연다 */
export function SheetMaker(props: Props) {
  const { file, subject } = BOOKS.find((b) => b.textbook === props.textbook)!, [pool, setPool] = useState<Pool>(), [problem, setProblem] = useState('');
  useEffect(() => {
    let on = true;
    loadPool(file).then((p) => { if (on) setPool(p); }, (e: Error) => { if (on) setProblem(e.message); });
    return () => { on = false; };
  }, [file]);
  return <div id="sheet-maker">{pool ? <Maker {...props} pool={pool} subject={subject} /> : problem ? <div className="msg bad">{problem}</div> : <p className="muted">문제를 불러오는 중입니다.</p>}</div>;
}

function Maker({ types, start, events, onClose, pool, subject }: Props & { pool: Pool; subject: string }) {
  const { student, period, sheets, write, busy, say } = useTracking();
  /** 한 번이라도 고른 문항. 고르기를 풀어도 줄이 사라지지 않게 남겨 둔다 */
  const [touched, setTouched] = useState<Candidate[]>(() => pickItems(pool, start, PER, events, sheets));
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set(touched.map((i) => i.twin)));
  const [tab, setTab] = useState(ALL), [limits, setLimits] = useState<Record<string, number>>({});
  const [id, setId] = useState(newSheetId), [failed, setFailed] = useState(''), saving = useRef(false);
  const [at, setAt] = useState<At>(null), [missing, setMissing] = useState<string[]>([]);

  /** 유형마다 줄 수 있는 문항 모두. 탭의 수와 '더 보기'의 남은 수를 여기서 센다 */
  const stock = useMemo(() => new Map(types.map((t) => [t.code, usable(pool, t.code, events, sheets)])), [pool, types, events, sheets]);
  const whole = useMemo(() => [...stock.values()].flat(), [stock]), inTab = (i: Candidate) => tab === ALL || i.source === tab;
  const tabs = Object.entries(KIND).map(([source, name]) => ({ id: source, name, note: String(whole.filter((i) => i.source === source).length) })).filter((t) => t.note !== '0');
  const limitOf = (code: string) => limits[`${tab} ${code}`] ?? FIRST;
  /** 유형마다 이 탭에서 보이는 줄 */
  const ranked = useMemo(() => new Map(types.map((t) => [t.code, candidates(pool, t.code, events, sheets, { source: tab === ALL ? undefined : tab, limit: limits[`${tab} ${t.code}`] ?? FIRST })])), [pool, types, events, sheets, tab, limits]);
  /** 문제지에 실리는 차례: 많이 틀린 유형부터, 그 안에서는 쉬운 것부터 */
  const items = useMemo(() => types.flatMap((t) => easyFirst(touched.filter((i) => i.type === t.code && on.has(i.twin)))), [types, touched, on]), full = items.length >= SHEET_MAX;
  /** 미리보기에는 고른 문항이 차례대로. 아직 안 고른 줄을 누르면 그 문제가 맨 뒤에 */
  const shown = useMemo(() => { const seen = whole.find((i) => i.twin === at?.twin && !on.has(i.twin)); return [...items, ...(seen ? [seen] : [])].map((i, n) => ({ no: n + 1, twin: i.twin, parent: i.parent, subject: i.subject })); }, [whole, items, at, on]);

  function toggle(i: Candidate) {
    const next = new Set(on);
    if (!next.delete(i.twin)) {
      next.add(i.twin);
      setAt({ twin: i.twin });
      if (!touched.some((x) => x.twin === i.twin)) setTouched([...touched, i]);
    }
    setOn(next); setFailed(''); setId(newSheetId());
  }
  /** 미리보기에서 누른 문항의 줄이 이 탭에 없으면 전체 탭에서 보인다 */
  function fromView(twin: string) {
    setAt({ twin });
    if (!document.getElementById(`pick-${twin}`)) setTab(ALL);
    setTimeout(() => toLine(`pick-${twin}`));
  }
  async function save(print: boolean) {
    if (saving.current) return;
    saving.current = true;
    setFailed('');
    // 저장을 기다렸다 열면 브라우저가 새 창을 막으므로, 누른 순간 빈 창을 먼저 연다
    const page = print ? open('', '_blank') : null;
    if (page) { page.document.title = '인쇄 준비'; page.document.body.textContent = '문제지를 저장하고 있습니다.'; }
    try {
      await write({ op: 'sheet-add', id, studentId: student!.id, schoolYear: period.schoolYear, grade: period.grade, subject, date: today(), twins: items.map((i) => i.twin) });
      if (page) { page.opener = null; page.location.replace(printUrl(id)); }
      say(print && !page ? '저장했습니다. 새 창이 막혀 있어 아래 목록에서 인쇄를 눌러 주세요.' : `${items.length}문항 문제지를 저장했습니다.`);
      onClose();
      setTimeout(() => document.getElementById('sheets')?.scrollIntoView({ block: 'start' }));
    } catch (error) { page?.close(); setFailed(error instanceof Error ? error.message : ''); } finally { saving.current = false; }
  }

  if (!whole.length) return <p className="muted">줄 수 있는 유사문제가 없습니다. 이미 맞힌 문제는 뺐습니다.</p>;
  const none = types.filter((t) => !stock.get(t.code)!.length);
  return <>
    {tabs.length > 1 && <Tabs label="유사문제 자료" panel="similar" items={[{ id: ALL, name: '전체', note: String(whole.length) }, ...tabs]} value={tab} onPick={setTab} />}
    <div id="similar" {...(tabs.length > 1 && { role: 'tabpanel', 'aria-labelledby': `tab-${tab}` })}><WithView items={shown} at={at} onMissing={setMissing} onPick={fromView}>
      {types.map((t) => {
        const list = ranked.get(t.code)!, rows = [...list, ...touched.filter((i) => i.type === t.code && inTab(i) && !list.some((x) => x.twin === i.twin))], left = stock.get(t.code)!.filter(inTab).length - rows.length;
        return rows.length > 0 && <section className="pick-type" key={t.code} aria-label={t.name}>
          <header><h3><MathText>{t.name}</MathText></h3><span className="muted">{t.wrong}개 틀림</span></header>
          <ol>{rows.map((i) => <li key={i.twin} id={`pick-${i.twin}`} className={at?.twin === i.twin ? 'at' : ''}>
            <label className="check"><input type="checkbox" aria-label={`${i.label} 고르기`} checked={on.has(i.twin)} disabled={full && !on.has(i.twin)} onChange={() => toggle(i)} /></label><span className="level">{i.level}</span>
            <button type="button" className="what" aria-pressed={at?.twin === i.twin} onClick={() => setAt({ twin: i.twin })}>{i.label} <span className={`tag ${i.variant ? 'made' : ''}`}>{i.variant ? '변형' : '원본'}</span>{i.fresh !== 'new' && <span className="tag">{FRESH_NAME[i.fresh]}</span>}{missing.includes(i.twin) && <span className="tag">트윈에 없음</span>}</button></li>)}</ol>
          {left > 0 && <button type="button" className="btn small plain" onClick={() => setLimits({ ...limits, [`${tab} ${t.code}`]: limitOf(t.code) + STEP })}>더 보기 <span className="count">{left}개 남음</span></button>}
        </section>;
      })}
      {tab === ALL && none.length > 0 && <p className="muted">줄 문제가 없는 유형: {none.map((t, i) => <span key={t.code}>{i > 0 && ', '}<MathText>{t.name}</MathText></span>)}</p>}
    </WithView></div>
    <div className="pick-bar">{failed && <div className="msg bad" role="alert"><b>저장하지 못했습니다.</b> {failed}</div>}
      <div className="row"><span aria-live="polite">고른 <b>{items.length}</b>문항{full && ` (${SHEET_MAX}문항까지)`}</span><button type="button" className="btn main" id="save-sheet" disabled={!items.length || busy} onClick={() => void save(true)}>저장하고 인쇄</button><button type="button" className="btn plain" id="save-only" disabled={!items.length || busy} onClick={() => void save(false)}>저장만</button></div></div>
  </>;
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
  return <Card id="sheets" title="유사문제 문제지" right={`${list.length}개`}>
    {list.map((s) => {
      const done = doneOn(s, store.sessions);
      return <div className="sheet" key={s.id}><div><b>{s.title}</b> <span className="muted">{shortDate(s.date)} · {s.items.length}문항 · {done ? `${shortDate(done.date)} 채점: 틀림 ${done.wrong.length}` : '아직 채점 전'}</span></div>
        <div className="row"><a className="btn small" href={printUrl(s.id)} target="_blank" rel="noreferrer">인쇄</a><button type="button" className="btn small" onClick={() => enter(s)}>{done ? '다시 푼 번호 넣기' : '틀린 번호 넣기'}</button>{!done && <button type="button" className="btn small danger" onClick={() => remove(s)}>지우기</button>}</div>
        <details className="fold" open={opened === s.id}><summary onClick={(e) => { e.preventDefault(); setAt(null); setOpened(opened === s.id ? '' : s.id); }}>문항 보기</summary>{opened === s.id && <WithView items={s.items} at={at} onPick={(twin) => { setAt({ twin }); toLine(`made-${twin}`); }}>
          <ol>{s.items.map((i) => <li key={i.no} id={`made-${i.twin}`} className={at?.twin === i.twin ? 'at' : ''}><b className="no">{i.no}</b><span className="level">{i.level}</span><button type="button" className="what" aria-pressed={at?.twin === i.twin} onClick={() => setAt({ twin: i.twin })}>{i.label}</button></li>)}</ol></WithView>}</details></div>;
    })}
  </Card>;
}
