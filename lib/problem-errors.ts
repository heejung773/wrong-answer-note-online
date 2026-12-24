/**
 * 문제 자체에 오류가 있는 문항 안내(화면 팝업·문항 표시용).
 * 목록은 data/problem_errors.json 한 파일뿐이다. 정답표 아래 안내(api/generate.py)도 같은 파일을 읽고,
 * 화면에는 next.config.ts 가 빌드 때 읽어 process.env.PROBLEM_ERRORS_JSON 으로 넣는다.
 * 정답만 틀린 문항(data/answer_corrections.json)은 여기 넣지 않는다: 팝업 없이 정답표에만 안내한다.
 */

export type ProblemError = { number: number; reason: string };

/** {교재: {"번호": "까닭"}} 글을 읽는다. 비었거나 깨졌으면 빈 목록, 모양이 맞지 않는 줄은 건너뛴다. */
export function parseProblemErrors(raw: string | undefined): Record<string, ProblemError[]> {
  let books: unknown;
  try {
    books = JSON.parse((raw ?? '').replace(/^\uFEFF/, ''));
  } catch {
    return {};
  }
  if (!books || typeof books !== 'object' || Array.isArray(books)) return {};
  const result: Record<string, ProblemError[]> = {};
  for (const [book, entries] of Object.entries(books)) {
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) continue;
    result[book] = Object.entries(entries as Record<string, unknown>)
      .flatMap(([number, reason]) =>
        /^\d+$/.test(number) && typeof reason === 'string' && reason.trim()
          ? [{ number: Number(number), reason }]
          : [],
      )
      .sort((a, b) => a.number - b.number);
  }
  return result;
}

/**
 * 입력 글에서 번호들을 뺀다. 범위 안에 있으면 범위를 나눠 적는다(1400-1411 에서 1409 → 1400-1408, 1410-1411).
 * 거꾸로 적은 범위의 방향과 알 수 없는 글자는 그대로 둔다.
 */
export function removeProblemNumbers(raw: string, targets: Iterable<number>): string {
  const removed = new Set(targets);
  const remaining: string[] = [];
  for (const token of raw.trim().split(/[\s,]+/)) {
    if (!token) continue;
    if (/^\d+$/.test(token)) {
      if (!removed.has(Number(token))) remaining.push(token);
      continue;
    }
    const range = token.match(/^(\d+)([-~])(\d+)$/);
    if (!range) {
      remaining.push(token);
      continue;
    }
    const start = Number(range[1]);
    const end = Number(range[3]);
    const min = Math.min(start, end);
    const max = Math.max(start, end);
    const cuts = [...removed].filter((n) => n >= min && n <= max).sort((a, b) => a - b);
    if (cuts.length === 0) {
      remaining.push(token);
      continue;
    }
    const pieces: [number, number][] = [];
    let from = min;
    for (const cut of [...cuts, max + 1]) {
      if (cut > from) pieces.push([from, cut - 1]);
      from = cut + 1;
    }
    if (start > end) pieces.reverse();
    for (const [low, high] of pieces) {
      const [first, last] = start > end ? [high, low] : [low, high];
      remaining.push(low === high ? String(low) : `${first}${range[2]}${last}`);
    }
  }
  return remaining.join(', ');
}
