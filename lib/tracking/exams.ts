/**
 * 내신 기출과 모의고사(고1·고2 학평, 고3 학평·모평·수능). 표에는 시너지와 똑같이 저장한다(textbook 칸에 시험 이름, 번호는 그대로).
 *   naesin/동화고2_2026_1학기중간      mock/고3_2026-09_모평/확통   (끝은 23~30번 선택과목, 고3만)
 *   mock/고1_2026-06_학평
 * 교과서변형(textbooks.ts)도 같은 길로 센다: tb/비상_공통수학1_변형1. 다만 책이라 모든 번호를 푼 것으로 보지 않는다(wholeKnown).
 * 판정은 과목마다 한 번이다: 시험 문항을 과목으로 나눠 그 과목 카탈로그에 보탠다. 추천(더 풀 번호)은 시너지에서만 고른다.
 */
import { numberKey, problemId, type Catalog, type Problem } from './catalog.ts';
import { BOOKS, MORE_BOOKS } from './books.ts';
import { sayNumber } from './numbers.ts';
import type { Event } from './records.ts';
import { DIFFICULTIES } from './settings.ts';
import { parseTextbook, textbookName } from './textbooks.ts';

export type ExamKind = 'tb' | 'naesin' | 'mock';
/** sheet = 유사문제 문제지(sheets.ts) */
export type Kind = 'synergy' | 'gojaengi' | ExamKind | 'sheet';
export const KIND_NAME: Record<Kind, string> = { synergy: '시너지', gojaengi: '고쟁이', tb: '교과서변형', naesin: '내신', mock: '모의고사', sheet: '유사문제' };
export const EXAM_KINDS: ExamKind[] = ['tb', 'naesin', 'mock'];
export const kindOf = (textbook: string): Kind => EXAM_KINDS.find((k) => textbook === k || textbook.startsWith(`${k}/`)) ?? (textbook.startsWith('gojaengi-') ? 'gojaengi' : /^(sheet|twin)(\/|$)/.test(textbook) ? 'sheet' : 'synergy');
/** 색인이 시험 파일(exams-…)인 자료(교과서변형·내신·모의고사)인지. 아니면 오답노트로 뽑을 수 있는 번호 교재다 */
export const isExam = (kind: Kind): kind is ExamKind => kind === 'tb' || kind === 'naesin' || kind === 'mock';
/** 한 번 보면 모든 번호를 푸는 자료(시험·문제지). 교재와 교과서변형은 틀린 번호로 푼 범위를 잡는다 */
export const wholeKnown = (textbook: string) => { const kind = kindOf(textbook); return kind === 'sheet' || (isExam(kind) && kind !== 'tb'); };

/** 고3 모의고사 23~30번. 유형 자료는 확통에만 있어, 미적분·기하는 기록만 남고 계산에서는 빠진다. */
export const CHOICES = ['확통', '미적분', '기하'] as const;
export type Choice = (typeof CHOICES)[number];
export const CHOICE_NAME: Record<Choice, string> = { 확통: '확률과 통계', 미적분: '미적분', 기하: '기하' };
const COMMON = 22;
/** 선택과목까지 정해야 저장하는 시험인지(고3 모의고사) */
export const needsChoice = (textbook: string) => textbook.startsWith('mock/고3_');

/** 색인 파일 data/tracking/exams-<자료>.json (scripts/tracking_exams.mjs 가 만듦) */
export type ExamsFile = {
  version: number;
  builtAt: string;
  kind: ExamKind;
  subjects: string[]; // 시너지 교재 id 차례
  units: string[];
  types: [code: string, name: string, unit: number][];
  exams: {
    id: string;
    /** 비공개 R2 의 그림 폴더. 빈 글자면 그림이 없어 문제 글을 보여 준다 */
    image: string;
    /** [번호, 과목, 유형(-1=없음), 단원, 난이도, 세부주제, 정답, 같은 문제를 대표하는 키(''=없음), 그림 파일(교과서변형은 트윈 문항 id)] */
    problems: [number, number, number, number, number, string, string, string, string][];
    /** 교과서변형만: 시험지를 뽑는 단원과 그 안의 번호 차례 */
    parts?: [name: string, numbers: number[]][];
  }[];
  /** 문항 키 → 문제 글. 서버에만 있고 화면에는 문항을 누를 때 하나씩 준다 */
  texts?: Record<string, string>;
};

/** 'mock/고3_2026-09_모평/확통' → 자료, 시험, 선택과목(없거나 이상하면 빠짐) */
export function parseExam(textbook: string): { kind: ExamKind; id: string; choice?: Choice } | null {
  const [kind, id, choice, more] = textbook.split('/');
  if (!EXAM_KINDS.includes(kind as ExamKind) || !id || more !== undefined) return null;
  if (choice !== undefined && (!needsChoice(`${kind}/${id}`) || !CHOICES.includes(choice as Choice))) return null;
  return { kind: kind as ExamKind, id, ...(choice ? { choice: choice as Choice } : {}) };
}
/** 선택과목을 뗀 시험 이름: 같은 시험인지 볼 때 */
export const examBase = (textbook: string) => { const e = parseExam(textbook); return e ? `${e.kind}/${e.id}` : textbook; };

/** 문항 키. 모의고사 공통 문항은 선택과목이 무엇이든 같은 키가 된다. */
export function keyOf(textbook: string, number: number): string {
  const exam = parseExam(textbook);
  const shared = exam?.choice && (number <= COMMON || exam.choice === '확통');
  return problemId(shared ? `${exam.kind}/${exam.id}` : textbook, numberKey(number));
}

export type ExamName = { name: string; short: string; school?: string; grade?: string; year: number; when: string; order: number };
/** 시험 이름은 id 만으로 만든다(색인을 읽지 못해도 지난 기록에 이름이 나오게). 모르는 모양이면 null */
export function examName(textbook: string): ExamName | null {
  const exam = parseExam(textbook);
  if (!exam) return null;
  if (exam.kind === 'tb') {
    const t = parseTextbook(textbook), name = t && textbookName(t);
    return name ? { name, short: name, year: 0, when: '', order: 0 } : null;
  }
  if (exam.kind === 'naesin') {
    const m = exam.id.match(/^(.+)([123])_(\d{4})_([12])학기(중간|기말)(?:_(.+))?$/);
    if (!m) return null;
    const [, school, grade, year, term, test, more] = m, extra = more ? ` ${more}` : '', when = `${year} ${term}${test}${extra}`;
    return { name: `${school}${grade} ${year} ${term}학기 ${test}${extra}`, short: `${school}${grade} ${when}`, school, grade: `고${grade}`, year: Number(year), when, order: Number(term) * 2 + (test === '기말' ? 1 : 0) };
  }
  const m = exam.id.match(/^(고[123])_(\d{4})-(\d{2})_(.+)$/);
  if (!m) return null;
  const [, grade, year, , test] = m, month = Number(m[3]), when = `${month}월 ${test}`;
  return { name: `${year}년 ${month}월 ${grade} ${test}`, short: `${grade} ${year} ${when}`, grade, year: Number(year), when, order: month };
}

/** 학생·학년을 바꾼 뒤에도 둘 시험. 그 학년의 시험이 아니면 비우고 종류(naesin, mock)만 남긴다 */
export const keptExam = (textbook: string, grade: string) => { const at = examName(textbook)?.grade; return at && at !== grade ? kindOf(textbook) : textbook; };

export type Exam = {
  textbook: string;
  title: ExamName;
  known: ReadonlySet<number>;
  /** 유형 자료가 없어 계산에서 빠지는 번호 */
  untyped: number[];
  /** 과목마다 계산에 들어가는 문항 수 */
  subjects: { textbook: string; count: number }[];
  /** 교과서변형만: 단원마다 번호(인쇄되는 차례) */
  parts?: [name: string, numbers: number[]][];
};
export type ExamSet = {
  kind: ExamKind;
  builtAt: string;
  /** 저장할 수 있는 이름(고3 모의고사는 선택과목까지) → 시험 */
  exams: ReadonlyMap<string, Exam>;
  /** 시험 이름만(선택과목 없이), 최근 것부터 */
  list: { textbook: string; title: ExamName }[];
  /** 과목(시너지 교재 id) → 문항. 유형 없는 문항은 없다 */
  problems: ReadonlyMap<string, Problem[]>;
  same: ReadonlyMap<string, string>;
};

export function openExams(file: ExamsFile): ExamSet {
  const exams = new Map<string, Exam>(), problems = new Map<string, Problem[]>(), same = new Map<string, string>(), list: ExamSet['list'] = [];
  for (const e of file.exams) {
    const textbook = `${file.kind}/${e.id}`, title = examName(textbook);
    if (!title) continue;
    list.push({ textbook, title });
    for (const [no, s, t, u, d, topic, answer, rep, id] of e.problems) {
      if (t < 0) continue;
      const subject = file.subjects[s], key = keyOf(textbook, no), [code, name] = file.types[t];
      if (!problems.has(subject)) problems.set(subject, []);
      problems.get(subject)!.push({
        key, textbook, problemKey: numberKey(no), number: no, label: sayNumber(textbook, no), source: title.name, unit: file.units[u], typeCode: code, typeName: name,
        difficulty: DIFFICULTIES[d], selected: true, topic, answer, ...(rep ? { same: rep } : {}),
      });
      // 교과서변형은 유사문제 문제지의 같은 문항('twin/<id>')과 하나로 센다. 다른 자료에 똑같은 문제가 있으면 둘 다 그 문제로
      if (file.kind === 'tb' && id) { same.set(key, rep || `twin/${id}`); if (rep) same.set(`twin/${id}`, rep); }
      else if (rep) same.set(key, rep);
    }
    for (const choice of needsChoice(textbook) ? CHOICES : [undefined]) {
      const counted = e.problems.filter((p) => p[2] >= 0 && (!choice || choice === '확통' || p[0] <= COMMON)), inside = new Set(counted.map((p) => p[0]));
      const by = Map.groupBy(counted, (p) => p[1]);
      const saved = choice ? `${textbook}/${choice}` : textbook;
      exams.set(saved, {
        textbook: saved, title, known: new Set(e.problems.map((p) => p[0])), untyped: e.problems.map((p) => p[0]).filter((n) => !inside.has(n)),
        subjects: [...by].sort((a, b) => a[0] - b[0]).map(([s, ps]) => ({ textbook: file.subjects[s], count: ps.length })),
        ...(e.parts ? { parts: e.parts } : {}),
      });
    }
  }
  list.sort((a, b) => b.title.year - a.title.year || b.title.order - a.title.order || a.title.short.localeCompare(b.title.short, 'ko'));
  return { kind: file.kind, builtAt: file.builtAt, exams, list, problems, same };
}

/**
 * 시너지 과목 카탈로그에 그 과목의 시험 문항을 보탠다. byKey(판정·근거)에만 들어가고, problems·byType(추천)은 시너지 그대로다.
 * 시험 기록이 없는 학생의 판정은 보태기 전과 똑같다.
 */
export function withExams(base: Catalog, sets: ExamSet[]): Catalog {
  const mine = sets.flatMap((s) => s.problems.get(base.textbook) ?? []);
  if (!mine.length) return base;
  const byKey = new Map(base.byKey), types = new Map(base.types), units = [...base.units];
  for (const p of mine) {
    if (!types.has(p.typeCode)) types.set(p.typeCode, { code: p.typeCode, name: p.typeName, unit: p.unit, order: types.size });
    if (!units.includes(p.unit)) units.push(p.unit);
    // 시험 색인을 만든 뒤에 유형 이름이 바뀌었으면 과목 색인의 이름을 쓴다(코드가 같으므로 한 유형이다)
    const { name } = types.get(p.typeCode)!;
    byKey.set(p.key, name === p.typeName ? p : { ...p, typeName: name });
  }
  return { ...base, byKey, types, units };
}

/**
 * 시험 문항과 시너지(또는 다른 시험)에 똑같은 문제가 있을 때: 다른 날 풀었으면 그 문제를 다시 푼 것으로 보고, 같은 날이면 한 번만 센다(틀림이 맞음을 이긴다).
 * 시너지 기록만 있으면 아무것도 바꾸지 않는다.
 */
export function linkSame(events: Event[], same: ReadonlyMap<string, string>): Event[] {
  if (!events.some((e) => same.has(e.key))) return events;
  const out: Event[] = [], at = new Map<string, number>();
  for (const e of events) {
    const twin = same.get(e.key) ?? e.same, next = twin ? { ...e, same: twin } : e, id = `${e.date}|${twin ?? e.key}`, i = at.get(id);
    if (i !== undefined && out[i].key !== e.key) {
      if (e.result === 'wrong' && out[i].result === 'right') out[i] = next;
      continue;
    }
    at.set(id, out.length);
    out.push(next);
  }
  return out;
}

const SUBJECT = new Map([...BOOKS.map((b) => [b.textbook, b.subject] as const), ...MORE_BOOKS.map((b) => [b.textbook, b.name] as const)]);
/** 기록이나 문항 앞에 붙이는 짧은 이름: 대수 / 고쟁이 공통수학1 / 동화고2 2026 1중간 / 고3 2026 9월 모평 */
export const shortName = (textbook: string) => SUBJECT.get(textbook) ?? examName(textbook)?.short ?? (kindOf(textbook) === 'sheet' ? '유사문제' : textbook);
const BOOK = new Map([...BOOKS, ...MORE_BOOKS].map((b) => [b.textbook, b.name] as const));
/** 기록 하나를 부르는 이름. 과목이 같은 교재가 여럿이라 시너지도 적는다: 시너지 공통수학1 / 고쟁이 공통수학1 / 동화고2 2026 1중간 */
export const recordName = (textbook: string) => BOOK.get(textbook) ?? shortName(textbook);
/** 어느 자료의 몇 번인지: 대수 328번 / 고3 2026 9월 모평 12번 */
export const problemName = (p: Pick<Problem, 'textbook' | 'number'> & { label?: string }) => (p.textbook === 'twin' && p.label ? p.label : `${shortName(p.textbook)} ${sayNumber(p.textbook, p.number)}`);
/** 같은 문제 키 → 이름 */
export const keyName = (key: string) => { const cut = key.lastIndexOf('/'), textbook = key.slice(0, cut); return `${shortName(textbook)} ${sayNumber(textbook, Number(key.slice(cut + 1)))}`; };
