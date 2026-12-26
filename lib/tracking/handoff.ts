/** 오답추적 → 만들기 화면으로 번호를 넘긴다. 이 창의 sessionStorage 만 쓰고(주소에 학생 이름이 남지 않게) 한 번 읽으면 지운다. */
import { BOOKS } from './books.ts';
import { formatNumbers } from './numbers.ts';
import { GRADES, type Grade } from './settings.ts';

const KEY = 'tracking-handoff';
/** 오답노트 하나에 담을 수 있는 문항 수(app/page.tsx·api/generate.py 와 같음) */
export const NOTE_LIMIT = 100;

/** grade 는 만들기 화면의 말(1학년) */
export type Handoff = { student: string; grade: string; textbook: string; numbers: string };
type Box = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** 고1 → 1학년 */
export const noteGrade = (grade: Grade) => `${GRADES.indexOf(grade) + 1}학년`;

/** 100문항이 넘으면 나눠 만든다 */
export function splitForNotes(numbers: number[]): number[][] {
  const list = [...new Set(numbers)].sort((a, b) => a - b), out: number[][] = [];
  for (let i = 0; i < list.length; i += NOTE_LIMIT) out.push(list.slice(i, i + NOTE_LIMIT));
  return out;
}

export function putHandoff(box: Box, to: { student: string; grade: Grade; textbook: string; numbers: number[] }) {
  const handoff: Handoff = { student: to.student, grade: noteGrade(to.grade), textbook: to.textbook, numbers: formatNumbers(to.numbers) };
  box.setItem(KEY, JSON.stringify(handoff));
}

/** 읽고 바로 지운다. 모양이 다르면 없는 것으로 본다. */
export function takeHandoff(box: Box): Handoff | null {
  try {
    const raw = box.getItem(KEY);
    if (raw === null) return null;
    box.removeItem(KEY);
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (!v || [v.student, v.grade, v.textbook, v.numbers].some((x) => typeof x !== 'string' || !x)) return null;
    const { student, grade, textbook, numbers } = v as Handoff;
    if (!GRADES.some((g) => noteGrade(g) === grade) || !BOOKS.some((b) => b.textbook === textbook) || !/^[\d, -]+$/.test(numbers)) return null;
    return { student, grade, textbook, numbers };
  } catch {
    return null; // 저장소를 못 쓰는 브라우저
  }
}
