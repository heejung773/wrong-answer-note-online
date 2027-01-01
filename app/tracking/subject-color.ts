/**
 * 과목마다 하나씩 쓰는 색(선생님 2027-01-01). 과목 탭·과목 제목·강조 선이 모두 여기 것을 쓴다.
 * 틀림(분홍)·단추(청록) 색과 겹치지 않게 골랐고, 이웃한 과목끼리는 색을 구별하기 어려운 눈으로도 갈린다.
 * 색만으로 알리지 않는다: 어디서나 과목 이름을 함께 적는다.
 */
const SUBJECT_COLOR: Record<string, string> = {
  공통수학1: '#3f8cff', // 파랑
  공통수학2: '#ea6a2a', // 주황
  대수: '#9d7ff2', // 보라
  '미적분Ⅰ': '#7fa012', // 연두
  '확률과 통계': '#e2489f', // 자홍
};
export const subjectColor = (subject: string) => SUBJECT_COLOR[subject] ?? '#92a6be';
