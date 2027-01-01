"""시너지 공통수학1·2 정답표(R2 answers.json 과 저장소 사본)에서 '해설참조' 세 칸만 바른 답으로. 다른 줄은 바이트까지 그대로.

공통수학1 1418 → 1, 1870 → 15, 공통수학2 650 → √82 (교재 해설의 답이 틀린 문항, 안내는 data/answer_corrections.json).
R2 파일은 테스트지만들기와 같이 읽으므로 한 번만 바꾸면 두 사이트에 모두 쓰인다.

  python -X utf8 scripts/fix_synergy_answers_0102.py                   # 미리보기(R2 는 읽기만, 되돌리기 사본을 reports 에 남김)
  python -X utf8 scripts/fix_synergy_answers_0102.py --go              # R2 의 두 파일을 바꾸고 다시 받아 바이트로 견줌
  python -X utf8 scripts/fix_synergy_answers_0102.py --rollback [--go] # 되돌리기 사본으로 되돌림
  python -X utf8 scripts/fix_synergy_answers_0102.py --local           # 저장소 사본 data json 고치기(R2 접속 없음)

R2 설정은 storage_backend 가 옆의 .env.local(R2_*)에서 읽고, 값은 출력하지 않는다. 작업 사본처럼 .env.local 이 없으면
--settings D:\\오답노트_온라인_테스트 로 설정이 있는 폴더를 알려 준다(정답 파일은 그 폴더의 것을 쓰지 않는다).
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]

CONTENT_TYPE = "application/json; charset=utf-8"  # 지금 R2 파일과 같게
OLD = "해설참조"
FIXES = {
    "synergy-common-math-1": {"1418": "1", "1870": "15"},
    "synergy-common-math-2": {"650": "√82"},
}


def local(book: str) -> Path:
    return ROOT / "data" / f"{book.replace('-', '_')}_answers_simple.json"


def backup(book: str) -> Path:
    return ROOT / "reports" / f"{book.replace('-', '_')}_answers_r2_before_20270102.json"


def fixed(raw: bytes, fixes: dict[str, str]) -> bytes:
    """fixes 의 줄만 바꾼 바이트. 지금 값이 '해설참조'가 아니면 멈춘다."""
    before = json.loads(raw.decode("utf-8"))
    out = raw
    for number, new in fixes.items():
        find = f'"{number}": "{OLD}"'.encode()
        if before.get(number) != OLD or out.count(find) != 1:
            raise SystemExit(f"[중단] {number}번의 지금 값이 {OLD!r} 가 아님: {before.get(number)!r}")
        out = out.replace(find, f'"{number}": "{new}"'.encode())
    if json.loads(out.decode("utf-8")) != {**before, **fixes}:
        raise SystemExit("[중단] 정한 문항 말고 달라진 것이 있음")
    return out


def changes(old: bytes, new: bytes) -> str:
    a, b = json.loads(old), json.loads(new)
    return "\n".join(f"  {n}: {a.get(n)} → {b.get(n)}" for n in sorted(set(a) | set(b), key=int) if a.get(n) != b.get(n))


def fetch(client, key: str) -> bytes:
    with client.get_object(Bucket=os.environ["R2_BUCKET"], Key=key)["Body"] as body:
        return body.read()


def plan(now: bytes, book: str, rollback: bool) -> bytes:
    """올릴 바이트. 되돌리기 사본을 남긴 뒤 R2 가 다른 내용으로 바뀌었으면 멈춘다."""
    saved = backup(book)
    if not saved.is_file():
        if rollback:
            raise SystemExit(f"[중단] 되돌리기 사본이 없음: {saved}")
        target = fixed(now, FIXES[book])
        saved.write_bytes(now)
        return target
    before = saved.read_bytes()
    after = fixed(before, FIXES[book])
    if now not in (before, after):
        raise SystemExit(f"[중단] {book}: R2 파일이 되돌리기 사본과 다름(그 사이 다른 사람이 바꿈)")
    return before if rollback else after


def run(client, go: bool = False, rollback: bool = False) -> None:
    # 두 교재를 모두 확인한 뒤에 쓴다.
    jobs = []
    for book in FIXES:
        now = fetch(client, f"{book}/answers.json")
        jobs.append((f"{book}/answers.json", now, plan(now, book, rollback)))
    for key, now, target in jobs:
        if now == target:
            print(f"[그대로] {key}: 쓸 것 없음")
            continue
        print(f"{key}: {len(now):,} → {len(target):,} 바이트\n{changes(now, target)}")
        if not go:
            continue
        client.put_object(Bucket=os.environ["R2_BUCKET"], Key=key, Body=target, ContentType=CONTENT_TYPE)
        if fetch(client, key) != target:
            raise SystemExit(f"[실패] {key}: 다시 받은 바이트가 다름. --rollback --go 로 되돌리세요")
        print(f"[바꿈] {key}: 다시 받아 바이트 일치")
    if not go:
        print("[미리보기] R2 에 아무것도 쓰지 않음. 실제로 바꾸려면 --go")


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--go", action="store_true")
    parser.add_argument("--rollback", action="store_true")
    parser.add_argument("--local", action="store_true")
    parser.add_argument("--settings", type=Path, default=ROOT, help="storage_backend.py 와 .env.local 이 있는 폴더")
    args = parser.parse_args()
    if args.local:
        for book, fixes in FIXES.items():
            old = local(book).read_bytes()
            new = fixed(old, fixes)
            local(book).write_bytes(new)
            print(book, changes(old, new), sep="\n")
        return
    sys.path.insert(0, str(args.settings))
    from storage_backend import r2_client

    run(r2_client(), args.go, args.rollback)


if __name__ == "__main__":
    main()
