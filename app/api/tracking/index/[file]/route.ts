import { BOOKS } from '../../../../../lib/tracking/books.ts';
import { EXAM_KINDS } from '../../../../../lib/tracking/exams.ts';
import { ApiError, route } from '../../../../../lib/tracking/server/api.ts';
import { loadExams, loadIndex, loadPractice } from '../../../../../lib/tracking/server/index-files.ts';

/** 문항 색인 하나(정답 포함): 과목 하나, exams-naesin·exams-mock, 또는 유사문제 목록 practice-<과목>. 로그인한 화면에만 준다. */
export const dynamic = 'force-dynamic';

export const GET = route(async (request) => {
  const file = new URL(request.url).pathname.split('/').pop();
  const kind = EXAM_KINDS.find((k) => file === `exams-${k}`);
  const practice = file?.startsWith('practice-') ? file.slice(9) : undefined;
  const index = practice !== undefined ? loadPractice(practice) : kind ? loadExams(kind) : loadIndex(BOOKS.find((b) => b.file === file)?.textbook ?? '');
  if (!index) throw new ApiError(404, '없는 자료입니다.');
  const { text, etag } = await index.catch(() => { throw new ApiError(503, practice !== undefined ? '유사문제 목록이 아직 없거나 읽지 못했습니다. 강비에게 알려 주세요.' : kind ? '이 자료의 문항 색인이 아직 없거나 읽지 못했습니다. 강비에게 알려 주세요.' : '문항 색인을 읽지 못했습니다. 강비에게 알려 주세요.'); });
  // 브라우저에 두더라도 쓸 때마다 로그인과 바뀐 것을 다시 확인한다
  const headers = { 'cache-control': 'private, no-cache', etag, vary: 'authorization' };
  if (request.headers.get('if-none-match')?.replace(/^W\//, '') === etag) return new Response(null, { status: 304, headers });
  return new Response(text, { headers: { ...headers, 'content-type': 'application/json; charset=utf-8' } });
});
