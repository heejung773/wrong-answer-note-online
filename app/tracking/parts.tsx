'use client';

import { Fragment, type ReactNode } from 'react';
import { MACROS, splitMath, type Prescription } from '@/lib/tracking/prescription';
import { STATE_NAME, type State } from '@/lib/tracking/judge';
import { renderToString } from '@/lib/tracking/katex/katex.min.js';

export const MARK = { right: ['○', '맞음'], wrong: ['╱', '틀림'], retry: ['△', '세모'], skip: ['–', '안 풂'] } as const;
export const shortDate = (d: string) => `${d.split('-').map(Number).join('. ')}.`;
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

const ICON: Record<State, string> = { weak: '!', watch: '?', improving: '↗', resolved: '✓', fine: '·', unknown: '·' };
export const Badge = ({ state }: { state: State }) => <span className={`badge s-${state}`}><span aria-hidden="true">{ICON[state]}</span>{STATE_NAME[state]}</span>;

export function Card({ title, right, num, id, children }: { title: ReactNode; right?: ReactNode; num?: number; id?: string; children: ReactNode }) {
  return (
    <section className="card" id={id}>
      <header>{num && <span className="num">{num}</span>}<h2>{title}</h2>{right && <span className="right">{right}</span>}</header>
      <div className="body">{children}</div>
    </section>
  );
}

export const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" className="chip" aria-pressed={on} onClick={() => { if (!on) onClick(); }}>{children}</button>
);
/** 하나씩 켜고 끄는 단추 */
export const Toggle = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" className="chip" aria-pressed={on} onClick={onClick}>{on ? '✓ ' : ''}{children}</button>
);
export const Tile = ({ n, children }: { n: number; children: ReactNode }) => <div className="tile"><b>{n}</b><span>{children}</span></div>;

function draw(tex: string) {
  const html = renderToString(tex, { throwOnError: false, strict: false, macros: { ...MACROS } });
  // 긴 수식은 =, + 뒤에서만 줄을 나눈다(낱말 전체가 nowrap 이라 나눌 자리를 적어 준다)
  return html.replaceAll('</span><span class="katex-base">', '</span><wbr><span class="katex-base">');
}

/**
 * 글 속의 $…$ 를 수식으로. 띄어쓰기 없이 수식에 붙은 조사·쉼표·괄호는 한 낱말(.stick)로 묶어 줄 끝에서 떨어지지 않게 한다.
 */
export function MathText({ children }: { children: string }) {
  const out: ReactNode[] = [];
  let word: ReactNode[] = [], hasMath = false;
  const flush = () => { if (word.length) out.push(hasMath ? <span className="stick" key={out.length}>{word}</span> : <Fragment key={out.length}>{word}</Fragment>); word = []; hasMath = false; };
  splitMath(children).forEach((part, i) => {
    if (i % 2) { word.push(<span key={word.length} dangerouslySetInnerHTML={{ __html: draw(part) }} />); hasMath = true; return; }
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

export type Point = { date: string; value: number; tip: string };
/** 계단 모양 선그림 하나. 가로는 실제 날짜 간격. */
export function StepChart({ points, line, lineName, whole = false }: { points: Point[]; line?: number; lineName?: string; whole?: boolean }) {
  const W = innerWidth < 720 ? 340 : 760, H = 150, L = 30, R = 14, T = 16, B = 24;
  const t = points.map((p) => Date.parse(p.date)), t0 = t[0], span = t.at(-1)! - t0 || 1;
  const max = Math.max(line ? line * 1.3 : 0, ...points.map((p) => p.value), whole ? 2 : 0) * 1.08;
  const x = (i: number) => L + ((t[i] - t0) / span) * (W - L - R), y = (v: number) => H - B - (v / max) * (H - T - B);
  const path = points.map((p, i) => (i ? `H${x(i).toFixed(1)}V${y(p.value).toFixed(1)}` : `M${x(0)} ${y(p.value).toFixed(1)}`)).join('');
  const step = Math.max(1, Math.ceil(max / 4)), ticks: number[] = [];
  for (let v = 0; v <= max; v += step) ticks.push(v);
  const cut = (i: number) => (i <= 0 ? L : i >= points.length ? W : (x(i - 1) + x(i)) / 2);
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- 그림 설명이 붙은 svg
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={points.map((p) => p.tip).join(' / ')}>
      {ticks.map((v) => <Fragment key={v}><path d={`M${L} ${y(v)}H${W - R}`} stroke="#293548" /><text x={L - 8} y={y(v) + 4} textAnchor="end">{v}</text></Fragment>)}
      {line && <><path d={`M${L} ${y(line)}H${W - R}`} stroke="#92a6be" strokeDasharray="4 4" /><text x={W - R} y={y(line) - 5} textAnchor="end">{lineName}</text></>}
      <path d={path} fill="none" stroke="#52d5d4" strokeWidth="2" strokeLinejoin="round" />
      {points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.value)} r="4" fill="#52d5d4" stroke="#172538" strokeWidth="2" />)}
      <text x={L} y={H - 6}>{shortDate(points[0].date)}</text><text x={W - R} y={H - 6} textAnchor="end">{shortDate(points.at(-1)!.date)}</text>
      {points.map((p, i) => <rect key={i} x={cut(i)} y="0" width={Math.max(1, cut(i + 1) - cut(i))} height={H} fill="transparent" data-tip={p.tip} />)}
    </svg>
  );
}
