import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NextConfig } from 'next';

// 문제 오류 목록(정답표 안내와 같은 파일)을 화면 팝업에도 쓴다. 파일이 없으면 빈 글 → 팝업만 안 뜬다(lib/problem-errors.ts).
function readProblemErrors(): string {
  try {
    return readFileSync(join(process.cwd(), 'data', 'problem_errors.json'), 'utf8');
  } catch {
    return '';
  }
}
const env = { PROBLEM_ERRORS_JSON: readProblemErrors() };

// 로컬 개발에서만: `next dev` 는 파이썬 함수(/api/generate)를 못 돌리므로
// PYTHON_API_DEV_URL(예 http://127.0.0.1:8001, scripts/dev_python_api.py)로 넘긴다. 빌드·운영에는 들어가지 않는다.
const pythonDevApi =
  process.env.NODE_ENV !== 'production' ? process.env.PYTHON_API_DEV_URL?.replace(/\/$/, '') : undefined;

const nextConfig: NextConfig = pythonDevApi
  ? {
      env,
      async rewrites() {
        return [
          { source: '/api/generate', destination: `${pythonDevApi}/api/generate` },
          // 오답추적 로컬 실행(scripts/tracking_local/start.mjs)에서만: 로그인된 채로 여는 쪽
          ...(process.env.TRACKING_LOCAL_LOGIN_URL ? [{ source: '/local-login', destination: process.env.TRACKING_LOCAL_LOGIN_URL }] : []),
        ];
      },
    }
  : { env };

export default nextConfig;
