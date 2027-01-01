/** 색인(data/index/<과목>.json)을 화면·판정이 쓰는 모양으로 편다. */
import type { MoreCatalog } from './more-books.ts';
import type { Prescription } from './prescription.ts';
import { DIFFICULTIES, type Difficulty } from './settings.ts';

export type IndexFile = {
  version: number;
  builtAt: string;
  subject: string;
  units: string[];
  types: [code: string, name: string, unit: number][];
  sources: { textbook: string; name: string; kind: string; imageBase: string }[];
  /** [출처, 문항키, 번호, 유형(-1=없음), 단원, 난이도, 선정(1/0), 세부주제, 정답, 그림(''=문항키.png)] */
  problems: [number, string, number | string, number, number, number, number, string, string, string][];
  /** 유형코드 → 처방 글(없는 유형은 빠져 있음) */
  prescriptions?: Record<string, Prescription>;
  /** 교재 → 유형은 아직 없고 단원만 아는 번호 [번호, 단원]. problems 에는 없다(data/tracking-units) */
  unitOnly?: Record<string, [no: number, unit: number][]>;
};

export type Problem = {
  /** 모든 자료에서 하나뿐인 키: `${textbook}/${problemKey}` (textbook·problemKey 는 wrong_answer_records 와 같은 규칙) */
  key: string;
  textbook: string;
  problemKey: string;
  number: number;
  label: string;
  source: string;
  unit: string;
  typeCode: string;
  typeName: string;
  difficulty: Difficulty;
  selected: boolean;
  topic: string;
  answer: string;
  /** 시험 문항이 다른 자료(시너지 먼저)의 문항과 똑같은 문제일 때 그 키 */
  same?: string;
};

export type Catalog = {
  textbook: string;
  subject: string;
  builtAt: string;
  units: string[];
  types: Map<string, { code: string; name: string; unit: string; order: number; prescription?: Prescription }>;
  /** 시너지 문항만(추천은 여기서 고른다). byType 도 같음 */
  problems: Problem[];
  /** 판정과 근거에 쓰는 모든 문항. 고쟁이(more-books.ts)와 내신·모의고사(exams.ts withExams)는 여기에만 보태진다 */
  byKey: Map<string, Problem>;
  byType: Map<string, Problem[]>;
  /** 이 과목에 합쳐 보는 다른 교재(고쟁이). 유형 있는 문항은 byKey 에도 들어 있다 */
  more?: MoreCatalog[];
  /** 그 교재에서 유형 정보가 없는 번호: 판정에는 없고 다시 풀 문제에만 나온다 */
  loose?: ReadonlyMap<string, Problem>;
};

export const problemId = (textbook: string, problemKey: string) => `${textbook}/${problemKey}`;
/** 번호 교재의 문항 키: 40 → '0040' (fix 사이트 규칙) */
export const numberKey = (n: number) => String(n).padStart(4, '0');

export function openCatalog(index: IndexFile, textbook: string): Catalog {
  const types: Catalog['types'] = new Map();
  index.types.forEach(([code, name, unit], order) => types.set(code, { code, name, unit: index.units[unit], order, prescription: index.prescriptions?.[code] }));
  const problems: Problem[] = [];
  for (const [s, problemKey, no, t, u, d, selected, topic, answer] of index.problems) {
    const source = index.sources[s];
    if (source.textbook !== textbook) continue;
    const [code, name] = t >= 0 ? index.types[t] : ['', '유형 없음'];
    problems.push({
      key: problemId(source.textbook, problemKey), textbook: source.textbook, problemKey,
      number: Number(no) || 0, label: `${no}번`, source: source.name,
      unit: index.units[u], typeCode: code, typeName: name, difficulty: DIFFICULTIES[d],
      selected: selected === 1, topic, answer,
    });
  }
  problems.sort((a, b) => a.number - b.number);
  const byKey = new Map(problems.map((p) => [p.key, p]));
  const byType = new Map<string, Problem[]>();
  for (const p of problems) {
    if (!p.typeCode) continue;
    if (!byType.has(p.typeCode)) byType.set(p.typeCode, []);
    byType.get(p.typeCode)!.push(p);
  }
  const used = new Set(problems.map((p) => p.unit));
  return { textbook, subject: index.subject, builtAt: index.builtAt, units: index.units.filter((u) => used.has(u)), types, problems, byKey, byType };
}

/** 단원 이름의 마지막 부분만: '대수 > 수열 > 등차수열' → '등차수열' */
export const shortUnit = (unit: string) => unit.split('>').pop()!.trim();
