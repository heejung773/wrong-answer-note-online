/** 오답추적 → 만들기 화면으로 번호를 넘긴다. 이 창의 sessionStorage 만 쓰고(주소에 학생 이름이 남지 않게) 한 번 읽으면 지운다. */
import { isBook } from './books.ts';
import { formatNumbers } from './numbers.ts';
import { GRADES, type Grade } from './settings.ts';

const KEY = 'tracking-handoff';
/** 오답노트 하나에 담을 수 있는 문항 수(app/page.tsx·api/generate.py 와 같음) */
export const NOTE_LIMIT = 100;

/** grade 는 만들기 화면의 말(1학년), studentId 는 오답추적 학생 */
export type Handoff = { student: string; studentId: string; grade: string; textbook: string; numbers: string };
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
type Box = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** 고1 → 1학년 */
export const noteGrade = (grade: Grade) => `${GRADES.indexOf(grade) + 1}학년`;

/** 100문항이 넘으면 나눠 만든다 */
export function splitForNotes(numbers: number[]): number[][] {
  const list = [...new Set(numbers)].sort((a, b) => a - b), out: number[][] = [];
  for (let i = 0; i < list.length; i += NOTE_LIMIT) out.push(list.slice(i, i + NOTE_LIMIT));
  return out;
}

export function putHandoff(box: Box, to: { student: string; studentId: string; grade: Grade; textbook: string; numbers: number[] }) {
  const handoff: Handoff = { student: to.student, studentId: to.studentId, grade: noteGrade(to.grade), textbook: to.textbook, numbers: formatNumbers(to.numbers) };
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
    const { student, studentId, grade, textbook, numbers } = v as Handoff;
    if (!isUuid(studentId) || !GRADES.some((g) => noteGrade(g) === grade) || !isBook(textbook) || !/^[\d, -]+$/.test(numbers)) return null;
    return { student, studentId, grade, textbook, numbers };
  } catch {
    return null; // 저장소를 못 쓰는 브라우저
  }
}

/**
 * 오답추적이 넘긴 번호는 이미 오답추적에 있는 틀린 번호이거나 앞으로 풀 번호다. 오답추적이 새로 틀린 번호로 세지 않게
 * 그 줄의 묶음 번호(wrong_answer_records.batch_id)를 UUID 8판으로 적고 앞자리에 학생을 남긴다(표에 칸을 더하지 않으려고).
 * 보통 묶음은 crypto.randomUUID 라 4판이다. 읽는 곳: server/link.ts
 */
export function handedBatch(studentId: unknown): string | null {
  const id = crypto.randomUUID();
  return isUuid(studentId) ? `${studentId.slice(0, 14)}8${id.slice(15)}` : null;
}
export const isHanded = (batchId: string) => batchId[14] === '8';
export const handedTo = (batchId: string, studentId: string) => studentId.startsWith(batchId.slice(0, 14));
