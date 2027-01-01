/**
 * 오답추적 문항 색인 만들기: 메타통일 통합본·처방·트윈 자료(읽기만) → data/tracking/
 *   npm run tracking:index                         모두
 *   npm run tracking:index -- --books              과목 다섯만(시험 두 개는 있던 것 그대로)
 *   npm run tracking:index -- --out <폴더>         다른 자리에(tracking_auto.py 가 씀)
 * 과목 파일에는 시너지와 고쟁이만 남기고, 내신·모의고사는 시험마다 묶어 exams-naesin.json, exams-mock.json 에 둔다.
 * 새로 만들어 R2 에 올리는 것까지 한 번에 하려면 npm run tracking:auto (scripts/tracking_auto.py).
 * data/tracking/ 은 정답이 들어 있어 git 에 넣지 않는다(저장소가 공개). 운영은 비공개 R2 에서 읽는다.
 */
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BOOKS, booksIn, MORE_BOOKS } from '../lib/tracking/books.ts';
import { buildExams } from './tracking_exams.mjs';
import { buildSubjects } from './tracking_meta.mjs';

const at = process.argv.indexOf('--out');
const OUT = at > 0 ? path.resolve(process.argv[at + 1]) : path.join(import.meta.dirname, '..', 'data', 'tracking');

const whole = await buildSubjects();
const { made: exams, left } = process.argv.includes('--books') ? { made: [], left: [] } : buildExams(BOOKS, whole);
const out = BOOKS.map((book) => {
  const index = whole.get(book.file), kept = booksIn(book.file);
  const mine = index.sources.flatMap((source, i) => (kept.includes(source.textbook) ? [i] : []));
  const problems = index.problems.filter((p) => mine.includes(p[0])).map((p) => [mine.indexOf(p[0]), ...p.slice(1)]);
  if (problems.length < 1000) throw new Error(`${book.name} 문항이 ${problems.length}개뿐입니다.`);
  if (problems.some((p) => p[1] !== String(p[2]).padStart(4, '0') || p[9])) throw new Error(`${book.name} 에 번호와 그림 이름이 다른 문항이 있습니다.`);
  // 유형·단원 목록은 그대로 둔다(판정이 원래와 같아야 함). 이 컴퓨터의 폴더 이름은 뺀다.
  return [book, { ...index, sources: mine.map((i) => ({ ...index.sources[i], imageBase: '' })), problems }];
});
for (const b of MORE_BOOKS) {
  if (whole.get(b.file).sources.some((s) => s.textbook === b.textbook)) continue;
  left.push({ name: b.name, why: '메타통일 통합본에 아직 없음' });
  console.log(`  알림: ${b.name} 메타가 통합본에 아직 없어 색인에 넣지 않았습니다(화면에도 나오지 않음).`);
}
mkdirSync(OUT, { recursive: true });
const write = (name, value) => {
  const file = path.join(OUT, `${name}.json`);
  writeFileSync(`${file}.tmp`, JSON.stringify(value));
  renameSync(`${file}.tmp`, file);
};
for (const { name, count, index } of exams) { write(name, index); console.log(`${name}: ${count}시험 ${index.exams.reduce((n, e) => n + e.problems.length, 0)}문항`); }
for (const [book, index] of out) {
  write(book.file, index);
  console.log(`${book.name}: ${index.problems.length}문항, 처방 ${Object.keys(index.prescriptions ?? {}).length}개`);
}
write('_빠진것', left);
console.log(`합 ${out.reduce((n, [, x]) => n + x.problems.length, 0)}문항 → ${OUT}`);
