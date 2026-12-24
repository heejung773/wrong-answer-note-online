"""교재 정답 정정 문구(data/answer_corrections.json) 시험. 저장소·인터넷을 쓰지 않는다.

  python scripts/test_answer_corrections.py
"""
from __future__ import annotations

from contextlib import redirect_stdout
from io import BytesIO, StringIO
import json
from pathlib import Path
import re
import sys
import tempfile
import unittest

from PIL import Image
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from api import generate

BOOK = "synergy-probability-statistics"
NOTE = "※ 1527번: 교재 정답(3339)을 3159로 바로잡았습니다."
ANSWERS = {int(k): v for k, v in json.loads(generate.VERIFIED_ANSWER_FILES[BOOK][0].read_text(encoding="utf-8")).items()}
_buffer = BytesIO()
Image.new("RGB", (40, 40), "white").save(_buffer, "PNG")
PNG = _buffer.getvalue()


def make(numbers, answers=None, textbook=BOOK, labels=None) -> PdfReader:
    answers = ANSWERS if answers is None else answers
    data = generate.create_pdf("견본", "2학년", [(n, PNG) for n in numbers], {n: answers[n] for n in numbers}, textbook, labels=labels)
    return PdfReader(BytesIO(data))


def lines(reader: PdfReader) -> list[str]:
    return [line.strip() for page in reader.pages for line in (page.extract_text() or "").splitlines()]


def contents(reader: PdfReader) -> list[bytes]:
    return [page.get_contents().get_data() for page in reader.pages]


def y_positions(page) -> list[tuple[str, float]]:
    found = []
    page.extract_text(visitor_text=lambda text, cm, tm, font, size: found.append((text.strip(), tm[5])) if text.strip() else None)
    return found


class AnswerCorrectionTest(unittest.TestCase):
    def setUp(self):
        self.original = generate.ANSWER_CORRECTIONS_PATH
        self.folder = tempfile.TemporaryDirectory()

    def tearDown(self):
        generate.ANSWER_CORRECTIONS_PATH = self.original
        self.folder.cleanup()

    def use(self, text: str) -> None:
        path = Path(self.folder.name) / "corrections.json"
        path.write_text(text, encoding="utf-8")
        generate.ANSWER_CORRECTIONS_PATH = path

    def test_file_matches_answers(self):
        for book, items in json.loads(self.original.read_text(encoding="utf-8")).items():
            for item in items.values():
                self.assertNotEqual(item["old"], item["new"])
            if book not in generate.VERIFIED_ANSWER_FILES:  # 정답표 json 없이 빠른정답 PDF 를 읽는 교재
                self.assertIn("answer_pages", generate.TEXTBOOKS[book])
                continue
            table = json.loads(generate.VERIFIED_ANSWER_FILES[book][0].read_text(encoding="utf-8"))
            for number, item in items.items():
                self.assertEqual(table[number], item["new"])

    def test_note_printed_once(self):
        self.assertEqual(lines(make([1526, 1527, 1528])).count(NOTE), 1)

    def test_only_on_page_with_the_number(self):
        reader = make([*range(1, 70), 1527])
        pages = [index for index, page in enumerate(reader.pages) if NOTE in (page.extract_text() or "")]
        self.assertEqual(pages, [len(reader.pages) - 1])

    def test_same_as_before_without_number(self):
        for numbers in ([1, 2, 3], list(range(1, 25)), list(range(1, 66))):
            with_file = contents(make(numbers))
            generate.ANSWER_CORRECTIONS_PATH = Path(self.folder.name) / "none.json"
            self.assertEqual(with_file, contents(make(numbers)))
            generate.ANSWER_CORRECTIONS_PATH = self.original

    def test_no_note_when_answer_is_still_old(self):
        text = "\n".join(lines(make([1527], {1527: "3339"})))
        self.assertIn("3339", text)
        self.assertNotIn("바로잡", text)

    def test_other_book_and_labels(self):
        self.assertNotIn("바로잡", "\n".join(lines(make([1527], {1527: "3159"}, "synergy-calculus"))))
        self.assertNotIn("바로잡", "\n".join(lines(make([1527], {1527: "3159"}, labels={1527: "서술형1"}))))

    def test_missing_or_broken_file(self):
        generate.ANSWER_CORRECTIONS_PATH = Path(self.folder.name) / "none.json"
        plain = contents(make([1526, 1527]))
        for text in ("{깨짐", "[]", "null", json.dumps({BOOK: [1]}), json.dumps({BOOK: {"1527": "3159"}}), json.dumps({BOOK: {"1527": {"new": "3159"}}})):
            self.use(text)
            self.assertEqual(contents(make([1526, 1527])), plain, text)

    def test_fits_between_table_and_source(self):
        for count in (1, 23, 24, 48, 60):
            numbers = list(range(1528 - count, 1528))
            page = make(numbers).pages[-1]
            spots = y_positions(page)
            note = next(y for text, y in spots if text == NOTE)
            source = next(y for text, y in spots if text.startswith("출처"))
            table = min(y for text, y in spots if re.fullmatch(r"\d{4}", text))
            self.assertGreater(note, source + 8, count)
            self.assertLess(note, table - 8, count)

    def test_many_and_long_corrections(self):
        numbers = list(range(1, 61))
        answers = {n: "12" if n % 2 else "긴정답" * 30 for n in numbers}
        self.use(json.dumps({BOOK: {str(n): {"old": "7", "new": answers[n]} for n in numbers}}))
        page = make(numbers, answers).pages[-1]
        spots = y_positions(page)
        source = next(y for text, y in spots if text.startswith("출처"))
        self.assertIn("※ 이 밖에도 바로잡은 정답이 더 있습니다.", [text for text, _ in spots])
        self.assertGreater(min(y for text, y in spots if "바로잡" in text), source + 8)
        self.use(json.dumps({BOOK: {"1": {"old": "7", "new": "12"}, "3": {"old": "②", "new": "③"}}}))
        text = lines(make([3, 1], {1: "12", 3: "③"}))
        first = text.index("※ 1번: 교재 정답(7)을 12로 바로잡았습니다.")
        self.assertEqual(text[first + 1], "※ 3번: 교재 정답(②)을 ③으로 바로잡았습니다.")

    def test_pdf_answers_changed_only_when_old_matches(self):
        read = {656: "②", 657: "4", 658: "③"}
        self.assertEqual(generate.apply_answer_corrections("synergy-calculus", read), {656: "②", 657: "3", 658: "③"})
        self.assertEqual(read[657], "4")
        for value, logged in (("5", True), ("④", True), ("3", False)):
            log = StringIO()
            with redirect_stdout(log):
                result = generate.apply_answer_corrections("synergy-calculus", {657: value})
            self.assertEqual(result, {657: value})
            self.assertEqual("not applied" in log.getvalue(), logged)
        with redirect_stdout(StringIO()):
            self.assertEqual(generate.apply_answer_corrections("synergy-calculus", {1: "4"}), {1: "4"})
        self.assertEqual(generate.apply_answer_corrections("olympus-calculus", {657: "4"}), {657: "4"})

    def test_calculus_657_note(self):
        note = "※ 657번: 교재 정답(4)을 3으로 바로잡았습니다."
        self.assertEqual(lines(make([656, 657], {656: "②", 657: "3"}, "synergy-calculus")).count(note), 1)
        self.assertNotIn("바로잡", "\n".join(lines(make([656, 658], {656: "②", 658: "③"}, "synergy-calculus"))))

    def test_direction_particle(self):
        for value, particle in {"1": "로", "21": "로", "①": "로", "3": "으로", "③": "으로", "10": "으로", "6": "으로", "4": "로", "3159": "로"}.items():
            self.assertEqual(generate._direction_particle(value), particle, value)

    def test_wrap_keeps_every_character(self):
        canvas = generate.canvas.Canvas(BytesIO())
        generate.pdfmetrics.registerFont(generate.UnicodeCIDFont("HYSMyeongJo-Medium"))
        note = "※ 1번: 교재 정답(" + "가나다라" * 60 + ")을 12로 바로잡았습니다."
        wrapped = generate.wrap_note_lines(canvas, [note], 400)
        self.assertGreater(len(wrapped), 1)
        self.assertEqual("".join(wrapped), note)
        self.assertTrue(all(canvas.stringWidth(line, "HYSMyeongJo-Medium", generate.CORRECTION_FONT_SIZE) <= 400 for line in wrapped))


if __name__ == "__main__":
    unittest.main()
