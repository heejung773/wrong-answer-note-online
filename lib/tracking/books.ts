/** 쓰는 책(시너지 다섯 권). textbook 은 fix 사이트·wrong_answer_records 의 교재 id 와 같다. file = 색인 파일 이름 */
export type Book = { textbook: string; subject: string; name: string; file: string };

export const BOOKS: Book[] = [
  { textbook: 'synergy-common-math-1', subject: '공통수학1', name: '시너지 공통수학1', file: 'common-math-1' },
  { textbook: 'synergy-common-math-2', subject: '공통수학2', name: '시너지 공통수학2', file: 'common-math-2' },
  { textbook: 'synergy-algebra', subject: '대수', name: '시너지 대수', file: 'algebra' },
  { textbook: 'synergy-calculus', subject: '미적분Ⅰ', name: '시너지 미적분Ⅰ', file: 'calculus-1' },
  { textbook: 'synergy-probability-statistics', subject: '확률과 통계', name: '시너지 확률과 통계', file: 'probability-statistics' },
];

/** 시너지 과목에 합쳐 보는 번호 교재. last = 책의 마지막 번호. 유형 정보(색인)가 없는 번호도 기록할 수 있다 → more-books.ts */
export type MoreBook = Book & { last: number };
export const MORE_BOOKS: MoreBook[] = [
  { textbook: 'gojaengi-common-math-1', subject: '공통수학1', name: '고쟁이 공통수학1', file: 'common-math-1', last: 895 },
  { textbook: 'gojaengi-common-math-2', subject: '공통수학2', name: '고쟁이 공통수학2', file: 'common-math-2', last: 724 },
];
/** 오답노트로 뽑을 수 있는 교재 모두 */
export const isBook = (textbook: unknown) => [...BOOKS, ...MORE_BOOKS].some((b) => b.textbook === textbook);
/** 그 과목 색인 파일에 드는 교재 */
export const booksIn = (file: string) => [...BOOKS, ...MORE_BOOKS].filter((b) => b.file === file).map((b) => b.textbook);
export const lastNumbers = (book: MoreBook): ReadonlySet<number> => new Set(Array.from({ length: book.last }, (_, i) => i + 1));
