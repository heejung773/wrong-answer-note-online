/** 브라우저가 보낸 것을 믿지 않고 모양부터 다시 확인한다. 뜻(번호가 교재에 있는지 등)은 applyOp 이 본다. */
import type { Op } from '../ops.ts';
import { allWrong, isDate, type RecordInput } from '../records.ts';
import { FIRST_DATE, FIRST_SCHOOL_YEAR, GRADES, type Grade } from '../settings.ts';
import { ApiError } from './api.ts';

export const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);

type Raw = Record<string, unknown>;
const bad = (): never => { throw new ApiError(400, '보낸 내용의 모양이 이상해 저장하지 않았습니다. 화면을 새로 고쳐 주세요.'); };
const id = (v: unknown) => (isId(v) ? v : bad());
const text = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max ? v : bad());
const whole = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 1e6 ? v : bad());
const year = (v: unknown) => { const n = whole(v); return n >= FIRST_SCHOOL_YEAR && n < 2100 ? n : bad(); };
const grade = (v: unknown) => (GRADES.includes(v as Grade) ? (v as Grade) : bad());
const numbers = (v: unknown) => (Array.isArray(v) && v.length <= 3000 ? v.map(whole) : bad());

export const checkWho = (r: Raw) => ({ schoolYear: year(r.schoolYear), grade: grade(r.grade) });

function input(v: unknown): RecordInput {
  if (!v || typeof v !== 'object') return bad();
  const r = v as Raw;
  if (typeof r.date === 'string' && isDate(r.date) && r.date < FIRST_DATE) throw new ApiError(400, `${FIRST_SCHOOL_YEAR}년 1월 1일부터 푼 것만 넣을 수 있습니다.`);
  return {
    studentId: id(r.studentId), schoolYear: year(r.schoolYear), grade: grade(r.grade), date: text(r.date, 10), textbook: text(r.textbook, 60),
    // 세모(retry)를 따로 보내도(고치기 전에 열어 둔 창, 나중의 채점 PDF 읽기) 틀림으로 모은다
    solved: numbers(r.solved), wrong: allWrong(numbers(r.wrong), numbers(r.retry ?? [])), skipped: numbers(r.skipped ?? []),
    ...(r.ticked === undefined ? {} : { ticked: numbers(r.ticked) }), method: r.method === 'typed' || r.method === 'pdf' ? r.method : bad(),
  };
}

export function parseOp(v: unknown): Op {
  if (!v || typeof v !== 'object') return bad();
  const r = v as Raw;
  switch (r.op) {
    case 'student-add': return { op: r.op, id: id(r.id), name: text(r.name, 80), tag: text(r.tag, 40), schoolYear: year(r.schoolYear), grade: grade(r.grade) };
    case 'student-rename': return { op: r.op, id: id(r.id), rev: whole(r.rev), name: text(r.name, 80), tag: text(r.tag, 40) };
    case 'student-remove': return { op: r.op, id: id(r.id) };
    case 'grade': return { op: r.op, id: id(r.id), schoolYear: year(r.schoolYear), grade: grade(r.grade) };
    case 'promote': return { op: r.op, schoolYear: year(r.schoolYear) };
    case 'record-add': {
      const createdAt = r.createdAt === undefined ? undefined : text(r.createdAt, 40);
      if (createdAt !== undefined && !(Date.parse(createdAt) <= Date.now() + 60_000)) return bad();
      return { op: r.op, id: id(r.id), input: input(r.input), ...(createdAt ? { createdAt } : {}) };
    }
    case 'record-edit': return { op: r.op, id: id(r.id), rev: whole(r.rev), input: input(r.input) };
    case 'record-remove': return { op: r.op, id: id(r.id), rev: whole(r.rev), studentId: id(r.studentId) };
    default: return bad();
  }
}
