/**
 * 운영에 있는 색인은 그대로 두고 새 교재(고쟁이) 문항만 더하기. 메타가 그 사이 바뀌어 난이도가 달라진 시너지 문항까지 한꺼번에 올라가지 않게 할 때 쓴다.
 *   npm run tracking:index -- --books                                       # 새로 만든 과목 색인(data/tracking)
 *   python scripts/upload_tracking_index.py --live output/tracking-r2       # 지금 R2 것을 받아 둔다(읽기만, 되돌릴 때 쓸 사본)
 *   node scripts/tracking_add_books.mjs output/tracking-r2                  # data/tracking 의 과목 색인을 '지금 R2 것 + 새 교재'로 바꾼다
 */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BOOKS, MORE_BOOKS } from '../lib/tracking/books.ts';

const LIVE = process.argv[2], OUT = path.join(import.meta.dirname, '..', 'data', 'tracking');
if (!LIVE) throw new Error('지금 R2 색인을 받아 둔 폴더를 적어 주세요.');
const open = (dir, name) => JSON.parse(readFileSync(path.join(dir, `${name}.json`), 'utf8'));
for (const name of ['exams-naesin', 'exams-mock']) copyFileSync(path.join(LIVE, `${name}.json`), path.join(OUT, `${name}.json`));
for (const { file, name } of BOOKS) {
  const live = open(LIVE, file), fresh = open(OUT, file), have = new Set(live.sources.map((s) => s.textbook));
  const add = MORE_BOOKS.filter((b) => b.file === file && !have.has(b.textbook)), before = JSON.stringify(live.problems);
  if (!add.length) { copyFileSync(path.join(LIVE, `${file}.json`), path.join(OUT, `${file}.json`)); console.log(`${name}: 지금 것 그대로`); continue; }
  const codes = new Map(live.types.map(([code], i) => [code, i])), units = new Map(live.units.map((u, i) => [u, i])), at = live.problems.length;
  for (const book of add) {
    const from = fresh.sources.flatMap((s, i) => (s.textbook === book.textbook ? [i] : [])), rows = fresh.problems.filter((p) => from.includes(p[0]));
    if (!rows.length) throw new Error(`새 색인에 ${book.name} 문항이 없습니다. npm run tracking:index 를 먼저 해 주세요.`);
    live.sources.push(fresh.sources[from[0]]);
    for (const [, key, no, t, u, ...rest] of rows) {
      const code = t < 0 ? null : fresh.types[t][0], type = code === null ? -1 : codes.get(code), unit = units.get(fresh.units[u]);
      if (type === undefined || unit === undefined) throw new Error(`운영 색인에 없는 유형이나 단원: ${book.name} ${no}번`);
      if (code && live.types[type][1] !== fresh.types[t][1]) throw new Error(`유형 이름이 다름: ${code}`);
      live.problems.push([live.sources.length - 1, key, no, type, unit, ...rest]);
    }
    console.log(`${name}: ${at}문항 그대로 + ${book.name} ${rows.length}문항`);
  }
  if (JSON.stringify(live.problems.slice(0, at)) !== before) throw new Error('있던 문항이 바뀌었습니다.');
  live.builtAt = new Date().toISOString();
  writeFileSync(path.join(OUT, `${file}.json`), JSON.stringify(live));
}
