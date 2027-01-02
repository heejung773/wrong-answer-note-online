/**
 * 교과서변형(트윈의 교과서 변형문제). 기록의 textbook 칸에 'tb/비상_공통수학1_변형1' (출판사_과목_푼 것), 번호는 쪽×100+번호(2008 = 20쪽 8번).
 * 트윈의 변형 id 는 글을 고치면 바뀌므로 기록에 적지 않는다. 지금 어느 트윈 문항인지는 색인 exams-tb.json 이 안다(exams.ts ExamsFile).
 * 이름만으로 화면 이름이 나오고, 새 교과서는 색인만 늘리면 된다(scripts/tracking_practice.mjs).
 */
export const SETS = ['변형1', '변형2', '원본'] as const;
export type TextbookSet = (typeof SETS)[number];
export const SET_NAME: Record<TextbookSet, string> = { 변형1: '변형 1', 변형2: '변형 2', 원본: '원본' };
export type Textbook = { pub: string; subject: string; set: TextbookSet };

export function parseTextbook(textbook: string): Textbook | null {
  const [, pub, subject, set] = textbook.match(/^tb\/([^_/]+)_([^_/]+)_([^_/]+)$/) ?? [];
  return SETS.includes(set as TextbookSet) ? { pub, subject, set: set as TextbookSet } : null;
}
export const textbookId = ({ pub, subject, set }: Textbook) => `tb/${pub}_${subject}_${set}`;
/** 비상 공통수학1 변형 1 */
export const textbookName = ({ pub, subject, set }: Textbook) => `${pub} ${subject} ${SET_NAME[set]}`;

const PUBS = ['비상', '미래엔', '동아'];
/** 고르기 칸에 넣을 것: 과목(subjects 차례)과 그 과목에 있는 출판사 */
export function textbookChoices(textbooks: string[], subjects: string[]) {
  const all = textbooks.flatMap((t) => parseTextbook(t) ?? []), place = (list: string[], x: string) => (list.includes(x) ? list.indexOf(x) : list.length);
  const order = (list: string[]) => (a: string, b: string) => place(list, a) - place(list, b) || a.localeCompare(b, 'ko');
  return {
    subjects: [...new Set(all.map((t) => t.subject))].sort(order(subjects)),
    pubsOf: (subject: string) => [...new Set(all.filter((t) => t.subject === subject).map((t) => t.pub))].sort(order(PUBS)),
  };
}
/** 자료를 '교과서변형'으로 바꿀 때 열 책: 보던 과목, 그 과목에서 마지막에 넣은 출판사. 늘 변형 1 부터. 교과서가 없으면 undefined */
export function textbookFor(textbooks: string[], subjects: string[], subject: string | undefined, sessions: { textbook: string; createdAt: string }[]): string | undefined {
  const { subjects: list, pubsOf } = textbookChoices(textbooks, subjects);
  const last = sessions.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)).flatMap((s) => { const t = parseTextbook(s.textbook); return t && textbooks.includes(s.textbook) ? [t] : []; });
  const mine = subject && list.includes(subject) ? subject : last[0]?.subject ?? list[0];
  if (!mine) return undefined;
  return textbookId({ pub: last.find((t) => t.subject === mine)?.pub ?? pubsOf(mine)[0], subject: mine, set: SETS[0] });
}
