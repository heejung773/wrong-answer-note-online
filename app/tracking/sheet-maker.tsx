'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { BOOKS } from '@/lib/tracking/books';
import type { Judgement } from '@/lib/tracking/judge';
import { printUrl } from '@/lib/tracking/preview';
import type { Event } from '@/lib/tracking/records';
import { candidates, doneOn, easyFirst, FRESH_NAME, LIST_MAX, newSheetId, pickItems, sheetBook, SHEET_MAX, type Candidate, type Pool, type Sheet } from '@/lib/tracking/sheets';
import { loadPool } from './client';
import { Card, MathText, Pick, shortDate, today } from './parts';
import { useTracking } from './tracking-app';
import { WithView, type At } from './twin-view';

const PER = 3;
const KIND: Record<string, string> = { B: '시너지', G: '고쟁이', N: '내신', M: '모의고사', T: '교과서' };
/** 트윈에 문항이 없어 문제지에 담지 못하는 교재 */
const MISSING: Record<string, string> = { 공통수학2: '고쟁이 공통수학2는 트윈에 문항이 없어 담지 못합니다.' };

type Props = { textbook: string; result: Judgement; /** 처음에 고를 유형 */ start: string[]; /** 끈 자료까지 모든 기록 */ events: Event[]; onClose: () => void };

/** 미리보기에서 누른 문제의 줄이 화면에 보이게 */
const toLine = (id: string) => document.getElementById(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });

/** 약한 유형에서 유사문제를 눈으로 보며 골라 문제지로 저장하고, 바로 인쇄 화면을 연다 */
export function SheetMaker(props: Props) {
  const { file, subject } = BOOKS.find((b) => b.textbook === props.textbook)!, [pool, setPool] = useState<Pool>(), [problem, setProblem] = useState('');
  useEffect(() => {
    let on = true;
    loadPool(file).then((p) => { if (on) setPool(p); }, (e: Error) => { if (on) setProblem(e.message); });
    return () => { on = false; };
  }, [file]);
  return <Card id="sheet-maker" title={`${subject} 유사문제 고르기`} right={<button type="button" className="btn small plain" onClick={props.onClose}>닫기</button>}>
    {pool ? <Maker {...props} pool={pool} subject={subject} /> : problem ? <div className="msg bad">{problem}</div> : <p className="muted">문항 목록을 불러오는 중입니다.</p>}
  </Card>;
}

function Maker({ result, start, events, onClose, pool, subject }: Props & { pool: Pool; subject: string }) {
  const { student, period, sheets, write, busy, say } = useTracking();
  const [codes, setCodes] = useState(start), [items, setItems] = useState<Candidate[]>(() => pickItems(pool, start, PER, events, sheets));
  const [id, setId] = useState(newSheetId), [failed, setFailed] = useState(''), saving = useRef(false);
  const [at, setAt] = useState<At>(null), [missing, setMissing] = useState<string[]>([]);
  const typeOf = (code: string) => result.types.find((t) => t.code === code);
  const inType = (code: string) => items.filter((i) => i.type === code);
  /** 유형 차례대로, 그 안에서는 쉬운 것부터 */
  const put = (list: Candidate[], { order = codes, see }: { order?: string[]; /** 새로 넣어 미리보기에서 보여 줄 문항 */ see?: Candidate } = {}) => { setFailed(''); if (see) setAt({ twin: see.twin }); setId(newSheetId()); setItems(order.flatMap((c) => easyFirst(list.filter((i) => i.type === c)))); };
  /** 유형마다 더 줄 수 있는 문항을 차례대로 */
  const spare = useMemo(() => new Map(codes.map((c) => { const mine = new Set(items.map((i) => i.twin)); return [c, candidates(pool, c, events, sheets, items).filter((i) => !mine.has(i.twin))]; })), [pool, codes, items, events, sheets]);
  const more = result.types.filter((t) => ['weak', 'improving', 'watch'].includes(t.state) && !codes.includes(t.code));
  const shown = useMemo(() => items.map((i, n) => ({ no: n + 1, twin: i.twin, parent: i.parent, subject: i.subject })), [items]);
  const no = new Map(shown.map((i) => [i.twin, i.no])), lost = shown.filter((i) => missing.includes(i.twin)).map((i) => `${i.no}번`);

  function addType(code: string) {
    const order = [...codes, code], added = easyFirst(candidates(pool, code, events, sheets, items).slice(0, PER));
    setCodes(order);
    put([...items, ...added], { order, see: added[0] });
  }
  const dropType = (code: string) => { const order = codes.filter((c) => c !== code); setCodes(order); put(items, { order }); };
  const swap = (i: Candidate, next: Candidate[]) => { const see = swapFor(i, next); put([...items.filter((x) => x !== i), see], { see }); };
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

  return <>
    {MISSING[subject] && <p className="muted">{MISSING[subject]}</p>}
    <WithView items={shown} at={at} onMissing={setMissing} onPick={(twin) => { setAt({ twin }); toLine(`pick-${twin}`); }}>
    {lost.length > 0 && <div className="msg note">{lost.join(', ')} 문제를 트윈에서 찾지 못했습니다. 바꾸거나 빼 주세요.</div>}
    {codes.map((code) => {
      const t = typeOf(code), list = inType(code), next = spare.get(code) ?? [];
      return <section className="pick-type" key={code} aria-label={t?.name}>
        <header><h3><MathText>{t?.name ?? code}</MathText></h3><span className="muted">{list.length}문항</span>
          <span className="row tight"><button type="button" className="btn small plain" disabled={!next.length || items.length >= SHEET_MAX} onClick={() => put([...items, next[0]], { see: next[0] })}>문항 더하기</button><button type="button" className="btn small plain" onClick={() => dropType(code)}>유형 빼기</button></span></header>
        {list.length < PER && !next.length && <p className="msg note">이 유형은 줄 수 있는 문항이 {list.length ? `${list.length}개뿐입니다` : '없습니다'}. 이미 맞힌 문항은 빼고 셉니다.</p>}
        <ol>{list.map((i) => <li key={i.twin} id={`pick-${i.twin}`} className={at?.twin === i.twin ? 'at' : ''}><b className="no">{no.get(i.twin)}</b><span className="level">{i.level}</span>
          <button type="button" className="what" aria-pressed={at?.twin === i.twin} onClick={() => setAt({ twin: i.twin })}>{i.label} <span className={`tag ${i.variant ? 'made' : ''}`}>{KIND[i.source]} {i.variant ? '변형' : '원본'}</span>{i.fresh !== 'new' && <span className="tag">{FRESH_NAME[i.fresh]}</span>}</button>
          <span className="row tight"><button type="button" className="btn small plain" disabled={!next.length} onClick={() => swap(i, next)}>바꾸기</button><button type="button" className="btn small plain" onClick={() => put(items.filter((x) => x !== i))}>빼기</button></span></li>)}</ol>
        {next.length > 0 && <p className="muted">더 줄 수 있는 문항 {next.length >= LIST_MAX - PER ? `${next.length}개 넘게` : `${next.length}개`}</p>}
      </section>;
    })}
    {!codes.length && <p className="muted">유형을 더해 주세요.</p>}
    {more.length > 0 && <Pick label="유형 더하기" value="" empty="고르기" options={more.map((t) => ({ value: t.code, label: plain(t.name), group: t.state === 'weak' ? '약함' : t.state === 'improving' ? '나아지는 중' : '지켜보기' }))} onChange={addType} />}
    {failed && <div className="msg bad" role="alert"><b>저장하지 못했습니다.</b> {failed}</div>}
    <div className="row"><button type="button" className="btn main" id="save-sheet" disabled={!items.length || busy} onClick={() => void save(true)}>저장하고 인쇄 <span className="count">{items.length}문항</span></button><button type="button" className="btn plain" id="save-only" disabled={!items.length || busy} onClick={() => void save(false)}>저장만</button></div>
    </WithView>
  </>;
}

/** 고르기 칸에는 수식을 그릴 수 없어 $ 와 \ 만 뺀다 */
const plain = (name: string) => name.replace(/\$|\\[a-z]+ ?|[{}]/g, '');
/** 바꿀 때는 난이도가 가장 가까운 다음 문항으로 */
const swapFor = (i: Candidate, next: Candidate[]) => next.find((x) => x.level === i.level && x.fresh === next[0].fresh) ?? next[0];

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
      return <div className="sheet" key={s.id}><div><b>{s.title}</b> <span className="muted">{shortDate(s.date)} · {s.items.length}문항 · {done ? `${shortDate(done.date)} 채점: ╱ ${done.wrong.length}, △ ${done.retry.length}` : '아직 채점 전'}</span></div>
        <div className="row"><a className="btn small" href={printUrl(s.id)} target="_blank" rel="noreferrer">인쇄</a><button type="button" className="btn small" onClick={() => enter(s)}>{done ? '다시 푼 번호 넣기' : '틀린 번호 넣기'}</button>{!done && <button type="button" className="btn small danger" onClick={() => remove(s)}>지우기</button>}</div>
        <details className="fold" open={opened === s.id}><summary onClick={(e) => { e.preventDefault(); setAt(null); setOpened(opened === s.id ? '' : s.id); }}>문항 보기</summary>{opened === s.id && <WithView items={s.items} at={at} onPick={(twin) => { setAt({ twin }); toLine(`made-${twin}`); }}>
          <ol>{s.items.map((i) => <li key={i.no} id={`made-${i.twin}`} className={at?.twin === i.twin ? 'at' : ''}><b className="no">{i.no}</b><span className="level">{i.level}</span><button type="button" className="what" aria-pressed={at?.twin === i.twin} onClick={() => setAt({ twin: i.twin })}>{i.label}</button></li>)}</ol></WithView>}</details></div>;
    })}
  </Card>;
}
