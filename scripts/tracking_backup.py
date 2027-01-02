"""오답추적 기록을 이 컴퓨터에 사본으로 남긴다. Supabase 는 읽기만 한다(쓰는 코드가 이 파일에는 없다). AI 를 부르지 않는다.

  python -X utf8 scripts/tracking_backup.py            # 사본 하나 만들기(하루 한 번 저절로 돌리는 것도 이것)
  python -X utf8 scripts/tracking_backup.py --정리     # 만든 뒤 오래된 사본 지우기까지(60일이 지난 것은 달마다 첫 사본 하나만 남김). 적지 않으면 아무것도 지우지 않는다
  더 적을 수 있는 것: --자리 <폴더>  --설정 <env 파일>      (영어로도 됨: --prune --to --env)

- 사본 자리: D:\\비서\\백업\\오답추적\\<날짜>\\<표>.json.gz + 목록.json(줄 수·지문). 같은 날 또 돌리면 <날짜>_<시각> 으로 따로 만든다. 있던 사본은 고치지 않는다.
- 학생 이름이 들어 있다. 저장소(git)나 구글 드라이브 안에는 만들지 않는다(그런 자리를 적으면 멈춘다).
- 표: tracking_ 로 시작하는 표 모두(새로 생겨도 저절로 들어감)와 wrong_answer_records.
- 모든 쪽을 끝까지 읽고 서버가 말한 줄 수와 맞춰 본 뒤, 파일로 쓰고 다시 열어 줄 수와 내용을 견준다. 하나라도 어긋나면 그 사본은 남기지 않는다.
- 결과는 늘 상태.md 에 적는다: 정상 / 확인 필요(지난 사본보다 20% 넘게 줄어듦) / 실패(까닭). 학생 이름과 접속 값은 적지 않는다.
- 끝 코드: 0 정상, 2 확인 필요(사본은 만듦), 1 실패.
되살리기는 scripts/tracking_restore.py.
"""
from __future__ import annotations

import argparse
from datetime import date, datetime, timedelta
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
PLACE = Path("D:/비서/백업/오답추적")
ENV_FILES = (ROOT / ".env.local", Path("D:/오답노트_온라인_테스트/.env.local"))
#: 표 → 한 줄을 가리키는 칸. 학생에 매달린 표를 먼저 읽고 학생을 맨 나중에 읽는다(그 사이 새 학생이 생겨도 주인 없는 줄이 없게)
TABLES = {
    "wrong_answer_records": ("id",),
    "tracking_records": ("id",),
    "tracking_sheets": ("id",),
    "tracking_grades": ("student_id", "school_year"),
    "tracking_students": ("id",),
}
PAGE = 1000  # Supabase 가 한 번에 주는 가장 많은 줄 수
DROP, DROP_LEAST = 0.2, 5  # 이 비율을 넘게, 적어도 이만큼 줄면 '확인 필요'
DAILY = 60  # 이만큼의 날은 날마다 남긴다(--정리 때만)
SHOW_DAYS = 14  # 확인 필요를 상태.md 에 이만큼 계속 보인다
LIST = "목록.json"


class Stop(Exception):
    """사람이 읽을 까닭. 접속 값과 학생 이름을 넣지 않는다"""


class Server:
    def __init__(self, env_file: Path | None = None):
        files = [env_file] if env_file else list(ENV_FILES)
        found = next((f for f in files if f and f.exists()), None)
        if not found:
            raise Stop("접속 설정 파일(.env.local)을 찾지 못했습니다.")
        env = {}
        for line in found.read_text(encoding="utf-8-sig").splitlines():
            m = re.match(r"\s*([A-Z0-9_]+)\s*=\s*(.*)$", line)
            if m:
                env[m[1]] = m[2].strip().strip("\"'")
        url, key = env.get("NEXT_PUBLIC_SUPABASE_URL"), env.get("SUPABASE_SECRET_KEY")
        if not url or not key:
            raise Stop("접속 설정 파일에 Supabase 주소나 서버 키가 없습니다.")
        self.base = url.rstrip("/") + "/rest/v1/"
        self.local = urllib.parse.urlparse(url).hostname in ("127.0.0.1", "localhost")
        self._headers = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}

    def ask(self, path: str, *, method: str = "GET", body=None, prefer: str = "", tries: int = 3):
        """(내용, 응답 머리). 읽기는 잠깐 안 되면 다시 해 본다"""
        what = path.split("?")[0] or "표 목록"
        for left in range(tries if method == "GET" else 1, 0, -1):
            request = urllib.request.Request(self.base + path, method=method, headers={**self._headers, **({"Prefer": prefer} if prefer else {})},
                                             data=None if body is None else json.dumps(body, ensure_ascii=False).encode())
            try:
                with urllib.request.urlopen(request, timeout=30) as response:
                    raw = response.read()
                    return (json.loads(raw) if raw else None), response.headers
            except urllib.error.HTTPError as error:
                code = ""
                try:
                    code = str(json.loads(error.read()).get("code", ""))
                except (ValueError, AttributeError):
                    pass
                why = f"{what}: 서버가 {error.code} {code}".rstrip() + " 로 답했습니다."
                if error.code < 500 or left == 1:
                    raise Stop(why) from None
            except (OSError, ValueError) as error:
                if left == 1:
                    raise Stop(f"{what}: 서버에 닿지 않았습니다({type(error).__name__}).") from None
            time.sleep(2)

    def tables(self) -> dict[str, tuple[str, ...]]:
        """아는 표 + 그 뒤에 새로 생긴 tracking_ 표. 표 목록을 못 읽으면 아는 표만"""
        try:
            listed, _ = self.ask("", tries=1)
            listed = listed["definitions"]
        except (Stop, TypeError, KeyError):
            return dict(TABLES)
        more = {name: tuple(c for c, p in about["properties"].items() if "<pk/>" in p.get("description", ""))
                for name, about in sorted(listed.items()) if name.startswith("tracking_") and name not in TABLES}
        return {**{n: k for n, k in more.items() if k}, **TABLES}

    def read(self, table: str, key: tuple[str, ...]) -> list[dict]:
        """표 전체. 읽는 동안 줄이 늘거나 줄어 어긋나면 처음부터 다시 읽는다"""
        for _ in range(3):
            rows: list[dict] = []
            total = None
            while True:
                query = urllib.parse.urlencode({"select": "*", "order": ",".join(key), "limit": PAGE, "offset": len(rows)})
                page, headers = self.ask(f"{table}?{query}", prefer="count=exact")
                said = (headers.get("Content-Range") or "").rpartition("/")[2]
                if not said.isdigit():
                    raise Stop(f"{table}: 서버가 전체 줄 수를 알려 주지 않았습니다.")
                total = int(said)
                rows += page
                if len(page) < PAGE:
                    break
            if len(rows) == total == len({tuple(r[c] for c in key) for r in rows}):
                return rows
        raise Stop(f"{table}: 읽은 줄({len(rows)})과 서버가 말한 줄({total})이 다릅니다.")


def read_all(server: Server) -> dict[str, tuple[tuple[str, ...], list[dict]]]:
    for _ in range(3):
        out = {table: (key, server.read(table, key)) for table, key in server.tables().items()}
        people = {r["id"] for r in out["tracking_students"][1]}
        if all(r["student_id"] in people for table in ("tracking_records", "tracking_sheets", "tracking_grades") for r in out[table][1]):
            return out
    raise Stop("학생 표에 없는 학생의 기록이 있습니다.")


def copies(place: Path) -> list[tuple[Path, dict]]:
    """끝까지 만들어진 사본, 옛것부터"""
    out = []
    for folder in place.iterdir() if place.exists() else ():
        if folder.is_dir() and re.fullmatch(r"\d{4}-\d{2}-\d{2}(_\d{6}(-\d+)?)?", folder.name):
            try:
                out.append((folder, json.loads((folder / LIST).read_text(encoding="utf-8"))))
            except (OSError, ValueError):
                continue
    return sorted(out, key=lambda x: x[1]["만든때"])


def load(folder: Path, table: str, about: dict) -> list[dict]:
    """사본의 표 하나를 열어 지문과 줄 수를 확인한다"""
    try:
        raw = gzip.decompress((folder / f"{table}.json.gz").read_bytes())
        rows = json.loads(raw)
    except (OSError, EOFError, ValueError):
        raise Stop(f"사본 {folder.name} 의 {table} 을 열지 못했습니다.") from None
    if hashlib.sha256(raw).hexdigest() != about["지문"] or len(rows) != about["줄"]:
        raise Stop(f"사본 {folder.name} 의 {table} 이 만들 때와 다릅니다.")
    return rows


def check_place(place: Path) -> None:
    """이름이 든 파일이 저장소나 드라이브로 새지 않게"""
    place = place.resolve()
    if any((p / ".git").exists() for p in (place, *place.parents)) or place.drive.upper() == "G:" or re.search(r"내 드라이브|Google Drive|OneDrive|Dropbox", str(place), re.I):
        raise Stop("학생 이름이 들어 있어 저장소나 클라우드 드라이브 안에는 사본을 두지 않습니다.")


def backup(server: Server, place: Path, now: datetime | None = None) -> tuple[Path, dict]:
    now = now or datetime.now()
    check_place(place)
    place.mkdir(parents=True, exist_ok=True)
    started, before = time.monotonic(), copies(place)
    got = read_all(server)
    name = f"{now:%Y-%m-%d}"
    if (place / name).exists():
        name += f"_{now:%H%M%S}"
        name += next(s for s in ("", *(f"-{i}" for i in range(2, 100))) if not (place / (name + s)).exists())
    making = place / f"만드는중_{now:%Y%m%d%H%M%S}_{os.getpid()}"
    making.mkdir()
    try:
        about: dict = {"만든때": now.isoformat(timespec="microseconds"), "표": {}}
        for table, (key, rows) in got.items():
            raw = json.dumps(rows, ensure_ascii=False, separators=(",", ":")).encode()
            (making / f"{table}.json.gz").write_bytes(gzip.compress(raw, 9, mtime=0))
            about["표"][table] = {"줄": len(rows), "지문": hashlib.sha256(raw).hexdigest(), "칸": list(key)}
            if load(making, table, about["표"][table]) != rows:
                raise Stop(f"{table}: 쓴 것을 다시 열어 보니 다릅니다.")
        was = before[-1][1]["표"] if before else {}
        about["알림"] = [f"{t}: {old['줄']} → {new}" for t, old in was.items()
                        if old["줄"] - (new := about["표"].get(t, {"줄": 0})["줄"]) >= DROP_LEAST and old["줄"] - new > old["줄"] * DROP]
        about["지난줄"] = {t: x["줄"] for t, x in was.items()}
        about["크기"] = sum(f.stat().st_size for f in making.iterdir())
        about["걸린초"] = round(time.monotonic() - started, 1)
        (making / LIST).write_text(json.dumps(about, ensure_ascii=False, indent=1), encoding="utf-8")
        making.rename(place / name)
    except BaseException:
        shutil.rmtree(making, ignore_errors=True)  # 이번에 만들던 것만. 옛 사본은 건드리지 않는다
        raise
    return place / name, about


def old_copies(made: list[tuple[Path, dict]], today: date) -> list[Path]:
    """지워도 되는 사본: 60일이 지난 것 가운데 그 달의 첫 사본이 아닌 것. '확인 필요'였던 사본과 그 바로 앞 사본은 남긴다"""
    months: set[str] = set()
    out = []
    for i, (folder, about) in enumerate(made):
        first = folder.name[:7] not in months
        months.add(folder.name[:7])
        kept = first or about.get("알림") or (i + 1 < len(made) and made[i + 1][1].get("알림"))
        if not kept and (today - date.fromisoformat(folder.name[:10])).days > DAILY:
            out.append(folder)
    return out


def write_status(place: Path, now: datetime, problem: str = "") -> None:
    made = copies(place)
    lines = ["# 오답추적 백업 상태", ""]
    recent = [(f.name, a) for f, a in made for a in a.get("알림", []) if (now.date() - date.fromisoformat(f.name[:10])).days <= SHOW_DAYS]
    if problem:
        lines += [f"**실패** · {now:%Y-%m-%d %H:%M}", "", f"- 까닭: {problem}", f"- 마지막으로 된 사본: {made[-1][0].name if made else '없음'} (옛 사본은 그대로 있습니다)"]
    else:
        lines += [f"**{'확인 필요' if made[-1][1]['알림'] else '정상'}** · {now:%Y-%m-%d %H:%M} · 사본 `{made[-1][0].name}`"]
    if recent:
        lines += ["", "## 갑자기 줄어든 표 (지운 것이 맞는지 봐 주세요)", *(f"- {when} {what}" for when, what in recent)]
    if made:
        about = made[-1][1]
        size = sum(a["크기"] for _, a in made)
        lines += ["", "| 표 | 줄 | 지난번 |", "|---|---|---|", *(f"| {t} | {x['줄']} | {about['지난줄'].get(t, '-')} |" for t, x in about["표"].items()),
                  "", f"사본 {len(made)}개, 모두 {size / 1024:,.0f}KB · 이번 것 {about['크기'] / 1024:.0f}KB, {about['걸린초']}초"]
    place.mkdir(parents=True, exist_ok=True)
    temp = place / "상태.md.새것"
    temp.write_text("\n".join(lines) + "\n", encoding="utf-8")
    temp.replace(place / "상태.md")


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if stream:
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="오답추적 사본 만들기(읽기만)")
    parser.add_argument("--자리", "--to", dest="place", type=Path, default=PLACE)
    parser.add_argument("--설정", "--env", dest="env", type=Path)
    parser.add_argument("--정리", "--prune", dest="prune", action="store_true", help="오래된 사본 지우기(적지 않으면 지우지 않음)")
    args = parser.parse_args()
    now = datetime.now()
    try:
        check_place(args.place)
    except Stop as error:
        print(f"멈춤: {error}")
        return 1
    try:
        folder, about = backup(Server(args.env), args.place, now)
    except Exception as error:  # noqa: BLE001 - 무엇이든 상태.md 에 남긴다
        why = str(error) if isinstance(error, Stop) else f"뜻밖의 오류({type(error).__name__})"
        write_status(args.place, now, why)
        print(f"실패: {why}")
        return 1
    if args.prune and not about["알림"]:
        for old in old_copies(copies(args.place), now.date()):
            shutil.rmtree(old)
            print(f"지움: {old.name}")
    write_status(args.place, now)
    print(f"{'확인 필요' if about['알림'] else '정상'}: {folder}")
    for table, x in about["표"].items():
        print(f"  {table} {x['줄']}줄")
    for line in about["알림"]:
        print(f"  줄어듦: {line}")
    print(f"  {about['크기'] / 1024:.0f}KB, {about['걸린초']}초")
    return 2 if about["알림"] else 0


if __name__ == "__main__":
    sys.exit(main())
