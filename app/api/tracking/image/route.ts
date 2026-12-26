import { parseExam } from '../../../../lib/tracking/exams.ts';
import { ApiError, json, route } from '../../../../lib/tracking/server/api.ts';
import { loadExams, loadIndex } from '../../../../lib/tracking/server/index-files.ts';
import { signedGet } from '../../../../lib/tracking/server/r2.ts';

/**
 * 문제 그림을 5분 동안만 볼 수 있는 주소 { url }. 색인에 있는 문항만 준다. ?textbook=synergy-algebra&key=0040
 * 내신 가운데 그림이 R2 에 없는 시험은 문제 글 { text } 를 준다. ?textbook=naesin/동화고2_2026_1학기중간&key=0007
 */
export const dynamic = 'force-dynamic';

export const GET = route(async (request) => {
  const query = new URL(request.url).searchParams;
  const textbook = query.get('textbook') ?? '', key = query.get('key') ?? '';
  const exam = parseExam(textbook);
  let file: string | undefined;
  if (exam) {
    const { images, texts } = await loadExams(exam.kind);
    file = images.get(textbook)?.get(key);
    if (file === '' && texts[`${textbook}/${key}`]) return json({ text: texts[`${textbook}/${key}`] });
  } else if ((await loadIndex(textbook))?.keys.has(key)) file = `${textbook}/${key}.png`;
  if (!file) throw new ApiError(404, '없는 문항입니다.');
  const url = signedGet(file);
  if (!url) throw new ApiError(503, '문제 그림 저장소가 연결되지 않았습니다.');
  return json({ url });
});
