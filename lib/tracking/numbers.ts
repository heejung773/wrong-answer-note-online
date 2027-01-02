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

// ── 교과서변형: 번호가 '쪽-번호' ──────────────────────────────

/** 교과서변형(textbooks.ts)인지. 번호 2008 = 20쪽 8번이라 읽고 쓰는 꼴이 다른 자료와 다르다 */
export const isPaged = (textbook: string) => /^tb(\/|$)/.test(textbook);
const at = (n: number) => `${Math.floor(n / 100)}-${n % 100}`;

/**
 * '쪽-번호' 글자 → 번호. 받는 꼴(트윈 교과서 화면과 같음): 54-8 · 54쪽 8번 · 54-10~12 · 54-10~55-2 · 54쪽(그 쪽 모두) · 54-8, 10(앞과 같은 쪽)
 * 범위는 책에 있는 번호만 넣는다. 책에 없는 번호는 그대로 돌려주어 저장 전 확인(checkNumbers)이 알린다.
 */
function parsePaged(raw: string, known: ReadonlySet<number>): ParsedNumbers {
  const text = String(raw ?? '').normalize('NFKC').replace(/[–—−]/g, '-').replace(/[〜∼]/g, '~')
    .replace(/(\d+)\s*쪽\s*(?=\d)/g, '$1-').replace(/(\d)\s*번/g, '$1 ').replace(/\s*([-~])\s*/g, '$1');
  const seen = new Set<number>(), repeated = new Set<number>(), bad: string[] = [];
  const add = (n: number) => (seen.has(n) ? repeated.add(n) : seen.add(n));
  let page = 0;
  for (const token of text.split(/[\s,、;]+/).filter(Boolean)) {
    const whole = token.match(/^(\d{1,3})쪽$/), m = token.match(/^(?:(\d{1,3})-)?(\d{1,2})(?:~(?:(\d{1,3})-)?(\d{1,2}))?$/);
    if (whole) {
      page = Number(whole[1]);
      const own = [...known].filter((n) => Math.floor(n / 100) === page);
      if (own.length) own.forEach(add); else bad.push(token);
      continue;
    }
    if (!m || (!m[1] && !page)) { bad.push(token); continue; }
    if (m[1]) page = Number(m[1]);
    const from = page * 100 + Number(m[2]);
    if (!m[4]) { add(from); continue; }
    if (m[3]) page = Number(m[3]);
    const [a, b] = [from, page * 100 + Number(m[4])].sort((x, y) => x - y), own = [...known].filter((n) => n >= a && n <= b);
    (own.length ? own : [a, b]).forEach(add);
  }
  const up = (list: Set<number>) => [...list].sort((a, b) => a - b);
  return { numbers: up(seen), bad, repeated: up(repeated) };
}

/** 그 자료의 번호 글자 읽기. known 은 교과서변형의 범위를 풀 때만 쓴다 */
export const readNumbers = (textbook: string, raw: string, known: ReadonlySet<number> = new Set()): ParsedNumbers => (isPaged(textbook) ? parsePaged(raw, known) : parseNumbers(raw));

/** 입력 칸에 넣을 글자: 3, 7, 12-14 / 20-8, 54-10~12 */
export function inputNumbers(textbook: string, numbers: Iterable<number>): string {
  if (!isPaged(textbook)) return formatNumbers(numbers);
  const sorted = [...new Set(numbers)].sort((a, b) => a - b), parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1 && sorted[j + 1] % 100) j++;
    if (j - i >= 2) parts.push(`${at(sorted[i])}~${sorted[j] % 100}`);
    else for (let k = i; k <= j; k++) parts.push(at(sorted[k]));
    i = j + 1;
  }
  return parts.join(', ');
}
/** 번호 하나: 7번 / 20쪽 8번 */
export const sayNumber = (textbook: string, n: number) => (isPaged(textbook) ? `${Math.floor(n / 100)}쪽 ${n % 100}번` : `${n}번`);
/** 번호만 늘어놓는 자리: 3, 7 / 하나면 20쪽 8번, 여럿이면 20-8, 20-11 */
export const listNumbers = (textbook: string, numbers: Iterable<number>) => { const all = [...new Set(numbers)]; return isPaged(textbook) && all.length === 1 ? sayNumber(textbook, all[0]) : inputNumbers(textbook, all); };
/** 이름이나 결과 곁: 3, 7번 / 20-8, 20-11 */
export const showNumbers = (textbook: string, numbers: Iterable<number>) => `${listNumbers(textbook, numbers)}${isPaged(textbook) ? '' : '번'}`;
/** 문장 속: 3, 7번은 / 20-8, 20-11번은 */
export const sayNumbers = (textbook: string, numbers: Iterable<number>) => { const text = listNumbers(textbook, numbers); return text.endsWith('번') ? text : `${text}번`; };
