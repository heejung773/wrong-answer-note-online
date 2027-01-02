/** 골라 둔 유사문제. 유형마다: 한 번이라도 고른 문항(고르기를 풀어도 줄이 남게)과 지금 고른 것. 연 유형만 들어 있다 */
import type { Candidate } from './sheets.ts';

export type Picks = Record<string, { touched: Candidate[]; on: string[] }>;
/** 한 과목에서 고르던 것. hand = 저절로 골라진 뒤에 직접 고르거나 뺐다. id = 저장할 문제지의 이름(답을 못 받아 다시 눌러도 한 장만 생기게) */
export type Choosing = { picks: Picks; hand: boolean; id: string };
/** 과목(시너지 교재 id)마다 */
export type Held = Readonly<Partial<Record<string, Choosing>>>;

/** 말없이 지우면 안 되는 것이 있는지: 직접 손댄 것이 있고 고른 문제가 남아 있을 때. 저절로 골라진 것뿐이면 아니다 */
export const isHeld = (held: Held) => Object.values(held).some((x) => x?.hand && Object.values(x.picks).some((p) => p.on.length > 0));
