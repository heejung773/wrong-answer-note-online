/** 쓰는 책(시너지 다섯 권). textbook 은 fix 사이트·wrong_answer_records 의 교재 id 와 같다. file = 색인 파일 이름, twin = 트윈 사이트의 교재 이름 */
export type Book = { textbook: string; subject: string; name: string; file: string; twin: string };

export const BOOKS: Book[] = [
  { textbook: 'synergy-common-math-1', subject: '공통수학1', name: '시너지 공통수학1', file: 'common-math-1', twin: 'syn-cm1' },
  { textbook: 'synergy-common-math-2', subject: '공통수학2', name: '시너지 공통수학2', file: 'common-math-2', twin: 'syn-cm2' },
  { textbook: 'synergy-algebra', subject: '대수', name: '시너지 대수', file: 'algebra', twin: 'syn-alg' },
  { textbook: 'synergy-calculus', subject: '미적분Ⅰ', name: '시너지 미적분Ⅰ', file: 'calculus-1', twin: 'syn-calc1' },
  { textbook: 'synergy-probability-statistics', subject: '확률과 통계', name: '시너지 확률과 통계', file: 'probability-statistics', twin: 'syn-ps' },
];

/**
 * 시너지 과목에 합쳐 보는 번호 교재. last = 책의 마지막 번호. 유형 정보(색인)가 없는 번호도 기록할 수 있다 → more-books.ts
 * folder = 메타가 있는 자리(메타통일 통합본/<과목>/<folder>). 새 교재는 여기 한 줄만 더하면 색인과 유사문제 목록까지 따라온다.
 */
export type MoreBook = Book & { last: number; folder: string };
export const MORE_BOOKS: MoreBook[] = [
  { textbook: 'gojaengi-common-math-1', subject: '공통수학1', name: '고쟁이 공통수학1', file: 'common-math-1', twin: 'goj-cm1', last: 895, folder: '고쟁이' },
  { textbook: 'gojaengi-common-math-2', subject: '공통수학2', name: '고쟁이 공통수학2', file: 'common-math-2', twin: 'goj-cm2', last: 724, folder: '고쟁이' },
];
/** 오답노트로 뽑을 수 있는 교재 모두 */
export const isBook = (textbook: unknown) => [...BOOKS, ...MORE_BOOKS].some((b) => b.textbook === textbook);
/** 번호 교재의 과목. 시험·문제지는 과목이 여럿일 수 있어 없다 */
export const subjectIn = (textbook: string | undefined) => [...BOOKS, ...MORE_BOOKS].find((b) => b.textbook === textbook)?.subject;
/** 자료를 바꿀 때 열 교재: 보던 과목이 그 자료에도 있으면 그 과목, 없으면 그 자료에서 마지막에 넣은 과목 */
export function bookFor(options: Pick<Book, 'textbook' | 'subject'>[], subject: string | undefined, sessions: { textbook: string; createdAt: string }[]): string {
  const last = sessions.filter((s) => options.some((b) => b.textbook === s.textbook)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return options.find((b) => b.subject === subject)?.textbook ?? last?.textbook ?? options[0].textbook;
}
/** 그 과목 색인 파일에 드는 교재 */
export const booksIn = (file: string) => [...BOOKS, ...MORE_BOOKS].filter((b) => b.file === file).map((b) => b.textbook);
export const lastNumbers = (book: MoreBook): ReadonlySet<number> => new Set(Array.from({ length: book.last }, (_, i) => i + 1));
