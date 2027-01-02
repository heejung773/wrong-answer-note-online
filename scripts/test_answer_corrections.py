"""정답표 아래 안내(정답 정정 data/answer_corrections.json, 문제를 고친 문항 data/problem_corrections.json, 문제 오류 data/problem_errors.json) 시험. 저장소·인터넷을 쓰지 않는다.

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
from unittest import mock

from PIL import Image
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from api import generate

BOOK = "synergy-probability-statistics"
NOTE = "※ 교재 1527번: 교재 정답 오류로 고쳤습니다. (교재 3339 → 바른 답 3159)"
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
        self.original_errors = generate.PROBLEM_ERRORS_PATH
        self.original_fixed = generate.PROBLEM_CORRECTIONS_PATH
        self.folder = tempfile.TemporaryDirectory()

    def tearDown(self):
        generate.ANSWER_CORRECTIONS_PATH = self.original
        generate.PROBLEM_ERRORS_PATH = self.original_errors
        generate.PROBLEM_CORRECTIONS_PATH = self.original_fixed
        self.folder.cleanup()

    def use(self, text: str) -> None:
        path = Path(self.folder.name) / "corrections.json"
        path.write_text(text, encoding="utf-8")
        generate.ANSWER_CORRECTIONS_PATH = path

    def test_file_matches_answers(self):
        for book, items in json.loads(self.original.read_text(encoding="utf-8")).items():
            for item in items.values():
                self.assertNotEqual(item["old"], item["new"])
            if book == "synergy-algebra":  # 정답이 그림이라 견줄 표가 없다 → test_algebra_corrected_answer_is_text
                continue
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
        self.assertNotIn("고쳤습니다", text)

    def test_other_book_and_labels(self):
        self.assertNotIn("고쳤습니다", "\n".join(lines(make([1527], {1527: "3159"}, "synergy-calculus"))))
        self.assertNotIn("고쳤습니다", "\n".join(lines(make([1527], {1527: "3159"}, labels={1527: "서술형1"}))))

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
        self.assertIn("※ 이 밖에도 안내할 문항이 더 있습니다.", [text for text, _ in spots])
        self.assertGreater(min(y for text, y in spots if text.startswith("※")), source + 8)
        self.use(json.dumps({BOOK: {"1": {"old": "7", "new": "12"}, "3": {"old": "②", "new": "③"}}}))
        text = lines(make([3, 1], {1: "12", 3: "③"}))
        first = text.index("※ 교재 1번: 교재 정답 오류로 고쳤습니다. (교재 7 → 바른 답 12)")
        self.assertEqual(text[first + 1], "※ 교재 3번: 교재 정답 오류로 고쳤습니다. (교재 ② → 바른 답 ③)")

    def test_pdf_answers_changed_only_when_old_matches(self):
        read = {656: "②", 657: "4", 658: "③"}
        self.assertEqual(generate.apply_answer_corrections("synergy-calculus", read), {656: "②", 657: "3", 658: "③"})
        self.assertEqual(read[657], "4")
        for value, logged in (("5", True), ("④", True), ("3", False)):
            log = StringIO()
            with redirect_stdout(log):
                result = generate.apply_answer_corrections("synergy-calculus", {657: value})
            self.assertEqual(result, {657: value})
            self.assertEqual("synergy-calculus 657)" in log.getvalue(), logged)
        with redirect_stdout(StringIO()):
            self.assertEqual(generate.apply_answer_corrections("synergy-calculus", {1: "4"}), {1: "4"})
        self.assertEqual(generate.apply_answer_corrections("olympus-calculus", {657: "4"}), {657: "4"})

    def test_calculus_657_note(self):
        note = "※ 교재 657번: 교재 정답 오류로 고쳤습니다. (교재 4 → 바른 답 3)"
        self.assertEqual(lines(make([656, 657], {656: "②", 657: "3"}, "synergy-calculus")).count(note), 1)
        self.assertNotIn("고쳤습니다", "\n".join(lines(make([656, 658], {656: "②", 658: "③"}, "synergy-calculus"))))

    def test_calculus_1222_from_pdf(self):
        """빠른정답 PDF 에서 읽은 ③ 이 48 로 바뀌고, 옆 문항은 그대로."""
        read = {1221: "②", 1222: "③", 1223: "③"}
        fixed = generate.apply_answer_corrections("synergy-calculus", {657: "4", **read})
        self.assertEqual(fixed, {657: "3", **read, 1222: "48"})
        found = [line for line in lines(make([1221, 1222, 1223], fixed, "synergy-calculus")) if line.startswith("※")]
        self.assertEqual(found, ["※ 교재 1222번: 교재 정답 오류로 고쳤습니다. (교재 ③ → 바른 답 48)"])

    def test_algebra_corrected_answer_is_text(self):
        """대수는 정정한 문항만 바른 답을 글자로 찍고(그림은 받지 않음), 나머지는 전처럼 그림이다."""
        book, asked = "synergy-algebra", []
        with mock.patch.object(generate, "_load_single_algebra_answer", side_effect=lambda url, key, bucket, n: asked.append(n) or (n, PNG)):
            self.assertEqual(generate.load_synergy_algebra_answers("", "", "", [102]), {102: "26"})
            self.assertEqual(asked, [])
            answers = generate.load_synergy_algebra_answers("", "", "", [101, 102, 103])
            self.assertEqual(answers, {101: PNG, 102: "26", 103: PNG})
            self.assertEqual(sorted(asked), [101, 103])
            self.assertEqual(generate.load_synergy_algebra_answers("", "", "", []), {})
            generate.ANSWER_CORRECTIONS_PATH = Path(self.folder.name) / "none.json"
            self.assertEqual(generate.load_synergy_algebra_answers("", "", "", [102]), {102: PNG})
            generate.ANSWER_CORRECTIONS_PATH = self.original
        found = lines(make([101, 102, 103], answers, book))
        self.assertEqual([line for line in found if line.startswith("※")], ["※ 교재 102번: 교재 정답 오류로 고쳤습니다. (교재 25 → 바른 답 26)"])
        self.assertEqual(found.count("26"), 1)
        with mock.patch.object(generate, "_load_single_algebra_answer", side_effect=lambda url, key, bucket, n: (n, PNG)):
            fixed = generate.load_synergy_algebra_answers("", "", "", [1253, 1254, 1255])
        self.assertEqual(fixed, {1253: PNG, 1254: "②", 1255: PNG})
        self.assertEqual(lines(make([1253, 1254], fixed, book)).count("※ 교재 1254번: 교재 정답 오류로 고쳤습니다. (교재 ① → 바른 답 ②)"), 1)
        self.assertNotIn("고쳤습니다", "\n".join(lines(make([101, 103], answers, book))))

    def test_common_math_notes(self):
        expected = {
            "synergy-common-math-1": {
                248: "※ 교재 248번: 교재 정답 오류로 고쳤습니다. (교재 6 → 바른 답 1)",
                1341: "※ 교재 1341번: 교재 정답 오류로 고쳤습니다. (교재 8 → 바른 답 5)",
                1550: "※ 교재 1550번: 교재 정답 오류로 고쳤습니다. (교재 2640 → 바른 답 432)",
            },
            "synergy-common-math-2": {
                330: "※ 교재 330번: 교재 정답 오류로 고쳤습니다. (교재 ④ → 바른 답 ⑤)",
                504: "※ 교재 504번: 교재 정답 오류로 고쳤습니다. (교재 -12/25 → 바른 답 -24)",
                533: "※ 교재 533번: 교재 정답 오류로 고쳤습니다. (교재 1 → 바른 답 -1)",
                1538: "※ 교재 1538번: 교재 정답 오류로 고쳤습니다. (교재 ② → 바른 답 ④)",
            },
            "gojaengi-common-math-1": {
                355: "※ 교재 355번: 교재 정답 오류로 고쳤습니다. (교재 ⑤ → 바른 답 ③)",
            },
        }
        for book, notes in expected.items():
            answers = {int(k): v for k, v in json.loads(generate.VERIFIED_ANSWER_FILES[book][0].read_text(encoding="utf-8")).items()}
            numbers = sorted({n + step for n in notes for step in (-1, 0, 1)})
            found = [line for line in lines(make(numbers, answers, book)) if "고쳤습니다" in line]
            self.assertEqual(found, list(notes.values()))
            others = [n for n in numbers if n not in notes]
            self.assertNotIn("고쳤습니다", "\n".join(lines(make(others, answers, book))))

    def test_problem_error_notes(self):
        expected = {
            "synergy-common-math-1": [
                "※ 교재 1409번: 문제에 오류가 있습니다. (x²의 계수가 2(a-3)이어야 교재 정답이 나옵니다)",
                "※ 교재 1550번: 교재 정답 오류로 고쳤습니다. (교재 2640 → 바른 답 432)",
                "※ 교재 1695번: 문제에 오류가 있습니다. (글에는 점이 8개인데 그림에는 7개입니다)",
                "※ 교재 1707번: 문제에 오류가 있습니다. (두 거듭제곱의 지수를 서로 다른 문자로 보아야 교재 정답이 나옵니다)",
            ],
            "synergy-common-math-2": [
                "※ 교재 533번: 교재 정답 오류로 고쳤습니다. (교재 1 → 바른 답 -1)",
                "※ 교재 617번: 문제에 오류가 있습니다. (직선이 y=2x이어야 조건이 맞습니다)",
                "※ 교재 870번: 문제에 오류가 있습니다. (ㄴ의 B∩C가 B∪C이어야 교재 정답이 나옵니다)",
            ],
        }
        for book, notes in expected.items():
            answers = {int(k): v for k, v in json.loads(generate.VERIFIED_ANSWER_FILES[book][0].read_text(encoding="utf-8")).items()}
            numbers = [int(re.search(r"\d+", note).group()) for note in notes]
            # 넣은 차례와 상관없이 문항 차례로, 정답 정정과 섞여 나온다
            found = [line for line in lines(make([1, *reversed(numbers)], answers, book)) if line.startswith("※")]
            self.assertEqual(found, notes)

    def test_every_problem_error_is_printed(self):
        """목록의 모든 문항이 까닭 글자 그대로 한 번씩 찍히고, 정답만 바로잡은 문항과 겹치지 않는다."""
        errors = json.loads(self.original_errors.read_text(encoding="utf-8"))
        corrections = json.loads(self.original.read_text(encoding="utf-8"))
        for book, items in errors.items():
            self.assertFalse(set(items) & set(corrections.get(book, {})), book)
            numbers = [int(number) for number in items]
            found = [line for line in lines(make(numbers, {n: "1" for n in numbers}, book)) if line.startswith("※")]
            self.assertEqual(found, [f"※ 교재 {number}번: 문제에 오류가 있습니다. ({reason})" for number, reason in items.items()])

    def test_problem_error_with_image_answers(self):
        """대수는 정답이 그림이거나 그림을 못 받아도 안내가 찍힌다."""
        note = "※ 교재 1255번: 문제에 오류가 있습니다. (조건에 맞는 삼각형이 없습니다)"
        for value in (PNG, None):
            self.assertEqual(lines(make([1254, 1255], {1254: PNG, 1255: value}, "synergy-algebra")).count(note), 1)
        self.assertNotIn("※", "\n".join(lines(make([1254, 1256], {1254: PNG, 1256: PNG}, "synergy-algebra"))))
        self.assertNotIn("※", "\n".join(lines(make([1255], {1255: "3"}, "synergy-algebra", labels={1255: "서술형1"}))))

    def test_missing_or_broken_problem_errors(self):
        book, answers = "synergy-common-math-1", {1409: "3", 1550: "432"}
        generate.PROBLEM_ERRORS_PATH = path = Path(self.folder.name) / "errors.json"
        plain = contents(make([1409, 1550], answers, book))
        self.assertIn("고쳤습니다", "\n".join(lines(make([1409, 1550], answers, book))))
        for text in ("{깨짐", "[]", "null", json.dumps({book: [1]}), json.dumps({book: {"1409": 1}}), json.dumps({book: {"1409": " "}}), json.dumps({book: {"가": "까닭"}})):
            path.write_text(text, encoding="utf-8")
            self.assertEqual(contents(make([1409, 1550], answers, book)), plain, text)

    def test_problem_correction_notes(self):
        """문제를 고친 문항은 정답 정정·문제 오류와 문항 차례로 섞여 나오고, 정답 값은 그대로다."""
        book = "synergy-common-math-1"
        answers = {int(k): v for k, v in json.loads(generate.VERIFIED_ANSWER_FILES[book][0].read_text(encoding="utf-8")).items()}
        notes = [
            "※ 교재 248번: 교재 정답 오류로 고쳤습니다. (교재 6 → 바른 답 1)",
            "※ 교재 497번: 문제 오류로 고쳤습니다. (교재 선지 ④ 2a → 고친 문제 ④ -2a)",
            "※ 교재 822번: 문제 오류로 고쳤습니다. (빠진 조건을 보탰습니다: a, b는 유리수)",
            "※ 교재 1409번: 문제에 오류가 있습니다. (x²의 계수가 2(a-3)이어야 교재 정답이 나옵니다)",
            "※ 교재 1752번: 문제 오류로 고쳤습니다. (교재 xy+2 → 고친 문제 xy+3)",
            "※ 교재 1796번: 문제 오류로 고쳤습니다. (교재 값에 맞는 행렬이 없어 A³+B³의 값을 고쳤습니다)",
            "※ 교재 1835번: 문제 오류로 고쳤습니다. (교재 값에 맞는 행렬이 없어 A²+B²의 값을 고쳤습니다)",
            "※ 교재 1836번: 문제 오류로 고쳤습니다. (교재 값에 맞는 행렬이 없어 (A+B)²의 값을 고쳤습니다)",
        ]
        found = lines(make([1836, 1752, 1, 822, 1409, 1796, 497, 1835, 248], answers, book))
        self.assertEqual([line for line in found if line.startswith("※")], notes)
        self.assertNotIn("※", "\n".join(lines(make([496, 823, 1751], answers, book))))
        # 다른 교재의 같은 번호, 내신(순번)에는 나오지 않는다
        self.assertNotIn("※", "\n".join(lines(make([497, 822], {497: "1", 822: "1"}, "synergy-common-math-2"))))
        self.assertNotIn("※", "\n".join(lines(make([497], {497: "③"}, book, labels={497: "서술형1"}))))

    def test_problem_corrections_do_not_overlap_errors(self):
        """고친 문항은 문제 오류 목록(고를 때 팝업)에 있으면 안 되고, 목록의 모든 줄이 글자 그대로 찍힌다."""
        errors = json.loads(self.original_errors.read_text(encoding="utf-8"))
        for book, items in json.loads(self.original_fixed.read_text(encoding="utf-8")).items():
            self.assertFalse(set(items) & set(errors.get(book, {})), book)
            numbers = [int(number) for number in items]
            found = [line for line in lines(make(numbers, {n: "1" for n in numbers}, book)) if line.startswith("※")]
            self.assertEqual(found, [f"※ 교재 {number}번: 문제 오류로 고쳤습니다. ({text})" for number, text in items.items()])

    def test_note_characters_are_printable(self):
        """안내 글꼴(HYSMyeongJo)에 없는 글자는 빈칸으로 찍힌다(a₀=1 → a =1). ₀·⁰ 같은 글자는 말로 풀어 쓴다."""
        for path in (self.original, self.original_errors, self.original_fixed):
            path.read_text(encoding="utf-8").encode("cp949")

    def test_missing_or_broken_problem_corrections(self):
        book, answers = "synergy-common-math-1", {248: "1", 497: "③", 1409: "3"}
        generate.PROBLEM_CORRECTIONS_PATH = path = Path(self.folder.name) / "fixed.json"
        plain = make([248, 497, 1409], answers, book)
        self.assertEqual(len([line for line in lines(plain) if line.startswith("※")]), 2)  # 다른 안내는 그대로
        for text in ("{깨짐", "[]", "null", json.dumps({book: [1]}), json.dumps({book: {"497": 1}}), json.dumps({book: {"497": " "}}), json.dumps({book: {"가": "글"}})):
            path.write_text(text, encoding="utf-8")
            self.assertEqual(contents(make([248, 497, 1409], answers, book)), contents(plain), text)

    def test_0102_answer_notes(self):
        """정답표에서 '해설참조'였던 세 문항(2027-01-02)이 바른 답과 정정 안내로 찍힌다. 선생님 결정 전인 문항은 어느 목록에도 없다."""
        for book, items in (("synergy-common-math-1", {1418: ("-1", "1"), 1870: ("10", "15")}), ("synergy-common-math-2", {650: ("√34", "√82")})):
            table = {int(k): v for k, v in json.loads(generate.VERIFIED_ANSWER_FILES[book][0].read_text(encoding="utf-8")).items()}
            found = lines(make(list(items), table, book))
            self.assertEqual([line for line in found if line.startswith("※")],
                             [f"※ 교재 {n}번: 교재 정답 오류로 고쳤습니다. (교재 {old} → 바른 답 {new})" for n, (old, new) in items.items()])
            self.assertEqual([table[n] for n in items], [new for _, new in items.values()])
        for book, number in (("synergy-common-math-2", 1016), ("synergy-algebra", 1567), ("synergy-probability-statistics", 291)):
            for load in (generate.load_answer_corrections, generate.load_problem_corrections, generate.load_problem_errors):
                self.assertNotIn(number, load(book))

    def test_common_math_1_copies_agree(self):
        """공수1 자세한 사본의 세 곳(answers, answers_padded, problems)도 바로잡은 문항이 같은 값."""
        full = json.loads((ROOT / "data" / "synergy_common_math_1_answers.json").read_text(encoding="utf-8"))
        for number, new in (("248", "1"), ("1341", "5"), ("1418", "1"), ("1550", "432"), ("1870", "15")):
            padded = number.zfill(4)
            problem = [item["answer"] for item in full["problems"] if item["num_str"] == padded]
            self.assertEqual([full["answers"][number], full["answers_padded"][padded], *problem], [new] * 3)

    def test_storage_table_with_old_answer(self):
        """저장소 answers.json 에 옛 정답(공수1 248·1341, 공수2 1538)이 남아 있어도 바른 답으로, 다른 문항은 그대로."""
        for book, number, value in (("synergy-common-math-1", "248", "6"), ("synergy-common-math-1", "248", "1"),
                                    ("synergy-common-math-1", "1341", "8"), ("synergy-common-math-2", "1538", "②")):
            table = json.loads(generate.VERIFIED_ANSWER_FILES[book][0].read_text(encoding="utf-8"))
            generate.clear_caches()
            data = json.dumps({**table, number: value}, ensure_ascii=False).encode("utf-8")
            with mock.patch.object(generate, "fetch_storage_answer_json", return_value=data):
                self.assertEqual(generate.load_quick_answers("", "", "", book), {int(k): v for k, v in table.items()})
        generate.clear_caches()

    def test_olympus_garbled_answers(self):
        """해설 PDF 에서 깨져 읽히는 분수·근호만 바른 글자로, 나머지 답은 그대로."""
        pages = [mock.Mock(**{"extract_text.return_value": text}) for text in (
            "유형 완성하기 01 ③ 02 ;2!; 03 ㄱ, ㄷ 본문 10~19쪽",
            "서술형 완성하기 01 '¶26 02 a=-2 또는 a=-1 본문 82쪽",
        )]
        generate.clear_caches()
        with mock.patch.object(generate, "request_bytes", return_value=b""), mock.patch.object(generate, "PdfReader", return_value=mock.Mock(pages=pages)):
            answers = generate.load_olympus_answers("", "", "")
        generate.clear_caches()
        self.assertEqual(answers, {(1, "유형완성하기", 1): "③", (1, "유형완성하기", 2): "1/2", (1, "유형완성하기", 3): "ㄱ, ㄷ",
                                   (1, "서술형완성하기", 1): "√26", (1, "서술형완성하기", 2): "a=-2 또는 a=-1"})

    def test_wrap_keeps_every_character(self):
        canvas = generate.canvas.Canvas(BytesIO())
        generate.pdfmetrics.registerFont(generate.UnicodeCIDFont("HYSMyeongJo-Medium"))
        note = "※ 교재 1번: 교재 정답 오류로 고쳤습니다. (교재 " + "가나다라" * 60 + " → 바른 답 12)"
        wrapped = generate.wrap_note_lines(canvas, [note], 400)
        self.assertGreater(len(wrapped), 1)
        self.assertEqual("".join(wrapped), note)
        self.assertTrue(all(canvas.stringWidth(line, "HYSMyeongJo-Medium", generate.CORRECTION_FONT_SIZE) <= 400 for line in wrapped))


if __name__ == "__main__":
    unittest.main()
