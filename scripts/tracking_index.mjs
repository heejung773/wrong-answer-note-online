/**
 * 오답추적 문항 색인 가져오기. 메타나 처방이 바뀌면 이것 하나만 다시 돌린다:  npm run tracking:index
 * 약점추적의 색인 만들기(D:\약점추적\scripts\build-index.mjs)를 임시 자리에 돌린 뒤, 시너지와 고쟁이 문항만 남겨 data/tracking/ 에 둔다.
 * 내신·고3 모의고사는 시험마다 묶어 exams-naesin.json, exams-mock.json 에 따로 둔다(시너지 파일 다섯 개의 모양은 그대로).
 * 과목 다섯 개만 새로 만들기(시험 두 개는 있던 것 그대로):  npm run tracking:index -- --books
 * data/tracking/ 은 정답이 들어 있어 git 에 넣지 않는다(저장소가 공개). 운영은 비공개 R2 에서 읽는다 → scripts/upload_tracking_index.py
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BOOKS, booksIn } from '../lib/tracking/books.ts';
import { buildExams } from './tracking_exams.mjs';

const SOURCE = process.env.TRACKING_SOURCE ?? 'D:/약점추적';
const OUT = path.join(import.meta.dirname, '..', 'data', 'tracking');
const made = mkdtempSync(path.join(tmpdir(), 'tracking-index-'));
try {
  const run = spawnSync(process.execPath, [path.join(SOURCE, 'scripts', 'build-index.mjs')], { stdio: 'inherit', env: { ...process.env, TRACKING_INDEX: made } });
  if (run.status !== 0) throw new Error('색인 만들기가 멈췄습니다. 옛 색인을 그대로 둡니다.');
  const whole = new Map(BOOKS.map((book) => [book.file, JSON.parse(readFileSync(path.join(made, `${book.file}.json`), 'utf8'))]));
  const exams = process.argv.includes('--books') ? [] : buildExams(BOOKS, whole);
  const out = BOOKS.map((book) => {
    const lost = booksIn(book.file).filter((t) => !whole.get(book.file).sources.some((s) => s.textbook === t));
    if (lost.length) throw new Error(`색인에 없는 교재: ${lost.join(', ')}`);
    const index = whole.get(book.file);
    const mine = index.sources.flatMap((source, i) => (booksIn(book.file).includes(source.textbook) ? [i] : []));
    const problems = index.problems.filter((p) => mine.includes(p[0])).map((p) => [mine.indexOf(p[0]), ...p.slice(1)]);
    if (problems.length < 1000) throw new Error(`${book.name} 문항이 ${problems.length}개뿐입니다.`);
    if (problems.some((p) => p[1] !== String(p[2]).padStart(4, '0') || p[9])) throw new Error(`${book.name} 에 번호와 그림 이름이 다른 문항이 있습니다.`);
    // 유형·단원 목록은 그대로 둔다(판정이 원래와 같아야 함). 이 컴퓨터의 폴더 이름은 뺀다.
    return [book, { ...index, sources: mine.map((i) => ({ ...index.sources[i], imageBase: '' })), problems }];
  });
  mkdirSync(OUT, { recursive: true });
  const write = (name, index) => {
    const file = path.join(OUT, `${name}.json`);
    writeFileSync(`${file}.tmp`, JSON.stringify(index));
    renameSync(`${file}.tmp`, file);
  };
  for (const { name, count, index } of exams) { write(name, index); console.log(`${name}: ${count}시험 ${index.exams.reduce((n, e) => n + e.problems.length, 0)}문항`); }
  for (const [book, index] of out) {
    write(book.file, index);
    console.log(`${book.name}: ${index.problems.length}문항, 처방 ${Object.keys(index.prescriptions ?? {}).length}개`);
  }
  console.log(`합 ${out.reduce((n, [, x]) => n + x.problems.length, 0)}문항 → ${OUT}`);
} finally {
  rmSync(made, { recursive: true, force: true });
}
