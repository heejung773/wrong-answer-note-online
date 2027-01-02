"""오답추적 색인 자동 올리기 시험: 가짜 R2 로만. python -X utf8 scripts/test_tracking_auto.py"""
from __future__ import annotations

import copy
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import types
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tracking_auto as auto  # noqa: E402


def exams(kind="naesin", ids=("가고1_2026_1학기중간",), **more):
    return {"version": 1, "builtAt": "옛날", "kind": kind, "subjects": ["synergy-algebra"], "units": ["지수", "로그"], "types": [["가-1", "첫 유형", 0], ["가-2", "둘째 유형", 1]],
            "exams": [{"id": i, "image": f"{kind}/twin/{i}/", "problems": [[1, 0, 0, 0, 1, "주제", "3", "", "01.png"], [2, 0, 1, 1, 2, "주제", "4", "", "02.png"]]} for i in ids], "texts": {}, **more}


def subject(books=("synergy-algebra",), count=3):
    return {"version": 1, "builtAt": "옛날", "subject": "대수", "units": ["지수", "로그"], "types": [["가-1", "첫 유형", 0], ["가-2", "둘째 유형", 1]],
            "sources": [{"textbook": b, "name": b, "kind": "시너지", "imageBase": ""} for b in books],
            "problems": [[s, f"{n:04d}", n, n % 2, n % 2, 1, 1, "주제", "답", ""] for s in range(len(books)) for n in range(1, count + 1)], "prescriptions": {"가-1": {"why": ["글"]}}}


def practice(count=4):
    """원본 count 개(1번은 변형 하나, 2번은 '문제 오류'가 될 것). 유형 가-1·가-2"""
    items = [[f"B:syn-alg:{n:04d}", "", n % 2, 1, "B", f"synergy-algebra/{n:04d}", "", f"시너지 대수 {n:04d}번"] for n in range(1, count + 1)]
    return {"version": 1, "builtAt": "옛날", "subject": "대수", "types": ["가-1", "가-2"], "items": [*items, ["B:syn-alg:0002:V:x", "B:syn-alg:0002", 0, 2, "B", "", "", ""]]}


def school(ids=("비상_대수_변형1",), twin="T:tb-bs-alg:01001:V:옛", count=2):
    """교과서변형: 그림 대신 글, 그림 파일 자리에 트윈 문항 id"""
    return {**exams("tb"), "exams": [{"id": i, "image": "", "problems": [[1000 + n, 0, n % 2, n % 2, 1, "", "3", "", f"{twin}{n}"] for n in range(1, count + 1)], "parts": [["지수", [*range(1001, 1001 + count)]]]} for i in ids],
            "texts": {f"tb/{i}/{1000 + n}": f"{twin} 글" for i in ids for n in range(1, count + 1)}}


def base():
    return {**{n: subject() for n in auto.FILES}, "exams-naesin": exams(), "exams-mock": exams("mock", ("고3_2026-09_모평",)), **{n: practice() for n in auto.PRACTICE}, "exams-tb": school()}


class R2:
    def __init__(self, files):
        self.files = {f"tracking/index/{k}.json": json.dumps(v, ensure_ascii=False).encode() for k, v in files.items()}
        self.puts, self.on_get = [], None

    def get_object(self, Bucket, Key):
        if self.on_get:
            self.on_get(Key)
        if Key not in self.files:
            from botocore.exceptions import ClientError
            raise ClientError({"Error": {"Code": "NoSuchKey"}}, "GetObject")
        return {"Body": io.BytesIO(self.files[Key])}

    def put_object(self, Bucket, Key, Body, ContentType):
        self.puts.append(Key.split("/")[-1][:-5])
        self.files[Key] = Body

    def now(self, name):
        return json.loads(self.files[f"tracking/index/{name}.json"])


class AutoTest(unittest.TestCase):
    def go(self, live, new, *argv, prepare=None, notes=None):
        """가짜 R2 와 가짜 만들기로 한 번 돌린다. 끝난 뒤 self.report 에 결과, self.used 에 유사문제 목록을 만들 때 쓴 색인"""
        r2 = R2(live)
        if prepare:
            prepare(r2)
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "한번"

            def make(cmd, **_):
                if "-e" in cmd:
                    return types.SimpleNamespace(returncode=0, stdout=json.dumps({"syn-alg": "algebra", "goj-cm2": "common-math-2"}), stderr="")
                out = Path(cmd[cmd.index("--out") + 1])
                out.mkdir(parents=True, exist_ok=True)
                made = {**{n: v for n, v in new.items() if n in auto.INDEXES}, "_빠진것": []}
                if "tracking_practice" in cmd[1]:
                    made = {**{n: new[n] for n in (*auto.PRACTICE, *auto.SCHOOL) if n in new}, "_유사문제알림": notes or {"기다림": {}, "문제오류": []}}
                    self.used = {f.stem: json.loads(f.read_bytes()) for f in Path(cmd[cmd.index("--index") + 1]).iterdir()}
                for name, value in made.items():
                    (out / f"{name}.json").write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
                return types.SimpleNamespace(returncode=0, stdout="", stderr="")

            with mock.patch.object(auto, "ROOT", Path(tmp)), mock.patch.object(auto.subprocess, "run", make), mock.patch.object(auto, "twin_index", lambda go: {"판정": "그대로"}), mock.patch.object(auto, "twin_site", lambda f: (f / "트윈", {"커밋": "", "확인": ""})), \
                    mock.patch.object(auto, "PRACTICE_LEAST", 3), \
                    mock.patch.dict(sys.modules, {"storage_backend": types.SimpleNamespace(r2_client=lambda: r2)}), mock.patch.dict(os.environ, {"R2_BUCKET": "시험"}), mock.patch("builtins.print"):
                folder.mkdir()
                report = self.report = auto.run(auto.arguments(list(argv)), folder)
        return r2, {r["파일"]: r for r in report["색인"]}

    def test_same_is_not_uploaded(self):
        new = base()
        new["algebra"]["builtAt"] = "오늘"
        r2, got = self.go(base(), new, "--실행")
        self.assertEqual((r2.puts, {r["판정"] for r in got.values()}), ([], {"그대로"}))

    def test_new_exam_goes_up_only_with_go(self):
        new = base()
        new["exams-naesin"] = exams(ids=("가고1_2026_1학기중간", "양서고1_2026_2학기중간"))
        r2, got = self.go(base(), new)
        self.assertEqual((r2.puts, got["exams-naesin"]["판정"]), ([], "올릴것"))
        r2, got = self.go(base(), new, "--실행")
        self.assertEqual((r2.puts, got["exams-naesin"]["늘어난자료"], got["exams-naesin"]["확인"]), (["exams-naesin"], {"naesin/양서고1_2026_2학기중간": 2}, "다시 받아 바이트 일치"))

    def test_changed_file_stops_but_others_go(self):
        new = base()
        new["exams-naesin"] = exams(ids=("가고1_2026_1학기중간", "나고1_2026_1학기중간"))
        new["exams-mock"]["exams"][0]["problems"][0][4] = 3
        r2, got = self.go(base(), new, "--실행")
        self.assertEqual((r2.puts, got["exams-mock"]["판정"]), (["exams-naesin"], "멈춤"))
        self.assertEqual(got["exams-mock"]["바뀐목록"], [{"문항": "mock/고3_2026-09_모평/0001", "칸": "난이도", "전": 1, "후": 3}])
        r2, _ = self.go(base(), new, "--실행", "--바뀜허락")
        self.assertEqual(sorted(r2.puts), ["exams-mock", "exams-naesin"])

    def test_every_field_change_stops(self):
        for at, value in ((2, 1), (3, 1), (4, 4), (5, "다른 주제"), (6, "5"), (7, "synergy-algebra/0001"), (8, "09.png")):
            new = base()
            new["exams-naesin"]["exams"][0]["problems"][0][at] = value
            _, got = self.go(base(), new, "--실행")
            self.assertEqual(got["exams-naesin"]["판정"], "멈춤", at)
        for at, value in ((3, 1 - 1), (4, 0), (5, 4), (6, 0), (7, "다른 주제"), (8, "다른 답"), (9, "x.png")):
            new = base()
            new["algebra"]["problems"][0][at] = value
            _, got = self.go(base(), new, "--실행")
            self.assertEqual(got["algebra"]["판정"], "멈춤", at)
        for change in (lambda x: x["problems"].pop(), lambda x: x["prescriptions"]["가-1"]["why"].append("더"), lambda x: x["types"][0].__setitem__(1, "새 이름")):
            new = base()
            change(new["algebra"])
            _, got = self.go(base(), new, "--실행")
            self.assertEqual(got["algebra"]["판정"], "멈춤")

    def test_add_only_keeps_live_values(self):
        live, new = base(), base()
        new["exams-naesin"] = exams(ids=("가고1_2026_1학기중간", "나고1_2026_1학기중간"), units=["새 단원", "지수", "로그"], types=[["나-1", "새 유형", 0], ["가-1", "고친 이름", 1], ["가-2", "둘째 유형", 2]])
        for e in new["exams-naesin"]["exams"]:
            for p in e["problems"]:
                p[2], p[3] = p[2] + 1, p[3] + 1
        new["exams-naesin"]["exams"][0]["problems"][0][4:7] = [4, "바뀐 주제", "9"]
        new["exams-naesin"]["exams"][1]["problems"][0][2:4] = [0, 0]
        r2, got = self.go(live, new, "--실행", "--더하기만")
        self.assertEqual((r2.puts, got["exams-naesin"]["바뀜"]), (["exams-naesin"], 4))
        now, old = auto.flat(r2.now("exams-naesin")), auto.flat(live["exams-naesin"])
        self.assertEqual({k: now[k] for k in old}, old)
        self.assertEqual((len(now), now["naesin/나고1_2026_1학기중간/0001"]["유형이름"], now["naesin/나고1_2026_1학기중간/0001"]["단원"]), (4, "새 유형", "새 단원"))

    def test_add_only_subject_and_removed(self):
        live, new = base(), base()
        new["algebra"] = subject(count=5)
        new["algebra"]["problems"] = new["algebra"]["problems"][1:]
        new["algebra"]["problems"][0][5] = 4
        new["algebra"]["prescriptions"] = {"가-1": {"why": ["고친 글"]}, "가-2": {"why": ["새 글"]}}
        r2, _ = self.go(live, new, "--실행", "--더하기만")
        now, old = auto.flat(r2.now("algebra")), auto.flat(live["algebra"])
        self.assertEqual(({k: now[k] for k in old}, len(now)), (old, 5))
        self.assertEqual(r2.now("algebra")["prescriptions"], {"가-1": {"why": ["글"]}, "가-2": {"why": ["새 글"]}})

    def test_unit_only_numbers(self):
        """단원만 있는 번호: 처음엔 늘어난 것, 다시 만들어도 남고, 메타가 들어오면 통합본이 이긴다"""
        live, new, args = base(), base(), ("--실행", "--더하기만", "--파일", "algebra")
        new["algebra"]["unitOnly"] = {"synergy-algebra": [[8, 0], [9, 1]]}
        r2, got = self.go(live, new, *args)
        row = got["algebra"]
        self.assertEqual((r2.puts, row["늘어난자료"], row["바뀜"], row["없어짐"]), (["algebra"], {"단원만/synergy-algebra": 2}, 0, 0))
        up = {n: r2.now(n) for n in auto.NAMES}
        self.assertEqual(self.go(up, new, *args)[0].puts, [])                     # 두 번째는 할 일 없음
        # 목록을 모르는 옛 도구로 만든 것처럼 빠져 있어도, 단원 차례가 바뀌어도 운영의 단원은 남는다
        grown = base()
        grown["algebra"] = subject(count=4)
        grown["algebra"]["units"] = ["새 단원", "지수", "로그"]
        for p in grown["algebra"]["problems"]:
            p[4] += 1
        for t in grown["algebra"]["types"]:
            t[2] += 1
        r2, got = self.go(up, grown, *args)
        now = auto.flat(r2.now("algebra"))
        self.assertEqual((got["algebra"]["늘어남"], now["단원만/synergy-algebra/0008"], now["단원만/synergy-algebra/0009"]), (1, {"단원": "지수"}, {"단원": "로그"}))
        # 9번 메타가 통합본에 들어옴: 늘어난 것으로 보고 단원만 목록에서는 빠진다
        meta = copy.deepcopy(new)
        meta["algebra"]["problems"].append([0, "0009", 9, 0, 0, 3, 1, "주제", "답", ""])
        meta["algebra"]["unitOnly"] = {"synergy-algebra": [[8, 0]]}
        for extra in (args, ("--실행", "--파일", "algebra")):
            r2, got = self.go(up, meta, *extra)
            now = auto.flat(r2.now("algebra"))
            self.assertEqual((got["algebra"]["늘어남"], got["algebra"]["없어짐"], got["algebra"]["바뀜"]), (1, 0, 0))
            self.assertEqual((now["synergy-algebra/0009"]["단원"], r2.now("algebra")["unitOnly"]), ("지수", {"synergy-algebra": [[8, 0]]}))
        # 단원이 바뀌거나 없어진 것은 바뀐 것으로 잡힌다
        new["algebra"]["unitOnly"] = {"synergy-algebra": [[8, 1]]}
        _, got = self.go(up, new, "--실행", "--파일", "algebra")
        self.assertEqual((got["algebra"]["판정"], got["algebra"]["바뀜"], got["algebra"]["없어짐"]), ("멈춤", 1, 1))

    def test_new_book_needs_permission(self):
        new = base()
        new["algebra"] = subject(("synergy-algebra", "gojaengi-algebra"))
        r2, got = self.go(base(), new, "--실행", "--더하기만")
        self.assertEqual((r2.puts, got["algebra"]["판정"], got["algebra"]["새교재"]), ([], "멈춤", ["gojaengi-algebra"]))
        r2, _ = self.go(base(), new, "--실행", "--새교재허락")
        self.assertEqual(r2.puts, ["algebra"])

    def test_only_named_file(self):
        new = base()
        new["algebra"], new["exams-naesin"] = subject(count=4), exams(ids=("가고1_2026_1학기중간", "나고1_2026_1학기중간"))
        r2, got = self.go(base(), new, "--실행", "--파일", "exams-naesin")
        self.assertEqual((r2.puts, list(got)), (["exams-naesin"], ["exams-naesin"]))

    def test_image_appears(self):
        live = base()
        live["exams-naesin"]["exams"][0]["image"] = ""
        for p in live["exams-naesin"]["exams"][0]["problems"]:
            p[8] = ""
            live["exams-naesin"]["texts"][f"naesin/가고1_2026_1학기중간/{p[0]:04d}"] = "문제 글"
        for extra in ((), ("--더하기만",)):
            r2, got = self.go(live, base(), "--실행", *extra)
            self.assertEqual((r2.puts, got["exams-naesin"]["그림생김"], got["exams-naesin"]["바뀜"]), (["exams-naesin"], 2, 0))

    def test_leader_of_same_problem_stays(self):
        live = base()
        live["exams-naesin"] = exams(ids=("나고1_2026_1학기중간", "다고1_2026_1학기중간"))
        live["exams-naesin"]["exams"][1]["problems"][0][7] = "naesin/나고1_2026_1학기중간/0001"
        new = copy.deepcopy(live)
        new["exams-naesin"] = exams(ids=("가고1_2026_1학기중간", "나고1_2026_1학기중간", "다고1_2026_1학기중간"))
        for i in (1, 2):
            new["exams-naesin"]["exams"][i]["problems"][0][7] = "naesin/가고1_2026_1학기중간/0001"
        r2, got = self.go(live, new, "--실행")
        self.assertEqual((r2.puts, got["exams-naesin"]["바뀜"]), (["exams-naesin"], 0))
        self.assertEqual([e["problems"][0][7] for e in r2.now("exams-naesin")["exams"]], ["naesin/나고1_2026_1학기중간/0001", "", "naesin/나고1_2026_1학기중간/0001"])

    def test_someone_else_uploaded_meanwhile(self):
        new, seen = base(), []
        new["algebra"] = subject(count=4)

        def prepare(r2):
            def on_get(key):
                if key.endswith("/algebra.json"):
                    seen.append(key)
                    if len(seen) == 2:
                        r2.files[key] += b" "
            r2.on_get = on_get
        r2, got = self.go(base(), new, "--실행", prepare=prepare)
        self.assertEqual((r2.puts, got["algebra"]["판정"]), ([], "멈춤"))

    # ── 유사문제 목록 ──

    def grown(self):
        """새 원본 둘(하나는 새 유형)과 새 변형, 있던 1번은 난이도가 바뀌고 3번은 없어진 새 목록. 유형 차례도 뒤바뀜"""
        new = practice(4)
        new["types"] = ["나-1", "가-2", "가-1"]
        for i in new["items"]:
            i[2] = 2 - i[2]
        new["items"][0][3] = 4
        new["items"] = [i for i in new["items"] if i[0] != "B:syn-alg:0003"]
        new["items"] += [["N:x1-2027-1mid:01", "", 0, 1, "N", "naesin/새고1_2027_1학기중간/0001", "", "새고 1번"], ["N:x1-2027-1mid:01:V:a", "N:x1-2027-1mid:01", 0, 1, "N", "", "", ""], ["T:tb-new:1", "", 1, 1, "T", "", "", "새출판 대수 1쪽 1번"]]
        return new

    def test_practice_adds_only_new_items(self):
        live, new = base(), base()
        new["practice-algebra"] = self.grown()
        r2, got = self.go(live, new, "--실행", "--더하기만", "--파일", "practice")
        row = got["practice-algebra"]
        self.assertEqual((r2.puts, row["늘어남"], row["바뀜"], row["없어짐"], row["확인"]), (["practice-algebra"], 3, 1, 1, "다시 받아 바이트 일치"))
        self.assertEqual(row["늘어난자료"], {"유사문제/대수 새고1_2027_1학기중간": 1, "유사문제/대수 새고1_2027_1학기중간 변형": 1, "유사문제/대수 새출판 교과서": 1})
        now, old = auto.flat(r2.now("practice-algebra")), auto.flat(live["practice-algebra"])
        self.assertEqual({k: now[k] for k in old}, old)
        self.assertEqual((now["N:x1-2027-1mid:01"]["유형코드"], now["T:tb-new:1"]["유형코드"], r2.now("practice-algebra")["types"]), ("나-1", "가-2", ["가-1", "가-2", "나-1"]))
        # 두 번째는 할 일이 없다(바뀐 것·없어진 것은 목록으로만)
        again, got = self.go({n: r2.now(n) for n in auto.NAMES}, new, "--실행", "--더하기만", "--파일", "practice")
        self.assertEqual((again.puts, got["practice-algebra"]["판정"], got["practice-algebra"]["바뀐목록"][0]["칸"]), ([], "그대로", "난이도"))

    def test_practice_follows_the_index_that_goes_up(self):
        live, new = base(), base()
        new["exams-naesin"] = exams(ids=("가고1_2026_1학기중간", "새고1_2027_1학기중간"))
        new["exams-naesin"]["exams"][0]["problems"][0][4] = 4   # 운영과 다른 값은 목록 만들 때도 쓰지 않는다
        new["algebra"] = subject(count=9)                        # 이번에 안 올릴 색인은 지금 운영 것
        new["practice-algebra"] = self.grown()
        r2, _ = self.go(live, new, "--실행", "--더하기만", "--파일", "exams-naesin", "practice")
        self.assertEqual(r2.puts, ["exams-naesin", "practice-algebra"])
        self.assertEqual((self.used["exams-naesin"], self.used["algebra"]), (r2.now("exams-naesin"), live["algebra"]))

    def test_practice_waits_when_index_fails(self):
        live, new, seen = base(), base(), []
        new["exams-naesin"], new["practice-algebra"] = exams(ids=("가고1_2026_1학기중간", "새고1_2027_1학기중간")), self.grown()

        def prepare(r2):
            def on_get(key):
                if key.endswith("exams-naesin.json"):
                    seen.append(key)
                    if len(seen) == 2:
                        r2.files[key] += b" "
            r2.on_get = on_get
        r2, got = self.go(live, new, "--실행", "--더하기만", "--파일", "exams-naesin", "practice", prepare=prepare)
        self.assertEqual((r2.puts, got["exams-naesin"]["판정"], got["practice-algebra"]["판정"]), ([], "멈춤", "멈춤"))

    def test_practice_leader_stays(self):
        live, new = base(), base()
        live["practice-algebra"]["items"] += [["N:b:1", "", 0, 1, "N", "naesin/나고/0001", "", "나"], ["N:c:1", "", 0, 1, "N", "naesin/다고/0001", "naesin/나고/0001", "다"]]
        new["practice-algebra"]["items"] += [["N:a:1", "", 0, 1, "N", "naesin/가고/0001", "", "가"], ["N:b:1", "", 0, 1, "N", "naesin/나고/0001", "naesin/가고/0001", "나"], ["N:c:1", "", 0, 1, "N", "naesin/다고/0001", "naesin/가고/0001", "다"]]
        r2, got = self.go(live, new, "--실행", "--더하기만", "--파일", "practice")
        now = auto.flat(r2.now("practice-algebra"))
        self.assertEqual((got["practice-algebra"]["바뀜"], [now[k]["같은문제"] for k in ("N:a:1", "N:b:1", "N:c:1")]), (0, ["naesin/나고/0001", "", "naesin/나고/0001"]))

    def test_wrong_problem_is_listed_and_dropped_only_with_permission(self):
        live, new = base(), base()
        new["practice-algebra"]["items"] = [[*i[:7], "시너지 대수 0002번 변형"] if i[1] else i for i in new["practice-algebra"]["items"] if i[0] != "B:syn-alg:0002"]
        notes = {"기다림": {"naesin/늦은고1_2027_1학기중간": 20}, "문제오류": [{"과목": "대수", "id": "B:syn-alg:0002", "이름": "시너지 대수 0002번"}]}
        wrong = ("practice-algebra", "--실행", "--더하기만", "--파일", "practice-algebra")
        r2, got = self.go(live, new, *wrong[1:], notes=notes)
        self.assertEqual((r2.puts, got[wrong[0]]["판정"], got[wrong[0]]["문제오류"], got[wrong[0]]["바뀜"]), ([], "그대로", ["시너지 대수 0002번"], 0))
        self.assertEqual(self.report["빠진것"][0]["name"], "naesin/늦은고1_2027_1학기중간")
        with self.assertRaises(SystemExit):
            self.go(live, new, *wrong[1:], "--오류문항빼기", "2", notes=notes)
        r2, got = self.go(live, new, *wrong[1:], "--오류문항빼기", "1", notes=notes)
        now, old = auto.flat(r2.now(wrong[0])), auto.flat(live[wrong[0]])
        self.assertEqual((r2.puts, got[wrong[0]]["뺌"], old.keys() - now.keys()), ([wrong[0]], ["시너지 대수 0002번"], {"B:syn-alg:0002"}))
        self.assertEqual(now, {k: v for k, v in old.items() if k in now})      # 변형의 이름까지 그대로
        self.assertEqual(r2.now(wrong[0])["items"][-1][7], "시너지 대수 0002번 변형")
        # 오류가 고쳐져 원본이 돌아오면 새 문항으로 다시 들어온다
        r2, got = self.go({n: r2.now(n) for n in auto.NAMES}, base(), *wrong[1:])
        self.assertEqual((got[wrong[0]]["늘어남"], got[wrong[0]]["바뀜"]), (1, 0))

    def test_textbook_grows_and_follows_twin(self):
        """새 교과서는 오답입력에도 저절로. 변형 글을 고쳐 트윈 id 가 바뀌면 있던 번호의 id 와 글만 따라가고 유형·난이도는 운영 값 그대로"""
        live, new = base(), base()
        new["exams-tb"] = school(("비상_대수_변형1", "새출판_대수_변형1"), twin="T:tb-bs-alg:01001:V:새")
        new["exams-tb"]["exams"][0]["problems"][0][4] = 3
        r2, got = self.go(live, new, "--실행", "--더하기만", "--교재", "tb-new-alg")
        row, now = got["exams-tb"], r2.now("exams-tb")
        self.assertEqual((r2.puts, row["늘어난자료"], row["트윈따라감"], row["바뀜"]), (["exams-tb"], {"tb/새출판_대수_변형1": 2}, 2, 1))
        first = now["exams"][0]["problems"][0]
        self.assertEqual((first[4], first[8], now["texts"]["tb/비상_대수_변형1/1001"], now["exams"][0]["parts"]), (1, "T:tb-bs-alg:01001:V:새1", "T:tb-bs-alg:01001:V:새 글", [["지수", [1001, 1002]]]))
        r2, got = self.go({n: r2.now(n) for n in auto.NAMES}, new, "--실행", "--더하기만", "--교재", "tb-new-alg")
        self.assertEqual((r2.puts, got["exams-tb"]["판정"]), ([], "그대로"))
        same_but_id = {**base(), "exams-tb": school(twin="새")}
        self.assertEqual(self.go(live, same_but_id, "--실행")[0].puts, ["exams-tb"], "id 만 바뀐 것은 허락 없이")
        self.assertEqual(self.go(live, same_but_id, "--실행", "--더하기만", "--파일", "practice")[0].puts, ["exams-tb"], "내신을 올릴 때도 함께 따라간다")
        del live["exams-tb"]
        r2, got = self.go(live, same_but_id, "--실행", "--더하기만", "--파일", "practice")
        self.assertEqual((r2.puts, "exams-tb" in got), ([], False), "아직 R2 에 없으면 건드리지 않음")

    def test_textbook_trouble_does_not_stop_practice(self):
        live, new = base(), base()
        new["practice-algebra"] = self.grown()
        del new["exams-tb"]
        r2, got = self.go(live, new, "--실행", "--더하기만", "--교재", "tb-new-alg", notes={"기다림": {}, "문제오류": [], "교과서변형": "이름 모양을 모름"})
        self.assertEqual((r2.puts, got["exams-tb"]["판정"]), (["practice-algebra"], "멈춤"))
        self.assertIn("이름 모양을 모름", got["exams-tb"]["까닭"])
        new["exams-tb"] = school(count=3)
        new["exams-tb"]["exams"][0]["problems"][0][4] = 3  # 늘어난 것과 바뀐 것이 섞임
        r2, got = self.go(live, new, "--실행", "--더하기만", "--파일", "practice")
        self.assertEqual((r2.puts, got["exams-tb"]["판정"]), (["practice-algebra"], "멈춤"))
        self.assertIn("문항이 늘었습니다", got["exams-tb"]["까닭"])

    def test_book_chooses_files(self):
        live, new = base(), base()
        new["algebra"], new["practice-algebra"], new["common-math-1"] = subject(count=4), self.grown(), subject(count=5)
        r2, got = self.go(live, new, "--실행", "--더하기만", "--교재", "syn-alg")
        self.assertEqual((r2.puts, list(got)), (["algebra", "practice-algebra"], ["algebra", *auto.PRACTICE, "exams-tb"]))
        r2, got = self.go(live, new, "--실행", "--더하기만", "--교재", "tb-new")
        self.assertEqual((r2.puts, list(got)), (["practice-algebra"], [*auto.PRACTICE, "exams-tb"]))
        with self.assertRaisesRegex(SystemExit, "처음 들어오는 책"):
            self.go(live, new, "--더하기만", "--교재", "new-book")


class TwinVersionTest(unittest.TestCase):
    """운영에 뜬 판만 읽는지: 진짜 git 저장소를 임시로 만들어 본다"""

    def pick(self, mark):
        answer = mock.MagicMock()
        answer.__enter__.return_value.read.return_value = b"User-agent: *\nDisallow: /\n" + (f"# build {mark}\n".encode() if mark else b"")
        with mock.patch.object(auto.urllib.request, "urlopen", lambda *_, **__: answer):
            return auto.live_commit(self.site)[0]

    def test_mark(self):
        def git(*args):
            return subprocess.run(["git", "-C", str(self.site), "-c", "user.name=시험", "-c", "user.email=t@t", "-c", "core.autocrlf=false", *args], check=True, capture_output=True, text=True).stdout.strip()

        def commit(text, code):
            for name, value in {**dict.fromkeys(auto.MARK_FILES, text), "deploy/build-static.mjs": code}.items():
                (self.site / name).parent.mkdir(exist_ok=True)
                (self.site / name).write_text(value, encoding="utf-8", newline="\n")
            git("add", "."), git("commit", "-q", "-m", text), git("update-ref", "refs/remotes/origin/main", "HEAD")
            lines = "".join(f"{n}:{hashlib.sha256(text.encode()).hexdigest()}\n" for n in auto.MARK_FILES)
            return git("rev-parse", "HEAD"), hashlib.sha256(lines.encode()).hexdigest()[:32]

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            self.site = Path(tmp)
            git("init", "-q")
            plain, _ = commit("처음", "옛 빌드")
            self.assertEqual(self.pick(None), plain)                # 지문이 없던 때
            one, mark = commit("하나", "`# build ${x}`")
            self.assertEqual(self.pick(mark), one)
            commit("둘(아직 배포 전)", "`# build ${x}`")
            self.assertEqual(self.pick(mark), one)                  # push 만 된 새 판은 읽지 않는다
            for odd in (None, "0" * 32):
                with self.assertRaises(SystemExit):
                    self.pick(odd)


if __name__ == "__main__":
    unittest.main()
