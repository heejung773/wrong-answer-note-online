/**
 * 문항 색인(정답 포함)을 서버에서만 읽는다. 저장소가 공개라 색인은 git 에 넣지 않는다.
 *   1) 이 컴퓨터의 data/tracking/<과목>.json (scripts/tracking_index.mjs 가 만듦)
 *   2) 없으면 비공개 R2 의 tracking/index/<과목>.json (scripts/upload_tracking_index.py 가 올림)
 * 내신·모의고사는 시험마다 묶은 exams-naesin.json, exams-mock.json (R2 는 tracking/index/ 같은 자리)
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { BOOKS, lastNumbers, MORE_BOOKS, type MoreBook } from '../books.ts';
import { numberKey, type IndexFile } from '../catalog.ts';
import { examBase, needsChoice, parseExam, type ExamKind, type ExamsFile } from '../exams.ts';
import { openPool, type Pool, type PracticeFile } from '../sheets.ts';
import { signedGet } from './r2.ts';

/** text = 화면에 주는 글 */
type Loaded = { text: string; etag: string };
export type LoadedIndex = Loaded & { numbers: ReadonlySet<number>; keys: ReadonlySet<string> };
export type LoadedExams = Loaded & {
  /** 시험(선택과목 없이) → 문항 키 → R2 그림 자리. 그림이 없으면 빈 글자 */
  images: ReadonlyMap<string, ReadonlyMap<string, string>>;
  texts: Record<string, string>;
};

const FRESH_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; index: Promise<Loaded> }>();

async function read(file: string): Promise<string> {
  try {
    return await readFile(path.join(process.cwd(), 'data', 'tracking', `${file}.json`), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const url = signedGet(`tracking/index/${file}.json`);
  if (!url) throw new Error('index storage is not configured');
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`index read failed ${response.status}`);
  return response.text();
}

const etagOf = (text: string) => `"${createHash('sha256').update(text).digest('hex').slice(0, 24)}"`;

async function open(file: string, textbook: string): Promise<LoadedIndex> {
  const text = await read(file);
  const index = JSON.parse(text) as IndexFile;
  const mine = index.problems.filter((p) => index.sources[p[0]].textbook === textbook);
  return {
    text, etag: etagOf(text),
    numbers: new Set(mine.map((p) => Number(p[2]))),
    keys: new Set(mine.map((p) => p[1])),
  };
}

/** 고쟁이: 유형 정보가 없는 번호까지 책에 있는 번호를 모두 받는다. 색인에 아직 이 교재가 없으면 번호도 없다(화면에도 나오지 않음). */
async function openMore(book: MoreBook): Promise<LoadedIndex> {
  const index = await open(book.file, book.textbook);
  if (!index.numbers.size) return index;
  const numbers = lastNumbers(book);
  return { ...index, numbers, keys: new Set([...numbers].map(numberKey)) };
}

/** 오답추적에서 쓰지 않는 교재면 null, 읽지 못하면 오류 */
export function loadIndex(textbook: string): Promise<LoadedIndex> | null {
  const book = BOOKS.find((b) => b.textbook === textbook);
  if (book) return remember(book.file, () => open(book.file, textbook));
  const more = MORE_BOOKS.find((b) => b.textbook === textbook);
  return more ? remember(textbook, () => openMore(more)) : null;
}

function remember<T extends Loaded>(file: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(file);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.index as Promise<T>;
  const index = load();
  cache.set(file, { at: Date.now(), index });
  index.catch(() => cache.delete(file)); // 실패는 기억하지 않는다
  return index;
}

/** 내신·모의고사 색인. 문제 글은 화면에 한꺼번에 주지 않고 문항을 누를 때 하나씩 준다. */
export const loadExams = (kind: ExamKind): Promise<LoadedExams> => remember(`exams-${kind}`, async () => {
  const { texts = {}, ...file } = JSON.parse(await read(`exams-${kind}`)) as ExamsFile;
  const text = JSON.stringify(file);
  const images = new Map(file.exams.map((e) => [`${kind}/${e.id}`, new Map(e.problems.map((p) => [numberKey(p[0]), e.image && p[8] ? e.image + p[8] : '']))]));
  return { text, etag: etagOf(text), images, texts };
});

/** 유사문제로 줄 수 있는 문항 목록. 이 과목 파일이 없거나 읽지 못하면 오류 */
export type LoadedPractice = Loaded & { pool: Pool };
export function loadPractice(file: string): Promise<LoadedPractice> | null {
  if (!BOOKS.some((b) => b.file === file)) return null;
  return remember(`practice-${file}`, async () => { const text = await read(`practice-${file}`); return { text, etag: etagOf(text), pool: openPool(JSON.parse(text) as PracticeFile) }; });
}

/** 그 교재나 시험에 있는 번호. 오답추적에서 쓰지 않는 이름이면 undefined */
export async function numbersOf(textbook: string): Promise<ReadonlySet<number> | undefined> {
  const exam = parseExam(textbook);
  if (!exam) { const numbers = (await loadIndex(textbook))?.numbers; return numbers?.size ? numbers : undefined; }
  if (needsChoice(textbook) && !exam.choice) return undefined; // 선택과목까지 정해야 저장한다
  const keys = (await loadExams(exam.kind)).images.get(examBase(textbook))?.keys();
  return keys && new Set([...keys].map(Number));
}
