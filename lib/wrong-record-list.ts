/**
 * 관리자 '다운목록' 화면용: wrong_answer_records 줄(학생 1명 × 문항 1개 × 하루)을
 * '발급 1건 = 같은 날 · 같은 학생 · 같은 교재' 로 묶는다. 서버(app/api/admin/wrong-records)와
 * 화면(app/admin/downloads) 둘 다 쓰는 순수 함수만 둔다(비밀 값·네트워크 없음).
 */

import { sanitizePdfOptions, type PdfOptions } from './pdf-options';

export const TEXTBOOK_NAMES: Record<string, string> = {
  'synergy-common-math-1': '시너지 공통수학1',
  'ssen-common-math-1': '쎈 공통수학1',
  'gojaengi-common-math-1': '고쟁이 공통수학1',
  'synergy-common-math-2': '시너지 공통수학2',
  'gojaengi-common-math-2': '고쟁이 공통수학2',
  'synergy-algebra': '시너지 대수',
  'synergy-calculus': '시너지 미적분',
  'synergy-probability-statistics': '시너지 확률과 통계',
  'olympus-calculus': '올림포스 미적분Ⅰ',
  'ssen-middle-2-2': '쎈 중2-2',
  'blacklabel-middle-2-2': '블랙라벨 중2-2',
  'concept-middle-2-2': '개념유형파워 중2-2',
  'basic-ssen-middle-2-2': '베이직쎈 중2-2',
  'ssen-middle-3-1': '쎈 중3-1',
  'blacklabel-middle-3-1': '블랙라벨 중3-1',
  'concept-middle-3-1': '개념유형파워 중3-1',
};

export const textbookName = (id: string) => TEXTBOOK_NAMES[id] ?? id;

/** 표에서 읽는 칸 (select 순서와 같게). 처음부터 있던 칸만. */
export const RECORD_COLUMNS_BASE =
  'id,created_at,recorded_on,teacher,batch_id,output_kind,student_name,student_name_raw,student_key,grade,textbook,problem_key,problem_number,problem_label,unit';
/** [다시 받기]용으로 더한 칸까지(supabase/wrong_answer_records_reissue.sql 실행 뒤). */
export const RECORD_COLUMNS = `${RECORD_COLUMNS_BASE},problem_order,pdf_options`;

export type RecordRow = {
  id: string;
  created_at: string;
  recorded_on: string;
  teacher: string | null;
  batch_id: string;
  output_kind: string | null;
  student_name: string;
  student_name_raw?: string | null;
  student_key: string;
  grade: string | null;
  textbook: string;
  problem_key: string;
  problem_number: number | null;
  problem_label: string | null;
  unit: string | null;
  /** 그 PDF 안에서의 문항 순서(0부터). 칸 추가 전 기록은 없음 */
  problem_order?: number | null;
  /** 그 PDF 의 표지·서식 설정(lib/pdf-options.ts). 칸 추가 전 기록은 없음 */
  pdf_options?: unknown;
};

export type IssueProblem = {
  key: string;
  number: number | null;
  /** 같은 묶음(단원·단계) 이름. 번호 교재는 '' */
  group: string;
  /** 묶음 안에서 보여 줄 짧은 번호 '12' */
  short: string;
  label: string;
  /** 기록의 unit 칸(올림포스는 단원 이름 그대로) */
  unit: string | null;
};

export type Issue = {
  /** recorded_on|student_key|textbook — 삭제 때 그대로 돌려보낸다 */
  id: string;
  recorded_on: string;
  first_at: string;
  last_at: string;
  student_name: string;
  /** 처음 입력한 이름 그대로(PDF 에 찍힌 이름). 없으면 student_name */
  student_name_raw: string;
  student_key: string;
  textbook: string;
  grade: string | null;
  teachers: string[];
  output_kinds: string[];
  batch_count: number;
  units: string[];
  problems: IssueProblem[];
  /** [다시 받기] 문항 순서(problem_key). 받은 순서 → 그 PDF 안 순서. 순서 칸이 없으면 problems 순서 */
  order: string[];
  /** 모든 줄에 PDF 안 순서가 남아 있는지 */
  ordered: boolean;
  /** 처음 받을 때의 표지·서식 설정(가장 이른 기록). 옛 기록은 null → 기본 설정 */
  options: PdfOptions | null;
};

export const issueId = (recordedOn: string, studentKey: string, textbook: string) =>
  `${recordedOn}|${studentKey}|${textbook}`;

/** problem_label 을 '묶음 이름 + 짧은 번호' 로 나눈다(lib/wrong-records.ts 의 label 모양 기준). */
export function splitLabel(row: Pick<RecordRow, 'problem_label' | 'problem_number' | 'problem_key'>): {
  group: string;
  short: string;
} {
  const label = (row.problem_label ?? '').trim();
  // 번호 교재 '123번'
  if (/^\d+번$/.test(label)) return { group: '', short: label.slice(0, -1) };
  // 올림포스 '1단원 · 유형 #0005'
  const olympus = label.match(/^(.*) #0*(\d+)$/);
  if (olympus) return { group: olympus[1], short: olympus[2] };
  // 중등 3단 '대단원 > 소단원 · 단계 12번'
  const hier = label.match(/^(.*) (\S+)번$/);
  if (hier) return { group: hier[1], short: hier[2].replace(/^0+(?=\d)/, '') };
  if (label) return { group: '', short: label };
  return { group: '', short: row.problem_number != null ? String(row.problem_number) : row.problem_key };
}

const collator = new Intl.Collator('ko', { numeric: true });

function compareProblems(textbook: string, a: IssueProblem, b: IssueProblem) {
  // 번호 교재·올림포스(전권 순번)는 problem_number 순, 그 밖은 경로 순(숫자 인식)
  const byNumber = !a.group || textbook === 'olympus-calculus';
  if (byNumber && a.number != null && b.number != null && a.number !== b.number) return a.number - b.number;
  return collator.compare(a.key, b.key);
}

const uniq = (values: (string | null | undefined)[]) =>
  [...new Set(values.filter((v): v is string => Boolean(v)))];

/** 줄 목록 → 발급 목록(최근 발급 먼저). */
export function groupIssues(rows: RecordRow[]): Issue[] {
  const map = new Map<string, { rows: RecordRow[] }>();
  for (const row of rows) {
    const id = issueId(row.recorded_on, row.student_key, row.textbook);
    const hit = map.get(id);
    if (hit) hit.rows.push(row);
    else map.set(id, { rows: [row] });
  }
  const issues: Issue[] = [];
  for (const [id, { rows: group }] of map) {
    const sorted = [...group].sort((a, b) => a.created_at.localeCompare(b.created_at));
    const latest = sorted[sorted.length - 1];
    const seen = new Set<string>();
    const problems: IssueProblem[] = [];
    const byKey = new Map<string, IssueProblem>();
    for (const row of sorted) {
      if (seen.has(row.problem_key)) continue;
      seen.add(row.problem_key);
      const problem: IssueProblem = {
        key: row.problem_key,
        number: row.problem_number,
        label: row.problem_label ?? row.problem_key,
        unit: row.unit,
        ...splitLabel(row),
      };
      problems.push(problem);
      byKey.set(problem.key, problem);
    }
    problems.sort((a, b) => compareProblems(latest.textbook, a, b));
    const { order, ordered } = reissueOrder(sorted, byKey, latest.textbook);
    const optionsRow = sorted.find((r) => sanitizePdfOptions(r.pdf_options));
    issues.push({
      id,
      recorded_on: latest.recorded_on,
      first_at: sorted[0].created_at,
      last_at: latest.created_at,
      student_name: latest.student_name,
      student_name_raw: (sorted[0].student_name_raw ?? '').trim() || latest.student_name,
      student_key: latest.student_key,
      textbook: latest.textbook,
      grade: latest.grade,
      teachers: uniq(sorted.map((r) => r.teacher)),
      output_kinds: uniq(sorted.map((r) => r.output_kind)),
      batch_count: uniq(sorted.map((r) => r.batch_id)).length,
      units: uniq(problems.map((p) => sorted.find((r) => r.problem_key === p.key)?.unit)),
      problems,
      order,
      ordered,
      options: optionsRow ? sanitizePdfOptions(optionsRow.pdf_options) : null,
    });
  }
  return issues.sort(
    (a, b) => b.recorded_on.localeCompare(a.recorded_on) || b.last_at.localeCompare(a.last_at),
  );
}

/**
 * [다시 받기] 문항 순서: 버튼을 누른 순서(batch, 시각순)대로, 한 번 받은 PDF 안에서는 problem_order 순.
 * problem_order 가 없는 옛 기록은 그 batch 안에서 화면 정렬(번호·경로 순)을 쓴다. 같은 문항은 처음 한 번만.
 */
function reissueOrder(
  sorted: RecordRow[],
  byKey: Map<string, IssueProblem>,
  textbook: string,
): { order: string[]; ordered: boolean } {
  const batches = new Map<string, RecordRow[]>();
  for (const row of sorted) {
    const list = batches.get(row.batch_id);
    if (list) list.push(row);
    else batches.set(row.batch_id, [row]);
  }
  const hasOrder = (r: RecordRow) => typeof r.problem_order === 'number' && Number.isFinite(r.problem_order);
  const ordered = sorted.every(hasOrder);
  const order: string[] = [];
  const seen = new Set<string>();
  // Map 은 넣은 순서를 지키므로 batch 는 처음 줄의 시각순
  for (const rows of batches.values()) {
    const inBatch = rows.every(hasOrder)
      ? [...rows].sort((a, b) => (a.problem_order as number) - (b.problem_order as number))
      : [...rows].sort((a, b) => {
          const pa = byKey.get(a.problem_key);
          const pb = byKey.get(b.problem_key);
          return pa && pb ? compareProblems(textbook, pa, pb) : collator.compare(a.problem_key, b.problem_key);
        });
    for (const row of inBatch) {
      if (seen.has(row.problem_key)) continue;
      seen.add(row.problem_key);
      order.push(row.problem_key);
    }
  }
  return { order, ordered };
}

/** 문항을 묶음별로: [['', ['3','12']], ['1단원 · 유형', ['5','7']]] */
export function problemGroups(problems: IssueProblem[]): [string, IssueProblem[]][] {
  const out = new Map<string, IssueProblem[]>();
  for (const p of problems) {
    const list = out.get(p.group);
    if (list) list.push(p);
    else out.set(p.group, [p]);
  }
  return [...out.entries()];
}

/** 한국 날짜 YYYY-MM-DD (서머타임 없음, +9시간 고정). */
export function kstDate(date: Date = new Date()): string {
  return new Date(date.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
}

export const isIsoDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
