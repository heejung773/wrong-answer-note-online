/**
 * 문항 색인(정답 포함)을 서버에서만 읽는다. 저장소가 공개라 색인은 git 에 넣지 않는다.
 *   1) 이 컴퓨터의 data/tracking/<과목>.json (scripts/tracking_index.mjs 가 만듦)
 *   2) 없으면 비공개 R2 의 tracking/index/<과목>.json (scripts/upload_tracking_index.py 가 올림)
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { BOOKS } from '../books.ts';
import type { IndexFile } from '../catalog.ts';
import { signedGet } from './r2.ts';

export type LoadedIndex = { text: string; etag: string; numbers: ReadonlySet<number>; keys: ReadonlySet<string> };

const FRESH_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; index: Promise<LoadedIndex> }>();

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

async function open(file: string, textbook: string): Promise<LoadedIndex> {
  const text = await read(file);
  const index = JSON.parse(text) as IndexFile;
  const mine = index.problems.filter((p) => index.sources[p[0]].textbook === textbook);
  return {
    text,
    etag: `"${createHash('sha256').update(text).digest('hex').slice(0, 24)}"`,
    numbers: new Set(mine.map((p) => Number(p[2]))),
    keys: new Set(mine.map((p) => p[1])),
  };
}

/** 오답추적에서 쓰지 않는 교재면 null, 읽지 못하면 오류 */
export function loadIndex(textbook: string): Promise<LoadedIndex> | null {
  const book = BOOKS.find((b) => b.textbook === textbook);
  if (!book) return null;
  const hit = cache.get(book.file);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.index;
  const index = open(book.file, textbook);
  cache.set(book.file, { at: Date.now(), index });
  index.catch(() => cache.delete(book.file)); // 실패는 기억하지 않는다
  return index;
}
