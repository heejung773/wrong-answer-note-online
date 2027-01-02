'use client';

import { Fragment, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { Problem } from '@/lib/tracking/catalog';
import { isExam, KIND_NAME, kindOf, shortName } from '@/lib/tracking/exams';
import { formatNumbers } from '@/lib/tracking/numbers';
import { MACROS, splitMath, type Prescription } from '@/lib/tracking/prescription';
import { renderToString } from '@/lib/tracking/katex/katex.min.js';

export const MARK = { right: ['○', '맞음'], wrong: ['╱', '틀림'], skip: ['–', '안 풂'] } as const;
export const shortDate = (d: string) => `${d.split('-').map(Number).join('. ')}.`;
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

export function Card({ title, right, id, children }: { title: ReactNode; right?: ReactNode; id?: string; children: ReactNode }) {
  return (
    <section className="card" id={id}>
      <header><h2>{title}</h2>{right && <span className="right">{right}</span>}</header>
      {children && <div className="body">{children}</div>}
    </section>
  );
}

/** 제목 줄을 누르면 접히고 펴지는 카드. extra = 펴 있을 때만 제목 줄에 놓는 단추(눌러도 접히지 않는다), right = 접혀 있어도 보이는 글 */
export function FoldCard({ title, id, open, onToggle, extra, right, children }: { title: string; id: string; open: boolean; onToggle: () => void; extra?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="card fold-card" id={id}>
      <header><h2><button type="button" aria-expanded={open} aria-controls={open ? `${id}-body` : undefined} onClick={onToggle}>{title}</button></h2>{open && extra}{right && <span className="right">{right}</span>}<span className={`arrow ${open ? 'up' : ''}`} aria-hidden="true">{open ? '접기' : '펼치기'}</span></header>
      {open && <div className="body" id={`${id}-body`}>{children}</div>}
    </section>
  );
}

/** 왼쪽 좁은 칸(고르기) + 오른쪽 넓은 칸. 휴대폰 폭에서만 위아래로 */
export const Split = ({ side, children }: { side: ReactNode; children: ReactNode }) => (
  <div className="split"><aside className="side card" aria-label="고르기"><div className="body">{side}</div></aside><div className="cards">{children}</div></div>
);
export type Option = { value: string; label: string; group?: string };
/** 하나 고르기(리스트박스). 아직 안 골랐으면 value 는 '' 이고 empty 글이 보인다 */
export function Pick({ label, name = label, value, options, onChange, empty = '고르기', chosen = false }: { /** 지금 고른 것을 도드라지게(학생) */ chosen?: boolean; label: string; /** 화면 읽기·시험용 이름 */ name?: string; value: string; options: Option[]; onChange: (value: string) => void; empty?: string }) {
  const groups = Map.groupBy(options, (o) => o.group ?? ''), known = options.some((o) => o.value === value);
  return <label className={`field ${chosen && known ? 'chosen' : ''}`}><span>{label}</span><select aria-label={name} value={known ? value : ''} onChange={(e) => onChange(e.target.value)}>
    {!known && <option value="" disabled>{empty}</option>}
    {[...groups].map(([group, list]) => { const items = list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>); return group ? <optgroup key={group} label={group}>{items}</optgroup> : items; })}
  </select></label>;
}
/** 탭. 글쇠: ← → Home End. panel = 탭이 여는 칸의 id */
export function Tabs({ label, panel, items, value, onPick }: { label: string; panel: string; items: { id: string; name: string; note: string; style?: CSSProperties }[]; value: string; onPick: (id: string) => void }) {
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = items.findIndex((x) => x.id === value), last = items.length - 1;
    const to = ({ ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at ? at - 1 : last, Home: 0, End: last } as Record<string, number>)[e.key];
    if (to === undefined) return;
    e.preventDefault(); onPick(items[to].id); (e.currentTarget.children[to] as HTMLElement).focus();
  };
  return <div className="tabs" role="tablist" aria-label={label} tabIndex={-1} onKeyDown={move}>{items.map((x) => { const on = x.id === value; return (
    <button key={x.id} type="button" role="tab" id={`tab-${x.id}`} aria-selected={on} aria-controls={panel} tabIndex={on ? 0 : -1} style={x.style} onClick={() => onPick(x.id)}><b>{x.name}</b> <span>{x.note}</span></button>); })}</div>;
}
/** 둘 가운데 하나 고르기: 붙은 단추 */
export const Switch = <T extends string>({ label, items, value, onPick }: { label: string; items: { value: T; label: string }[]; value: T; onPick: (value: T) => void }) => (
  <fieldset className="switch" aria-label={label}>{items.map((x) => <button key={x.value} type="button" aria-pressed={x.value === value} onClick={() => onPick(x.value)}>{x.label}</button>)}</fieldset>
);
/** 여러 개 켜고 끄기 */
export const Checks = ({ label, items, onToggle }: { label: string; items: { value: string; label: string; on: boolean }[]; onToggle: (value: string) => void }) => (
  <fieldset className="checks" aria-label={label}><span>{label}</span>{items.map((x) => <label className="check" key={x.value}><input type="checkbox" checked={x.on} onChange={() => onToggle(x.value)} /> {x.label}</label>)}</fieldset>
);

function draw(tex: string) {
  const html = renderToString(tex, { throwOnError: false, strict: false, macros: { ...MACROS } });
  // 긴 수식은 =, + 뒤에서만 줄을 나눈다(낱말 전체가 nowrap 이라 나눌 자리를 적어 준다)
  return html.replaceAll('</span><span class="katex-base">', '</span><wbr><span class="katex-base">');
}

/**
 * 글 속의 $…$ 를 수식으로. 띄어쓰기 없이 수식에 붙은 조사·쉼표·괄호는 한 낱말(.stick)로 묶어 줄 끝에서 떨어지지 않게 한다.
 */
export function MathText({ children, title = false }: { children: string; /** 제목 줄: 큰 분수를 작은 분수로. 아랫줄과 겹치지 않게 */ title?: boolean }) {
  const out: ReactNode[] = [];
  let word: ReactNode[] = [], hasMath = false;
  const flush = () => { if (word.length) out.push(hasMath ? <span className="stick" key={out.length}>{word}</span> : <Fragment key={out.length}>{word}</Fragment>); word = []; hasMath = false; };
  splitMath(children).forEach((part, i) => {
    if (i % 2) { word.push(<span key={word.length} dangerouslySetInnerHTML={{ __html: draw(title ? part.replaceAll('\\dfrac', '\\tfrac') : part) }} />); hasMath = true; return; }
    for (const piece of part.split(/(\s+)/)) if (/^\s/.test(piece)) { flush(); out.push(piece); } else if (piece) word.push(piece);
  });
  flush();
  return out;
}

/** before = 먼저 볼 유형 */
export function PrescriptionBody({ rx, before }: { rx: Prescription; before: { name: string; unit: string }[] }) {
  const part = (title: string, lines: string[], List: 'ul' | 'ol' = 'ul') => (
    <section><h4>{title}</h4><List>{lines.map((x, i) => <li key={i}><MathText>{x}</MathText></li>)}</List></section>
  );
  return <>
    <div className="rx-two"><div>{part('왜 틀리나', rx.why)}{part('먼저 다시 볼 것', rx.review)}</div><div>{part('풀이 첫 단추', rx.start, 'ol')}{part('스스로 확인', rx.check)}</div></div>
    {before.length > 0 && <p className="rx-before"><b>먼저 볼 유형</b> {before.map((t) => <span key={t.name}><MathText>{t.name}</MathText> <small>{t.unit}</small></span>)}</p>}
  </>;
}

/** 틀린 번호. 시너지뿐이면 번호만, 다른 자료가 섞이면 어디 것인지 함께. named = 늘 함께 */
export function numbersOf(list: Problem[], named = false): string {
  const books = [...Map.groupBy(list, (p) => p.textbook)], plain = !named && books.length === 1 && kindOf(books[0][0]) === 'synergy';
  return books.map(([t, ps]) => t === 'twin' ? ps.map((p) => p.label).join(', ') : `${plain ? '' : `${isExam(kindOf(t)) ? shortName(t) : KIND_NAME[kindOf(t)]} `}${formatNumbers(ps.map((p) => p.number))}번`).join(' · ');
}
