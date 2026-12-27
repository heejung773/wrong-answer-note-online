"""노션 '문제별 손풀이 영상' DB → Supabase solution_links 동기화 (로컬 실행용).

    python scripts/sync_solution_links.py            # 동기화
    python scripts/sync_solution_links.py --dry-run  # 읽기만 하고 더할 줄·바뀔 줄·지울 줄 보기
    python scripts/sync_solution_links.py --only synergy-probability-statistics  # 한 교재만
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.stdout.reconfigure(encoding="utf-8")

import solution_links  # noqa: E402

parser = argparse.ArgumentParser(description="노션 손풀이 링크 → Supabase solution_links")
parser.add_argument("--dry-run", action="store_true", help="쓰지 않고 결과만 보기")
parser.add_argument("--only", choices=sorted(solution_links.SOLUTION_SOURCES), help="이 교재 줄만 읽고 쓰기")
parser.add_argument("--env-file", type=Path, help="접속 설정 파일 (기본: 이 폴더의 .env.local). 작업 사본에서 돌릴 때 씀")
args = parser.parse_args()

solution_links.load_local_env(args.env_file)
report = solution_links.sync_all(dry_run=args.dry_run, only=args.only)
for textbook, r in report.items():
    print(f"{textbook}: 노션 {r['notion_rows']}, 더함 {len(r['added'])}, 바뀜 {len(r['changed'])}, 지움 {len(r['removed'])}, 확인 필요 {len(r['problems'])}")
print("미리보기(쓰지 않음)" if args.dry_run else "표에 반영함")
print(json.dumps({t: {k: r[k] for k in ("changed", "removed", "problems")} for t, r in report.items()}, ensure_ascii=False, indent=2))
