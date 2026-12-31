/**
 * 약점 판정. 화면·저장과 상관없는 순수 계산이라 Next.js 로 그대로 옮길 수 있다.
 * 저장된 상태는 없다: 기록을 날짜 순서로 처음부터 다시 밟아 상태를 만든다 → 기록을 고치면 판정도 저절로 맞는다.
 */
import type { Catalog, Problem } from './catalog.ts';
import type { Event } from './records.ts';
import { SETTINGS, type Settings } from './settings.ts';

export type State = 'unknown' | 'fine' | 'watch' | 'weak' | 'improving' | 'resolved';
export const STATE_NAME: Record<State, string> = {
  unknown: '아직 모름', fine: '괜찮음', watch: '지켜보기', weak: '약함', improving: '나아지는 중', resolved: '해결',
};

export type TypeEvent = Event & { problem: Problem; repeat: boolean };
export type Step = { date: string; state: State; score: number; recovery: number };
export type TypeResult = {
  code: string; name: string; unit: string;
  state: State;
  /** 해결했다가 다시 틀리기 시작함 */
  relapsed: boolean;
  score: number;
  recovery: number;
  attempts: number; right: number; wrong: number; retry: number;
  lastDate: string;
  events: TypeEvent[];
  steps: Step[];
  changes: { date: string; from: State; to: State }[];
};
export type UnitResult = {
  unit: string; attempts: number; wrong: number; retry: number; expectedWrong: number;
  weak: number; improving: number; watch: number; resolved: number; types: number; judged: number; heavy: boolean;
};
export type Judgement = {
  types: TypeResult[]; // 급한 순서
  units: UnitResult[]; // 교재 순서
  /** 날짜별 지금 약한 유형 수 */
  timeline: { date: string; weak: number; improving: number; resolved: number }[];
  attempts: number; wrong: number; retry: number; days: number; expectedWrong: number;
  untyped: number;
};

const DAY = 86400000;
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;
const timesOdds = (p: number, by: number) => (p * by) / (1 - p + p * by);

/** 문항 하나가 약점 점수를 얼마나 올리고 내리는지. level = 학생 전체 수준(1 = 보통). */
export function points(event: Pick<TypeEvent, 'result' | 'repeat' | 'problem'>, level: number, set: Settings = SETTINGS): number {
  const normal = timesOdds(set.normalWrong[event.problem.difficulty], level);
  const weak = timesOdds(set.weakWrong[event.problem.difficulty], level);
  const up = Math.log(weak / normal);
  if (event.result === 'wrong') return up;
  if (event.result === 'retry') return up * set.retryWeight;
  return Math.log((1 - weak) / (1 - normal)) * (event.repeat ? set.repeatRightWeight : 1);
}

/** 틀린 개수로 셀 때의 크기: 틀림 1, 세모 retryWeight, 맞음 0. 틀린 개수를 세는 자리는 모두 이것을 쓴다. */
const missOf = (result: Event['result'], set: Settings) => (result === 'wrong' ? 1 : result === 'retry' ? set.retryWeight : 0);

/** 학생 전체 수준(1 = 보통). missed = 틀린 개수(세모까지, missOf). 기록이 적을 때는 보통 학생에 가깝게 둔다. */
export function levelOf(attempts: number, missed: number, expected: number, set: Settings = SETTINGS): number {
  if (!attempts) return 1;
  const usual = expected / attempts;
  const seen = (missed + set.levelPrior * usual) / (attempts + set.levelPrior);
  const ratio = (seen / (1 - seen)) / (usual / (1 - usual));
  return Math.min(set.levelMax, Math.max(set.levelMin, ratio));
}

type Track = {
  result: TypeResult; signals: number; confirmed: 'none' | 'weak' | 'improving' | 'resolved';
  rightDays: Set<string>; day: number; expected: number; missed: number;
};

export function judge(catalog: Catalog, events: Event[], set: Settings = SETTINGS): Judgement {
  const tracks = new Map<string, Track>();
  const seen = new Set<string>();
  const timeline: Judgement['timeline'] = [];
  const units = new Map<string, UnitResult>();
  let attempts = 0, wrong = 0, retry = 0, missed = 0, expected = 0, untyped = 0;

  const days = new Map<string, Event[]>();
  for (const e of events) {
    if (!catalog.byKey.has(e.key)) continue; // 다른 과목 기록. 학생 수준도 과목마다 따로 본다(합치면 한 과목만 약한 학생을 더 놓치고 더 헛짚음)
    if (!days.has(e.date)) days.set(e.date, []);
    days.get(e.date)!.push(e);
  }

  for (const date of [...days.keys()].sort()) {
    const today = new Map<string, TypeEvent[]>();
    for (const e of days.get(date)!) {
      const problem = catalog.byKey.get(e.key)!;
      const te: TypeEvent = { ...e, problem, repeat: seen.has(e.same ?? e.key) };
      seen.add(e.same ?? e.key);
      const p = set.normalWrong[problem.difficulty];
      attempts++; expected += p; missed += missOf(e.result, set);
      if (e.result === 'wrong') wrong++;
      if (e.result === 'retry') retry++;
      const u = units.get(problem.unit) ?? newUnit(problem.unit);
      units.set(problem.unit, u);
      u.attempts++; u.expectedWrong += p;
      if (e.result === 'wrong') u.wrong++;
      if (e.result === 'retry') u.retry++;
      if (!problem.typeCode) { untyped++; continue; }
      if (!today.has(problem.typeCode)) today.set(problem.typeCode, []);
      today.get(problem.typeCode)!.push(te);
      const track = tracks.get(problem.typeCode) ?? newTrack(problem, date);
      tracks.set(problem.typeCode, track);
      const r = track.result;
      r.attempts++; r[e.result]++; r.events.push(te); r.lastDate = date; track.expected += p; track.missed += missOf(e.result, set);
    }
    for (const [code, list] of today) {
      const track = tracks.get(code)!;
      // 이 유형을 뺀 나머지 기록으로 본 학생 전체 수준
      const level = levelOf(attempts - track.result.attempts, missed - track.missed, expected - track.expected, set);
      step(track, date, list, level, set);
    }
    const count = (s: State) => [...tracks.values()].filter((t) => t.result.state === s).length;
    timeline.push({ date, weak: count('weak'), improving: count('improving'), resolved: count('resolved') });
  }

  const types = [...tracks.values()].map((t) => t.result);
  for (const t of types) {
    const u = units.get(t.unit)!;
    u.types++;
    if (t.state !== 'unknown') u.judged++;
    if (t.state === 'weak' || t.state === 'improving' || t.state === 'watch' || t.state === 'resolved') u[t.state]++;
  }
  for (const u of units.values()) u.heavy = u.attempts >= set.unitMinAttempts && u.wrong + u.retry * set.retryWeight >= u.expectedWrong * set.unitRatio;
  const urgency: Record<State, number> = { weak: 0, improving: 1, watch: 2, resolved: 3, unknown: 4, fine: 5 };
  types.sort((a, b) => urgency[a.state] - urgency[b.state] || b.score - a.score || a.code.localeCompare(b.code));
  return {
    types, units: catalog.units.flatMap((u) => units.get(u) ?? []), timeline,
    attempts, wrong, retry, days: days.size, expectedWrong: expected, untyped,
  };
}

const newUnit = (unit: string): UnitResult => ({
  unit, attempts: 0, wrong: 0, retry: 0, expectedWrong: 0, weak: 0, improving: 0, watch: 0, resolved: 0, types: 0, judged: 0, heavy: false,
});

const newTrack = (p: Problem, date: string): Track => ({
  result: {
    code: p.typeCode, name: p.typeName, unit: p.unit, state: 'unknown', relapsed: false, score: 0, recovery: 0,
    attempts: 0, right: 0, wrong: 0, retry: 0, lastDate: date, events: [], steps: [], changes: [],
  },
  signals: 0, confirmed: 'none', rightDays: new Set(), day: dayNumber(date), expected: 0, missed: 0,
});

const signalsOf = (list: TypeEvent[], set: Settings) => list.reduce((total, e) => total + missOf(e.result, set), 0);

/** 하루치를 한꺼번에 더한다(같은 날 안에서는 번호 순서가 뜻이 없으므로). */
function step(track: Track, date: string, list: TypeEvent[], level: number, set: Settings) {
  const r = track.result;
  const fade = 0.5 ** ((dayNumber(date) - track.day) / set.halfLifeDays);
  track.day = dayNumber(date);
  const sum = list.reduce((total, e) => total + points(e, level, set), 0);
  const signals = signalsOf(list, set);

  r.score = Math.max(0, r.score * fade + sum);
  track.signals = r.score > 0 ? track.signals + signals : 0;

  if (track.confirmed === 'weak' || track.confirmed === 'improving') {
    r.recovery = Math.max(0, r.recovery * fade - sum);
    if (r.recovery === 0) track.rightDays.clear();
    else if (list.some((e) => e.result === 'right')) track.rightDays.add(date);
    if (r.recovery >= set.resolvedScore && track.rightDays.size >= set.resolvedMinDays) {
      track.confirmed = 'resolved';
      r.score = 0; track.signals = 0;
    } else track.confirmed = r.recovery >= set.improvingScore ? 'improving' : 'weak';
  } else {
    const again = track.confirmed === 'resolved';
    const need = set.weakScore * (again ? set.relapseRatio : 1);
    if (r.score >= need && track.signals >= (again ? set.relapseMinSignals : set.weakMinSignals)) {
      track.confirmed = 'weak';
      r.relapsed = r.relapsed || again;
      r.recovery = 0; track.rightDays.clear();
    }
  }

  let state: State;
  if (track.confirmed === 'weak' || track.confirmed === 'improving') state = track.confirmed;
  else if (r.score >= set.watchScore) state = 'watch';
  else if (track.confirmed === 'resolved') state = 'resolved';
  else if (signalsOf(r.events.slice(-set.watchRecent), set) >= set.watchRecentSignals) state = 'watch';
  else state = r.attempts < set.minAttempts ? 'unknown' : 'fine';
  if (state !== r.state) r.changes.push({ date, from: r.state, to: state });
  r.state = state;
  r.steps.push({ date, state, score: r.score, recovery: r.recovery });
}
