/**
 * 유사문제 문제지. 틀린 유형의 문항을 골라 번호 1..n 을 붙여 저장해 두고, 트윈 유사문제찾기가 그 문항으로 인쇄한다.
 * 채점한 뒤에는 문제지 번호로 넣는다: 기록의 textbook 칸에 'sheet/<문제지 id>', 번호는 1..n (표와 옛 기록의 모양은 그대로).
 * 셀 때 원래 문항으로 바꾼다. 오답추적에 있는 문항이면 그 키 그대로, 없는 문항(변형·교과서)은 'twin/<트윈 id>' 로 유형·난이도와 함께 센다.
 */
import type { Catalog, Problem } from './catalog.ts';
import { lastEvents } from './recommend.ts';
import type { Event } from './records.ts';
import { DIFFICULTIES, type Difficulty, type Grade } from './settings.ts';

export type SheetItem = {
  no: number;
  /** 트윈 유사문제찾기의 문항 id(원본 또는 변형) */
  twin: string;
  /** 변형이면 그 원본의 트윈 id, 원본이면 자기 id */
  parent: string;
  /** 과목 이름: '대수' */
  subject: string;
  /** 오답추적 문항 키. 변형과 오답추적에 없는 문항이면 null */
  key: string | null;
  type: string;
  level: Difficulty;
  /** 어디서 온 문제인지: '시너지 대수 0721번', 변형이면 뒤에 ' 변형'(한 원본에 둘 이상이면 ' 변형 1') */
  label: string;
};
export type Sheet = { id: string; studentId: string; schoolYear: number; grade: Grade; subject: string; title: string; date: string; items: SheetItem[]; createdAt: string };

export const SHEET_MAX = 50;
const PREFIX = 'sheet/';
export const isSheetId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9]{12}$/.test(v);
export const sheetBook = (id: string) => PREFIX + id;
export const isSheet = (textbook: string) => textbook.startsWith(PREFIX);
export const sheetIdOf = (textbook: string) => (isSheet(textbook) ? textbook.slice(PREFIX.length) : '');
/** 추측하기 어려운 짧은 이름(60비트). 헷갈리는 글자(0·o, 1·l)는 쓰지 않는다 */
export const newSheetId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => 'abcdefghijkmnpqrstuvwxyz23456789'[n % 32]).join('');

const twinKey = (id: string) => `twin/${id}`;
const keyOf = (i: Pick<SheetItem, 'key' | 'twin'>) => i.key ?? twinKey(i.twin);
/** 문제지 번호 → 원래 문항 키. 모르는(지운) 문제지면 빈 것 */
export type SheetKeys = ReadonlyMap<string, ReadonlyMap<number, string>>;
export const keysOf = (sheets: Sheet[]): SheetKeys => new Map(sheets.map((s) => [sheetBook(s.id), new Map(s.items.map((i) => [i.no, keyOf(i)]))]));

/** 문제지에만 있는 문항(변형·교과서)을 그 과목의 판정·근거에 보탠다. 추천에 쓰는 problems·byType 은 그대로다 */
export function withSheets(base: Catalog, sheets: Sheet[]): Catalog {
  const mine = sheets.flatMap((s) => s.items).filter((i) => i.key === null && i.subject === base.subject && base.types.has(i.type));
  if (!mine.length) return base;
  const byKey = new Map(base.byKey);
  for (const i of mine) {
    const t = base.types.get(i.type)!, key = keyOf(i);
    const problem: Problem = { key, textbook: 'twin', problemKey: i.twin, number: i.no, label: i.label, source: '유사문제', unit: t.unit, typeCode: t.code, typeName: t.name, difficulty: i.level, selected: true, topic: '', answer: '' };
    byKey.set(key, problem);
  }
  const units = [...base.units, ...new Set(mine.map((i) => base.types.get(i.type)!.unit).filter((u) => !base.units.includes(u)))];
  return { ...base, byKey, units };
}

/** 문제지를 만든 뒤 넣은 채점 기록(최근 것 하나). 없으면 아직 */
export const doneOn = <T extends { textbook: string; date: string }>(sheet: Sheet, sessions: T[]): T | undefined =>
  sessions.filter((s) => s.textbook === sheetBook(sheet.id)).toSorted((a, b) => b.date.localeCompare(a.date))[0];

// ── 담을 수 있는 문항 ─────────────────────────────────────────

/** data/tracking/practice-<과목>.json (scripts/tracking_practice.mjs 가 트윈 자료에서 만듦) */
export type PracticeFile = {
  version: number; builtAt: string; subject: string; types: string[];
  /** [트윈 id, 변형이면 원본 id, 유형, 난이도, 출처(B 시너지·G 고쟁이·N 내신·M 모의고사·T 교과서), 오답추적 키, 똑같은 문제를 대표하는 키, 이름(변형은 '', 원본이 '문제 오류'라 목록에 없으면 변형에도 적음)] */
  items: [string, string, number, number, string, string, string, string][];
};
export type PracticeItem = Omit<SheetItem, 'no'> & { variant: boolean; source: string; same: string };
export type Pool = { subject: string; byId: ReadonlyMap<string, PracticeItem>; byType: ReadonlyMap<string, PracticeItem[]> };

export function openPool(file: PracticeFile): Pool {
  const byId = new Map<string, PracticeItem>(), names = new Map(file.items.map((i) => [i[0], i[7]]));
  /** 한 원본의 변형들. 목록의 차례가 트윈 찾기의 변형 차례이고 교과서변형의 변형 1·변형 2와도 같다 */
  const kids = Map.groupBy(file.items.filter((i) => i[1]), (i) => i[1]);
  const nth = (parent: string, twin: string) => { const all = kids.get(parent)!; return all.length > 1 ? ` ${all.findIndex((i) => i[0] === twin) + 1}` : ''; };
  for (const [twin, parent, type, level, source, key, same, name] of file.items) {
    byId.set(twin, {
      twin, parent: parent || twin, subject: file.subject, key: key || null, type: file.types[type], level: DIFFICULTIES[level],
      label: parent ? `${name || `${names.get(parent)} 변형`}${nth(parent, twin)}` : name, variant: !!parent, source, same,
    });
  }
  return { subject: file.subject, byId, byType: Map.groupBy(byId.values(), (i) => i.type) };
}

/** 고른 트윈 id 차례대로 1번부터. 목록에 없거나 두 번 든 것이 있으면 null */
export function sheetItems(pool: Pool, twins: string[]): SheetItem[] | null {
  if (!twins.length || twins.length > SHEET_MAX || new Set(twins).size !== twins.length) return null;
  const items = twins.map((t) => pool.byId.get(t));
  if (items.some((i) => !i)) return null;
  return items.map((i, n) => ({ no: n + 1, twin: i!.twin, parent: i!.parent, subject: i!.subject, key: i!.key, type: i!.type, level: i!.level, label: i!.label }));
}

export type Fresh = 'new' | 'given' | 'missed';
export const FRESH_NAME: Record<Fresh, string> = { new: '', given: '전에 문제지에 넣음', missed: '전에 틀린 문제' };
export type Candidate = PracticeItem & { fresh: Fresh };
const levelAt = (d: Difficulty) => DIFFICULTIES.indexOf(d);
const TIER: Record<Fresh, number> = { new: 0, given: 1, missed: 2 };
const FROM = 'BNMTG';

/** 그 유형에서 줄 수 있는 문항 모두(차례 없음). 맞힌 문항은 뺀다. 화면의 탭에 적는 수도 이것을 센다 */
export function usable(pool: Pool, typeCode: string, events: Event[], sheets: Sheet[]): Candidate[] {
  const last = lastEvents(events), given = new Set(sheets.flatMap((s) => s.items.map((i) => i.twin)));
  return (pool.byType.get(typeCode) ?? []).flatMap((i) => {
    const r = (last.get(i.same || keyOf(i)) ?? last.get(keyOf(i)))?.result;
    return r === 'right' ? [] : [{ ...i, fresh: r ? 'missed' as const : given.has(i.twin) ? 'given' as const : 'new' as const }];
  });
}

/**
 * 그 유형에서 줄 문항을 줄 차례대로. source 를 주면 그 자료 안에서만 차례를 매긴다(전체에서 자른 뒤 거르지 않는다). limit 은 앞에서부터 몇 개.
 * 안 푼 것 → 전에 문제지로 뽑아 간 것 → 전에 틀린 것 차례이고, 그 안에서 난이도는 틀린 난이도의 한 단계 아래 → 같은 단계 → 한 단계 위를 돌아가며(없으면 가까운 것).
 * 같은 단계는 틀린 문항의 변형을 먼저, 아래·위 단계는 원본을 먼저 준다. taken 과 한 식구(원본과 그 변형, 똑같은 문제)인 것은 맨 뒤로 보낸다.
 * level = 한 문항의 난이도를 기준으로 줄 때(번호별). 없으면 그 유형에서 틀린 문항들의 난이도. limit 을 늘려도 앞의 차례는 그대로다. events = 그 학생의 모든 기록(끈 자료까지), 문제지 번호는 원래 문항으로 바꾼 것
 */
export function candidates(pool: Pool, typeCode: string, events: Event[], sheets: Sheet[], { taken = [], source, level, limit = Infinity }: { taken?: PracticeItem[]; source?: string; level?: Difficulty; limit?: number } = {}): Candidate[] {
  const all = usable(pool, typeCode, events, sheets), missed = all.filter((i) => i.fresh === 'missed'), near = new Set(missed.map((i) => i.parent));
  // 틀린 문항이 가장 많은 난이도(같으면 쉬운 쪽). 목록에 없는 교재에서만 틀렸으면 '중'
  const count = DIFFICULTIES.map((d) => missed.filter((i) => i.level === d).length), most = Math.max(...count), base = level ? levelAt(level) : most ? count.indexOf(most) : 1;
  const left = source ? all.filter((i) => i.source === source) : all;
  const used = new Set(taken.flatMap(family)), out: Candidate[] = [];
  const start = taken.filter((i) => i.type === typeCode).length;
  while (left.length && out.length < limit) {
    const step = [-1, 0, 1][(start + out.length) % 3], want = Math.min(4, Math.max(0, base + step));
    const cost = (i: Candidate) => [
      TIER[i.fresh], Number(family(i).some((f) => used.has(f))), Math.abs(levelAt(i.level) - want), levelAt(i.level),
      step === 0 ? Number(!(i.variant && near.has(i.parent))) : Number(i.variant), FROM.indexOf(i.source),
    ];
    let best = 0, low = cost(left[0]);
    for (let n = 1; n < left.length; n++) { const c = cost(left[n]), at = c.findIndex((v, k) => v !== low[k]); if (at >= 0 && c[at] < low[at]) { best = n; low = c; } }
    const [next] = left.splice(best, 1);
    out.push(next);
    family(next).forEach((f) => used.add(f));
  }
  return out;
}
const family = (i: PracticeItem) => [i.parent, i.same || i.key || i.twin];

/** 처음 고른 문항: 유형마다 per 개씩. 문제지 안에서는 유형끼리 모으고 쉬운 것부터 */
export function pickItems(pool: Pool, typeCodes: string[], per: number, events: Event[], sheets: Sheet[]): Candidate[] {
  const out: Candidate[] = [];
  for (const code of typeCodes) out.push(...easyFirst(candidates(pool, code, events, sheets, { taken: out, limit: per })));
  return out;
}
export const easyFirst = <T extends { level: Difficulty }>(list: T[]) => list.toSorted((a, b) => levelAt(a.level) - levelAt(b.level));
