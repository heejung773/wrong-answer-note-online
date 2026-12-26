/** 유형별 처방 글. 원본은 처방/처방모음.json(읽기만)이고, 색인을 만들 때 유형코드로 이어 붙인다. */
export type Prescription = {
  why: string[];
  review: string[];
  start: string[];
  check: string[];
  /** 먼저 볼 유형의 코드. 화면에는 유형 이름으로 보인다. */
  before: string[];
};

const FIELDS = [['why', '왜 틀리나'], ['review', '먼저 다시 볼 것'], ['start', '풀이 첫 단추'], ['check', '스스로 확인'], ['before', '먼저 볼 유형']] as const;

/** 처방모음의 한 유형 → 쓸 칸만. '근거'는 만든 사람용이라 옮기지 않는다. 모양이 다르면 null */
export function readPrescription(raw: Record<string, unknown> | null): Prescription | null {
  const out = {} as Prescription;
  for (const [key, name] of FIELDS) {
    const lines = raw?.[name];
    if (!Array.isArray(lines) || !lines.length || !lines.every((x) => typeof x === 'string' && x.trim())) return null;
    out[key] = lines;
  }
  out.before = out.before.flatMap((x) => x.split(',')).map((x) => x.trim()).filter((x) => x !== '없음');
  return out;
}

/** 글을 '보통 글, 수식, 보통 글, …' 차례로 나눈다(홀수 자리가 수식). */
export const splitMath = (text: string) => text.split(/\$([^$]*)\$/);

/** 글에 그대로 쓴 도형 기호(예: '○의 n제곱근은 △')를 수식 글꼴로. 만들 때 검사와 화면이 같이 쓴다. */
export const MACROS = { '△': '\\triangle', '○': '\\mathord{\\bigcirc}' };

/** 그릴 수 없는 수식. render 는 틀린 수식에서 오류를 던지는 함수(KaTeX) */
export function mathProblems(texts: string[], render: (tex: string) => void): string[] {
  return texts.flatMap((text) => splitMath(text).flatMap((part, i) => {
    if (i % 2 === 0) return part.includes('$') ? [`$ 짝이 안 맞음: ${text}`] : [];
    try { render(part); return []; } catch (error) { return [`${(error as Error).message}: ${text}`]; }
  }));
}
