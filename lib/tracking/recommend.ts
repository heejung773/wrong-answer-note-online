/** 약한 유형에서 다시 풀 문항 고르기. */
import type { Catalog, Problem } from './catalog.ts';
import { isExam, kindOf } from './exams.ts';
import type { Event, Result } from './records.ts';
import { DIFFICULTIES } from './settings.ts';

export type Practice = {
  /** 마지막으로 풀었을 때 틀림이나 세모였던 문항. 다시 풀어 맞음이 들어오면 저절로 빠진다(처음 기록은 그대로 남음). */
  redo: { problem: Problem; result: Result }[];
  /** redo 와 같은데 내신·모의고사에서 틀린 것(오답노트로는 보내지 못함) */
  exams: { problem: Problem; result: Result }[];
  /** 한 번도 안 푼 같은 유형 문항, 쉬운 것부터 */
  fresh: Problem[];
};

const level = (p: Problem) => DIFFICULTIES.indexOf(p.difficulty);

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

/** events 는 그 학생의 모든 학년 기록(지난 학년에 푼 문항도 '푼 것'). 고쟁이에서 고를 때는 catalog.more 의 카탈로그를 넣는다. use = 그 가운데 켜 둔 자료의 기록(다시 풀 문제는 여기서만). */
export function practiceFor(catalog: Catalog, events: Event[], typeCode: string, use: Event[] = events): Practice {
  const last = lastEvents(use), done = use === events ? last : lastEvents(events);
  const all = catalog.byType.get(typeCode) ?? [];
  const easyFirst = (a: Problem, b: Problem) => level(a) - level(b) || a.number - b.number;
  return {
    redo: all.filter((p) => { const e = last.get(p.key); return e && e.result !== 'right' && e.key === p.key; }).sort(easyFirst).map((problem) => ({ problem, result: last.get(problem.key)!.result })),
    exams: [...last.values()].filter((e) => e.result !== 'right' && isExam(kindOf(e.key)) && catalog.byKey.get(e.key)?.typeCode === typeCode).map((e) => ({ problem: catalog.byKey.get(e.key)!, result: e.result })),
    fresh: all.filter((p) => !done.has(p.key)).sort(easyFirst),
  };
}

/** 여러 유형에서 몇 문항씩 골라 한 벌로: 안 푼 것을 쉬운 것부터, 모자라면 다시 풀 문항. 번호 순서로 돌려준다. */
export function pickSet(catalog: Catalog, events: Event[], typeCodes: string[], perType: number, use: Event[] = events): Problem[] {
  const picked = typeCodes.flatMap((code) => {
    const { fresh, redo } = practiceFor(catalog, events, code, use);
    return [...fresh, ...redo.map((r) => r.problem)].slice(0, perType);
  });
  return picked.sort((a, b) => a.number - b.number);
}
