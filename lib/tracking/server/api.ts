/** /api/tracking/* 가 함께 쓰는 문지기: 스위치가 꺼져 있으면 없는 주소, 로그인하지 않았으면 401. */
import { requireAdmin, type AdminContext } from '../../admin-auth.ts';
import { TRACKING_ON } from '../enabled.ts';

/** 화면에 그대로 보여 줄 수 있는 오류 */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const NO_STORE = { 'cache-control': 'private, no-store' };
export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

export function route(run: (request: Request, ctx: AdminContext) => Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    if (!TRACKING_ON) return json({ error: '없는 주소입니다.' }, 404);
    const auth = await requireAdmin(request);
    if (auth instanceof Response) return auth;
    try {
      return await run(request, auth);
    } catch (error) {
      if (error instanceof ApiError) return json({ error: error.message }, error.status);
      console.error('[tracking]', error instanceof Error ? error.message : 'unknown'); // 학생 이름·번호는 남기지 않는다
      return json({ error: '서버에서 문제가 생겼습니다. 잠시 뒤 다시 해 주세요.' }, 502);
    }
  };
}
