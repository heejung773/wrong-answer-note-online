/**
 * 약점 화면에서 고르는 두 가지: 어떤 자료의 기록을 셀지(켜고 끄기), 풀릴 문제를 어느 교재에서 뽑을지.
 * 끈 자료는 기록이 아예 없는 것과 똑같이 센다. 다만 그 자료에서 이미 푼 문제를 '안 푼 문제'로 권하지는 않는다.
 * 이 브라우저에만 남는다(학생 이름은 들어가지 않음). 끈 것만 적어 두므로 처음에는 모두 켜져 있다.
 */
import type { Catalog } from './catalog.ts';
import { KIND_NAME, kindOf, type Kind } from './exams.ts';
import type { Event, Session } from './records.ts';

export const FROM_NAME = { both: '둘 다', synergy: '시너지만', gojaengi: '고쟁이만' } as const;
export type From = keyof typeof FROM_NAME;
export type Use = { off: Kind[]; from: From };
export const ALL_ON: Use = { off: [], from: 'both' };

const KEY = 'tracking-use', KINDS = Object.keys(KIND_NAME) as Kind[];
export function readUse(box: Pick<Storage, 'getItem'>): Use {
  try {
    const v = JSON.parse(box.getItem(KEY) ?? 'null') as Partial<Use> | null;
    return { off: KINDS.filter((k) => Array.isArray(v?.off) && v.off.includes(k)), from: v?.from && Object.hasOwn(FROM_NAME, v.from) ? v.from : 'both' };
  } catch { return ALL_ON; }
}
export function saveUse(box: Pick<Storage, 'setItem'>, use: Use) {
  try { box.setItem(KEY, JSON.stringify(use)); } catch { /* 저장소를 못 쓰는 브라우저: 이 창에서만 */ }
}

export const counted = (sessions: Session[], { off }: Use) => (off.length ? sessions.filter((s) => !off.includes(kindOf(s.textbook))) : sessions);
export const inSubject = ({ byKey, loose }: Catalog, { key }: Event) => byKey.has(key) || !!loose?.has(key);
/** 이 과목에 기록이 있는 자료. 여기에 없는 자료의 단추는 보이지 않는다 */
export function kindsIn(catalog: Catalog, events: Event[]): Kind[] {
  const has = new Set(events.filter((e) => inSubject(catalog, e)).map((e) => kindOf(e.key)));
  return KINDS.filter((k) => has.has(k));
}
/** 풀릴 문제를 뽑을 교재. 고쟁이가 없는 과목은 언제나 시너지 */
export function drawFrom(catalog: Catalog, { from }: Use): { name: string; catalog: Catalog }[] {
  const more = catalog.more ?? [];
  if (!more.length) return [{ name: KIND_NAME.synergy, catalog }];
  return [...(from === 'gojaengi' ? [] : [{ name: KIND_NAME.synergy, catalog }]), ...(from === 'synergy' ? [] : more.map((c) => ({ name: KIND_NAME.gojaengi, catalog: c })))];
}
