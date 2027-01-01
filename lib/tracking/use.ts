/**
 * 오답분석 화면에서 고르는 것: 어떤 자료의 기록을 셀지(켜고 끄기).
 * 끈 자료는 기록이 아예 없는 것과 똑같이 센다. 다만 그 자료에서 이미 푼 문제를 '안 푼 문제'로 권하지는 않는다.
 * 이 브라우저에만 남는다(학생 이름은 들어가지 않음). 끈 것만 적어 두므로 처음에는 모두 켜져 있다.
 */
import type { Catalog } from './catalog.ts';
import { KIND_NAME, kindOf, type Kind } from './exams.ts';
import { GRADES } from './settings.ts';
import type { Event, Session } from './records.ts';

/** 켜고 끄는 단위: 모의고사는 학년마다 따로 */
export type Part = Exclude<Kind, 'mock'> | 'mock1' | 'mock2' | 'mock3';
export const PART_NAME: Record<Part, string> = { synergy: KIND_NAME.synergy, gojaengi: KIND_NAME.gojaengi, naesin: KIND_NAME.naesin, mock1: '고1 모의고사', mock2: '고2 모의고사', mock3: '고3 모의고사', sheet: KIND_NAME.sheet };
const MOCKS = ['mock1', 'mock2', 'mock3'] as const;
/** 교재·시험 이름이나 문항 키 → 켜고 끄는 단위. 학년을 알 수 없는 모의고사 이름은 고3 으로 본다 */
export function partOf(textbook: string): Part {
  const kind = kindOf(textbook);
  return kind === 'mock' ? MOCKS[GRADES.findIndex((g) => textbook.startsWith(`mock/${g}_`))] ?? 'mock3' : kind;
}

export type Use = { off: Part[] };
export const ALL_ON: Use = { off: [] };

const KEY = 'tracking-use', PARTS = Object.keys(PART_NAME) as Part[];
export function readUse(box: Pick<Storage, 'getItem'>): Use {
  try {
    const v = JSON.parse(box.getItem(KEY) ?? 'null') as { off?: unknown } | null, saved: unknown[] = Array.isArray(v?.off) ? v.off : [];
    // 'mock' = 학년을 나누기 전에 끈 모의고사: 세 학년 모두 끈 것으로
    return { off: PARTS.filter((k) => saved.includes(k) || (k.startsWith('mock') && saved.includes('mock'))) };
  } catch { return ALL_ON; }
}
export function saveUse(box: Pick<Storage, 'setItem'>, use: Use) {
  try { box.setItem(KEY, JSON.stringify(use)); } catch { /* 저장소를 못 쓰는 브라우저: 이 창에서만 */ }
}

const keep = (box: Pick<Storage, 'setItem'>, key: string, value: string) => { try { box.setItem(key, value); } catch { /* 저장소를 못 쓰는 브라우저: 이 화면에서만 */ } };
const kept = (box: Pick<Storage, 'getItem'>, key: string) => { try { return box.getItem(key); } catch { return null; } };
/** 접는 카드(단원별 오답분석·유사문제 풀기)를 펴 두었나. 카드마다 따로, 학생·과목과는 상관없이 */
export type Fold = 'units' | 'similar';
export const readOpen = (box: Pick<Storage, 'getItem'>, fold: Fold) => kept(box, `tracking-${fold}`) !== 'closed';
export const saveOpen = (box: Pick<Storage, 'setItem'>, fold: Fold, open: boolean) => keep(box, `tracking-${fold}`, open ? 'open' : 'closed');
/** 유사문제를 유형마다 볼지, 틀린 번호마다 볼지 */
export type By = 'type' | 'number';
export const readBy = (box: Pick<Storage, 'getItem'>): By => (kept(box, 'tracking-similar-by') === 'number' ? 'number' : 'type');
export const saveBy = (box: Pick<Storage, 'setItem'>, by: By) => keep(box, 'tracking-similar-by', by);

export const counted = (sessions: Session[], { off }: Use) => (off.length ? sessions.filter((s) => !off.includes(partOf(s.textbook))) : sessions);
export const inSubject = ({ byKey, loose }: Catalog, { key }: Event) => byKey.has(key) || !!loose?.has(key);
/** 이 과목에 기록이 있는 자료. 여기에 없는 자료의 단추는 보이지 않는다 */
export function partsIn(catalog: Catalog, events: Event[]): Part[] {
  const has = new Set(events.filter((e) => inSubject(catalog, e)).map((e) => partOf(e.book ?? e.key)));
  return PARTS.filter((k) => has.has(k));
}
