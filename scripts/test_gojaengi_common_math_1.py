"""고쟁이 공통수학1 시험: 정답표 찍기, 등록 자리, R2 올리기·되돌리기(가짜 저장소). 인터넷을 쓰지 않는다.

  python scripts/test_gojaengi_common_math_1.py
"""
from __future__ import annotations

from contextlib import redirect_stdout
import hashlib
from io import BytesIO, StringIO
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest import mock
import urllib.error

from PIL import Image
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]
from api import generate
import fix_gojaengi_common_math_2_answers as fix_cm2
import upload_gojaengi_common_math_1 as up

BOOK = up.BOOK
ANSWERS = {int(k): v for k, v in json.loads(up.ANSWERS.read_text(encoding="utf-8")).items()}
LONG = [n for n, v in ANSWERS.items() if len(v) > 4]
_buffer = BytesIO()
Image.new("RGB", (up.WIDTHS[0], 100), "white").save(_buffer, "PNG")
PNG = _buffer.getvalue()


def answer_text(numbers: list[int]) -> str:
    data = generate.create_pdf("견본", "1학년", [(n, PNG) for n in numbers], {n: ANSWERS[n] for n in numbers}, BOOK)
    pages = PdfReader(BytesIO(data)).pages
    return "".join("".join((page.extract_text() or "").split()) for page in pages[1 + (len(numbers) + 3) // 4:])


class FakeR2:
    def __init__(self, page=700):
        self.store, self.page, self.writes = {}, page, 0

    def list_objects_v2(self, Bucket, Prefix, ContinuationToken=""):
        keys = [k for k in sorted(self.store) if k.startswith(Prefix) and k > ContinuationToken]
        part = keys[:self.page]
        return {"Contents": [{"Key": k, "Size": len(self.store[k]), "ETag": f'"{hashlib.md5(self.store[k]).hexdigest()}"'} for k in part],
                "IsTruncated": len(keys) > len(part), "NextContinuationToken": part[-1] if part else ""}

    def get_object(self, Bucket, Key):
        return {"Body": BytesIO(self.store[Key])}

    def put_object(self, Bucket, Key, Body, ContentType):
        self.writes += 1
        self.store[Key] = Body

    def delete_object(self, Bucket, Key):
        self.writes += 1
        del self.store[Key]


class AnswerTest(unittest.TestCase):
    def setUp(self):
        generate.clear_caches()

    def test_answers_from_storage_and_local_copy(self):
        raw = up.ANSWERS.read_bytes()
        with mock.patch.object(generate, "request_bytes", return_value=raw) as fetch:
            self.assertEqual(generate.load_quick_answers("https://x", "k", "b", BOOK), ANSWERS)
        self.assertTrue(fetch.call_args[0][0].endswith(f"/b/{BOOK}/answers.json"))
        generate.clear_caches()
        missing = urllib.error.HTTPError("u", 404, "x", {}, None)
        with mock.patch.object(generate, "request_bytes", side_effect=missing), redirect_stdout(StringIO()):
            self.assertEqual(generate.load_quick_answers("https://x", "k", "b", BOOK), ANSWERS)
        self.assertEqual((len(ANSWERS), ANSWERS[295], ANSWERS[320]), (895, "③, ④", "α=3/2, β=-1/2"))

    def test_every_long_answer_is_printed_whole(self):
        # 2칸(24문항까지)·3칸(48)·4칸(60) 정답표 모두에서 긴 정답이 잘리지(…) 않는다
        filler = [n for n in ANSWERS if n not in LONG]
        for size in (12, 48, 60):
            for start in range(0, len(LONG), size):
                numbers = LONG[start:start + size]
                numbers += filler[:size - len(numbers)]
                text = answer_text(numbers)
                self.assertNotIn("…", text)
                for number in numbers:
                    # ⁴ 는 글꼴에 없어 작은 4 로 찍는다
                    self.assertIn("".join(ANSWERS[number].split()).replace("⁴", "4"), text, f"{size}문항 표의 {number}번")

    def test_long_answer_breaks_between_pairs(self):
        fits = lambda text: len(text) <= 31
        self.assertEqual(generate.split_long_answer(ANSWERS[532], fits), ["x=1, y=1 또는 x=-3/5, y=1/5", "또는 x=0, y=-1"])
        self.assertEqual(generate.split_long_answer(ANSWERS[239], fits), ["⑴ a=0, b≠0 ⑵ a=b=0", "⑶ a≠0, b=0"])
        self.assertEqual(generate.split_long_answer(ANSWERS[768], fits), ["1행 (0, 4, 12), 2행 (4, 0, 3),", "3행 (12, 3, 0)"])
        self.assertEqual(generate.split_long_answer("가" * 70, fits), ["가" * 31, "가" * 31, "가" * 8])

    def test_long_answers_never_break_inside_an_expression(self):
        # 긴 식이 끼면 2칸으로 넓혀 소문항·"또는"·쉼표에서만 줄을 바꾼다. 없으면 3·4칸 그대로
        widths = []
        real = generate.lay_out_answer
        def spy(c, text, room):
            result = real(c, text, room)
            widths.append((round(room), result))
            return result
        short = [n for n in ANSWERS if len(ANSWERS[n]) <= 4]
        for numbers in ([5, 162, 167, 171, 173, 176, 179, 239, 340, 482, 532, 768] + short[:48], LONG[:48], LONG[-48:]):
            widths.clear()
            with mock.patch.object(generate, "lay_out_answer", spy):
                answer_text(numbers)
            for _, (size, lines, whole) in widths[-len(numbers):]:
                self.assertTrue(whole, lines)
                self.assertGreaterEqual(size, 7)
        rooms = {}
        for book in (BOOK, "synergy-common-math-2"):
            for numbers in (short[:60], short[:59] + [5]):
                widths.clear()
                with mock.patch.object(generate, "lay_out_answer", spy):
                    generate.create_pdf("견본", "1학년", [(n, PNG) for n in numbers], {n: ANSWERS[n] for n in numbers}, book)
                rooms[book, 5 in numbers] = widths[-1][0]
        self.assertGreater(rooms[BOOK, True], 2 * rooms[BOOK, False])
        self.assertEqual(rooms["synergy-common-math-2", True], rooms[BOOK, False])  # 다른 교재는 칸 수 그대로

    def test_common_math_2_long_answers_are_printed_whole(self):
        # 고쟁이 공통수학2: 빠졌던 분모 10개와 '풀이 참조'였던 24개가 12·48·100문항 정답표에 온전히 찍힌다
        book = "gojaengi-common-math-2"
        answers = {int(k): v for k, v in json.loads(generate.VERIFIED_ANSWER_FILES[book][0].read_text(encoding="utf-8")).items()}
        for step in fix_cm2.STEPS.values():
            for number, (_, new) in step.items():
                self.assertEqual(answers[int(number)], new)
        self.assertEqual(sum(v == "풀이 참조" for v in answers.values()), 17)
        fixed = sorted(int(n) for step in fix_cm2.STEPS.values() for n in step)
        rest = [n for n in answers if n not in fixed]
        for numbers in (fixed[:12], fixed[12:24], fixed[24:], fixed + rest[:14], fixed + rest[:66]):
            data = generate.create_pdf("견본", "1학년", [(n, PNG) for n in numbers], {n: answers[n] for n in numbers}, book)
            pages = PdfReader(BytesIO(data)).pages[1 + (len(numbers) + 3) // 4:]
            text = "".join("".join((page.extract_text() or "").split()) for page in pages)
            self.assertNotIn("…", text)
            for number in set(numbers) & set(fixed):
                self.assertIn(f"{number:04d}" + "".join(answers[number].split()), text)

    def test_no_solution_links(self):
        self.assertNotIn(BOOK, generate.SOLUTION_SOURCES)


class UploadTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        base = Path(self.folder.name)
        for name in ("문제", "해설"):
            (base / name).mkdir()
            for n in range(1, up.TOTAL + 1):
                (base / name / f"{n:04d}.png").write_bytes(PNG)
        shutil.copy(up.ANSWERS, base / "answers.json")
        self.base = base
        self.log = mock.patch.object(up, "LOG", base / "reports" / "log.json")
        self.log.start()
        self.quiet = redirect_stdout(StringIO())
        self.quiet.__enter__()
        self.items = up.plan_files(base, up.ANSWERS)

    def tearDown(self):
        self.quiet.__exit__(None, None, None)
        self.log.stop()
        self.folder.cleanup()

    def test_preview_go_and_rollback(self):
        r2 = FakeR2()
        r2.store["synergy-common-math-1/answers.json"] = b"other book"
        up.upload(r2, "b", self.items, go=False, resume=False)
        self.assertEqual(r2.writes, 0)
        up.upload(r2, "b", self.items, go=True, resume=False)
        self.assertEqual(set(r2.store) - {"synergy-common-math-1/answers.json"}, up.ALLOWED)
        self.assertEqual(len(up.ALLOWED), 1791)
        with self.assertRaises(SystemExit):  # 두 번 올리지 않는다
            up.upload(r2, "b", self.items, go=True, resume=False)
        r2.store[f"{BOOK}/0003.png"] = b"changed later"
        writes = r2.writes
        up.rollback(r2, "b", go=False)
        self.assertEqual(r2.writes, writes)
        up.rollback(r2, "b", go=True)
        self.assertEqual(set(r2.store), {"synergy-common-math-1/answers.json", f"{BOOK}/0003.png"})

    def test_stops_when_any_key_exists(self):
        for resume in (False, True):
            r2 = FakeR2()
            r2.store[f"solutions/{BOOK}/0001.png"] = b"someone else"
            with self.assertRaises(SystemExit):
                up.upload(r2, "b", self.items, go=True, resume=resume)
            self.assertEqual(r2.writes, 0)

    def test_resume_after_a_cut(self):
        r2 = FakeR2()
        r2.store[f"{BOOK}/0001.png"] = PNG
        with self.assertRaises(SystemExit):
            up.upload(r2, "b", self.items, go=True, resume=False)
        up.upload(r2, "b", self.items, go=True, resume=True)
        self.assertEqual((set(r2.store), r2.writes), (up.ALLOWED, 1790))

    def test_changed_answers(self):
        r2 = FakeR2()
        up.upload(r2, "b", self.items, go=True, resume=False)
        table = json.loads(up.ANSWERS.read_text(encoding="utf-8")) | {"31": "43"}
        (self.base / "answers.json").write_bytes(up.dump(table))
        with self.assertRaises(SystemExit):  # 원본이 바뀌었는데 사본이 옛것이면 올리지 않는다
            up.plan_files(self.base, up.ANSWERS)
        copy = self.base / "copy.json"
        copy.write_bytes(up.dump(table))
        item = up.check_copy(up.read_answers(self.base), copy)
        writes = r2.writes
        up.replace_answers(r2, "b", item, go=False)
        self.assertEqual(r2.writes, writes)
        up.replace_answers(r2, "b", item, go=True)
        self.assertEqual((r2.writes, json.loads(r2.store[up.ANSWER_KEY])["31"]), (writes + 1, "43"))
        self.assertEqual(len(list((self.base / "reports").glob("*_before_*.json"))), 1)
        up.rollback(r2, "b", go=True)
        self.assertEqual(r2.store, {})
        (self.base / "answers.json").write_bytes(up.dump(table | {"320": "a=;2#;"}))
        with self.assertRaises(SystemExit):
            up.read_answers(self.base)

    def test_missing_or_bad_picture_stops(self):
        (self.base / "해설" / "0895.png").unlink()
        with self.assertRaises(SystemExit):
            up.plan_files(self.base, up.ANSWERS)


if __name__ == "__main__":
    unittest.main()
