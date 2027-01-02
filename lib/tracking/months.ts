/**
 * 월별 기록 보기: 학생 한 명의 모든 학년 기록을 달로 모은다(과목 하나). 점수·어림·판정 말은 만들지 않고 있었던 일만 센다.
 *
 * 막대 = 그 달에 틀린 문제 수(같은 문제를 그 달에 두 번 틀려도 1개, 다른 달에 또 틀리면 그 달에도 1개). 지금 아직 틀린 것과 나중에 맞힌 것으로 나눈다.
 *   많이 푼 달은 막대도 높으므로 높이만으로 좋고 나쁨을 말하지 않는다. 틀린 비율도 내지 않는다: 교재 기록과 오답노트에서 이어진 기록은 푼 문항 수를 모른다.
 *   푼 수를 아는 기록(시험·유사문제지·채점 PDF)에만 기록마다 '20문항 중'을 붙인다(known).
 * 유형 = 틀린 적이 있는 유형 모두. 맞힌 것은 확실한 것만 센다: 전에 틀린 문제를 다시 맞힌 것, 또는 푼 수를 아는 기록에서 맞힌 것.
 *   교재의 '맞음'은 틀린 번호 사이를 어림해 채운 것이라 쓰지 않는다. 그래서 '나중에 맞힘'과 '그 뒤로 기록이 없음'이 갈린다.
 */
import type { Catalog, Problem } from './catalog.ts';
import { isExam, kindOf } from './exams.ts';
import { lastEvents } from './recommend.ts';
import { fromNote, type Event, type Period, type Session } from './records.ts';

/** 그 달에 그 유형이 마지막으로 나온 기록의 결과: 하나라도 틀렸으면 wrong. 확실한 기록이 없으면 null (선생님 2027-01-02) */
export type Mark = 'wrong' | 'right' | null;
export type Month = {
  /** '2027-03' */
  id: string;
  /** 그 달에 이 과목 기록이 있었는지. 없으면 0개가 아니라 모르는 것이다 */
  recorded: boolean;
  period?: Period;
  /** 지금도 틀린 채인 것 / 나중에 맞힌 것 */
  left: number; again: number;
};
/** 그 유형이 나온 기록 한 번 */
export type Day = { id: string; date: string; book: string; wrong: Problem[]; right: Problem[] };
export type TypeStory = { code: string; name: string; unit: string; /** months 와 같은 차례 */ marks: Mark[]; /** 틀린 적이 있는 달 수. 그 달 안에 다시 맞혀 표시가 맞음인 달도 센다 */ wrongMonths: number; /** 옛것부터 */ days: Day[] };
export type Change = {
  /** 첫 기록의 달부터 마지막 기록의 달까지 빠짐없이 */
  months: Month[];
  /** 마지막에 나왔을 때 모두 맞힌 유형. 요즘 맞힌 것부터 */
  later: TypeStory[];
  /** 두 달 넘게 틀렸고 마지막에도 틀린 유형. 틀린 달이 많은 것부터 */
  often: TypeStory[];
  /** 한 달에만 틀렸고 그 뒤로 확실한 기록이 없는 유형. 요즘 틀린 것부터 */
  unknown: TypeStory[];
  /** 푼 문항 수를 아는 기록 → 이 과목에서 푼 수 */
  known: Map<string, number>;
};

/** 푼 문항을 모두 아는 기록인지. 교재는 틀린 번호만 넣고, 오답노트에서 이어진 것도 틀린 번호뿐이라 모른다 */
export const knowsAll = (s: Pick<Session, 'id' | 'textbook' | 'method'>) => s.method === 'pdf' || (!fromNote(s.id) && (isExam(kindOf(s.textbook)) || kindOf(s.textbook) === 'sheet'));

const monthOf = (date: string) => date.slice(0, 7);
function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let [y, m] = from.split('-').map(Number); ; m++) {
    if (m > 12) { y++; m = 1; }
    const id = `${y}-${String(m).padStart(2, '0')}`;
    out.push(id);
    if (id >= to) return out;
  }
}

/** events = 모든 학년 기록(eventsOf 차례, 똑같은 문제는 이은 것), sessions = 그 기록들 */
export function changeOf(catalog: Catalog, events: Event[], sessions: Session[]): Change {
  const sessionOf = new Map(sessions.map((s) => [s.id, s])), sure = new Set(sessions.filter(knowsAll).map((s) => s.id));
  const last = lastEvents(events), known = new Map<string, number>(), missed = new Set<string>();
  /** 문항마다 유형을 아는 첫 문항(wrongTypes 와 같음) */
  const typed = new Map<string, Problem>(), about = new Map<string, Problem>();
  const seen: { e: Event; id: string; problem: Problem }[] = [];
  for (const e of events) {
    const problem = catalog.byKey.get(e.key) ?? catalog.loose?.get(e.key), id = e.same ?? e.key;
    if (!problem) continue; // 다른 과목
    seen.push({ e, id, problem });
    if (problem.typeCode && !typed.has(id)) { typed.set(id, problem); if (!about.has(problem.typeCode)) about.set(problem.typeCode, problem); }
  }
  const wrongIn = new Map<string, Set<string>>(), periodIn = new Map<string, Period>(), stories = new Map<string, Map<string, Day>>();
  for (const { e, id, problem } of seen) {
    const month = monthOf(e.date), s = sessionOf.get(e.sessionId), ids = wrongIn.get(month) ?? new Set<string>(), type = typed.get(id);
    wrongIn.set(month, ids);
    if (s) periodIn.set(month, { schoolYear: s.schoolYear, grade: s.grade });
    if (sure.has(e.sessionId)) known.set(e.sessionId, (known.get(e.sessionId) ?? 0) + 1);
    const again = missed.has(id);
    if (e.result === 'wrong') { ids.add(id); missed.add(id); }
    if (!type || (e.result === 'right' && !again && !sure.has(e.sessionId))) continue;
    const days = stories.get(type.typeCode) ?? new Map<string, Day>();
    stories.set(type.typeCode, days);
    const day = days.get(e.sessionId) ?? { id: e.sessionId, date: e.date, book: e.book ?? problem.textbook, wrong: [], right: [] };
    days.set(e.sessionId, day);
    day[e.result].push(problem);
  }
  const at = [...wrongIn.keys()].sort(), ids = at.length ? monthsBetween(at[0], at.at(-1)!) : [];
  const months = ids.map((id): Month => {
    const wrong = [...(wrongIn.get(id) ?? [])], again = wrong.filter((x) => last.get(x)?.result === 'right').length;
    // 기록이 없는 달은 같은 해의 다른 달과 같은 학년으로 본다
    const near = periodIn.get(id) ?? [...periodIn.values()].find((p) => p.schoolYear === Number(id.slice(0, 4)));
    return { id, recorded: wrongIn.has(id), ...(near ? { period: near } : {}), left: wrong.length - again, again };
  });
  const out: Pick<Change, 'later' | 'often' | 'unknown'> = { later: [], often: [], unknown: [] };
  for (const [code, map] of stories) {
    const days = [...map.values()], bad = new Set(days.filter((d) => d.wrong.length).map((d) => monthOf(d.date)));
    if (!bad.size) continue;
    const lastOf = new Map(days.map((d) => [monthOf(d.date), d.wrong.length ? 'wrong' as const : 'right' as const])), { typeName, unit } = about.get(code)!;
    const story: TypeStory = { code, name: typeName, unit, days, marks: ids.map((m) => lastOf.get(m) ?? null), wrongMonths: bad.size };
    out[!days.at(-1)!.wrong.length ? 'later' : bad.size > 1 ? 'often' : 'unknown'].push(story);
  }
  const recent = (a: TypeStory, b: TypeStory) => b.days.at(-1)!.date.localeCompare(a.days.at(-1)!.date) || a.code.localeCompare(b.code);
  return { months, known, later: out.later.sort(recent), often: out.often.sort((a, b) => b.wrongMonths - a.wrongMonths || recent(a, b)), unknown: out.unknown.sort(recent) };
}
