import { BOOKS } from '../../../../../lib/tracking/books.ts';
import { ApiError, route } from '../../../../../lib/tracking/server/api.ts';
import { loadIndex } from '../../../../../lib/tracking/server/index-files.ts';

/** 과목 하나의 문항 색인(정답 포함). 로그인한 화면에만 준다. */
export const dynamic = 'force-dynamic';

export const GET = route(async (request) => {
  const file = new URL(request.url).pathname.split('/').pop();
  const index = loadIndex(BOOKS.find((b) => b.file === file)?.textbook ?? '');
  if (!index) throw new ApiError(404, '없는 과목입니다.');
  const { text, etag } = await index.catch(() => { throw new ApiError(503, '문항 색인을 읽지 못했습니다. 강비에게 알려 주세요.'); });
  // 브라우저에 두더라도 쓸 때마다 로그인과 바뀐 것을 다시 확인한다
  const headers = { 'cache-control': 'private, no-cache', etag, vary: 'authorization' };
  if (request.headers.get('if-none-match')?.replace(/^W\//, '') === etag) return new Response(null, { status: 304, headers });
  return new Response(text, { headers: { ...headers, 'content-type': 'application/json; charset=utf-8' } });
});
