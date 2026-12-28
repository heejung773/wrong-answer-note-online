"""고쟁이 공통수학2 정답 10개(분수의 분모가 빠졌던 것)를 고친다. 다른 줄은 바이트까지 그대로.

  python scripts/fix_gojaengi_common_math_2_answers.py          # 미리보기(R2 는 읽기만, 되돌리기 사본과 새 파일을 reports 에 남김)
  python scripts/fix_gojaengi_common_math_2_answers.py --go     # R2 의 answers.json 하나만 바꾸고 다시 받아 바이트로 견줌
  python scripts/fix_gojaengi_common_math_2_answers.py --rollback [--go]   # 되돌리기 사본으로 되돌림
  python scripts/fix_gojaengi_common_math_2_answers.py --local  # 저장소 사본 data json 고치기(R2 접속 없음)

R2 설정은 환경변수(R2_*)에서 storage_backend 가 읽고, 값은 출력하지 않는다.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

KEY = "gojaengi-common-math-2/answers.json"
CONTENT_TYPE = "application/json"  # 지금 R2 파일과 같게
LOCAL = ROOT / "data" / "gojaengi_common_math_2_answers.json"
BEFORE = ROOT / "reports" / "gojaengi_common_math_2_answers_r2_before_20261228.json"
AFTER = ROOT / "reports" / "gojaengi_common_math_2_answers_r2_after_20261228.json"
LAST = 724
FIXES = {
    "30": ("3", "3/4"),
    "114": ("16", "16/5"),
    "175": ("12√15", "12√15/5"),
    "177": ("√6", "√6/6"),
    "178": ("√3", "√3/3"),
    "181": ("75", "75/4"),
    "565": ("9", "9/2"),
    "595": ("11", "11/4<a<25/8"),
    "606": ("7", "7/8"),
    "696": ("121", "121/16"),
}


def fixed(raw: bytes) -> bytes:
    """10줄만 바꾼 바이트. 지금 값이 알던 값과 하나라도 다르면 멈춘다."""
    before = json.loads(raw.decode("utf-8"))
    out = raw
    for number, (old, new) in FIXES.items():
        if before.get(number) != old:
            raise SystemExit(f"[중단] {number}번의 지금 값이 {old!r} 가 아님: {before.get(number)!r}")
        find = f'"{number}": "{old}"'.encode()
        if out.count(find) != 1:
            raise SystemExit(f"[중단] {number}번 줄을 하나로 찾지 못함")
        out = out.replace(find, f'"{number}": "{new}"'.encode())
    after = json.loads(out.decode("utf-8"))
    if after != {**before, **{n: new for n, (_, new) in FIXES.items()}} or set(after) != {str(n) for n in range(1, LAST + 1)}:
        raise SystemExit("[중단] 10개 말고 달라진 것이 있음")
    return out


def changes(old: bytes, new: bytes) -> list[str]:
    a, b = json.loads(old), json.loads(new)
    return [f"  {n}: {a.get(n)} → {b.get(n)}" for n in sorted(set(a) | set(b), key=int) if a.get(n) != b.get(n)]


def fetch(client, key: str = KEY) -> bytes:
    with client.get_object(Bucket=os.environ["R2_BUCKET"], Key=key)["Body"] as body:
        return body.read()


def put(client, key: str, raw: bytes) -> None:
    if key != KEY:
        raise SystemExit(f"[중단] 허용되지 않은 키: {key}")
    client.put_object(Bucket=os.environ["R2_BUCKET"], Key=key, Body=raw, ContentType=CONTENT_TYPE)
    if fetch(client, key) != raw:
        raise SystemExit(f"[실패] {key}: 다시 받은 바이트가 다름. --rollback --go 로 되돌리세요")


def run(client, go: bool = False, rollback: bool = False) -> None:
    now = fetch(client)
    if rollback:
        target = BEFORE.read_bytes()
        if now not in (target, fixed(target)):
            raise SystemExit("[중단] 지금 R2 파일이 우리가 올린 것과 다름(그 사이 다른 사람이 바꿈)")
    elif BEFORE.is_file() and now == fixed(BEFORE.read_bytes()):
        target = now
    else:
        target = fixed(now)
        if BEFORE.is_file() and BEFORE.read_bytes() != now:
            raise SystemExit(f"[중단] R2 파일이 되돌리기 사본과 다름(미리보기 뒤에 바뀜): {BEFORE}")
        BEFORE.parent.mkdir(exist_ok=True)
        BEFORE.write_bytes(now)
        AFTER.write_bytes(target)
    if now == target:
        print(f"[그대로] {KEY}: 이미 바뀌어 있음, 쓸 것 없음")
        return
    print(f"{KEY}: {len(now):,} → {len(target):,} 바이트, 바뀔 문항 {len(changes(now, target))}개")
    print("\n".join(changes(now, target)))
    if not go:
        print("[미리보기] R2 에 아무것도 쓰지 않음. 실제로 바꾸려면 --go")
        return
    put(client, KEY, target)
    print(f"[바꿈] {KEY}: 다시 받아 바이트 일치")


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--go", action="store_true")
    parser.add_argument("--rollback", action="store_true")
    parser.add_argument("--local", action="store_true")
    args = parser.parse_args()
    if args.local:
        old = LOCAL.read_bytes()
        new = fixed(old)
        LOCAL.write_bytes(new)
        print("\n".join(changes(old, new)))
        return
    from storage_backend import r2_client

    run(r2_client(), args.go, args.rollback)


if __name__ == "__main__":
    main()
