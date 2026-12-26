"""오답추적 문항 색인(정답 포함) → 비공개 R2 textbook-problems 버킷의 tracking/index/{과목}.json

fix 사이트 서버(app/api/tracking/index)가 로그인한 화면에만 읽어 준다. 저장소가 공개라 git 에는 넣지 않는다.

  npm run tracking:index                                  # 먼저 색인을 새로 만든다
  python scripts/upload_tracking_index.py                 # 미리보기: R2 에 접속하지 않음
  python scripts/upload_tracking_index.py --apply         # 올리기 + 다시 받아 바이트 비교 (선생님 허락 뒤)

이 다섯 키만 쓴다. 지우기 기능 없음. R2 설정은 .env.local / 환경변수(R2_*)에서 storage_backend 가 읽고, 값은 출력하지 않는다.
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


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="실제로 R2 에 올린다(기본은 미리보기)")
    args = parser.parse_args()
    plan = []
    for name in FILES:
        raw = (ROOT / "data" / "tracking" / f"{name}.json").read_bytes()
        index = json.loads(raw)
        if len(index["problems"]) < 1000 or any(source["imageBase"] for source in index["sources"]):
            raise SystemExit(f"[중단] {name}: 색인 모양이 다름. npm run tracking:index 를 다시 돌려 주세요")
        key = f"tracking/index/{name}.json"
        plan.append((key, raw))
        print(f"{key}: {len(index['problems'])}문항, {len(raw):,} 바이트, 만든 때 {index['builtAt']}")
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
