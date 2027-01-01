/**
 * 오답 유형: 틀린 문제를 유형대로 모은 것(선생님 2027-01-01). 점수나 기준으로 거르지 않는다 — 하나라도 틀린 유형은 모두 나온다.
 * 세는 법: 문항마다 한 번(같은 문제를 두 번 틀려도 1개, 자료가 달라도 똑같은 문제면 1개).
 * 다시 맞힘: 틀린 뒤 다시 풀어 마지막에 맞힌 문항. 틀린 수에는 남고 표시만 바뀌며, '다시 풀 문제'(redoList)에서 빠지는 것과 늘 같다.
 */
import type { Catalog, Problem } from './catalog.ts';
import { redoList } from './recommend.ts';
import type { Event } from './records.ts';

export type WrongItem = { problem: Problem; /** 다시 맞힘 */ again: boolean };
export type WrongType = {
  code: string; name: string; unit: string;
  /** 틀린 문항(다시 맞힌 것까지)·푼 문항·다시 맞힌 문항 수 */
  wrong: number; solved: number; again: number;
  items: WrongItem[];
  /** 틀린 기록과, 틀린 뒤 다시 맞힌 기록(푼 차례). 틀린 적 없이 맞힌 것은 뺀다: 교재의 맞음은 어림으로 채운 것이라. repeat = 전에 푼 문제를 다시 품 */
  events: (Event & { problem: Problem; repeat: boolean })[];
};
export type WrongUnit = { unit: string; solved: number; wrong: number; types: number };
export type WrongSummary = {
  /** 많이 틀린 것부터, 같으면 틀린 비율이 높은 것부터 */
  types: WrongType[];
  units: WrongUnit[]; // 교재 순서
  solved: number; wrong: number; days: number;
  /** 유형 정보가 없어 types 에 못 들어간 틀린 문항 수 */
  untyped: number;
};

/** events = 보고 있는 학년의 기록, all = 모든 학년 기록(다음 학년에 다시 맞힌 것도 알기 위해) */
export function wrongTypes(catalog: Catalog, events: Event[], all: Event[] = events): WrongSummary {
  const left = new Set(redoList(catalog, events, all).map((r) => r.problem.key));
  /** 문항마다: 마지막에 틀린 기록의 문항. 똑같은 문제는 하나로 */
  const seen = new Map<string, { first: Problem; wrong?: Problem }>(), types = new Map<string, WrongType>(), days = new Set<string>(), loose = new Set<string>();
  for (const e of events) {
    const id = e.same ?? e.key, problem = catalog.byKey.get(e.key);
    if (!problem) { if (e.result === 'wrong' && catalog.loose?.has(e.key)) loose.add(id); continue; } // 다른 과목이거나 유형 정보가 없는 번호
    days.add(e.date);
    const at = seen.get(id), now = at ?? { first: problem };
    seen.set(id, now);
    if (e.result === 'wrong') now.wrong = problem;
    const code = now.first.typeCode;
    if (!code) continue;
    const t = types.get(code) ?? { code, name: now.first.typeName, unit: now.first.unit, wrong: 0, solved: 0, again: 0, items: [], events: [] };
    types.set(code, t);
    if (now.wrong) t.events.push({ ...e, problem, repeat: !!at });
  }
  const units = new Map<string, WrongUnit>();
  let wrong = 0, untyped = loose.size;
  for (const { first, wrong: problem } of seen.values()) {
    const u = units.get(first.unit) ?? { unit: first.unit, solved: 0, wrong: 0, types: 0 }, t = types.get(first.typeCode);
    units.set(first.unit, u);
    u.solved++; if (t) t.solved++;
    if (!problem) continue;
    u.wrong++; wrong++;
    if (!t) { untyped++; continue; }
    const again = !left.has(problem.key);
    t.wrong++; if (again) t.again++;
    t.items.push({ problem, again });
  }
  const list = [...types.values()].filter((t) => t.wrong > 0).sort((a, b) => b.wrong - a.wrong || b.wrong / b.solved - a.wrong / a.solved || a.code.localeCompare(b.code));
  for (const t of list) { units.get(t.unit)!.types++; t.items.sort((a, b) => a.problem.textbook.localeCompare(b.problem.textbook) || a.problem.number - b.problem.number); }
  return { types: list, units: catalog.units.flatMap((u) => units.get(u) ?? []), solved: seen.size, wrong, days: days.size, untyped };
}
