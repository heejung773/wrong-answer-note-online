/**
 * 내신 기출·모의고사(고1~고3) 색인 만들기(tracking_index.mjs 가 부른다) → data/tracking/exams-naesin.json, exams-mock.json
 * 약점추적 색인에 이미 있는 내신·모의고사 문항을 시험마다 묶고, 세 가지를 더한다. 원본은 모두 읽기만 한다.
 *   그림: 트윈(문항 → R2 naesin/twin/…)과 모의고사(R2 mock/…)의 파일 이름. R2 에 없는 시험은 문제 글을 대신 넣는다.
 *   같은 문제: 메타통일이 찾아 둔 짝(전체짝.csv). 글로만 찾은 짝은 그림이 없고 숫자까지 같은 것만 쓴다(숫자나 그래프만 다른 문제가 섞여 있음).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { examName } from '../lib/tracking/exams.ts';

const UNIFIED = process.env.META_UNIFIED ?? 'D:/메타통일/통합본';
const PAIRS = process.env.META_PAIRS ?? 'D:/메타통일/작업';
const UNSELECTED = process.env.META_UNSELECTED ?? 'D:/교재변형/선정안된문항메타';
const TWIN = process.env.TWIN_SITE ?? 'D:/변형문제/site';
const TWIN_EXAMS = process.env.TWIN_EXAMS ?? 'D:/변형문제/data/내신/시험목록.json';
const EXAM_MONTH = { 수능: '11' };

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const pad = (n, size) => String(n).padStart(size, '0');
/** 시험 문항ID → [자료, 시험, 번호]. 고3_2026-09_모평-공통-12, 고1_2026-06_학평-07 → mock, 다산고2_2026_1학기중간-13 → naesin */
function splitId(id) {
  const mock = id.match(/^(고3_\d{4}-\d{2}_[^-]+(?=-(?:공통|확통)-)|고[12]_\d{4}-\d{2}_[^-]+)-(?:공통-|확통-)?(\d+)$/);
  if (mock) return ['mock', mock[1], Number(mock[2])];
  const naesin = id.match(/^(.+[123]_\d{4}_[12]학기(?:중간|기말)(?:_.+)?)-(\d+)$/);
  return naesin ? ['naesin', naesin[1], Number(naesin[2])] : null;
}

function csvRows(file) {
  const [head, ...rows] = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((l) => l.split(','));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

/** 문제 글에서 그림 표시·상자 표시를 걷어 내고 화면에 그대로 쓸 수 있는 글로 */
export const plain = (m) => {
  const text = String(m['문제설명'] ?? '').replace(/<br\s*\/?>/g, '\n').replace(/<\/?(?:div|p|span|b|u|i|table|tbody|tr|td|th)[^>]*>/g, '\n')
    .replace(/\[\/?(?:글상자|표|보기|그림)[^\]]*\]/g, '\n').replace(/\s*\[\$?[\d.]+\$?\s*점\]/g, '').replace(/[ \t]+/g, ' ').replace(/ ?\n[\n ]*/g, '\n').trim();
  const choices = (m['선지'] ?? []).map((c, i) => `${'①②③④⑤'[i] ?? ''} ${c}`).join('   ');
  return [text, choices, m['그림설명'] ? '(그림이 있는 문제입니다. 그림은 시험지에서 봐 주세요.)' : ''].filter(Boolean).join('\n');
};

/** 시험 문항 → 같은 문제 모둠을 대표하는 키(시너지가 있으면 시너지) */
function sameProblems(books, indexes, keyOf) {
  const links = [];
  let skipped = 0;
  for (const book of books) {
    const root = path.join(UNIFIED, book.subject);
    const metaOf = (id) => {
      const kind = id.startsWith('시너지') ? '시너지' : /^고[123]_/.test(id) ? '모의고사' : '내신';
      return readJson(path.join(root, kind, `${id}.json`));
    };
    const file = path.join(PAIRS, `${book.subject}_같은문제`, '전체짝.csv');
    if (!existsSync(file)) throw new Error(`같은 문제 목록이 없습니다: ${file}`);
    const digits = (text) => String(text).replace(/\[\$?[\d.]+\$?\s*점\]/g, '').match(/\d/g)?.sort().join('') ?? '';
    for (const row of csvRows(file)) {
      const pair = [row['문항ID'], row['짝']];
      if (!pair[1] || pair.some((id) => /^(자이|고쟁이)/.test(id)) || pair.every((id) => id.startsWith('시너지'))) continue;
      if (row['찾은 까닭'] !== '표시') {
        const [a, b] = pair.map(metaOf);
        if (a['그림설명'] || b['그림설명'] || digits(a['문제설명']) !== digits(b['문제설명'])) { skipped++; continue; }
      }
      links.push(pair.map((id) => (id.startsWith('시너지') ? `${book.textbook}/${id.match(/(\d{4})$/)[1]}` : keyOf(id))));
    }
    // 선정 안 된 시너지: 교재에 찍힌 원래 시험 표시 + 정답이 같은 것
    const answers = new Map(indexes.get(book.file).problems.map((p) => [p[1], p[8].replace(/[\s$①②③④⑤]/g, '')]));
    const dir = path.join(UNSELECTED, book.subject);
    for (const name of readdirSync(dir).filter((n) => !n.startsWith('_') && n.normalize('NFC').endsWith('.json'))) {
      const m = readJson(path.join(dir, name)), from = String(m['원래시험'] ?? '');
      const hit = from.match(/^(\d{4})(학년도|년)\s*(?:(\d{2})월\s*)?(?:(고[123])\s*)?(수능|모의평가|학력평가)\S*\s+(\d+)번$/);
      if (!hit || (hit[5] === '학력평가' && !hit[4])) continue;
      const kind = { 수능: '수능', 모의평가: '모평', 학력평가: '학평' }[hit[5]], no = Number(hit[6]), grade = hit[4] ?? '고3';
      const id = `${grade}_${Number(hit[1]) - (hit[2] === '학년도' ? 1 : 0)}-${hit[3] ?? EXAM_MONTH[kind]}_${kind}-${grade !== '고3' ? '' : no > 22 ? '확통-' : '공통-'}${pad(no, 2)}`;
      const mine = `${pad(m['번호'], 4)}`;
      if (answers.has(id) && answers.get(id) === answers.get(mine)) links.push([`${book.textbook}/${mine}`, keyOf(id)]);
    }
  }
  const group = new Map(), find = (k) => { while (group.has(k) && group.get(k) !== k) k = group.get(k); return k; };
  const rank = (k) => `${/^(naesin|mock)\//.test(k) ? 1 : 0}${k}`;
  for (const pair of links) {
    const [a, b] = pair.map(find).sort((x, y) => (rank(x) < rank(y) ? -1 : 1));
    if (a !== b) { group.set(a, a); group.set(b, a); }
  }
  return { same: (key) => { const k = find(key); return k === key ? '' : k; }, links: links.length, skipped };
}

/**
 * indexes = 과목 파일 이름 → 색인(시너지·내신·모의고사가 함께 든 것, tracking_meta.mjs)
 * 돌려주는 left = 색인에 못 넣은 내신 시험과 까닭(빠진 줄 모르고 지나가지 않게)
 */
export function buildExams(books, indexes) {
  const twin = new Map();
  for (const name of readdirSync(path.join(TWIN, 'find', 's'))) for (const o of readJson(path.join(TWIN, 'find', 's', name)).originals) if (o.source === 'N') twin.set(o.source_id, o.img);
  const uploaded = new Set(readJson(path.join(TWIN, 'naesin-r2-exams.json')));
  const keyOf = (id) => { const [kind, exam, no] = splitId(id); return `${kind}/${exam}/${pad(no, 4)}`; };
  const { same, links, skipped } = sameProblems(books, indexes, keyOf);

  const out = { naesin: new Map(), mock: new Map() };
  const left = [], waiting = new Set(), inside = new Set(); // inside = 통합본에 메타가 있는 시험의 폴더
  const units = new Map(), types = new Map(), texts = { naesin: {}, mock: {} };
  const at = (map, key, value) => { if (!map.has(key)) map.set(key, [map.size, value]); return map.get(key)[0]; };
  let problems = 0;
  for (const [subject, book] of books.entries()) {
    const index = indexes.get(book.file);
    for (const [s, id, no, t, u, difficulty, , topic, answer, image] of index.problems) {
      const source = index.sources[s];
      if (source.textbook !== 'naesin' && source.textbook !== 'mock') continue;
      const [kind, exam, number] = splitId(id) ?? [];
      if (kind !== source.textbook || number !== Number(no)) throw new Error(`시험 문항ID 모양을 모름: ${id}`);
      if (!out[kind].has(exam)) out[kind].set(exam, { id: exam, image: null, problems: [] });
      const entry = out[kind].get(exam);
      let folder = '', file = '';
      if (kind === 'mock') { folder = `mock/${source.imageBase.split('/').at(-2)}/`; file = image; } else {
        const where = source.imageBase.match(/\/내신\/([^/]+)\/(고\d)[^/]*\/문제\/$/);
        inside.add(source.imageBase.match(/\/내신\/(.+)\/문제\/$/)?.[1]);
        const img = where && twin.get(`내신:${where[1]}:${where[2]}:${image.replace('.png', '')}`)?.match(/e=([^&]+)&f=(.+\.png)$/);
        if (!img) { waiting.add(exam); continue; } // 메타는 들어왔는데 트윈 찾기 화면에는 아직 없는 새 시험
        if (uploaded.has(img[1])) [folder, file] = [`naesin/twin/${img[1]}/`, img[2]];
        else texts.naesin[`naesin/${exam}/${pad(number, 4)}`] = plain(readJson(path.join(UNIFIED, book.subject, '내신', `${id}.json`)));
      }
      if (entry.image !== null && entry.image !== folder) throw new Error(`한 시험의 그림 폴더가 둘: ${exam}`);
      entry.image = folder;
      const unit = at(units, index.units[u], subject);
      const type = t < 0 ? -1 : at(types, index.types[t][0], [index.types[t][1], unit]);
      entry.problems.push([number, subject, type, unit, difficulty, topic, answer, same(`${kind}/${exam}/${pad(number, 4)}`), file]);
      problems++;
    }
  }
  for (const exam of waiting) { out.naesin.delete(exam); left.push({ name: exam, why: '트윈 사이트 자료에 아직 없음' }); }
  for (const { tag, subject, base } of readJson(TWIN_EXAMS)) {
    if (!inside.has(base.replace(/^data\/내신\//, ''))) left.push({ name: tag, why: /기하/.test(subject) ? '오답추적에 없는 과목(기하)' : '메타통일 통합본에 아직 없음' });
  }
  const made = [];
  for (const kind of ['naesin', 'mock']) {
    const exams = [...out[kind].values()].sort((a, b) => a.id.localeCompare(b.id, 'ko'));
    for (const e of exams) {
      e.problems.sort((a, b) => a[0] - b[0]);
      if (e.problems.some((p, i) => p[0] !== i + 1) || (kind === 'mock' && e.problems.length !== 30)) throw new Error(`시험 번호가 이어지지 않음: ${e.id}`);
      if (!examName(`${kind}/${e.id}`)) throw new Error(`시험 이름 모양을 모름(화면에 안 나옴): ${e.id}`);
      if (`${kind}/${e.id}/확통`.length > 60) throw new Error(`시험 이름이 너무 깁니다: ${e.id}`);
    }
    made.push({
      name: `exams-${kind}`, count: exams.length,
      index: {
        version: 1, builtAt: new Date().toISOString(), kind, subjects: books.map((b) => b.textbook), units: [...units.keys()],
        types: [...types].map(([code, [, [name, unit]]]) => [code, name, unit]), exams, texts: texts[kind],
      },
    });
  }
  const linked = made.flatMap((m) => m.index.exams).flatMap((e) => e.problems).filter((p) => p[7]).length;
  console.log(`시험 문항 ${problems}개 · 같은 문제 짝 ${links}개(글만 닮아 뺀 것 ${skipped}개) → 시험 문항 ${linked}개가 이어짐 · 그림 대신 글 ${Object.keys(texts.naesin).length}문항`);
  for (const { name, why } of left) console.log(`  알림: 색인에 없는 내신 시험 ${name} — ${why}`);
  return { made, left };
}
