"""진짜 메타와 트윈 자료의 사본에 가짜 새 시험·교재 문항을 넣어 처음부터 끝까지 돌려 본다(가짜 R2, 2~3분).

  python -X utf8 scripts/test_tracking_auto_real.py

원본은 읽기만 한다. 사본은 output/ 아래에 이음(하드링크)으로 만들고, 고칠 때는 새 파일로 바꿔 놓아 원본에 쓰이지 않는다. 끝나면 지운다.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import types
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tracking_auto as auto  # noqa: E402
from test_tracking_auto import R2  # noqa: E402

META = Path("D:/메타통일/통합본")
EXAM, SLUG, FOLDER = "가짜고1_2027_1학기중간", "fake1-2027-1mid", "가짜고_2027_1학기중간"
MODEL = "양서고1_2026_2학기중간"        # 본뜰 시험(공통수학2)
BOOK = (19, 20, 21)                     # 새로 들어온 셈 칠 고쟁이 공통수학2 번호


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def put(path: Path, value) -> None:
    """이음을 끊고 새 파일로 쓴다(원본 보호)"""
    path.unlink(missing_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")


@unittest.skipUnless(META.exists() and Path("D:/변형문제/site").exists(), "이 컴퓨터에 메타통일·변형문제 폴더가 없음")
class RealTest(unittest.TestCase):
    def setUp(self):
        (auto.ROOT / "output").mkdir(exist_ok=True)
        self.tmp = Path(tempfile.mkdtemp(prefix="진짜시험_", dir=auto.ROOT / "output"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.meta = self.tmp / "통합본"
        shutil.copytree(META, self.meta, copy_function=os.link, ignore=shutil.ignore_patterns("_기록"))
        self.site, _ = auto.twin_site(self.tmp)
        self.r2, self.turn = R2({}), 0

    def shard(self, change) -> None:
        path = self.site / "find" / "s" / "cm2.json"
        whole = read(path)
        change(whole["originals"])
        put(path, whole)

    def go(self, *argv):
        self.turn += 1
        folder = self.tmp / f"{self.turn}번째"
        folder.mkdir()
        env = {"META_UNIFIED": str(self.meta), "TWIN_SITE": str(self.site), "R2_BUCKET": "시험"}
        self.r2.puts.clear()
        # 진짜 저장소 파일(data/tracking, 손풀이 목록)은 쓰지 않는다
        real = auto.ROOT
        with mock.patch.dict(os.environ, env), mock.patch.dict(sys.modules, {"storage_backend": types.SimpleNamespace(r2_client=lambda: self.r2)}), \
                mock.patch.object(auto, "twin_index", lambda go: {"판정": "그대로"}), mock.patch.object(auto, "node", lambda f, log, script, *a, site: NODE(real, f, log, script, *a, site=site)), \
                mock.patch.object(auto, "ROOT", self.tmp), mock.patch.object(auto, "book_files", lambda keys, go=auto.book_files: self.with_root(real, go, keys)), mock.patch("builtins.print"):
            report = auto.run(auto.arguments(list(argv)), folder)
        return {r["파일"]: r for r in report["색인"]}, report

    @staticmethod
    def with_root(root, go, *args):
        with mock.patch.object(auto, "ROOT", root):
            return go(*args)

    def first(self) -> None:
        """지금 자료로 만든 것을 '운영'이라 치고 가짜 R2 에 둔다"""
        out = self.tmp / "운영"
        env = {"META_UNIFIED": str(self.meta)}
        with mock.patch.dict(os.environ, env):
            auto.node(self.tmp, "색인", "tracking_index.mjs", "--out", str(out), site=self.site)
            auto.node(self.tmp, "목록", "tracking_practice.mjs", str(self.site), "--index", str(out), "--out", str(out), site=self.site)
        for name in auto.NAMES:
            self.r2.files[f"tracking/index/{name}.json"] = (out / f"{name}.json").read_bytes()

    def everything(self):
        return {name: auto.flat(self.r2.now(name)) for name in auto.NAMES}

    def test_new_exam_and_book(self):
        books = self.meta / "공통수학2" / "고쟁이"
        metas = {n: read(books / f"고쟁이공통수학2-{n:04d}.json") for n in BOOK}
        for n in BOOK:
            (books / f"고쟁이공통수학2-{n:04d}.json").unlink()
        ids, later = {f"G:goj-cm2:{n:04d}" for n in BOOK}, []
        self.shard(lambda o: (later.extend(x for x in o if x["id"] in ids), o.__setitem__(slice(None), [x for x in o if x["id"] not in ids])))
        self.assertEqual(len(later), 3)
        self.first()
        before = self.everything()

        # 트윈에만 먼저 올라가고 통합본에는 아직 없는 새 시험: 넣지 않고 기다린다
        exams = self.meta / "공통수학2" / "내신"
        models = [read(exams / f"{MODEL}-{n:02d}.json") for n in (1, 2)]
        slug = next(x for x in read(self.site / "find" / "s" / "cm2.json")["originals"] if x["source_id"].startswith("내신:양서고_2026_2학기중간:"))["id"].split(":")[1]

        def add(originals):
            for n in (1, 2):
                old = next(x for x in originals if x["id"] == f"N:{slug}:{n:02d}")
                originals.append({**old, "id": f"N:{SLUG}:{n:02d}", "source_id": f"내신:{FOLDER}:고1:{n:02d}", "img": f"/api/naesin-img?e={SLUG}&f=q{n:02d}.png", "label": f"2027 가짜고 고1 1학기 중간고사 {n}번"})
        self.shard(add)
        put(self.site / "naesin-r2-exams.json", [*read(self.site / "naesin-r2-exams.json"), SLUG])
        parent = f"N:{SLUG}:01"
        variant = next(v for v in read(next((self.site / "find" / "v").glob("tb-*-cm2-u01.json")))["variants"])
        put(self.site / "find" / "v" / f"{SLUG}.json", {"variants": [{**variant, "id": f"{parent}:V:fake", "parent_id": parent}]})
        got, report = self.go("--실행", "--더하기만", "--파일", "exams-naesin", "practice")
        self.assertEqual((self.r2.puts, [x["name"] for x in report["빠진것"] if "가짜고" in x["name"]]), ([], [f"naesin/{EXAM}"]))

        # 통합본에도 들어옴 + 있던 문항 하나는 난이도가 바뀜
        for n, m in zip((1, 2), models):
            put(exams / f"{EXAM}-{n:02d}.json", {**m, "문항ID": f"{EXAM}-{n:02d}", "그림파일": f"D:/변형문제/data/내신/{FOLDER}/고1/문제/{n:02d}.png"})
        changed = {**models[0], "난이도": "최상"}
        self.assertNotEqual(models[0]["난이도"], "최상")
        put(exams / f"{MODEL}-01.json", changed)
        self.shard(lambda o: next(x for x in o if x["id"] == f"N:{slug}:01").update(level="최상"))
        got, _ = self.go("--실행", "--더하기만", "--파일", "exams-naesin", "practice")
        self.assertEqual(self.r2.puts, ["exams-naesin", "practice-common-math-2"])
        self.assertEqual((got["exams-naesin"]["늘어난자료"], got["exams-naesin"]["바뀜"]), ({f"naesin/{EXAM}": 2}, 1))
        self.assertEqual(got["practice-common-math-2"]["늘어난자료"], {f"유사문제/공통수학2 {EXAM}": 2, f"유사문제/공통수학2 {EXAM} 변형": 1})
        now = self.everything()
        for name in auto.NAMES:
            self.assertEqual({k: now[name].get(k) for k in before[name]}, before[name], name)   # 있던 것은 바뀐 난이도까지 그대로
        item = now["practice-common-math-2"][parent]
        self.assertEqual((item["키"], now["exams-naesin"][item["키"]]["그림"]), (f"naesin/{EXAM}/0001", f"naesin/twin/{SLUG}/q01.png"))
        self.assertEqual(now["practice-common-math-2"][f"{parent}:V:fake"]["이름"], "2027 가짜고 고1 1학기 중간고사 1번 변형")
        self.go("--실행", "--더하기만", "--파일", "exams-naesin", "practice")
        self.assertEqual(self.r2.puts, [])

        # 교재 문항 셋이 새로 들어옴
        for n in BOOK:
            put(books / f"고쟁이공통수학2-{n:04d}.json", metas[n])
        self.shard(lambda o: o.extend(later))
        before = now
        got, _ = self.go("--실행", "--더하기만", "--교재", "goj-cm2")
        self.assertEqual(self.r2.puts, ["common-math-2", "practice-common-math-2"])
        self.assertEqual((got["common-math-2"]["늘어난자료"], got["practice-common-math-2"]["늘어난자료"]), ({"gojaengi-common-math-2": 3}, {"유사문제/공통수학2 고쟁이": 3}))
        now = self.everything()
        for name in auto.NAMES:
            self.assertEqual({k: now[name].get(k) for k in before[name]}, before[name], name)
        self.go("--실행", "--더하기만", "--교재", "goj-cm2")
        self.assertEqual(self.r2.puts, [])


NODE = lambda root, *args, site: RealTest.with_root(root, lambda *a: REAL_NODE(*a, site=site), *args)  # noqa: E731
REAL_NODE = auto.node

if __name__ == "__main__":
    unittest.main()
