"""문항별 손풀이 영상 링크: 노션 DB(작성·관리) → Supabase solution_links 표(PDF 생성 시 조회).

대상 교재는 SOLUTION_SOURCES 에 있는 교재만. 서버 비밀 키·노션 토큰은 환경변수에서만 읽는다.
"""
import json
import os
from pathlib import Path
import re
import time
import urllib.error
import urllib.parse
import urllib.request

# 교재 id → 노션 '문제별 손풀이 영상' DB id
SOLUTION_SOURCES = {
    "synergy-calculus": "aa701abe-0bdc-4d63-8528-f3ef20048123",       # 고2 미적분 시너지 문제별 손풀이 영상 new
    "synergy-common-math-2": "40febbb8-1949-47ca-ab8f-7bd03c60db47",  # 고1 공수2 시너지 문제별 손풀이 영상 new
    "synergy-algebra": "c11e22e7-fae2-4336-9368-3d9dddc1a708",        # 고2 대수 시너지 문제별 손풀이 영상 new
    "synergy-common-math-1": "3437452b-0e1e-4614-b7e2-dbe5497d4262",  # 고1 공수1 시너지 문제별 손풀이 영상 new
    "synergy-probability-statistics": "42de091f-51e9-81ab-b266-eb19cd2e2bee",  # 확통 시너지 손풀이 (영상 한 편이 한 행)
    "olympus-calculus": "07fe091f-51e9-82b2-9ca6-81f786e6d4c3",       # 미적분1 올림푸스 문제별 손풀이 new
}
# 전권 순번은 테스트지만들기 OLYMPUS_SEQ_MAP, lib/wrong-records.ts와 같은 순서.
# 각 단원의 유형완성하기, 서술형완성하기, 고난도도전 문항 수.
OLYMPUS_COUNTS = ((56, 6, 3), (46, 6, 6), (72, 6, 4), (129, 6, 8), (88, 6, 3), (56, 6, 6))
TABLE = "solution_links"
# PDF 에 QR 로 인쇄되는 주소이므로 유튜브 https 주소만 받는다
ALLOWED_LINK = re.compile(r"https://(youtu\.be/[A-Za-z0-9_-]{11}|(www\.|m\.)?youtube\.com/watch\?)\S*")


def load_local_env(path: Path | None = None) -> None:
    """로컬 실행 시 .env.local 의 Supabase·노션 설정을 읽는다 (Vercel 은 서버 환경변수 사용)."""
    if os.environ.get("VERCEL"):
        return
    path = path or Path(__file__).resolve().parent / ".env.local"
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        if "=" not in line or line.lstrip().startswith("#"):
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key in ("NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOTION_TOKEN"):
            os.environ.setdefault(key, value.strip().strip("\"'"))


def _supabase(method: str, path: str, body=None, prefer: str | None = None):
    url = os.environ["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
    key = os.environ["SUPABASE_SECRET_KEY"]
    headers = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    if prefer:
        headers["Prefer"] = prefer
    data = json.dumps(body).encode("utf-8") if body is not None else None
    request = urllib.request.Request(f"{url}/rest/v1/{path}", data=data, headers=headers, method=method)
    with urllib.request.urlopen(request, timeout=30) as response:
        raw = response.read()
    return json.loads(raw) if raw else None


def qr_link(link_url: str, start_seconds: int | None = None) -> str | None:
    """QR 에 넣을 짧은 주소: https://youtu.be/<영상ID>?t=<초> (si 같은 추적값을 빼서 QR 무늬를 단순하게)."""
    if not ALLOWED_LINK.fullmatch(link_url or ""):
        return None
    parts = urllib.parse.urlsplit(link_url)
    query = urllib.parse.parse_qs(parts.query)
    video_id = parts.path.strip("/") if parts.netloc == "youtu.be" else (query.get("v") or [""])[0]
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        return None
    seconds = (query.get("t") or [""])[0].rstrip("s")
    if not seconds.isdigit():
        seconds = str(start_seconds) if start_seconds is not None else ""
    return f"https://youtu.be/{video_id}" + (f"?t={int(seconds)}" if seconds else "")


def fetch_solution_links(textbook: str, numbers: list[int]) -> dict[int, str]:
    """PDF 생성용: 고른 문항 중 손풀이 링크가 있는 번호만 {번호: QR 주소} 로 돌려준다."""
    if textbook not in SOLUTION_SOURCES or not numbers:
        return {}
    wanted = ",".join(str(n) for n in sorted(set(numbers)))
    query = urllib.parse.urlencode({
        "select": "problem_number,link_url,start_seconds",
        "textbook": f"eq.{textbook}",
        "problem_number": f"in.({wanted})",
    })
    links = {}
    for row in _supabase("GET", f"{TABLE}?{query}") or []:
        url = qr_link(row["link_url"], row.get("start_seconds"))
        if url:
            links[int(row["problem_number"])] = url
    return links


def _notion_query_all(database_id: str) -> list[dict]:
    token = os.environ["NOTION_TOKEN"]
    headers = {"Authorization": f"Bearer {token}", "Notion-Version": "2022-06-28", "Content-Type": "application/json"}
    pages, cursor = [], None
    while True:
        body = {"page_size": 100, **({"start_cursor": cursor} if cursor else {})}
        request = urllib.request.Request(f"https://api.notion.com/v1/databases/{database_id}/query",
                                         data=json.dumps(body).encode("utf-8"), headers=headers, method="POST")
        for attempt in range(4):
            try:
                with urllib.request.urlopen(request, timeout=30) as response:
                    result = json.loads(response.read())
                break
            except urllib.error.HTTPError as error:
                if error.code == 429 and attempt < 3:  # 노션 요청 제한: 잠시 기다렸다 다시
                    time.sleep(1.5 * (attempt + 1))
                    continue
                raise
        pages.extend(result["results"])
        if not result.get("has_more"):
            return pages
        cursor = result["next_cursor"]


def _plain(prop: dict | None) -> str:
    if not prop:
        return ""
    kind = prop.get("type")
    if kind in ("title", "rich_text"):
        return "".join(part.get("plain_text", "") for part in prop.get(kind) or []).strip()
    if kind == "url":
        return (prop.get("url") or "").strip()
    if kind == "select":
        return ((prop.get("select") or {}).get("name") or "").strip()
    return ""


def _olympus_problem_number(unit: str, title: str) -> int | None:
    unit_match = re.match(r"([1-6])\.", unit)
    title_match = re.fullmatch(r"(?:(서술형|고난도)\s*)?(\d+)", title)
    if not unit_match or not title_match:
        return None
    unit_index = int(unit_match[1]) - 1
    type_index = {None: 0, "서술형": 1, "고난도": 2}[title_match[1]]
    number = int(title_match[2])
    if not 1 <= number <= OLYMPUS_COUNTS[unit_index][type_index]:
        return None
    previous_units = sum(sum(counts) for counts in OLYMPUS_COUNTS[:unit_index])
    previous_types = sum(OLYMPUS_COUNTS[unit_index][:type_index])
    return previous_units + previous_types + number


def _video_rows(textbook: str, pages: list[dict]) -> tuple[dict[int, dict], list[str]]:
    """영상 한 편이 한 행인 노션 DB(확통). '타임스탬프목록' 한 줄 = '문항번호 | 분:초 | 초'.

    이름 끝의 번호(…: 0005)가 목록 첫 번호와 다르거나 한 번호가 두 번 나오면 넣지 않고 problems 에 남긴다.
    """
    rows: dict[int, dict] = {}
    problems: list[str] = []
    twice: set[int] = set()
    for page in pages:
        props = page["properties"]
        name, url = _plain(props.get("이름")), _plain(props.get("URL"))
        stamps = [re.fullmatch(r"(\d{1,4})\s*\|[^|]*\|\s*(\d+)", line.strip())
                  for line in _plain(props.get("타임스탬프목록")).splitlines() if line.strip()]
        named = re.search(r":\s*(\d{1,4})\s*(?:[~-]\s*\d{1,4}\s*)?\)\s*$", name)
        if not stamps or not all(stamps) or not named or int(named[1]) != int(stamps[0][1]) or int(named[1]) < 1:
            problems.append(f"이름과 타임스탬프목록의 번호를 못 맞춤: '{name}' ({page['id']})")
            continue
        if not qr_link(url):
            problems.append(f"{int(named[1])}번 링크 없음 또는 유튜브 주소 아님: '{url}'")
            continue
        for stamp in stamps:
            number, seconds = int(stamp[1]), int(stamp[2])
            if number in rows:
                twice.add(number)
                continue
            rows[number] = {
                "textbook": textbook,
                "problem_number": number,
                "link_url": f"https://youtu.be/{qr_link(url).split('/')[-1][:11]}?t={seconds}",
                "start_seconds": seconds,
                "video_url": url,
                "unit": _plain(props.get("단원")) or None,
                "notion_page_id": page["id"],
                "notion_edited_at": page["last_edited_time"],
            }
    for number in sorted(twice):
        problems.append(f"{number}번 영상이 두 개: 어느 것인지 정할 때까지 넣지 않음")
        del rows[number]
    return rows, problems


def _notion_rows(textbook: str, database_id: str) -> tuple[dict[int, dict], list[str]]:
    if textbook == "synergy-probability-statistics":
        return _video_rows(textbook, _notion_query_all(database_id))
    rows: dict[int, dict] = {}
    problems: list[str] = []
    for page in _notion_query_all(database_id):
        props = page["properties"]
        title = _plain(props.get("문제 번호"))
        link = _plain(props.get("손풀이링크"))
        unit = _plain(props.get("단원"))
        if textbook == "olympus-calculus":
            number = _olympus_problem_number(unit, title)
        else:
            number = int(title) if title.isdigit() else None
        if not number or number <= 0:
            problems.append(f"번호 형식 오류: '{title}' ({page['id']})")
            continue
        if textbook == "olympus-calculus" and not link:
            continue
        if not ALLOWED_LINK.fullmatch(link):
            problems.append(f"{number}번 링크 없음 또는 유튜브 주소 아님: '{link}'")
            continue
        seconds = (props.get("시작시간(초)") or {}).get("number")
        row = {
            "textbook": textbook,
            "problem_number": number,
            "link_url": link,
            "start_seconds": int(seconds) if seconds is not None else None,
            "video_url": _plain(props.get("원본영상URL")) or None,
            "unit": unit or None,
            "notion_page_id": page["id"],
            "notion_edited_at": page["last_edited_time"],
        }
        previous = rows.get(number)
        if previous:
            problems.append(f"{number}번 중복 행: 노션에서 더 최근에 고친 행을 사용")
            if previous["notion_edited_at"] >= row["notion_edited_at"]:
                continue
        rows[number] = row
    return rows, problems


def _table_rows(textbook: str) -> dict[int, dict]:
    """지금 표에 있는 줄 전부 (Supabase 는 한 번에 1000줄까지만 돌려주므로 나눠 읽는다)."""
    rows: list[dict] = []
    while True:
        part = _supabase("GET", f"{TABLE}?select=problem_number,link_url,start_seconds&textbook=eq.{textbook}"
                                f"&order=problem_number&limit=1000&offset={len(rows)}") or []
        rows.extend(part)
        if len(part) < 1000:
            return {int(row["problem_number"]): row for row in rows}


def sync_all(dry_run: bool = False, only: str | None = None) -> dict:
    """노션 전체를 읽어 Supabase 표를 같게 맞춘다 (추가·수정 반영, 노션에서 지운 번호는 표에서도 삭제).

    only 를 주면 그 교재 줄만 읽고 쓴다.
    """
    if only and only not in SOLUTION_SOURCES:
        raise ValueError(f"손풀이 링크 대상이 아닌 교재: {only}")
    report = {}
    for textbook, database_id in SOLUTION_SOURCES.items():
        if only and textbook != only:
            continue
        rows, problems = _notion_rows(textbook, database_id)
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        payload = [{**row, "synced_at": now} for row in rows.values()]
        existing = _table_rows(textbook)
        stale = sorted(set(existing) - set(rows))
        added = sorted(set(rows) - set(existing))
        changed = sorted(n for n in set(rows) & set(existing)
                         if any(rows[n][k] != existing[n].get(k) for k in ("link_url", "start_seconds")))
        if not dry_run:
            for start in range(0, len(payload), 500):
                _supabase("POST", f"{TABLE}?on_conflict=textbook,problem_number", payload[start:start + 500],
                          prefer="resolution=merge-duplicates,return=minimal")
            if stale:
                _supabase("DELETE", f"{TABLE}?textbook=eq.{textbook}&problem_number=in.({','.join(map(str, stale))})",
                          prefer="return=minimal")
        report[textbook] = {"notion_rows": len(rows), "added": added, "changed": changed, "removed": stale, "problems": problems}
    return report
