/** 선생님이 쳐 넣은 번호 글자 → 번호 목록. 쉼표·띄어쓰기·줄바꿈·범위(12-15, 12~15)를 모두 받는다. */
export type ParsedNumbers = { numbers: number[]; bad: string[]; repeated: number[] };

const LONGEST_RANGE = 3000;

export function parseNumbers(raw: string): ParsedNumbers {
  const text = String(raw ?? '')
    .normalize('NFKC')
    .replace(/[–—−〜∼]/g, '~')
    .replace(/(\d)\s*번/g, '$1 ')
    .replace(/(\d)\s*[-~]\s*(?=\d)/g, '$1~');
  const seen = new Set<number>();
  const repeated = new Set<number>();
  const bad: string[] = [];
  const add = (n: number) => (seen.has(n) ? repeated.add(n) : seen.add(n));
  for (const token of text.split(/[\s,、;]+/).filter(Boolean)) {
    if (/^\d{1,6}$/.test(token)) {
      add(Number(token));
      continue;
    }
    const range = token.match(/^(\d{1,6})~(\d{1,6})$/);
    if (!range) {
      bad.push(token);
      continue;
    }
    const [from, to] = [Number(range[1]), Number(range[2])].sort((a, b) => a - b);
    if (to - from > LONGEST_RANGE) bad.push(token);
    else for (let n = from; n <= to; n++) add(n);
  }
  return { numbers: [...seen].sort((a, b) => a - b), bad, repeated: [...repeated].sort((a, b) => a - b) };
}

/** 번호 목록 → 짧은 글: [3,7,12,13,14] → '3, 7, 12-14' */
export function formatNumbers(numbers: Iterable<number>): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    if (j - i >= 2) parts.push(`${sorted[i]}-${sorted[j]}`);
    else for (let k = i; k <= j; k++) parts.push(String(sorted[k]));
    i = j + 1;
  }
  return parts.join(', ');
}
