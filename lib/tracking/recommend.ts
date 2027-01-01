/** 틀린 유형에서 다시 풀 문항 고르기. */
import type { Catalog, Problem } from './catalog.ts';
import type { Event, Result } from './records.ts';

/** 문항마다 마지막 기록. 자료가 달라도 똑같은 문제면 하나로 본다. events 는 eventsOf 가 준 순서(날짜 → 저장한 순서) 그대로 넣는다. */
export function lastEvents(events: Event[]): Map<string, Event> {
  return new Map(events.map((e) => [e.same ?? e.key, e]));
}

/**
 * 유형과 상관없이 아직 맞히지 못한 문항 모두(번호 순서).
 * events = 보고 있는 학년의 기록. all = 모든 학년 기록(다음 학년에 다시 풀어 맞힌 것도 빼기 위해).
 */
export function redoList(catalog: Catalog, events: Event[], all: Event[] = events): { problem: Problem; result: Result }[] {
  const now = lastEvents(all), find = (key: string) => catalog.byKey.get(key) ?? catalog.loose?.get(key);
  return [...lastEvents(events)]
    .filter(([key, e]) => e.result !== 'right' && now.get(key)?.result !== 'right' && find(e.key))
    .map(([, e]) => ({ problem: find(e.key)!, result: e.result }))
    .sort((a, b) => a.problem.number - b.problem.number);
}
