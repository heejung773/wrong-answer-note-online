import { ApiError, json, route } from '../../../../../lib/tracking/server/api.ts';
import { sheetOut } from '../../../../../lib/tracking/server/sheets.ts';

/**
 * 유사문제 문제지 하나(읽기만): { id, title, student, grade, subject, date, items: [{ no, twin, parent, subject, key, type, level, label }] }
 * 트윈 시험판의 서버가 이 주소로 받아 간다. 로그인은 다른 길과 똑같이 확인한다.
 */
export const dynamic = 'force-dynamic';

export const GET = route(async (request, ctx) => {
  const sheet = await sheetOut(ctx, new URL(request.url).pathname.split('/').pop() ?? '');
  if (!sheet) throw new ApiError(404, '없는 문제지입니다. 지웠는지 확인해 주세요.');
  return json(sheet);
});
