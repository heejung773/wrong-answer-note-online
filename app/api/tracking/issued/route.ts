import { BOOKS } from '../../../../lib/tracking/books.ts';
import { ApiError, json, route } from '../../../../lib/tracking/server/api.ts';
import { readIssued } from '../../../../lib/tracking/server/db.ts';
import { isId } from '../../../../lib/tracking/server/parse-op.ts';

/** 문항마다 마지막으로 오답노트로 뽑은 날(읽기만). ?student=<id>&textbook=synergy-algebra */
export const dynamic = 'force-dynamic';

export const GET = route(async (request, ctx) => {
  const query = new URL(request.url).searchParams;
  const student = query.get('student'), textbook = query.get('textbook');
  if (!isId(student) || !BOOKS.some((b) => b.textbook === textbook)) throw new ApiError(400, '학생과 과목을 확인해 주세요.');
  return json(await readIssued(ctx, student, textbook!));
});
