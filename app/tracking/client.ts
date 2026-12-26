/** 화면이 기록을 읽고 바꾸는 길. 내 기록은 서버(/api/tracking), 연습 기록은 이 브라우저 안에만 있다. */
import { createClient } from '@supabase/supabase-js';
import { BOOKS, type Book } from '@/lib/tracking/books';
import { openCatalog, type Catalog, type IndexFile } from '@/lib/tracking/catalog';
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
    const catalog = openCatalog(await call<IndexFile>(`index/${b.file}`), b.textbook);
    return [b.textbook, { ...b, catalog, known: new Set(catalog.problems.map((p) => p.number)) }];
  })));
}

const real: Backend = {
  read: (student) => call(`records${student ? `?student=${student}` : ''}`),
  async write(op, student) {
    const { view } = await call<{ view: StoreView | null }>(`records${student ? `?student=${student}` : ''}`, op);
    // 저장은 됐는데 새 목록만 못 받은 경우
    return view ?? real.read(student).catch(() => { throw new Failed(0, '저장했지만 새 목록을 받지 못했습니다. 화면을 새로 고쳐 주세요.'); });
  },
};

const PRACTICE = 'tracking-practice';
export const resetPractice = () => localStorage.removeItem(PRACTICE);
function practice(books: Books): Backend {
  const read = async (): Promise<Store> => {
    try { const store = JSON.parse(localStorage.getItem(PRACTICE) ?? '') as Store; if (store.version === 1) return store; } catch { /* 처음이거나 모양이 다름 */ }
    const { makePractice } = await import('@/lib/tracking/practice');
    return makePractice(new Map([...books].map(([id, b]) => [id, b.catalog]))).store;
  };
  const view = (store: Store, student?: string): StoreView => ({ students: store.students, counts: countsOf(store.sessions), sessions: store.sessions.filter((s) => s.studentId === student) });
  return {
    read: async (student) => view(await read(), student),
    async write(op, student) {
      const result = applyOp(await read(), op, (textbook) => books.get(textbook)?.known);
      if (!result.ok) throw new Failed(409, result.error);
      localStorage.setItem(PRACTICE, JSON.stringify(result.store));
      return view(result.store, student);
    },
  };
}
export const backendOf = (mode: Mode, books: Books) => (mode === 'practice' ? practice(books) : real);

/** 학년도·학년 기간만 볼 때는 기록 대신 기록 수로 충분하다(다른 학생의 기록은 받아 두지 않으므로). */
export const light = (store: StoreView): Store => ({ version: 1, rev: 0, students: store.students, sessions: store.counts as unknown as Session[] });
