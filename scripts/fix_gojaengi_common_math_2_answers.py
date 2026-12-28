"""고쟁이 공통수학2 정답표(R2 answers.json 과 저장소 사본)에서 정해진 문항만 고친다. 다른 줄은 바이트까지 그대로.

--step reference(기본): '풀이 참조' 24개를 실제 답으로. 값은 D:\\교재변형\\작업\\고쟁이공통수학2\\answers.json 과 같다.
--step denominator: 분수의 분모가 빠졌던 10개(2026-12-28 R2 에 올림).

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
LAST = 724
STEPS = {
    "denominator": {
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
    },
    "reference": {
        "24": ("풀이 참조", "a=21, b=120√2"),
        "27": ("풀이 참조", "5"),
        "34": ("풀이 참조", "(1, 5), (-11, -7)"),
        "102": ("풀이 참조", "45"),
        "103": ("풀이 참조", "(가) -a/b (나) √(a²+b²) (다) -(ax₁+by₁+c)/(a²+b²) (라) |ax₁+by₁+c|/√(a²+b²)"),
        "145": ("풀이 참조", "y=8x-11"),
        "197": ("풀이 참조", "(1, 1), (-3/2, -3/2), (-3, 3), (-1/2, 1/2)"),
        "229": ("풀이 참조", "-6≤k≤4"),
        "241": ("풀이 참조", "-21/2"),
        "305": ("풀이 참조", "3"),
        "311": ("풀이 참조", "a≤-1 또는 a=3"),
        "322": ("풀이 참조", "⑴ 25 ⑵ 8 ⑶ 5"),
        "358": ("풀이 참조", "⑴ 10 ⑵ 18"),
        "435": ("풀이 참조", "x=4일 때 최솟값 20"),
        "439": ("풀이 참조", "⑴ ④ ⑵ 9"),
        "443": ("풀이 참조", "x=-1 또는 x=1일 때 최솟값 7/3"),
        "445": ("풀이 참조", "a=3/2, b=9/2일 때 최댓값 2√6"),
        "532": ("풀이 참조", "b=2a+1 (0<a≤2)"),
        "548": ("풀이 참조", "⑴ 6 ⑵ (1, 4), (2, 2), (5, 1)"),
        "557": ("풀이 참조", "18"),
        "559": ("풀이 참조", "1/2 g(x)+5/2"),
        "656": ("풀이 참조", "0≤k<6 또는 k>6"),
        "659": ("풀이 참조", "8"),
        "698": ("풀이 참조", "⑴ 5 ⑵ (3, 1)"),
    },
}


def backup(step: str, when: str) -> Path:
    name = "" if step == "denominator" else f"_{step}"
    return ROOT / "reports" / f"gojaengi_common_math_2_answers_r2_{when}{name}_20261228.json"


def fixed(raw: bytes, fixes: dict[str, tuple[str, str]]) -> bytes:
    """fixes 의 줄만 바꾼 바이트. 지금 값이 알던 값과 하나라도 다르면 멈춘다."""
    before = json.loads(raw.decode("utf-8"))
    out = raw
    for number, (old, new) in fixes.items():
        if before.get(number) != old:
            raise SystemExit(f"[중단] {number}번의 지금 값이 {old!r} 가 아님: {before.get(number)!r}")
        find = f'"{number}": "{old}"'.encode()
        if out.count(find) != 1:
            raise SystemExit(f"[중단] {number}번 줄을 하나로 찾지 못함")
        out = out.replace(find, f'"{number}": "{new}"'.encode())
    after = json.loads(out.decode("utf-8"))
    if after != {**before, **{n: new for n, (_, new) in fixes.items()}} or set(after) != {str(n) for n in range(1, LAST + 1)}:
        raise SystemExit("[중단] 정한 문항 말고 달라진 것이 있음")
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


def run(client, step: str, go: bool = False, rollback: bool = False) -> None:
    fixes, before, after = STEPS[step], backup(step, "before"), backup(step, "after")
    now = fetch(client)
    if rollback:
        target = before.read_bytes()
        if now not in (target, fixed(target, fixes)):
            raise SystemExit("[중단] 지금 R2 파일이 우리가 올린 것과 다름(그 사이 다른 사람이 바꿈)")
    elif before.is_file() and now == fixed(before.read_bytes(), fixes):
        target = now
    else:
        target = fixed(now, fixes)
        if before.is_file() and before.read_bytes() != now:
            raise SystemExit(f"[중단] R2 파일이 되돌리기 사본과 다름(미리보기 뒤에 바뀜): {before}")
        before.parent.mkdir(exist_ok=True)
        before.write_bytes(now)
        after.write_bytes(target)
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
    parser.add_argument("--step", choices=STEPS, default="reference")
    parser.add_argument("--go", action="store_true")
    parser.add_argument("--rollback", action="store_true")
    parser.add_argument("--local", action="store_true")
    args = parser.parse_args()
    if args.local:
        old = LOCAL.read_bytes()
        new = fixed(old, STEPS[args.step])
        LOCAL.write_bytes(new)
        print("\n".join(changes(old, new)))
        return
    from storage_backend import r2_client

    run(r2_client(), args.step, args.go, args.rollback)


if __name__ == "__main__":
    main()
