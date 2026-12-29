/**
 * 화면을 여는 동안 기다리는 시간을 줄이는 것 둘. 학생 이름은 다루지 않는다(id 만).
 * - 기록을 교재 색인과 함께 미리 부른다. 부른 학생과 쓰려는 학생이 같을 때 한 번만 쓰고, 아니면 버리고 새로 읽는다.
 * - 지난번에 본 화면에 필요했던 시험 자료(내신·모의고사)를 적어 두었다가 다음에 열 때 함께 부른다.
 */
import { EXAM_KINDS, kindOf, type ExamKind } from './exams.ts';

export function early<T>(read: (student?: string) => Promise<T>) {
  let waiting: { student?: string; got: Promise<T> } | null = null;
  return {
    start(student?: string) {
      const got = read(student);
      got.catch(() => undefined); // 실패는 take 한 쪽이 알린다. 아무도 쓰지 않으면 조용히 버린다
      waiting = { student, got };
    },
    take(student?: string): Promise<T> {
      const now = waiting;
      waiting = null;
      return now && now.student === student ? now.got : read(student);
    },
  };
}

/** 이 교재·시험 기록을 세는 데 필요한 시험 자료 */
export const kindsIn = (textbooks: string[]): ExamKind[] => EXAM_KINDS.filter((k) => textbooks.some((t) => kindOf(t) === k));

/** 적어 둔 것(없거나 옛 모양일 수 있음) → 미리 부를 자료. 고른 곳이 시험이면 그것도 */
export const kindsToWarm = (saved: { kinds?: unknown; textbook?: unknown }): ExamKind[] => {
  const kinds: unknown[] = Array.isArray(saved.kinds) ? saved.kinds : [], textbook = typeof saved.textbook === 'string' ? saved.textbook : '';
  return EXAM_KINDS.filter((k) => kinds.includes(k) || kindOf(textbook) === k);
};
