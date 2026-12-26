import { ApiError, json, route } from '../../../../lib/tracking/server/api.ts';
import { loadIndex } from '../../../../lib/tracking/server/index-files.ts';
import { signedGet } from '../../../../lib/tracking/server/r2.ts';

/** 문제 그림을 5분 동안만 볼 수 있는 주소. 색인에 있는 문항만 준다. ?textbook=synergy-algebra&key=0040 */
export const dynamic = 'force-dynamic';

export const GET = route(async (request) => {
  const query = new URL(request.url).searchParams;
  const textbook = query.get('textbook') ?? '', key = query.get('key') ?? '';
  const index = await loadIndex(textbook);
  if (!index?.keys.has(key)) throw new ApiError(404, '없는 문항입니다.');
  const url = signedGet(`${textbook}/${key}.png`);
  if (!url) throw new ApiError(503, '문제 그림 저장소가 연결되지 않았습니다.');
  return json({ url });
});
