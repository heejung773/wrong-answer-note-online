import { ApiError, json, route } from '../../../../lib/tracking/server/api.ts';
import { linkNotes, type LinkChoice } from '../../../../lib/tracking/server/link.ts';
import { numbersOf } from '../../../../lib/tracking/server/index-files.ts';
import { isId } from '../../../../lib/tracking/server/parse-op.ts';
import { GRADES, type Grade } from '../../../../lib/tracking/settings.ts';

/**
 * 오답노트 기록 → 오답추적 기록 잇기(lib/tracking/server/link.ts). 화면을 열 때마다 부르고, 이을 것이 없으면 읽기만 한다.
 * POST {} 또는 학생을 정하지 못한 이름에 골라 준 것 { key, student: 학생 id | 'new' | 'skip', grade? } → { linked, left, otherBooks }
 */
export const dynamic = 'force-dynamic';

function choiceOf(v: unknown): LinkChoice | undefined {
  const r = (v ?? {}) as Record<string, unknown>;
  if (r.key === undefined) return undefined;
  const student = r.student, grade = r.grade;
  if (typeof r.key !== 'string' || !r.key || r.key.length > 80 || !(student === 'new' || student === 'skip' || isId(student)) || (grade !== undefined && !GRADES.includes(grade as Grade))) throw new ApiError(400, '학생을 다시 골라 주세요.');
  return { key: r.key, student, ...(grade ? { grade: grade as Grade } : {}) };
}

export const POST = route(async (request, ctx) => json(await linkNotes(ctx, numbersOf, choiceOf(await request.json().catch(() => null)))));
