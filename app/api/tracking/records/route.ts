import { ApiError, json, route } from '../../../../lib/tracking/server/api.ts';
import { readView, writeOp } from '../../../../lib/tracking/server/db.ts';
import { numbersOf } from '../../../../lib/tracking/server/index-files.ts';
import { isId, parseOp } from '../../../../lib/tracking/server/parse-op.ts';
import { parseSheetOp, sheetNumbers, writeSheet } from '../../../../lib/tracking/server/sheets.ts';
import { isSheet } from '../../../../lib/tracking/sheets.ts';

/**
 * 오답추적 기록. 표는 supabase/tracking.sql, 규칙은 lib/tracking/ops.ts.
 * GET  ?student=<id> → { students, counts, sessions·sheets(그 학생 것만) }
 * POST ?student=<id> 에 Op 또는 SheetOp 하나 → { view } (저장은 됐는데 다시 읽지 못했으면 view 가 null)
 */
export const dynamic = 'force-dynamic';

function studentOf(request: Request): string | undefined {
  const student = new URL(request.url).searchParams.get('student');
  if (student && !isId(student)) throw new ApiError(400, '학생을 다시 골라 주세요.');
  return student ?? undefined;
}

export const GET = route(async (request, ctx) => json(await readView(ctx, studentOf(request))));

export const POST = route(async (request, ctx) => {
  const student = studentOf(request);
  const raw: unknown = await request.json().catch(() => null), sheet = parseSheetOp(raw);
  if (sheet) {
    await writeSheet(ctx, sheet);
    return json({ view: await readView(ctx, student).catch(() => null) });
  }
  const op = parseOp(raw);
  let known: ReadonlySet<number> | undefined;
  if ((op.op === 'record-add' || op.op === 'record-edit') && isSheet(op.input.textbook)) known = await sheetNumbers(ctx, op.input);
  else if (op.op === 'record-add' || op.op === 'record-edit') {
    known = await numbersOf(op.input.textbook).catch(() => { throw new ApiError(503, '문항 색인을 읽지 못해 저장하지 않았습니다. 잠시 뒤 다시 눌러 주세요.'); });
  }
  await writeOp(ctx, op, () => known);
  const view = await readView(ctx, student).catch(() => null);
  return json({ view });
});
