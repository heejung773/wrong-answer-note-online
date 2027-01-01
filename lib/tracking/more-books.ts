/**
 * 시너지 말고 번호 교재 더(지금은 고쟁이 공통수학1). 시너지 과목의 색인 파일에 함께 들어 있고, 판정은 그 과목 하나로 합친다.
 * 시너지 문항·추천은 그대로라, 이 교재 기록이 없는 학생의 화면과 판정은 전과 똑같다.
 */
import { BOOKS, lastNumbers, MORE_BOOKS } from './books.ts';
import { numberKey, openCatalog, problemId, type Catalog, type IndexFile, type Problem } from './catalog.ts';

/** known = 책에 있는 번호 모두(기록할 수 있음), untyped = 유형 정보가 없어 약점 계산에는 들어가지 않는 번호 */
export type MoreCatalog = Catalog & { name: string; known: ReadonlySet<number>; untyped: number[] };

/** 과목 색인을 연다. 색인에 아직 없는 교재는 빠진다(색인과 사이트 가운데 어느 쪽을 먼저 올려도 되게). */
export function openSubject(index: IndexFile, textbook: string): Catalog {
  const base = openCatalog(index, textbook), file = BOOKS.find((b) => b.textbook === textbook)?.file;
  const more = MORE_BOOKS.filter((b) => b.file === file).flatMap((b): MoreCatalog[] => {
    const catalog = openCatalog(index, b.textbook);
    if (!catalog.problems.length) return [];
    const known = lastNumbers(b), typed = new Set(catalog.problems.filter((p) => p.typeCode).map((p) => p.number));
    return [{ ...catalog, name: b.name, known, untyped: [...known].filter((n) => !typed.has(n)) }];
  });
  if (!more.length) return base;
  const byKey = new Map(base.byKey), loose = new Map<string, Problem>(), used = new Set(base.units);
  for (const m of more) {
    for (const p of m.problems) if (p.typeCode) { byKey.set(p.key, p); used.add(p.unit); }
    // 유형은 없어도 단원을 아는 번호는 단원별 오답분석에 제 단원으로 센다
    const unitOf = new Map((index.unitOnly?.[m.textbook] ?? []).map(([n, u]) => [n, index.units[u]]));
    for (const p of m.problems) if (!p.typeCode) unitOf.set(p.number, p.unit);
    for (const n of m.untyped) {
      const unit = unitOf.get(n) ?? '';
      if (unit) used.add(unit);
      const problemKey = numberKey(n), key = problemId(m.textbook, problemKey);
      loose.set(key, { key, textbook: m.textbook, problemKey, number: n, label: `${n}번`, source: m.name, unit, typeCode: '', typeName: '유형 정보 없음', difficulty: '중', selected: false, topic: '', answer: '' });
    }
  }
  return { ...base, byKey, loose, more, units: index.units.filter((u) => used.has(u)) };
}
