"""고쟁이 공통수학1 → R2 textbook-problems (오답노트·테스트지만들기가 같이 읽음).

  python scripts/upload_gojaengi_common_math_1.py                  # 미리보기: 파일 검사 + R2 목록 읽기(쓰기 없음)
  python scripts/upload_gojaengi_common_math_1.py --offline        # 파일 검사만(R2 접속 없음)
  python scripts/upload_gojaengi_common_math_1.py --go             # 올리기 + 개수·크기·MD5 대조 (허락 뒤)
  python scripts/upload_gojaengi_common_math_1.py --go --resume    # 올리다 끊겼을 때: 내용이 같은 키는 건너뜀
  python scripts/upload_gojaengi_common_math_1.py --sync-answers       # 정답 원본이 바뀌었을 때: 저장소 사본(data json)만 맞춤
  python scripts/upload_gojaengi_common_math_1.py --answers-only       # 정답만 다시: 지금 R2 와 달라질 번호 미리보기
  python scripts/upload_gojaengi_common_math_1.py --answers-only --go  # 정답만 다시 올리기(옛 정답표는 reports 에 남김)
  python scripts/upload_gojaengi_common_math_1.py --rollback       # 되돌리기 미리보기
  python scripts/upload_gojaengi_common_math_1.py --rollback --go  # 되돌리기 (올린 기록에 있고 내용이 그대로인 키만 지움)

키(모두 1,791개, 이 밖의 키는 건드리지 않는다)
  gojaengi-common-math-1/0001.png ~ 0895.png            문제   <- <자료>/문제/
  solutions/gojaengi-common-math-1/0001.png ~ 0895.png  해설   <- <자료>/해설/
  gojaengi-common-math-1/answers.json                   정답   <- <자료>/answers.json (이 교재만의 파일)
- 정답 원본은 교재변형의 answers.json. 올릴 때마다 저장소 사본(data json, 비상용)과 견주어 다르면 멈춘다(--sync-answers 뒤 커밋).
- 이미 있는 키가 하나라도 있으면 아무것도 올리지 않고 멈춘다. 그림은 덮어쓰지 않는다(정답표만 --answers-only).
- 올리기 전에 기록 파일(reports/gojaengi_common_math_1_r2_upload.json: 키·크기·MD5)을 남기고 되돌리기는 이것만 본다.
- R2 설정은 이 폴더의 .env.local, 없으면 본 폴더(D:\\오답노트_온라인_테스트)의 .env.local 에서 읽는다. 값은 출력하지 않는다.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import re
import sys

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

BOOK = "gojaengi-common-math-1"
TOTAL = 895
WIDTHS = (1264, 1265)
SOURCE = Path(r"D:\교재변형\작업\고쟁이공통수학1")
ANSWERS = ROOT / "data" / "gojaengi_common_math_1_answers.json"
LOG = ROOT / "reports" / "gojaengi_common_math_1_r2_upload.json"
MAIN_ENV = Path(r"D:\오답노트_온라인_테스트\.env.local")
PREFIXES = (f"{BOOK}/", f"solutions/{BOOK}/")
ANSWER_KEY = f"{BOOK}/answers.json"
ALLOWED = {f"{prefix}{n:04d}.png" for prefix in PREFIXES for n in range(1, TOTAL + 1)} | {ANSWER_KEY}


def md5(data: bytes) -> str:
    return hashlib.md5(data).hexdigest()


def dump(table: dict) -> bytes:
    return (json.dumps(table, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def read_answers(source: Path) -> dict[str, str]:
    """정답 원본 answers.json 을 검사해 읽는다."""
    table = json.loads((source / "answers.json").read_text(encoding="utf-8-sig"))
    if list(table) != [str(n) for n in range(1, TOTAL + 1)]:
        raise SystemExit(f"[중단] 정답 원본: 1~{TOTAL} 이 차례대로 다 있지 않음")
    # 빈 답, 줄바꿈, PDF 글꼴 기호(';2#;' = 3/2 처럼 깨진 글자)가 있으면 멈춤
    bad = {n: v for n, v in table.items() if not isinstance(v, str) or not v.strip() or re.search(r"[\n;`'ÉÛÁ¾£¦¥»¼]", v)}
    if bad:
        raise SystemExit(f"[중단] 정답 원본: 비었거나 깨진 답 {bad}")
    print(f"정답 원본: {len(table)}문항, 그중 '풀이 참조' {sum(v == '풀이 참조' for v in table.values())}개")
    return table


def differences(before: dict, after: dict) -> list[str]:
    return [f"{n}번 {before.get(n)!r} -> {after.get(n)!r}" for n in after if before.get(n) != after.get(n)]


def check_copy(table: dict, copy: Path) -> dict:
    """정답 원본과 저장소 사본이 같은지 보고 정답표 올릴 항목을 만든다."""
    changed = differences(json.loads(copy.read_text(encoding="utf-8")), table)
    if changed:
        raise SystemExit(f"[중단] 정답 원본과 저장소 사본이 {len(changed)}개 다름 → --sync-answers 뒤 커밋\n  " + "\n  ".join(changed[:40]))
    raw = dump(table)
    return {"key": ANSWER_KEY, "data": raw, "bytes": len(raw), "md5": md5(raw), "type": "application/json; charset=utf-8"}


def plan_files(source: Path, answers: Path) -> list[dict]:
    """올릴 파일을 모두 검사해 [{key, path, bytes, md5, type}] (정답표가 맨 끝)."""
    problems: list[str] = []
    items: list[dict] = []
    names = {f"{n:04d}.png" for n in range(1, TOTAL + 1)}
    for folder, prefix in (("문제", PREFIXES[0]), ("해설", PREFIXES[1])):
        found = {p.name: p for p in (source / folder).glob("*.png") if not p.name.startswith("_")}
        missing, extra = sorted(names - set(found)), sorted(set(found) - names)
        if missing or extra:
            problems.append(f"{folder}: 있음 {len(found)}, 빠짐 {len(missing)}개 {missing[:8]}, 남음 {extra[:8]}")
        widths = []
        for name in sorted(names & set(found)):
            data = found[name].read_bytes()
            try:
                Image.open(BytesIO(data)).verify()
                with Image.open(BytesIO(data)) as image:
                    kind, mode, (width, height) = image.format, image.mode, image.size
            except Exception as error:
                problems.append(f"{folder}/{name}: 그림으로 읽히지 않음({type(error).__name__})")
                continue
            if kind != "PNG" or mode != "RGB" or width not in WIDTHS or height < 80:
                problems.append(f"{folder}/{name}: {kind} {mode} {width}x{height} (기대 PNG RGB 폭 {WIDTHS})")
            widths.append(height)
            items.append({"key": prefix + name, "path": str(found[name]), "bytes": len(data), "md5": md5(data), "type": "image/png"})
        if widths:
            print(f"{folder}: {len(widths)}개, 높이 {min(widths)}~{max(widths)}px")
    items.append(check_copy(read_answers(source), answers))
    print(f"모두 {len(items)}개 {sum(i['bytes'] for i in items):,} 바이트")
    if problems:
        raise SystemExit("[중단] 자료가 아직 맞지 않음\n  " + "\n  ".join(problems[:40]))
    assert {i["key"] for i in items} == ALLOWED
    return items


def connect():
    """(client, bucket). .env.local 이 없는 worktree 에서는 본 폴더의 R2 설정만 읽는다."""
    if not (ROOT / ".env.local").is_file() and MAIN_ENV.is_file():
        for line in MAIN_ENV.read_text(encoding="utf-8-sig").splitlines():
            key, separator, value = line.partition("=")
            if separator and key.strip().startswith("R2_"):
                os.environ.setdefault(key.strip(), value.strip().strip("\"'"))
    from storage_backend import r2_client

    return r2_client(), os.environ["R2_BUCKET"]


def remote_objects(client, bucket: str) -> dict[str, dict]:
    found: dict[str, dict] = {}
    for prefix in PREFIXES:
        token = None
        while True:
            page = client.list_objects_v2(Bucket=bucket, Prefix=prefix, **({"ContinuationToken": token} if token else {}))
            for item in page.get("Contents", []):
                found[item["Key"]] = {"bytes": item["Size"], "md5": item["ETag"].strip('"')}
            if not page.get("IsTruncated"):
                break
            token = page["NextContinuationToken"]
    return found


def same(remote: dict | None, item: dict) -> bool:
    return bool(remote) and remote["bytes"] == item["bytes"] and remote["md5"] == item["md5"]


def upload(client, bucket: str, items: list[dict], go: bool, resume: bool) -> None:
    remote = remote_objects(client, bucket)
    done = {i["key"] for i in items if same(remote.get(i["key"]), i)}
    clash = sorted(set(remote) - done)
    print(f"R2 에 지금 있는 이 교재 키 {len(remote)}개 (올릴 것과 같은 내용 {len(done)}, 다른 것 {len(clash)})")
    if remote and not go:
        print("  ※ 이미 있는 키가 있어 --go 는 멈춥니다. 올리다 끊긴 것이면 --go --resume")
    if not go:
        print("[미리보기] 아무것도 올리지 않았습니다.")
        return
    if clash or (remote and not resume):
        raise SystemExit(f"[중단] 이미 있는 키 {len(remote)}개 예 {(clash or sorted(remote))[:3]}. 아무것도 올리지 않음")
    todo = [i for i in items if i["key"] not in done]
    LOG.parent.mkdir(exist_ok=True)
    LOG.write_text(json.dumps({"textbook": BOOK, "started_at": datetime.now().isoformat(timespec="seconds"),
                               "objects": {i["key"]: {"bytes": i["bytes"], "md5": i["md5"]} for i in items}},
                              ensure_ascii=False, indent=1), encoding="utf-8")

    def put(item: dict) -> None:
        data = item["data"] if "data" in item else Path(item["path"]).read_bytes()
        if item["key"] not in ALLOWED or md5(data) != item["md5"]:
            raise RuntimeError(f"그새 파일이 바뀜: {item['key']}")
        client.put_object(Bucket=bucket, Key=item["key"], Body=data, ContentType=item["type"])

    # 정답표는 그림이 다 올라간 뒤 마지막에
    with ThreadPoolExecutor(max_workers=8) as pool:
        for count, _ in enumerate(pool.map(put, [i for i in todo if i["type"] == "image/png"]), start=1):
            if count % 200 == 0:
                print(f"  올림 {count}")
    for item in todo:
        if item["type"] != "image/png":
            put(item)
    after = remote_objects(client, bucket)
    wrong = [i["key"] for i in items if not same(after.get(i["key"]), i)]
    extra = sorted(set(after) - ALLOWED)
    if wrong or extra or len(after) != len(items):
        raise SystemExit(f"[실패] 대조가 맞지 않음: 다름·빠짐 {len(wrong)}개 {wrong[:5]}, 남음 {extra[:5]}")
    print(f"[끝] 새로 올림 {len(todo)}개. R2 {len(after)}개 = 자료 {len(items)}개, 크기·MD5 모두 같음. 기록 {LOG}")


def replace_answers(client, bucket: str, item: dict, go: bool) -> None:
    """그림은 두고 정답표만 바꾼다."""
    if ANSWER_KEY not in remote_objects(client, bucket) or not LOG.is_file():
        raise SystemExit("[중단] R2 에 이 교재 정답표나 올린 기록이 없음. 처음에는 전체 올리기(--go)로")
    old = client.get_object(Bucket=bucket, Key=ANSWER_KEY)["Body"].read()
    changed = differences(json.loads(old.decode("utf-8-sig")), json.loads(item["data"]))
    print(f"R2 정답표와 다른 번호 {len(changed)}개" + "".join(f"\n  {line}" for line in changed))
    if not go or md5(old) == item["md5"]:
        print("[미리보기] 아무것도 올리지 않았습니다." if not go else "[끝] 이미 같은 정답표라 올리지 않음")
        return
    backup = LOG.with_name(f"gojaengi_common_math_1_answers_before_{datetime.now():%Y%m%d_%H%M%S}.json")
    backup.write_bytes(old)
    client.put_object(Bucket=bucket, Key=ANSWER_KEY, Body=item["data"], ContentType=item["type"])
    if client.get_object(Bucket=bucket, Key=ANSWER_KEY)["Body"].read() != item["data"]:
        raise SystemExit("[실패] 다시 받은 정답표가 다름")
    log = json.loads(LOG.read_text(encoding="utf-8"))
    log["objects"][ANSWER_KEY] = {"bytes": item["bytes"], "md5": item["md5"]}
    LOG.write_text(json.dumps(log, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"[끝] 정답표 {len(changed)}개 바꿈, 다시 받아 같음. 옛 정답표 {backup}")


def rollback(client, bucket: str, go: bool) -> None:
    if not LOG.is_file():
        raise SystemExit(f"[중단] 올린 기록이 없음: {LOG}")
    logged = json.loads(LOG.read_text(encoding="utf-8"))["objects"]
    remote = remote_objects(client, bucket)
    targets = [key for key, item in logged.items() if key in ALLOWED and same(remote.get(key), item)]
    left = sorted(set(remote) - set(targets))
    print(f"되돌리기: 지울 키 {len(targets)}개, 남길 키 {len(left)}개(기록에 없거나 그 뒤 바뀜) {left[:5]}")
    if not go:
        print("[미리보기] 아무것도 지우지 않았습니다.")
        return
    # 정답표를 먼저 지워 사이트가 반쪽 교재를 읽지 않게 한다
    for key in sorted(targets, key=lambda k: not k.endswith("answers.json")):
        client.delete_object(Bucket=bucket, Key=key)
    rest = set(remote_objects(client, bucket)) & set(targets)
    if rest:
        raise SystemExit(f"[실패] 아직 남은 키 {len(rest)}개 {sorted(rest)[:5]}")
    print(f"[끝] {len(targets)}개 지움, 이 교재 키 {len(left)}개 남음")


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", type=Path, default=SOURCE)
    parser.add_argument("--go", action="store_true", help="실제로 올린다(--rollback 과 함께면 지운다)")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--rollback", action="store_true")
    parser.add_argument("--answers-only", action="store_true")
    parser.add_argument("--sync-answers", action="store_true")
    args = parser.parse_args()
    if args.offline and (args.go or args.rollback):
        parser.error("--offline 은 파일 검사에만 쓴다")
    if args.rollback:
        rollback(*connect(), args.go)
        return
    if args.sync_answers:
        table = read_answers(args.source)
        changed = differences(json.loads(ANSWERS.read_text(encoding="utf-8")) if ANSWERS.is_file() else {}, table)
        ANSWERS.write_bytes(dump(table))
        print(f"저장소 사본을 원본에 맞춤: {len(changed)}개 바뀜" + "".join(f"\n  {line}" for line in changed[:40]))
        return
    if args.answers_only:
        replace_answers(*connect(), check_copy(read_answers(args.source), ANSWERS), args.go)
        return
    items = plan_files(args.source, ANSWERS)
    if args.offline:
        print("[검사만] R2 에 접속하지 않았습니다.")
        return
    upload(*connect(), items, args.go, args.resume)


if __name__ == "__main__":
    main()
