/** 오답추적 스위치. 환경변수가 1 일 때만 메뉴·주소·API 가 열린다(기본 꺼짐). 빌드할 때 정해지므로 바꾼 뒤 다시 배포한다. */
export const TRACKING_ON = process.env.NEXT_PUBLIC_TRACKING_ENABLED === '1';
