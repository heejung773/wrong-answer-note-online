/** 화면이 기록을 읽고 바꾸는 길. 내 기록은 서버(/api/tracking), 연습 기록은 이 브라우저 안에만 있다. */
import { createClient } from '@supabase/supabase-js';
import { BOOKS, type Book } from '@/lib/tracking/books';
import type { Catalog, IndexFile } from '@/lib/tracking/catalog';
import { examBase, EXAM_KINDS, kindOf, openExams, withExams, type ExamKind, type ExamSet, type ExamsFile } from '@/lib/tracking/exams';
import { openSubject } from '@/lib/tracking/more-books';
import { applyOp, countsOf, type Op, type StoreView } from '@/lib/tracking/ops';
import type { Session, Store } from '@/lib/tracking/records';

export type OpenBook = Book & { catalog: Catalog; known: ReadonlySet<number> };
export type Books = ReadonlyMap<string, OpenBook>;
export type Mode = 'practice' | 'real';
export type Backend = { read: (student?: string) => Promise<StoreView>; write: (op: Op, student?: string) => Promise<StoreView> };

const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const supabase = typeof window !== 'undefined' && url && key ? createClient(url, key) : null;

/** 화면에 그대로 보여 줄 수 있는 실패. status 0 = 서버에 닿지 않음 */
export class Failed extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export async function call<T>(path: string, body?: unknown): Promise<T> {
  const token = (await supabase?.auth.getSession())?.data.session?.access_token;
  const lost = body === undefined ? '' : ' 적은 내용은 화면에 그대로 있습니다.';
  let response: Response;
  try {
    response = await fetch(`/api/tracking/${path}`, {
      headers: { authorization: `Bearer ${token ?? ''}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new Failed(0, `사이트에 닿지 않습니다. 인터넷 연결을 봐 주세요.${lost}`);
  }
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (response.status === 401) throw new Failed(401, `로그인이 끝났습니다. 새 창에서 다시 로그인한 뒤 눌러 주세요.${lost}`);
  if (!response.ok || !data) throw new Failed(response.status, data?.error ?? `서버가 답하지 않습니다. 잠시 뒤 다시 해 주세요.${lost}`);
  return data;
}

export async function loadBooks(): Promise<Books> {
  return new Map(await Promise.all(BOOKS.map(async (b): Promise<[string, OpenBook]> => {
    const catalog = openSubject(await call<IndexFile>(`index/${b.file}`), b.textbook);
    return [b.textbook, { ...b, catalog, known: new Set(catalog.problems.map((p) => p.number)) }];
  })));
}

/** 번호를 넣을 교재: 시너지 또는 그 과목에 합쳐 보는 고쟁이. catalog 는 언제나 과목 것(다시 풀 문제를 함께 보려고) */
export type EntryBook = { textbook: string; name: string; catalog: Catalog; known: ReadonlySet<number>; untyped: number[] };
export function bookOf(books: Books, textbook: string): EntryBook | undefined {
  const book = books.get(textbook);
  if (book) return { ...book, untyped: [] };
  for (const b of books.values()) for (const m of b.catalog.more ?? []) if (m.textbook === textbook) return { textbook, name: m.name, catalog: b.catalog, known: m.known, untyped: m.untyped };
}
/** 색인에 들어 있는 고쟁이 교재들 */
export const moreIn = (books: Books) => [...books.values()].flatMap((b) => b.catalog.more ?? []);

/** 내신·모의고사는 쓸 때만 받는다(첫 화면은 시너지만). 한 번 받으면 창을 닫을 때까지 그대로 쓴다. */
const asked = new Map<ExamKind, Promise<ExamSet>>();
export type Exams = Partial<Record<ExamKind, ExamSet | { error: string }>>;
export function loadExams(kind: ExamKind): Promise<ExamSet> {
  const hit = asked.get(kind) ?? call<ExamsFile>(`index/exams-${kind}`).then(openExams);
  asked.set(kind, hit);
  hit.catch(() => asked.delete(kind)); // 실패는 기억하지 않는다
  return hit;
}
export const opened = (exams: Exams): ExamSet[] => EXAM_KINDS.flatMap((k) => { const x = exams[k]; return x && !('error' in x) ? [x] : []; });
export const examOf = (exams: Exams, textbook: string) => opened(exams).map((s) => s.exams.get(textbook)).find(Boolean);
/** 시너지 과목마다 받아 둔 시험 문항을 보탠 것. 시험을 받지 않았으면 그대로다. */
export const withBooks = (books: Books, exams: Exams): Books => {
  const sets = opened(exams);
  return sets.length ? new Map([...books].map(([t, b]) => [t, { ...b, catalog: withExams(b.catalog, sets) }])) : books;
};

/** 이 컴퓨터에서 요즘 넣은 시험(이름만). 한 반이 같은 시험을 보므로 다음 학생 때 맨 앞에 보인다. */
const RECENT = 'tracking-recent-exams';
export function recentExams(): string[] {
  try { const list: unknown = JSON.parse(localStorage.getItem(RECENT) ?? '[]'); return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []; } catch { return []; }
}
export const usedExam = (textbook: string) => localStorage.setItem(RECENT, JSON.stringify([...new Set([examBase(textbook), ...recentExams()])].slice(0, 20)));

const real: Backend = {
  read: (student) => call(`records${student ? `?student=${student}` : ''}`),
  async write(op, student) {
    const { view } = await call<{ view: StoreView | null }>(`records${student ? `?student=${student}` : ''}`, op);
    // 저장은 됐는데 새 목록만 못 받은 경우
    return view ?? real.read(student).catch(() => { throw new Failed(0, '저장했지만 새 목록을 받지 못했습니다. 화면을 새로 고쳐 주세요.'); });
  },
};

const PRACTICE = 'tracking-practice-3'; // 3 = 고쟁이 기록이 든 판
export const resetPractice = () => localStorage.removeItem(PRACTICE);
function practice(books: Books): Backend {
  const read = async (): Promise<Store> => {
    try { const store = JSON.parse(localStorage.getItem(PRACTICE) ?? '') as Store; if (store.version === 1) return store; } catch { /* 처음이거나 모양이 다름 */ }
    const { makePractice } = await import('@/lib/tracking/practice');
    // 시험 자료를 못 받으면 시너지 기록만으로 연습한다
    const sets = await Promise.all(EXAM_KINDS.map((k) => loadExams(k).catch(() => null)));
    return makePractice(new Map([...books].map(([id, b]) => [id, b.catalog])), sets.filter((s) => s !== null)).store;
  };
  const view = (store: Store, student?: string): StoreView => ({ students: store.students, counts: countsOf(store.sessions), sessions: store.sessions.filter((s) => s.studentId === student) });
  return {
    read: async (student) => view(await read(), student),
    async write(op, student) {
      const sets = op.op === 'record-add' || op.op === 'record-edit' ? await Promise.all(EXAM_KINDS.filter((k) => kindOf(op.input.textbook) === k).map(loadExams)) : [];
      const result = applyOp(await read(), op, (textbook) => bookOf(books, textbook)?.known ?? sets[0]?.exams.get(textbook)?.known);
      if (!result.ok) throw new Failed(409, result.error);
      localStorage.setItem(PRACTICE, JSON.stringify(result.store));
      return view(result.store, student);
    },
  };
}
export const backendOf = (mode: Mode, books: Books) => (mode === 'practice' ? practice(books) : real);

/** 학년도·학년 기간만 볼 때는 기록 대신 기록 수로 충분하다(다른 학생의 기록은 받아 두지 않으므로). */
export const light = (store: StoreView): Store => ({ version: 1, rev: 0, students: store.students, sessions: store.counts as unknown as Session[] });
