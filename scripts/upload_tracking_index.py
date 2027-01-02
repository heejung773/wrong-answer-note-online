"""오답추적 문항 색인(정답 포함) → 비공개 R2 textbook-problems 버킷의 tracking/index/{과목}.json

fix 사이트 서버(app/api/tracking/index)가 로그인한 화면에만 읽어 준다. 저장소가 공개라 git 에는 넣지 않는다.

  npm run tracking:index                                  # 먼저 색인을 새로 만든다
  python scripts/upload_tracking_index.py                 # 미리보기: R2 에 접속하지 않음
  python scripts/upload_tracking_index.py --only exams    # 내신·모의고사 두 개만(시너지 다섯은 그대로 둠)
  python scripts/upload_tracking_index.py --only common-math-1             # 과목 하나만
  python scripts/upload_tracking_index.py --only practice # 유사문제 목록 다섯 개만(먼저 node scripts/tracking_practice.mjs). 이렇게 고를 때만 올린다
  python scripts/upload_tracking_index.py --only exams-tb # 교과서변형 하나만(먼저 node scripts/tracking_practice.mjs). 이렇게 고를 때만 올린다
  python scripts/upload_tracking_index.py --live output/tracking-r2        # 지금 R2 것을 받아 두고(되돌릴 때 쓸 사본) 문항마다 견줌. 읽기만
  python scripts/upload_tracking_index.py --apply         # 올리기 + 다시 받아 바이트 비교 (선생님 허락 뒤)

이 일곱 키와 유사문제 목록 tracking/index/practice-{과목}.json 다섯 키, 교과서변형 tracking/index/exams-tb.json 만 쓴다(--live 는 일곱 키만 견줌). 지우기 기능 없음. R2 설정은 .env.local / 환경변수(R2_*)에서 storage_backend 가 읽고, 값은 출력하지 않는다.
올린 뒤 10분 안에 사이트가 새 색인을 읽는다(다시 배포하지 않아도 됨).
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
FILES = ("common-math-1", "common-math-2", "algebra", "calculus-1", "probability-statistics")
EXAMS = {"exams-naesin": 100, "exams-mock": 30}  # 이름: 이보다 시험이 적으면 멈춘다
TEXTBOOKS = {"exams-tb": 33}  # 교과서변형(책마다 변형1·변형2·원본). 골라 적을 때만 올린다
PRACTICE_LEAST = 3000  # 유사문제 목록이 이보다 적으면 멈춘다


def rows(raw: bytes) -> dict:
    """문항마다 뜻이 있는 값으로 펴서 견준다(출처·유형·단원의 자리 번호는 파일마다 다를 수 있음)"""
    index = json.loads(raw)
    if "exams" in index:
        return {f"{e['id']}/{p[0]}": (e["image"], index["types"][p[2]][:2] if p[2] >= 0 else None, index["units"][p[3]], p[1], p[4:]) for e in index["exams"] for p in e["problems"]}
    alone = {f"단원만/{book}/{no}": index["units"][u] for book, left in (index.get("unitOnly") or {}).items() for no, u in left}
    return alone | {f"{index['sources'][p[0]]['textbook']}/{p[1]}": (p[2], index["types"][p[3]][:2] if p[3] >= 0 else None, index["units"][p[4]], p[5:]) for p in index["problems"]}


def compare(folder: Path, new: dict[str, bytes]) -> None:
    """지금 R2 것을 받아 두고(읽기만) 새 것과 문항마다 견준다"""
    from storage_backend import r2_client

    client, bucket = r2_client(), os.environ["R2_BUCKET"]
    folder.mkdir(parents=True, exist_ok=True)
    print()
    for name in (*FILES, *EXAMS):
        key = f"tracking/index/{name}.json"
        live = client.get_object(Bucket=bucket, Key=key)["Body"].read()
        copy = folder / f"{name}.json"
        if copy.exists() and copy.read_bytes() != live:
            raise SystemExit(f"[중단] {copy} 에 다른 사본이 있습니다. 되돌릴 때 쓸 사본이 덮이지 않게 새 폴더를 적어 주세요")
        copy.write_bytes(live)
        if key not in new:
            print(f"{key}: 올릴 것에 없음(그대로)")
            continue
        old, now = rows(live), rows(new[key])
        changed = sum(old[k] != now[k] for k in old.keys() & now.keys())
        a, b = json.loads(live).get("prescriptions"), json.loads(new[key]).get("prescriptions")
        print(f"{key}: {'바이트까지 같음' if live == new[key] else '바뀜'} · 문항 {len(old)} → {len(now)} · 늘어남 {len(now.keys() - old.keys())} · 없어짐 {len(old.keys() - now.keys())} · 내용 바뀜 {changed} · 처방 {'같음' if a == b else '바뀜'}")
    print(f"\n[읽기만 함] 지금 R2 것을 {folder} 에 받아 두었고, 아무것도 올리지 않았습니다.")


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="실제로 R2 에 올린다(기본은 미리보기)")
    parser.add_argument("--only", choices=("synergy", "exams", "practice", *FILES, *EXAMS, *TEXTBOOKS), help="시너지 다섯, 시험 두 개, 유사문제 목록 다섯, 또는 파일 하나만")
    parser.add_argument("--live", type=Path, help="지금 R2 에 있는 일곱 개를 이 폴더에 받아 두고 새 것과 견준다(읽기만)")
    args = parser.parse_args()
    plan = []
    for name in FILES if args.only in (None, "synergy") else [args.only] if args.only in FILES else ():
        raw = (ROOT / "data" / "tracking" / f"{name}.json").read_bytes()
        index = json.loads(raw)
        if len(index["problems"]) < 1000 or any(source["imageBase"] for source in index["sources"]):
            raise SystemExit(f"[중단] {name}: 색인 모양이 다름. npm run tracking:index 를 다시 돌려 주세요")
        key = f"tracking/index/{name}.json"
        plan.append((key, raw))
        print(f"{key}: {len(index['problems'])}문항, {len(raw):,} 바이트, 만든 때 {index['builtAt']}")
    for name, least in ((n, x) for n, x in {**EXAMS, **TEXTBOOKS}.items() if args.only == n or n in EXAMS and args.only in (None, "exams")):
        raw = (ROOT / "data" / "tracking" / f"{name}.json").read_bytes()
        index = json.loads(raw)
        if len(index["exams"]) < least or name != f"exams-{index['kind']}":
            raise SystemExit(f"[중단] {name}: 색인 모양이 다름. npm run tracking:index 를 다시 돌려 주세요")
        key = f"tracking/index/{name}.json"
        plan.append((key, raw))
        print(f"{key}: 시험 {len(index['exams'])}개 {sum(len(e['problems']) for e in index['exams'])}문항, {len(raw):,} 바이트, 만든 때 {index['builtAt']}")
    for name in FILES if args.only == "practice" else ():
        raw = (ROOT / "data" / "tracking" / f"practice-{name}.json").read_bytes()
        index = json.loads(raw)
        subject = json.loads((ROOT / "data" / "tracking" / f"{name}.json").read_bytes())["subject"]
        items, types = index.get("items") or [], index.get("types") or []
        if index.get("subject") != subject or len(items) < PRACTICE_LEAST or any(len(item) != 8 or not 0 <= item[2] < len(types) for item in items):
            raise SystemExit(f"[중단] practice-{name}: 목록 모양이 다름. node scripts/tracking_practice.mjs 를 다시 돌려 주세요")
        key = f"tracking/index/practice-{name}.json"
        plan.append((key, raw))
        print(f"{key}: {subject} {len(items)}문항, 유형 {len(types)}개, {len(raw):,} 바이트, 만든 때 {index['builtAt']}")
    if args.live:
        if args.apply:
            raise SystemExit("[중단] --live 와 --apply 는 따로 해 주세요")
        compare(args.live, {key: raw for key, raw in plan})
        return
    if not args.apply:
        print("\n[미리보기] R2 에 접속하지 않았고 아무것도 올리지 않았습니다. 실제로 올리려면 --apply")
        return

    from storage_backend import r2_client

    client, bucket = r2_client(), os.environ["R2_BUCKET"]
    for key, raw in plan:
        client.put_object(Bucket=bucket, Key=key, Body=raw, ContentType="application/json; charset=utf-8")
        if client.get_object(Bucket=bucket, Key=key)["Body"].read() != raw:
            raise SystemExit(f"[실패] {key}: 다시 받은 바이트가 다름")
        print(f"[올림] {key}: 다시 받아 바이트 일치")


if __name__ == "__main__":
    main()
