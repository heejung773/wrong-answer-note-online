/** 쓰는 책(시너지 다섯 권). textbook 은 fix 사이트·wrong_answer_records 의 교재 id 와 같다. file = 색인 파일 이름 */
export type Book = { textbook: string; subject: string; name: string; file: string };

export const BOOKS: Book[] = [
  { textbook: 'synergy-common-math-1', subject: '공통수학1', name: '시너지 공통수학1', file: 'common-math-1' },
  { textbook: 'synergy-common-math-2', subject: '공통수학2', name: '시너지 공통수학2', file: 'common-math-2' },
  { textbook: 'synergy-algebra', subject: '대수', name: '시너지 대수', file: 'algebra' },
  { textbook: 'synergy-calculus', subject: '미적분Ⅰ', name: '시너지 미적분Ⅰ', file: 'calculus-1' },
  { textbook: 'synergy-probability-statistics', subject: '확률과 통계', name: '시너지 확률과 통계', file: 'probability-statistics' },
];
