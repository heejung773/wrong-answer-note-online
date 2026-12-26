/** 약한 유형에서 다시 풀 문항 고르기. */
import type { Catalog, Problem } from './catalog.ts';
import type { Event, Result } from './records.ts';
import { DIFFICULTIES } from './settings.ts';

export type Practice = {
  /** 마지막으로 풀었을 때 틀림이나 세모였던 문항. 다시 풀어 맞음이 들어오면 저절로 빠진다(처음 기록은 그대로 남음). */
  redo: { problem: Problem; result: Result }[];
  /** 한 번도 안 푼 같은 유형 문항, 쉬운 것부터 */
  fresh: Problem[];
};

const level = (p: Problem) => DIFFICULTIES.indexOf(p.difficulty);

/** 문항마다 마지막 결과. events 는 eventsOf 가 준 순서(날짜 → 저장한 순서) 그대로 넣는다. */
export function lastResults(events: Event[]): Map<string, Result> {
  return new Map(events.map((e) => [e.key, e.result]));
}

/**
 * 유형과 상관없이 아직 맞히지 못한 문항 모두(번호 순서).
 * events = 보고 있는 학년의 기록. all = 모든 학년 기록(다음 학년에 다시 풀어 맞힌 것도 빼기 위해).
 */
export function redoList(catalog: Catalog, events: Event[], all: Event[] = events): { problem: Problem; result: Result }[] {
  const now = lastResults(all);
  return [...lastResults(events)]
    .filter(([key, result]) => result !== 'right' && now.get(key) !== 'right' && catalog.byKey.has(key))
    .map(([key, result]) => ({ problem: catalog.byKey.get(key)!, result }))
    .sort((a, b) => a.problem.number - b.problem.number);
}

/** events 는 그 학생의 모든 학년 기록(지난 학년에 푼 문항도 '푼 것'). */
export function practiceFor(catalog: Catalog, events: Event[], typeCode: string): Practice {
  const last = lastResults(events);
  const all = catalog.byType.get(typeCode) ?? [];
  const easyFirst = (a: Problem, b: Problem) => level(a) - level(b) || a.number - b.number;
  return {
    redo: all.filter((p) => last.has(p.key) && last.get(p.key) !== 'right').sort(easyFirst).map((problem) => ({ problem, result: last.get(problem.key)! })),
    fresh: all.filter((p) => !last.has(p.key)).sort(easyFirst),
  };
}

/** 여러 유형에서 몇 문항씩 골라 한 벌로: 안 푼 것을 쉬운 것부터, 모자라면 다시 풀 문항. 번호 순서로 돌려준다. */
export function pickSet(catalog: Catalog, events: Event[], typeCodes: string[], perType: number): Problem[] {
  const picked = typeCodes.flatMap((code) => {
    const { fresh, redo } = practiceFor(catalog, events, code);
    return [...fresh, ...redo.map((r) => r.problem)].slice(0, perType);
  });
  return picked.sort((a, b) => a.number - b.number);
}
