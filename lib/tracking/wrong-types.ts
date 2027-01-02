/**
 * 오답 유형: 틀린 문제를 유형대로 모은 것(선생님 2027-01-01). 점수나 기준으로 거르지 않는다 — 하나라도 틀린 유형은 모두 나온다.
 * 세는 법: 문항마다 한 번(같은 문제를 두 번 틀려도 1개, 자료가 달라도 똑같은 문제면 1개).
 * 아직 틀림(left)은 '다시 풀 문제'(redoList)와 늘 같다: 모든 유형과 '유형 없음'을 더하거나 모든 단원을 더하면 그 수다. 틀린 뒤 다시 풀어 맞힌 문항은 again.
 */
import type { Catalog, Problem } from './catalog.ts';
import { isExam, kindOf } from './exams.ts';
import { redoList } from './recommend.ts';
import type { Event } from './records.ts';

export type Missed = { /** 아직 틀림 */ left: Problem[]; /** 다시 맞힘 */ again: Problem[] };
export type WrongType = Missed & { code: string; name: string; unit: string };
export type WrongSummary = {
  /** 아직 틀린 문제가 많은 것부터, 같으면 교재 차례 */
  types: WrongType[];
  /** 유형 정보가 없는 틀린 문항 */
  untyped: Missed;
  /** 아직 틀린 문제가 있는 단원, 교재 차례. 단원을 모르는 것은 맨 끝에 unit '' */
  units: { unit: string; count: number }[];
  solved: number;
};

/** 아직 틀린 문제가 있는 유형. 나중에 모두 맞힌 유형은 칸만 남고 세지 않는다 */
export const openTypes = (types: WrongType[]) => types.filter((t) => t.left.length > 0);

/** 아직 틀린 번호마다 한 줄, 화면의 교재별 번호 줄과 같은 차례: 시너지 → 고쟁이 → 문제지 → 교과서변형 → 시험(안에서는 번호 차례). 유형을 모르는 번호는 없다 */
export function wrongNumbers(types: WrongType[]): { problem: Problem; type: WrongType }[] {
  const all = types.flatMap((type) => type.left.map((problem) => ({ problem, type }))).sort((a, b) => a.problem.number - b.problem.number);
  const rank = ({ problem: { textbook } }: { problem: Problem }) => (textbook === 'twin' ? 2 : kindOf(textbook) === 'tb' ? 2.5 : isExam(kindOf(textbook)) ? 3 : kindOf(textbook) === 'synergy' ? 0 : 1);
  return [...Map.groupBy(all, (x) => x.problem.textbook).values()].sort((a, b) => rank(a[0]) - rank(b[0])).flat();
}

/** events = 보고 있는 학년의 기록, all = 모든 학년 기록(다음 학년에 다시 맞힌 것도 알기 위해) */
export function wrongTypes(catalog: Catalog, events: Event[], all: Event[] = events): WrongSummary {
  const still = new Set(redoList(catalog, events, all).map((r) => r.problem.key));
  /** 문항마다: 유형을 아는 첫 문항, 마지막에 틀린 기록의 문항. 똑같은 문제는 하나로 */
  const seen = new Map<string, { typed?: Problem; wrong?: Problem }>();
  let solved = 0;
  for (const e of events) {
    const id = e.same ?? e.key, known = catalog.byKey.get(e.key), problem = known ?? catalog.loose?.get(e.key);
    if (!problem) continue; // 다른 과목
    const now = seen.get(id) ?? {};
    if (known && !seen.has(id)) solved++;
    seen.set(id, now);
    if (problem.typeCode) now.typed ??= problem;
    if (e.result === 'wrong') now.wrong = problem;
  }
  const types = new Map<string, WrongType>(), untyped: Missed = { left: [], again: [] }, units = new Map<string, number>();
  for (const { typed, wrong } of seen.values()) {
    if (!wrong) continue;
    const at: Missed = typed ? types.get(typed.typeCode) ?? { code: typed.typeCode, name: typed.typeName, unit: typed.unit, left: [], again: [] } : untyped;
    if (typed) types.set(typed.typeCode, at as WrongType);
    if (!still.has(wrong.key)) { at.again.push(wrong); continue; }
    at.left.push(wrong);
    const { unit } = typed ?? wrong, name = catalog.units.includes(unit) ? unit : '';
    units.set(name, (units.get(name) ?? 0) + 1);
  }
  for (const m of [...types.values(), untyped]) for (const list of [m.left, m.again]) list.sort((a, b) => a.textbook.localeCompare(b.textbook) || a.number - b.number);
  // 교재 차례: 단원, 그 안에서는 보이는 교재 번호(교재에서 틀린 것이 없으면 그 유형이 처음 나오는 번호)
  const place = (t: WrongType) => [-t.left.length, catalog.units.indexOf(t.unit), (t.left.find((p) => p.textbook === catalog.textbook) ?? catalog.byType.get(t.code)?.[0])?.number ?? Infinity];
  const order = (a: WrongType, b: WrongType) => { const x = place(a), y = place(b), i = x.findIndex((v, n) => v !== y[n]); return i < 0 ? a.code.localeCompare(b.code) : x[i] - y[i]; };
  return { types: [...types.values()].sort(order), untyped, units: [...catalog.units, ''].flatMap((unit) => { const count = units.get(unit); return count ? { unit, count } : []; }), solved };
}

/** nth = 몇 번째 틀림인지. later = 이 뒤로는 틀리지 않고 맞혔다(그 문제를 마지막으로 틀린 줄에만) */
export type LogItem = { problem: Problem; nth: number; later: boolean };
export type WrongLog = { rows: { id: string; date: string; /** 교재·시험·문제지 */ book: string; items: LogItem[] }[]; total: number; repeated: number; later: number };
/**
 * 넣은 날마다 틀린 문항, 최근 것부터(월별 기록 보기의 그달 기록, 오답입력의 지난 기록). 여기 total 은 틀린 횟수를 그대로 더한 누적이다.
 * total - repeated(같은 문제를 또 틀림) - later(나중에 맞힘) = 아직 틀림(wrongTypes 의 left 를 더한 것)
 */
export function wrongLog(catalog: Catalog, events: Event[], { types, untyped }: WrongSummary): WrongLog {
  const later = new Set([...types, untyped].flatMap((m) => m.again.map((p) => p.key)));
  const rows = new Map<string, WrongLog['rows'][number]>(), last = new Map<string, LogItem>();
  let total = 0, repeated = 0;
  for (const e of events) {
    const problem = catalog.byKey.get(e.key) ?? catalog.loose?.get(e.key);
    if (!problem) continue;
    const row = rows.get(e.sessionId) ?? { id: e.sessionId, date: e.date, book: e.book ?? problem.textbook, items: [] };
    rows.set(e.sessionId, row);
    if (e.result !== 'wrong') continue;
    const id = e.same ?? e.key, before = last.get(id), item = { problem, nth: (before?.nth ?? 0) + 1, later: later.has(problem.key) };
    if (before) { before.later = false; repeated++; }
    last.set(id, item); row.items.push(item); total++;
  }
  return { rows: [...rows.values()].reverse(), total, repeated, later: [...last.values()].filter((i) => i.later).length };
}

/** 기록마다 문항 키 → 몇 번째 틀림·나중에 맞힘. 과목마다 wrongLog 로 센 것을 모은다(모의고사 한 번에 여러 과목이 들 수 있다). 과목을 모르는 문항은 없다 */
export function wrongMarks(catalogs: Iterable<Catalog>, events: Event[], all: Event[] = events): Map<string, Map<string, LogItem>> {
  const out = new Map<string, Map<string, LogItem>>();
  for (const c of catalogs) for (const { id, items } of wrongLog(c, events, wrongTypes(c, events, all)).rows) {
    const at = out.get(id) ?? new Map<string, LogItem>();
    out.set(id, at);
    for (const i of items) at.set(i.problem.key, i);
  }
  return out;
}
