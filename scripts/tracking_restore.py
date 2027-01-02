"""사본에서 오답추적 기록 되살리기. 적지 않으면 미리보기만 하고 아무것도 쓰지 않는다.

  python -X utf8 scripts/tracking_restore.py --사본 2027-01-02 --학생 홍길동          # 학생 한 명(학년·기록·문제지까지). 같은 이름이면 홍길동(도농)
  python -X utf8 scripts/tracking_restore.py --사본 2027-01-02 --표 tracking_records  # 표 전체(여럿 가능)
  python -X utf8 scripts/tracking_restore.py --사본 2027-01-02 --모두                 # 다섯 표 모두
  더하기: --덮어쓰기   사본 뒤에 바뀐 줄도 사본 값으로 되돌린다(적지 않으면 없어진 줄만 다시 넣는다)
          --실행       진짜로 쓴다. 운영 Supabase 면 --운영에쓰기 까지 적어야 한다(선생님 허락 뒤)
          --자리 <폴더>  --설정 <env 파일>
  (영어로도 됨: --copy --student --table --all --overwrite --go --production --to --env)

- 지우지 않는다: 사본 뒤에 새로 생긴 줄은 그대로 두고 몇 줄인지만 알린다.
- 화면에서 지운 오답노트 기록·뺀 학생은 줄이 남아 있고 값만 바뀐 것이라 --덮어쓰기 가 있어야 돌아온다.
- 쓰기 바로 앞에 지금 상태의 사본을 하나 더 만들고, 쓴 뒤에 다시 읽어 맞는지 본다.
- 같은 내용이나 같은 이름이 이미 다른 줄로 들어 있으면 그 줄은 넣지 않고 몇 줄인지 알린다.
- 오답노트 사이트의 기록(wrong_answer_records)은 --학생 에는 들지 않는다. 필요하면 --표 로.
"""
from __future__ import annotations

import argparse
from pathlib import Path
import sys
import urllib.parse

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tracking_backup import PLACE, TABLES, Server, Stop, backup, copies, load  # noqa: E402

ORDER = ("tracking_students", "tracking_grades", "tracking_sheets", "tracking_records", "wrong_answer_records")  # 학생이 먼저 있어야 나머지가 들어간다
#: id 말고도 겹치면 안 되는 칸(표의 고유 색인)
UNIQUE = {
    "tracking_students": ("name_key", "tag_key"),
    "tracking_records": ("student_id", "content_hash"),
    "wrong_answer_records": ("source", "student_key", "textbook", "problem_key", "recorded_on"),
}
NO_EDIT = ("tracking_sheets",)  # 문제지는 만들고 지울 뿐 고치지 않는 표
CHUNK = 200


def key_of(row: dict, columns: tuple[str, ...]) -> tuple:
    return tuple(row[c] for c in columns)


def owner(row: dict) -> str:
    """그 줄이 누구 것인가. 학생 표는 자기 자신"""
    return row["student_id"] if "student_id" in row else row["id"]


def same(a: dict, b: dict) -> bool:
    """rev(고친 횟수)는 되돌리지 않으므로 견주지 않는다. 사본 뒤에 표에 칸이 늘었으면 그 칸도 보지 않는다"""
    return all(k == "rev" or b.get(k) == v for k, v in a.items())


def plan(copy: dict[str, list[dict]], now: dict[str, list[dict]], overwrite: bool, student: str | None) -> dict[str, dict]:
    out: dict[str, dict] = {}
    gone: set[str] = set()  # 넣을 수 없는 학생
    for table in (t for t in ORDER if t in copy):
        pk, unique = TABLES[table], UNIQUE.get(table)
        live = {key_of(r, pk): r for r in now[table]}
        taken = {key_of(r, unique): key_of(r, pk) for r in now[table]} if unique else {}
        add, change, clash, changed = [], [], 0, 0
        for row in copy[table]:
            at = key_of(row, pk)
            there = live.get(at)
            if there and same(row, there):
                continue
            if there:
                changed += 1
                if not overwrite or table in NO_EDIT:
                    continue
            if row.get("student_id") in gone or (unique and taken.get(key_of(row, unique), at) != at):
                clash += 1
                if table == "tracking_students" and not there:
                    gone.add(row["id"])
                continue
            (change if there else add).append((row, there))
        known = {key_of(r, pk) for r in copy[table]}
        mine = [r for r in now[table] if not student or owner(r) == student]
        out[table] = {"넣기": [r for r, _ in add], "되돌리기": change, "바뀐줄": changed, "겹침": clash, "새로생긴줄": sum(key_of(r, pk) not in known for r in mine)}
    return out


def write(server: Server, plans: dict[str, dict]) -> None:
    for table, p in plans.items():
        pk = TABLES[table]
        for i in range(0, len(p["넣기"]), CHUNK):
            server.ask(f"{table}?on_conflict={','.join(pk)}", method="POST", body=p["넣기"][i:i + CHUNK], prefer="resolution=ignore-duplicates,return=minimal")
        for row, there in p["되돌리기"]:
            at = {**{c: f"eq.{there[c]}" for c in pk}, **({"rev": f"eq.{there['rev']}"} if "rev" in there else {})}
            body = {k: v for k, v in row.items() if k not in pk and k != "rev"}
            if "rev" in there:
                body["rev"] = there["rev"] + 1  # 열어 둔 화면이 옛 값으로 덮어쓰지 못하게
            done, _ = server.ask(f"{table}?{urllib.parse.urlencode({**at, 'select': ','.join(pk)})}", method="PATCH", body=body, prefer="return=representation")
            if len(done or []) != 1:
                raise Stop(f"{table}: 되돌리는 사이에 다른 창이 바꾼 줄이 있어 멈췄습니다. 미리보기부터 다시 해 주세요.")


def find_student(rows: list[dict], name: str) -> str:
    squeeze = lambda s: "".join(s.split())  # noqa: E731
    hit = [r["id"] for r in rows if squeeze(name) in (squeeze(r["name"] + (f"({r['tag']})" if r["tag"] else "")), r["id"])]
    hit = hit or [r["id"] for r in rows if squeeze(name) == squeeze(r["name"])]  # 구분할 말을 빼고 적은 것
    if len(hit) != 1:
        raise Stop("그 이름의 학생이 이 사본에 없습니다." if not hit else "같은 이름이 둘 이상입니다. 이름(구분할 말) 로 적어 주세요.")
    return hit[0]


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if stream:
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="사본에서 되살리기(적지 않으면 미리보기)")
    parser.add_argument("--사본", "--copy", dest="copy", required=True, help="사본 폴더 이름. 예) 2027-01-02")
    what = parser.add_mutually_exclusive_group(required=True)
    what.add_argument("--학생", "--student", dest="student")
    what.add_argument("--표", "--table", dest="tables", nargs="+", choices=ORDER)
    what.add_argument("--모두", "--all", dest="all", action="store_true")
    parser.add_argument("--덮어쓰기", "--overwrite", dest="overwrite", action="store_true")
    parser.add_argument("--실행", "--go", dest="go", action="store_true")
    parser.add_argument("--운영에쓰기", "--production", dest="production", action="store_true")
    parser.add_argument("--자리", "--to", dest="place", type=Path, default=PLACE)
    parser.add_argument("--설정", "--env", dest="env", type=Path)
    args = parser.parse_args()
    try:
        found = next(((f, a) for f, a in copies(args.place) if f.name == args.copy), None)
        if not found:
            raise Stop("그 이름의 사본이 없습니다.")
        folder, about = found
        server = Server(args.env)
        if args.go and not server.local and not args.production:
            raise Stop("운영 Supabase 에 쓰려면 --운영에쓰기 까지 적어야 합니다(선생님 허락 뒤).")
        tables = tuple(t for t in ORDER if args.all or (args.tables and t in args.tables) or (args.student and t.startswith("tracking_")))
        copy = {t: load(folder, t, about["표"][t]) for t in tables}
        student = None
        if args.student:
            student = find_student(copy["tracking_students"], args.student)
            copy = {t: [r for r in rows if owner(r) == student] for t, rows in copy.items()}
        look = lambda: plan(copy, {t: server.read(t, TABLES[t]) for t in tables}, args.overwrite, student)  # noqa: E731
        plans = look()
        print(f"사본 {folder.name} ({about['만든때']}) · {'학생 한 명' if student else '표 전체'} · {'진짜로 씀' if args.go else '미리보기(쓰지 않음)'}")
        for table, p in plans.items():
            notes = [f"다시 넣을 줄 {len(p['넣기'])}", f"사본 값으로 되돌릴 줄 {len(p['되돌리기'])}"]
            left = p["바뀐줄"] - len(p["되돌리기"])
            if left and not args.overwrite:
                notes.append(f"사본 뒤에 바뀌어 그대로 둘 줄 {left}(--덮어쓰기 로 되돌림)")
            if p["겹침"]:
                notes.append(f"같은 이름·내용이 이미 있어 못 넣는 줄 {p['겹침']}")
            if p["새로생긴줄"]:
                notes.append(f"사본 뒤에 생겨 그대로 둘 줄 {p['새로생긴줄']}")
            print(f"  {table}: {', '.join(notes)}")
        if not args.go:
            return 0
        if not any(p["넣기"] or p["되돌리기"] for p in plans.values()):
            print("되살릴 것이 없습니다.")
            return 0
        safe, _ = backup(server, args.place)
        print(f"쓰기 전 사본: {safe.name}")
        write(server, plans)
        again = look()
        if any(p["넣기"] or p["되돌리기"] for p in again.values()):
            raise Stop("쓴 뒤에 다시 읽어 보니 아직 다른 줄이 있습니다.")
        print("되살렸습니다. 다시 읽어 확인했습니다.")
        return 0
    except Stop as error:
        print(f"멈춤: {error}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
