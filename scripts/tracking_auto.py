"""오답추적 색인과 유사문제 목록을 새로 만들어 R2 에 올리는 것까지 한 줄로. 사람이 지켜보지 않아도 되게 '추가만' 저절로 올린다.

  npm run tracking:auto                       # 미리보기: 만들고, 지금 R2 것을 받아 견주고, 결과만 적는다(올리지 않음)
  npm run tracking:auto -- --실행             # 있던 문항이 하나도 안 바뀐 파일만 올리고 다시 받아 확인한다
  npm run tracking:auto -- --실행 --더하기만  # 있던 문항은 지금 운영 값 그대로 두고 새 문항만 보태 올린다(바뀐 것은 목록으로)
  npm run tracking:auto -- --실행 --바뀜허락  # 바뀐 것·없어진 것까지 모두 올린다(선생님 허락 뒤)
  자동 올리기(D:\\변형문제\\scripts\\자동올리기.py)가 쓰는 것, 선생님 2027-01-01 "새 내신·교재를 올리면 유사문제와 오답노트에도 저절로":
    --더하기만 --파일 exams-naesin practice          내신: 시험 색인 + 유사문제 목록 다섯
    --더하기만 --교재 syn-cm1 (여럿 가능)            교재: 그 과목 색인 + 유사문제 목록 다섯. 교과서(tb-…)는 교과서변형(exams-tb) + 유사문제 목록. 모르는 책은 멈춤
  --더하기만 --파일 practice --오류문항빼기 14       허락받은 없애기: 운영 목록에 남은 '문제 오류' 원본을 뺀다. 빼게 될 수가 적은 수와 다르면 멈춤
  (영어로도 됨: --go --add-only --allow-change --files --allow-new-book --book --drop-errors)

차례: 트윈 운영 판 꺼내기 → 색인 만들기(tracking_index.mjs) → 지금 R2 것을 받아 사본 보관 → 문항마다 견줌
     → 올라갈 색인으로 유사문제 목록 만들기(tracking_practice.mjs) → 견줌 → 올리기 → 다시 받아 바이트 비교 → 결과 json.
- 트윈 자료는 작업 폴더가 아니라 운영에 올라간 커밋(origin/main)에서 꺼내 읽는다. 배포 지문(robots.txt 의 # build)이 있으면 그 판을 찾고, 지문이 어긋나면 멈춘다.
- 파일마다 따로 정한다. 바뀐 문항이 있는 파일은 멈추고(목록을 남김) 나머지는 올린다.
- 처음 들어오는 교재(고쟁이 같은 책)는 --새교재허락 이 있어야 올린다. 새 시험은 그냥 올린다.
- 유사문제 목록은 트윈 문항 id 로 견준다. 오답추적 색인에 아직 없는 시험·교재의 문항은 넣지 않고 '빠진것'에 적는다.
- '문제 오류' 표시가 새로 붙은 문항은 운영 목록에 그대로 두고 결과의 '문제오류'에 적는다.
- 교과서변형(exams-tb)은 유사문제 목록과 함께 만든다. 트윈 문항 id 와 문제 글은 늘 지금 트윈 것을 따르고(변형 글을 고치면 id 도 바뀜) 바뀐 것으로 보지 않는다.
- 그림이 없던 시험에 그림이 생긴 것은 바뀐 것으로 보지 않는다.
- 내신 손풀이 QR 동기화가 읽는 data/naesin_twin_index.json 도 새 시험이 있으면 고친다(--실행 때만). 이 파일은 저장소에 있어 커밋과 배포가 필요하다.
- 사본·새 색인·결과는 output/tracking-auto/<때>/ , 마지막 결과는 output/tracking-auto/최근결과.json (git 에 안 들어감).
- 끝 코드: 0 = 할 일을 다 함(또는 할 것 없음), 2 = 멈춘 파일이 있음, 1 = 오류.
되돌리기: 사본 폴더의 '지금' 파일을 모두 data/tracking 에 복사하고 python scripts/upload_tracking_index.py --only <파일> --apply (유사문제 목록은 --only practice)
R2 설정은 storage_backend 가 읽고 값은 출력하지 않는다. 원본 메타와 트윈은 읽기만 한다.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))
from upload_tracking_index import EXAMS, FILES, PRACTICE_LEAST, TEXTBOOKS  # noqa: E402

INDEXES = (*FILES, *EXAMS)
PRACTICE = tuple(f"practice-{name}" for name in FILES)
SCHOOL = tuple(TEXTBOOKS)  # 오답입력의 교과서변형
NAMES = (*INDEXES, *PRACTICE, *SCHOOL)
TWIN_URL = "https://twin.kangmath.com/robots.txt"
MARK_FILES = ("exam.html", "book.html", "index.html", "find/index.json", "naesin-r2-exams.json")  # 트윈 deploy/build-static.mjs 의 markFiles 와 같아야 함
SOURCE_NAME = {"B": "시너지", "G": "고쟁이", "T": "교과서"}
WORK = ROOT / "output" / "tracking-auto"
LIST_LIMIT = 200  # 결과에 싣는 바뀐 것 목록의 길이
SUBJECT_FIELDS = ("유형코드", "유형이름", "단원", "난이도", "선정", "세부주제", "정답", "그림")
EXAM_FIELDS = ("과목", "유형코드", "유형이름", "단원", "난이도", "세부주제", "정답", "같은문제", "그림")


# ---------- 색인 ↔ 문항마다 뜻이 있는 값 ----------

def is_exams(index: dict) -> bool:
    return "exams" in index


def is_school(index: dict) -> bool:
    return index.get("kind") == "tb"


def is_practice(index: dict) -> bool:
    return "items" in index


UNIT_ONLY = "단원만/"  # 유형 없이 단원만 아는 번호(색인의 unitOnly). 나중에 메타가 들어오면 problems 로 옮겨 간다


def unit_only(index: dict) -> dict[str, str]:
    return {f"{UNIT_ONLY}{book}/{no:04d}": index["units"][u] for book, rows in (index.get("unitOnly") or {}).items() for no, u in rows}


def flat(index: dict) -> dict[str, dict]:
    """문항 키 → 값. 유형·단원·출처의 자리 번호는 파일마다 다를 수 있어 이름으로 편다"""
    if is_practice(index):
        names = {item[0]: item[7] for item in index["items"]}
        return {twin: {"원본": parent, "유형코드": index["types"][t], "난이도": d, "출처": source, "키": key, "같은문제": same, "이름": name or f"{names.get(parent)} 변형"}
                for twin, parent, t, d, source, key, same, name in index["items"]}
    types, units = index["types"], index["units"]
    code = lambda t: types[t][0] if t >= 0 else ""  # noqa: E731
    name = lambda t: types[t][1] if t >= 0 else ""  # noqa: E731
    if is_exams(index):
        texts = index.get("texts") or {}
        out = {}
        for e in index["exams"]:
            for no, s, t, u, d, topic, answer, same, file in e["problems"]:
                key = f"{index['kind']}/{e['id']}/{no:04d}"
                out[key] = {"과목": index["subjects"][s], "유형코드": code(t), "유형이름": name(t), "단원": units[u], "난이도": d, "세부주제": topic,
                            "정답": answer, "같은문제": same, "그림": f"{e['image']}{file}" if e["image"] else "", "글": texts.get(key, ""), **({"트윈": file} if is_school(index) else {})}
        return out
    return {key: {"단원": u} for key, u in unit_only(index).items()} | {f"{index['sources'][s]['textbook']}/{key}": {"유형코드": code(t), "유형이름": name(t), "단원": units[u], "난이도": d, "선정": chosen, "세부주제": topic, "정답": answer, "그림": image}
            for s, key, _no, t, u, d, chosen, topic, answer, image in index["problems"]}


def keep_leaders(live: dict[str, dict], new: dict[str, dict]) -> None:
    """같은 문제 묶음은 그대로인데 대표만 새 문항으로 옮겨 간 것은 있던 대표로 되돌린다(new 시험 색인 둘을 고침).

    대표는 이름 차례로 정해지므로 시험이 늘면 바뀔 수 있다. 시너지 문항이 대표면 그대로 둔다."""
    old_items = {k: v["같은문제"] or k for index in live.values() for k, v in flat(index).items()}
    groups = defaultdict(list)
    for index in new.values():
        for key, v in flat(index).items():
            groups[v["같은문제"] or key].append(key)
    move = {}
    for leader, keys in groups.items():
        before = {old_items[k] for k in keys if k in old_items}
        if len(keys) > 1 and len(before) == 1 and leader not in before and leader.split("/")[0] in ("naesin", "mock"):
            move[leader] = before.pop()
    for index in new.values():
        for e in index["exams"]:
            for p in e["problems"]:
                key = f"{index['kind']}/{e['id']}/{p[0]:04d}"
                leader = move.get(p[7] or key)
                if leader:
                    p[7] = "" if leader == key else leader


def keep_practice_leaders(live: dict, new: dict) -> None:
    """유사문제 목록에서도 같은 문제 묶음의 대표를 있던 대로 둔다(new 를 고침). 새 문항이 있던 묶음에서 떨어지지 않게"""
    own = lambda i: i[5] or f"twin/{i[0]}"  # noqa: E731
    before = {i[0]: i[6] or own(i) for i in live["items"]}
    groups = defaultdict(list)
    for i in new["items"]:
        if not i[1]:
            groups[i[6] or own(i)].append(i)
    for leader, items in groups.items():
        old = {before[i[0]] for i in items if i[0] in before}
        if len(items) > 1 and len(old) == 1 and leader not in old:
            kept = old.pop()
            for i in items:
                i[6] = "" if own(i) == kept else kept


def compare(live: dict, new: dict) -> dict:
    """늘어난 것, 없어진 것, 바뀐 것. 그림이 없던 시험에 그림이 생긴 것은 바뀐 것이 아니다"""
    old, now = flat(live), flat(new)
    changed = []
    for key in sorted(old.keys() & now.keys()):
        a, b = old[key], now[key]
        drew = is_exams(live) and not a["그림"] and b["그림"]
        for field in a:
            if is_school(live) and field in ("트윈", "글"):
                continue
            if a[field] != b[field] and not (drew and field in ("그림", "글")):
                changed.append({"문항": key, "칸": field, "전": a[field], "후": b[field]})
    before, after = live.get("prescriptions") or {}, new.get("prescriptions") or {}
    changed += [{"문항": f"처방 {code}", "칸": "처방", "전": "있음", "후": "글이 바뀜" if code in after else "없어짐"} for code in sorted(before) if before[code] != after.get(code)]
    # 단원만 있던 번호에 메타가 들어온 것은 늘어난 것이지 없어진 것이 아니다
    both = lambda key, there: key.startswith(UNIT_ONLY) and key.removeprefix(UNIT_ONLY) in there  # noqa: E731
    return {"added": sorted(k for k in now.keys() - old.keys() if not both(k, old)), "removed": sorted(k for k in old.keys() - now.keys() if not both(k, now)), "changed": changed,
            "drew": sum(1 for k in old.keys() & now.keys() if is_exams(live) and not old[k]["그림"] and now[k]["그림"]),
            "twin": sum(1 for k in old.keys() & now.keys() if is_school(live) and (old[k]["트윈"], old[k]["글"]) != (now[k]["트윈"], now[k]["글"])),
            "prescriptions": sorted(after.keys() - before.keys())}


def merge(live: dict, new: dict) -> dict:
    """있던 문항은 지금 운영 값 그대로, 새 문항만 보탠다. 유형·단원 차례는 새 색인을 따른다"""
    if is_practice(live):
        types = [*live["types"], *(t for t in new["types"] if t not in live["types"])]
        at = {t: i for i, t in enumerate(types)}
        kept = {i[0]: i for i in live["items"]}
        items = [kept.pop(i[0], None) or [*i[:2], at[new["types"][i[2]]], *i[3:]] for i in new["items"]]
        return {**new, "types": types, "items": [*items, *kept.values()]}
    out = copy.deepcopy(new)
    units, types = out["units"], out["types"]
    unit_at = {u: i for i, u in enumerate(units)}
    type_at = {t[0]: i for i, t in enumerate(types)}

    def unit(name: str) -> int:
        if name not in unit_at:
            unit_at[name] = len(units)
            units.append(name)
        return unit_at[name]

    for code, name, u in live["types"]:  # 있던 유형은 이름과 단원도 그대로
        entry = [code, name, unit(live["units"][u])]
        if code in type_at:
            types[type_at[code]] = entry
        else:
            type_at[code] = len(types)
            types.append(entry)
    move = lambda t: type_at[live["types"][t][0]] if t >= 0 else -1  # noqa: E731
    if is_exams(live):
        if live["subjects"] != new["subjects"]:
            raise SystemExit("[중단] 시험 색인의 과목 차례가 다릅니다")
        old = {e["id"]: e for e in live["exams"]}
        now = {e["id"]: e for e in out["exams"]}
        texts = {**(new.get("texts") or {})}
        for eid, e in old.items():
            kept = copy.deepcopy(e)
            for p in kept["problems"]:
                p[2], p[3] = move(p[2]), unit(live["units"][p[3]])
            fresh = now.get(eid)
            if is_school(live):
                ids = {q[0]: q[8] for q in fresh["problems"]} if fresh else {}
                if ids.keys() - {p[0] for p in e["problems"]}:
                    raise SystemExit(f"[중단] 있던 교과서에 문항이 늘었습니다: {eid}. --바뀜허락 으로 올려 주세요")
                for p in kept["problems"]:
                    key = f"{live['kind']}/{eid}/{p[0]:04d}"
                    if p[0] in ids:
                        p[8] = ids[p[0]]
                    elif key in (live.get("texts") or {}):
                        texts[key] = live["texts"][key]
            elif fresh and not e["image"] and fresh["image"] and [p[0] for p in fresh["problems"]] == [p[0] for p in e["problems"]]:
                kept["image"] = fresh["image"]  # 그림이 새로 올라간 시험
                for p, q in zip(kept["problems"], fresh["problems"]):
                    p[8] = q[8]
            else:
                for p in e["problems"]:
                    key = f"{live['kind']}/{eid}/{p[0]:04d}"
                    texts.pop(key, None)
                    if key in (live.get("texts") or {}):
                        texts[key] = live["texts"][key]
                if fresh and len(fresh["problems"]) > len(e["problems"]):
                    raise SystemExit(f"[중단] 있던 시험에 문항이 늘었습니다: {eid}. --바뀜허락 으로 올려 주세요")
            now[eid] = kept
        out["exams"] = [now[k] for k in dict.fromkeys([*(e["id"] for e in out["exams"]), *old])]
        out["texts"] = texts
        return out
    sources = out["sources"]
    source_at = {(s["textbook"], s["name"]): i for i, s in enumerate(sources)}
    kept = {}
    for p in live["problems"]:
        s = live["sources"][p[0]]
        at = (s["textbook"], s["name"])
        if at not in source_at:
            source_at[at] = len(sources)
            sources.append(s)
        kept[f"{s['textbook']}/{p[1]}"] = [source_at[at], p[1], p[2], move(p[3]), unit(live["units"][p[4]]), *p[5:]]
    problems = []
    for p in out["problems"]:
        problems.append(kept.pop(f"{sources[p[0]]['textbook']}/{p[1]}", p))
    out["problems"] = [*problems, *kept.values()]
    alone = {**unit_only(new), **unit_only(live)}
    have = {f"{sources[p[0]]['textbook']}/{p[1]}" for p in out["problems"]}
    left = defaultdict(list)
    for key in sorted(k for k in alone if k.removeprefix(UNIT_ONLY) not in have):
        _, book, no = key.split("/")
        left[book].append([int(no), unit(alone[key])])
    out.pop("unitOnly", None)
    if left:
        out["unitOnly"] = dict(left)
    out["prescriptions"] = {**(new.get("prescriptions") or {}), **(live.get("prescriptions") or {})}
    return out


def without(live: dict, ids: set[str]) -> dict:
    """유사문제 목록에서 그 원본만 뺀 것. 남는 변형에는 이름을 적어 둔다(화면은 원본에서 이름을 가져오므로)"""
    names = {i[0]: i[7] for i in live["items"]}
    items = [[*i[:7], i[7] or f"{names[i[1]]} 변형"] if i[1] in ids else i for i in live["items"] if i[0] not in ids]
    return {**live, "items": items}


def check_practice(name: str, index: dict, subject: str) -> None:
    """올리기 전 모양: 번호 겹침 없음, 유형 자리, 모든 문항에 이름이 있음"""
    items, types = index["items"], index["types"]
    names = {i[0]: i[7] for i in items}
    if index["subject"] != subject or len(items) < PRACTICE_LEAST or len(names) != len(items) or len(set(types)) != len(types):
        raise SystemExit(f"[중단] {name}: 목록 모양이 다릅니다")
    bad = [i[0] for i in items if len(i) != 8 or not 0 <= i[2] < len(types) or not 0 <= i[3] < 5 or not (i[7] or names.get(i[1]))]
    if bad:
        raise SystemExit(f"[중단] {name}: 이름이나 유형이 없는 문항 {bad[:5]}")


def group_of(index: dict, key: str, value: dict) -> str:
    """늘어난 문항을 어디 것인지로 묶는 이름. 유사문제는 '유사문제/공통수학1 양서고1_2026_2학기중간' 처럼"""
    if not is_practice(index):
        return key.rsplit("/", 1)[0]
    source = value["출처"]
    if source in "NM":
        parent = flat_key(index, value["원본"] or key)
        where = parent.split("/")[1] if parent else key.split(":")[1]
    elif source == "T":
        where = value["이름"].split(" ")[0] + " 교과서"
    else:
        where = SOURCE_NAME.get(source, source)
    return f"유사문제/{index['subject']} {where}{' 변형' if value['원본'] else ''}"


def flat_key(index: dict, twin: str) -> str:
    """트윈 원본 id → 오답추적 키. 큰 목록을 되풀이해 훑지 않게 한 번만 편다"""
    if "_keys" not in index:
        index["_keys"] = {i[0]: i[5] for i in index["items"]}
    return index["_keys"].get(twin, "")


def books_of(index: dict) -> set[str]:
    return set() if is_exams(index) or is_practice(index) else {index["sources"][p[0]]["textbook"] for p in index["problems"]}


def decide(name: str, live: dict | None, new: dict, args, wrong: dict[str, str] | None = None) -> tuple[dict, dict | None]:
    """한 파일을 어떻게 할지. 돌려주는 것 = (결과, 올릴 색인 또는 None). wrong = 유사문제 목록에 두지 않을 '문제 오류' 문항(id → 이름)"""
    if live is None:
        return {"파일": name, "판정": "멈춤", "까닭": "R2 에 아직 없는 파일입니다. 처음 올릴 때는 upload_tracking_index.py 로 올려 주세요"}, None
    before, out = len(flat(live)), {}
    if is_practice(live):
        left = {k: n for k, n in (wrong or {}).items() if k in flat(live)}
        if left and args.drop_errors is not None:
            live, out = without(live, set(left)), {"뺌": list(left.values())}
        elif left:
            out = {"문제오류": list(left.values())}
    diff = compare(live, new)
    news = sorted(books_of(new) - books_of(live))
    now = flat(new)
    groups = Counter(group_of(new, k, now[k]) for k in diff["added"])
    new.pop("_keys", None)
    result = {"파일": name, "문항": [before, len(now)], **out, "늘어남": len(diff["added"]), "늘어난자료": dict(sorted(groups.items())), "그림생김": diff["drew"], **({"트윈따라감": diff["twin"]} if diff["twin"] else {}),
              "없어짐": len(diff["removed"]), "바뀜": len(diff["changed"]), "바뀐칸": dict(Counter(c["칸"] for c in diff["changed"])), "새교재": news}
    if diff["changed"]:
        result["바뀐목록"] = diff["changed"][:LIST_LIMIT]
    if diff["removed"]:
        result["없어진목록"] = diff["removed"][:LIST_LIMIT]
    adds = bool(diff["added"] or diff["drew"] or diff["twin"] or diff["prescriptions"] or "뺌" in out)
    moved = bool(diff["changed"] or diff["removed"])
    if not adds and not moved:
        return {**result, "판정": "그대로", "까닭": "올릴 것 없음"}, None
    if news and not args.new_book:
        return {**result, "판정": "멈춤", "까닭": f"처음 들어오는 교재가 있습니다({', '.join(news)}). 선생님 허락 뒤 --새교재허락"}, None
    if not moved:
        return {**result, "판정": "올림", "까닭": "추가만 있음" + (f", 허락받은 문제 오류 {len(out['뺌'])}개 뺌" if "뺌" in out else "")}, new
    if args.allow_change:
        return {**result, "판정": "올림", "까닭": "바뀐 것까지 허락받음"}, new
    if args.add_only:
        if not adds:
            return {**result, "판정": "그대로", "까닭": "새 문항 없음. 바뀐 것은 올리지 않고 목록만 남김"}, None
        merged = merge(live, new)
        after = compare(live, merged)
        if after["changed"] or after["removed"] or after["added"] != diff["added"]:
            raise SystemExit(f"[중단] {name}: 있던 문항을 그대로 두고 보태지 못했습니다")
        return {**result, "판정": "올림", "까닭": "있던 문항은 운영 값 그대로, 새 문항만 보탬" + (f", 허락받은 문제 오류 {len(out['뺌'])}개 뺌" if "뺌" in out else "")}, merged
    return {**result, "판정": "멈춤", "까닭": "있던 문항이 바뀌었습니다. 목록을 보고 --더하기만 또는 (선생님 허락 뒤) --바뀜허락"}, None


# ---------- 바깥 ----------

def read_live(client, bucket: str, name: str) -> bytes | None:
    from botocore.exceptions import ClientError
    try:
        return client.get_object(Bucket=bucket, Key=f"tracking/index/{name}.json")["Body"].read()
    except ClientError as error:
        if error.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
            return None
        raise


def site_git(site: Path, *args: str) -> bytes | None:
    done = subprocess.run(["git", "-C", str(site), *args], capture_output=True, stdin=subprocess.DEVNULL, env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
    return done.stdout if done.returncode == 0 else None


def live_commit(site: Path) -> tuple[str, str]:
    """운영 트윈에 떠 있는 판의 커밋과 어떻게 알았는지. 아직 안 올라간 문항이 유사문제 목록에 들어가면 화면에 '트윈에 없음'이 되기 때문이다"""
    try:
        with urllib.request.urlopen(urllib.request.Request(TWIN_URL, headers={"Cache-Control": "no-cache"}), timeout=20) as answer:
            found = re.findall(rb"^# build ([0-9a-f]{32})\s*$", answer.read(20000), re.M)
    except OSError:
        raise SystemExit("[중단] 트윈 사이트에 닿지 않아 운영 판을 확인하지 못했습니다") from None
    top = (site_git(site, "rev-parse", "--verify", "origin/main^{commit}") or b"").decode().strip()
    if not top:
        raise SystemExit(f"[중단] 트윈 저장소의 origin/main 을 찾지 못했습니다: {site}")
    if not found:
        if b"# build " in (site_git(site, "show", f"{top}:deploy/build-static.mjs") or b""):
            raise SystemExit("[중단] 트윈 배포가 아직 안 끝났습니다(운영에 새 판의 지문이 없음). 잠시 뒤 다시 돌려 주세요")
        return top, "push 된 판(origin/main). 트윈에 배포 지문이 없어 배포까지 끝났는지는 확인 못 함"
    for fetched in (False, True):
        if fetched:
            site_git(site, "fetch", "-q", "origin")
        for commit in (site_git(site, "rev-list", "-n", "30", "origin/main") or b"").decode().split():
            blobs = [site_git(site, "show", f"{commit}:{name}") for name in MARK_FILES]
            if all(b is not None for b in blobs):
                lines = "".join(f"{name}:{hashlib.sha256(b).hexdigest()}\n" for name, b in zip(MARK_FILES, blobs))
                if hashlib.sha256(lines.encode()).hexdigest()[:32].encode() == found[-1]:
                    return commit, "운영에 뜬 지문과 같은 판"
    raise SystemExit("[중단] 운영 트윈의 지문과 같은 판을 저장소에서 찾지 못했습니다")


def twin_site(folder: Path) -> tuple[Path, dict]:
    """운영 트윈의 찾기 자료를 임시로 꺼낸 자리. D:/변형문제/site 의 작업 중인 파일은 읽지 않는다. TWIN_SITE 를 주면 그 자리(시험용)"""
    if os.environ.get("TWIN_SITE"):
        return Path(os.environ["TWIN_SITE"]), {"커밋": "", "확인": "TWIN_SITE 로 받은 자리"}
    site = Path(os.environ.get("TWIN_REPO") or "D:/변형문제/site")
    commit, how = live_commit(site)
    tar, out = folder / "트윈.tar", folder / "트윈"
    if site_git(site, "archive", "--format=tar", "-o", str(tar), commit, "find/s", "find/u", "find/v", "tb", "naesin-r2-exams.json") is None:
        raise SystemExit("[중단] 트윈 찾기 자료를 꺼내지 못했습니다")
    with tarfile.open(tar) as files:
        files.extractall(out, filter="data")
    tar.unlink()
    return out, {"커밋": commit[:8], "확인": how}


def book_files(keys: list[str]) -> list[str]:
    """트윈 교재 이름 → 늘어날 파일. 오답입력에 있는 책이면 과목 색인도, 교과서면 교과서변형도"""
    code = "import { BOOKS, MORE_BOOKS } from './lib/tracking/books.ts'; console.log(JSON.stringify(Object.fromEntries([...BOOKS, ...MORE_BOOKS].map((b) => [b.twin, b.file]))))"
    made = subprocess.run(["node", "--input-type=module", "-e", code], cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
    if made.returncode:
        raise SystemExit("[중단] 책 목록(lib/tracking/books.ts)을 읽지 못했습니다")
    books = json.loads(made.stdout)
    strange = [k for k in keys if k not in books and not k.startswith("tb-")]
    if strange:
        raise SystemExit(f"[중단] 처음 들어오는 책입니다: {', '.join(strange)}. 오답추적 책 목록(lib/tracking/books.ts)에 먼저 넣고 선생님 허락 뒤 --새교재허락")
    return [*dict.fromkeys(books[k] for k in keys if k in books), *PRACTICE, *(SCHOOL if any(k.startswith("tb-") for k in keys) else ())]


def node(folder: Path, log: str, script: str, *args: str, site: Path) -> None:
    made = subprocess.run(["node", str(ROOT / "scripts" / script), *args], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", env={**os.environ, "TWIN_SITE": str(site)})
    (folder / f"{log}.txt").write_text(f"{made.stdout}\n{made.stderr}", encoding="utf-8")
    if made.returncode:
        raise SystemExit(f"[중단] {log}에서 멈췄습니다:\n" + "\n".join((made.stderr or made.stdout).strip().splitlines()[:45]))


def twin_index(go: bool) -> dict:
    """내신 손풀이 QR 동기화가 읽는 저장소 사본. 추가만 있을 때만 고친다(커밋·배포는 사람이)"""
    import naesin_solution_links as nsl
    data = nsl.build_twin_index_data()
    old, new = nsl.load_twin_index(), nsl.index_from_data(data)
    added, removed = new.keys() - old.keys(), old.keys() - new.keys()
    changed = [k for k in new.keys() & old.keys() if new[k][:2] != old[k][:2]]
    result = {"파일": "data/naesin_twin_index.json", "늘어난시험": sorted({t for t, _ in added} - {t for t, _ in old}), "늘어남": len(added), "없어짐": len(removed), "바뀜": len(changed)}
    if removed or changed:
        return {**result, "판정": "멈춤", "까닭": "있던 시험의 이름·키가 바뀜. scripts/build_naesin_twin_index.py --check 로 확인"}
    if not added:
        return {**result, "판정": "그대로", "까닭": "올릴 것 없음"}
    if go:
        nsl.DEFAULT_INDEX.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    return {**result, "판정": "고침" if go else "고칠것", "까닭": "저장소 파일이라 커밋과 배포가 있어야 운영에 들어감", "커밋필요": True}


def save(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=1), encoding="utf-8")


def arguments(argv: list[str] | None = None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--실행", "--go", dest="go", action="store_true", help="실제로 R2 에 올린다(기본은 미리보기)")
    parser.add_argument("--바뀜허락", "--allow-change", dest="allow_change", action="store_true", help="있던 문항이 바뀌었거나 없어져도 올린다(선생님 허락 뒤)")
    parser.add_argument("--더하기만", "--add-only", dest="add_only", action="store_true", help="있던 문항은 운영 값 그대로 두고 새 문항만 보탠다")
    parser.add_argument("--새교재허락", "--allow-new-book", dest="new_book", action="store_true", help="처음 들어오는 교재도 올린다")
    parser.add_argument("--파일", "--files", dest="files", nargs="+", choices=(*NAMES, "practice"), help="이 파일만. practice = 유사문제 목록 다섯")
    parser.add_argument("--교재", "--book", dest="books", nargs="+", metavar="교재키", help="이 교재(트윈 이름: syn-cm1, goj-cm2, tb-bs-cm1 …)가 늘었을 때 올릴 파일을 저절로 고른다")
    parser.add_argument("--오류문항빼기", "--drop-errors", dest="drop_errors", type=int, metavar="수", help="운영 유사문제 목록에 남은 '문제 오류' 원본을 뺀다(허락받은 수를 적음)")
    args = parser.parse_args(argv)
    if args.books and args.files:
        parser.error("--교재 와 --파일 은 함께 쓸 수 없습니다")
    args.files = list(NAMES) if not args.files else [n for n in NAMES if n in args.files or "practice" in args.files and n in PRACTICE]
    if args.allow_change and args.add_only:
        parser.error("--바뀜허락 과 --더하기만 은 함께 쓸 수 없습니다")
    return args


def run(args, folder: Path) -> dict:
    if args.books:
        args.files = book_files(args.books)
    fresh, before, used = folder / "새것", folder / "지금", folder / "쓸색인"
    site, version = twin_site(folder)
    try:
        return {"트윈판": version, **build(args, folder, fresh, before, used, site)}
    finally:
        shutil.rmtree(folder / "트윈", ignore_errors=True)
        shutil.rmtree(used, ignore_errors=True)


def build(args, folder: Path, fresh: Path, before: Path, used: Path, site: Path) -> dict:
    print("1) 색인 만들기", flush=True)
    node(folder, "색인 만들기", "tracking_index.mjs", "--out", str(fresh), site=site)
    new = {name: json.loads((fresh / f"{name}.json").read_bytes()) for name in INDEXES}

    print("2) 지금 R2 것 받기(사본 보관)", flush=True)
    from storage_backend import r2_client
    client, bucket = r2_client(), os.environ["R2_BUCKET"]
    raw = {name: read_live(client, bucket, name) for name in NAMES}
    before.mkdir(parents=True, exist_ok=True)
    for name, data in raw.items():
        if data is not None:
            (before / f"{name}.json").write_bytes(data)
    live = {name: json.loads(data) if data is not None else None for name, data in raw.items()}
    if all(live[n] for n in EXAMS):
        keep_leaders({n: live[n] for n in EXAMS}, {n: new[n] for n in EXAMS})

    print("3) 문항마다 견주기", flush=True)
    results, plan = [], []

    def consider(name: str, wrong: dict[str, str] | None = None) -> None:
        result, index = decide(name, live[name], new[name], args, wrong)
        results.append(result)
        if index is None:
            return
        if name in PRACTICE:
            check_practice(name, index, live[name]["subject"])
        data = json.dumps(index, ensure_ascii=False, separators=(",", ":")).encode()
        (folder / "올릴것").mkdir(exist_ok=True)
        (folder / "올릴것" / f"{name}.json").write_bytes(data)
        plan.append((name, data, result))

    for name in args.files:
        if name in INDEXES:
            consider(name)
    missing = json.loads((fresh / "_빠진것.json").read_text(encoding="utf-8"))
    practice = [n for n in args.files if n in (*PRACTICE, *SCHOOL)]
    if practice:  # 유사문제 목록이 새 변형 id 를 받으면 교과서변형도 함께 따라가야 같은 문항으로 이어진다. 아직 R2 에 없으면 건드리지 않음
        practice += [n for n in SCHOOL if n not in practice and live[n]]
    if practice:
        # 유사문제 목록의 키와 유형은 운영에 있게 될 색인(이번에 올라갈 것, 아니면 지금 것)에 맞춘다
        used.mkdir()
        ready = {name: data for name, data, _ in plan}
        for name in INDEXES:
            (used / f"{name}.json").write_bytes(ready.get(name) or raw[name] or (fresh / f"{name}.json").read_bytes())
        node(folder, "유사문제 목록 만들기", "tracking_practice.mjs", str(site), "--index", str(used), "--out", str(fresh), site=site)
        notes = json.loads((fresh / "_유사문제알림.json").read_text(encoding="utf-8"))
        wrong = {x["id"]: x["이름"] for x in notes["문제오류"]}
        missing += [{"name": name, "why": f"유사문제 {n}문항: 오답추적 색인에 아직 없어 기다림"} for name, n in notes["기다림"].items()]
        for name in practice:
            if name in SCHOOL and not (fresh / f"{name}.json").exists():
                results.append({"파일": name, "판정": "멈춤", "까닭": f"교과서변형 색인을 만들지 못했습니다: {notes.get('교과서변형', '')}"})
                continue
            new[name] = json.loads((fresh / f"{name}.json").read_bytes())
            if live[name] and name in PRACTICE:
                keep_practice_leaders(live[name], new[name])
            try:
                consider(name, wrong)
            except SystemExit as stop:
                if name not in SCHOOL:
                    raise
                results.append({"파일": name, "판정": "멈춤", "까닭": str(stop)})  # 유사문제 목록은 그대로 나감
    dropped = sum(len(r.get("뺌", ())) for r in results)
    if args.drop_errors is not None and dropped != args.drop_errors:
        raise SystemExit(f"[중단] 뺄 문제 오류 문항이 {dropped}개인데 허락받은 수는 {args.drop_errors}개입니다. 아무것도 올리지 않았습니다")

    if not args.go:
        for _, _, result in plan:
            result["판정"] = "올릴것"
    if args.go and plan:
        print("4) 올리기", flush=True)
        for name, data, result in plan:
            if name in (*PRACTICE, *SCHOOL) and any(r["판정"] in ("멈춤", "오류") and n in INDEXES for n, _, r in plan):
                result.update(판정="멈춤", 까닭="함께 올릴 색인이 안 올라가 유사문제 목록도 올리지 않았습니다. 다시 돌려 주세요")
                continue
            if read_live(client, bucket, name) != raw[name]:
                result.update(판정="멈춤", 까닭="견주는 사이에 다른 곳에서 R2 를 바꿨습니다. 다시 돌려 주세요")
                continue
            client.put_object(Bucket=bucket, Key=f"tracking/index/{name}.json", Body=data, ContentType="application/json; charset=utf-8")
            if read_live(client, bucket, name) != data:
                result.update(판정="오류", 까닭="올린 뒤 다시 받은 바이트가 다릅니다. '지금' 폴더의 사본으로 되돌려 주세요")
                continue
            result["확인"] = "다시 받아 바이트 일치"
            local = ROOT / "data" / "tracking"
            local.mkdir(parents=True, exist_ok=True)
            (local / f"{name}.json").write_bytes(data)
    return {"색인": results, "손풀이목록": twin_index(args.go), "빠진것": missing, "사본": str(before)}


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    args = arguments()
    stamp = time.strftime("%Y%m%d_%H%M%S")
    folder = WORK / stamp
    folder.mkdir(parents=True)
    lock = WORK / "도는중"
    try:
        lock.open("x").close()
    except FileExistsError:
        if time.time() - lock.stat().st_mtime < 1800:
            print("[중단] 다른 곳에서 돌고 있습니다(30분이 지나면 저절로 풀림)", file=sys.stderr)
            return 1
        lock.touch()
    report = {"때": stamp, "방식": "실행" if args.go else "미리보기"}
    code = 1
    try:
        report.update(run(args, folder))
        states = [r["판정"] for r in report["색인"]] + [report["손풀이목록"]["판정"]]
        code = 1 if "오류" in states else 2 if "멈춤" in states else 0
    except SystemExit as error:
        report["오류"] = str(error)
    except Exception as error:  # 결과 파일은 언제나 남긴다. 주소나 비밀 값이 섞일 수 있는 자세한 글은 싣지 않는다
        report["오류"] = f"{type(error).__name__}"
    finally:
        lock.unlink(missing_ok=True)
    report["끝코드"] = code
    save(folder / "결과.json", report)
    save(WORK / "최근결과.json", report)
    print()
    for r in report.get("색인", []):
        extra = ", ".join(f"{k} {v}" for k, v in r.get("늘어난자료", {}).items())
        print(f"{r['파일']}: {r['판정']} · 늘어남 {r.get('늘어남', 0)} · 바뀜 {r.get('바뀜', 0)} · 없어짐 {r.get('없어짐', 0)} · {r['까닭']}" + (f" ({extra[:300]})" if extra else ""))
        for label, name in (("문제오류", "운영 목록에 남은 문제 오류"), ("뺌", "뺀 문제 오류")):
            if r.get(label):
                print(f"  {name} {len(r[label])}: {', '.join(r[label])}")
    if "트윈판" in report:
        print(f"트윈: {report['트윈판']['커밋']} {report['트윈판']['확인']}")
    if "손풀이목록" in report:
        t = report["손풀이목록"]
        print(f"{t['파일']}: {t['판정']} · 늘어난 시험 {len(t['늘어난시험'])} · 문항 {t['늘어남']} · {t['까닭']}")
    for x in report.get("빠진것", []):
        print(f"빠진 것: {x['name']} — {x['why']}")
    if "오류" in report:
        print(report["오류"], file=sys.stderr)
    print(f"결과: {folder / '결과.json'} (끝 코드 {code}, {report['방식']})")
    return code


if __name__ == "__main__":
    sys.exit(main())
