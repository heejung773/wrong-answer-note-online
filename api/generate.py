import base64
from datetime import datetime
from http.server import BaseHTTPRequestHandler
from io import BytesIO
import json
import math
import os
from pathlib import Path
import re
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
import threading
from typing import Any, Callable

from storage_backend import fetch_r2_object, upload_r2_temporary, uses_r2
from solution_links import SOLUTION_SOURCES, fetch_solution_links

from PIL import Image
from pypdf import PdfReader, PdfWriter
from reportlab.graphics import renderPDF
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfgen import canvas


# A4 문제칸·머리말·정답표의 좌우 인쇄 여백. 세로 배치는 기존 값을 유지한다.
PRINT_SIDE_MARGIN = 8 * mm


class ThreadSafeLRUCache:
    def __init__(self, maxsize: int = 3000):
        self.cache: OrderedDict[str, bytes] = OrderedDict()
        self.maxsize = maxsize
        self.lock = threading.Lock()

    def get(self, key: str) -> bytes | None:
        with self.lock:
            if key in self.cache:
                self.cache.move_to_end(key)
                return self.cache[key]
            return None

    def set(self, key: str, value: bytes) -> None:
        with self.lock:
            if key in self.cache:
                self.cache.move_to_end(key)
            else:
                if len(self.cache) >= self.maxsize:
                    self.cache.popitem(last=False)
            self.cache[key] = value

    def clear(self) -> None:
        with self.lock:
            self.cache.clear()


IMAGE_CACHE = ThreadSafeLRUCache(maxsize=3000)
ANSWER_CACHE: dict[str, Any] = {}
ANSWER_CACHE_LOCK = threading.Lock()


def clear_caches() -> None:
    IMAGE_CACHE.clear()
    with ANSWER_CACHE_LOCK:
        ANSWER_CACHE.clear()



TEXTBOOKS = {
    "synergy-calculus": {
        "title": "시너지 미적분",
        "answer_pages": (1, 7),
        "minimum_answers": 1568,
        "answer_source": "출처: [2022개정] 마플 시너지 미적분1 빠른정답",
    },
    "synergy-algebra": {
        "title": "시너지 대수",
        "answer_source": "출처: [2022개정] 마플 시너지 대수 빠른정답",
    },
    "synergy-common-math-1": {
        "title": "시너지 공통수학1",
        "answer_pages": (1, 8),
        "minimum_answers": 1883,
        "answer_source": "출처: [2022개정] 마플 시너지 공통수학1 빠른정답",
    },
    "synergy-common-math-2": {
        "title": "시너지 공통수학2",
        "answer_pages": (1, 8),
        "minimum_answers": 1895,
        "answer_source": "출처: 마플시너지 공통수학2 빠른정답",
    },
    "synergy-probability-statistics": {
        # 빠른정답 PDF 파싱 없음: 확인된 정답표(R2 answers.json → data json)만 쓴다.
        "title": "시너지 확률과 통계",
        "minimum_answers": 1531,
        "answer_source": "출처: [2022개정] 마플 시너지 확률과 통계 바로 보는 정답",
    },
    "olympus-calculus": {
        "title": "올림포스 미적분Ⅰ",
        "answer_source": "출처: EBS 올림포스 유형편 미적분Ⅰ (22개정) - 해설",
    },
    "gojaengi-common-math-1": {
        "title": "고쟁이 공통수학1",
        "minimum_answers": 895,
        "whole_long_answers": True,  # 식이 긴 서술형 답이 많아, 답이 잘리거나 식 중간에서 끊기면 정답표를 2칸으로 넓힌다
        "answer_source": "출처: 유형내신 고쟁이 공통수학1 정답과 풀이",
    },
    "gojaengi-common-math-2": {
        "title": "고쟁이 공통수학2",
        "minimum_answers": 724,
        "whole_long_answers": True,  # 103·200·443·445번
        "answer_source": "출처: 고쟁이 공통수학2 빠른정답",
    },
    "ssen-common-math-1": {
        "title": "쎈 공통수학1",
    },
    "ssen-middle-2-2": {
        "title": "쎈 수학 중2-2",
    },
    "blacklabel-middle-2-2": {
        "title": "블랙라벨 중2-2",
        "answer_source": "출처: [2022개정] 블랙라벨 중2-2 빠른정답",
    },
    "concept-middle-2-2": {
        "title": "개념유형파워 중2-2",
    },
    "basic-ssen-middle-2-2": {
        "title": "베이직쎈 중2-2",
    },
    "ssen-middle-3-1": {
        "title": "쎈 수학 중3-1",
    },
    "blacklabel-middle-3-1": {
        "title": "블랙라벨 중3-1",
    },
    "concept-middle-3-1": {
        "title": "개념유형파워 중3-1",
    },
}

OLYMPUS_UNITS = {
    "1. 함수의 극한": "unit-1",
    "2. 함수의 연속": "unit-2",
    "3. 미분계수와 도함수": "unit-3",
    "4. 도함수의 활용": "unit-4",
    "5. 부정적분과 정적분": "unit-5",
    "6. 정적분의 활용": "unit-6",
}
OLYMPUS_TYPES = {
    "유형완성하기": "standard",
    "서술형완성하기": "written",
    "고난도도전": "challenge",
}


def parse_numbers(raw: str) -> list[int]:
    result: list[int] = []
    for token in re.split(r"[\s,]+", raw.strip()):
        if not token:
            continue
        if token.isdigit():
            result.append(int(token))
            continue
        match = re.fullmatch(r"(\d+)\s*[-~]\s*(\d+)", token)
        if not match:
            raise ValueError(f"알 수 없는 문제번호 입력: {token}")
        start, end = map(int, match.groups())
        step = 1 if end >= start else -1
        result.extend(range(start, end + step, step))
    if not result:
        raise ValueError("문제번호를 입력하세요.")
    if len(result) > 100:
        raise ValueError("한 번에 최대 100문제까지 만들 수 있습니다.")
    return result


def parse_problem_tokens(raw: str) -> list[str]:
    result: list[str] = []
    for token in re.split(r"[\s,]+", raw.strip()):
        if not token:
            continue
        match = re.fullmatch(r"(\d+)\s*[-~]\s*(\d+)", token)
        if match:
            start, end = map(int, match.groups())
            step = 1 if end >= start else -1
            result.extend(str(n) for n in range(start, end + step, step))
        else:
            result.append(token)
    if not result:
        raise ValueError("문제번호를 입력하세요.")
    if len(result) > 100:
        raise ValueError("한 번에 최대 100문제까지 만들 수 있습니다.")
    return result


def request_bytes(
    url: str,
    headers: dict[str, str],
    data: bytes | None = None,
    method: str | None = None,
) -> bytes:
    # Keep the existing object paths while changing the private storage provider.
    parsed = urllib.parse.urlsplit(url)
    storage_prefix = "/storage/v1/object/authenticated/"
    if uses_r2() and data is None and method in (None, "GET") and parsed.path.startswith(storage_prefix):
        source = urllib.parse.urlsplit(os.environ["NEXT_PUBLIC_SUPABASE_URL"])
        source_bucket, separator, key = urllib.parse.unquote(parsed.path[len(storage_prefix):]).partition("/")
        if parsed.netloc != source.netloc or source_bucket != os.environ.get("SUPABASE_STORAGE_BUCKET", "textbook-problems") or not separator:
            raise ValueError("Unexpected textbook storage origin or bucket")
        return fetch_r2_object(key)
    request = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(request, timeout=20) as response:
        return response.read()


def upload_temporary_file(
    supabase_url: str,
    secret_key: str,
    bucket: str,
    file_bytes: bytes,
    content_type: str = "application/pdf",
    ext: str = "pdf",
    download_filename: str | None = None,
) -> str:
    """Upload a large PDF or ZIP and return a short-lived private download URL."""
    object_name = f"temporary-files/{uuid.uuid4().hex}.{ext}"
    if uses_r2():
        return upload_r2_temporary(object_name, file_bytes, content_type, download_filename)
    object_path = urllib.parse.quote(f"{bucket}/{object_name}", safe="/")
    upload_request = urllib.request.Request(
        f"{supabase_url}/storage/v1/object/{object_path}",
        data=file_bytes,
        headers={
            "apikey": secret_key,
            "Content-Type": content_type,
            "x-upsert": "false",
        },
        method="POST",
    )
    with urllib.request.urlopen(upload_request, timeout=30):
        pass

    sign_request = urllib.request.Request(
        f"{supabase_url}/storage/v1/object/sign/{object_path}",
        data=json.dumps({"expiresIn": 1800}).encode("utf-8"),
        headers={
            "apikey": secret_key,
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(sign_request, timeout=20) as response:
            signed = json.loads(response.read())
    except Exception:
        delete_request = urllib.request.Request(
            f"{supabase_url}/storage/v1/object/{object_path}",
            headers={"apikey": secret_key},
            method="DELETE",
        )
        with urllib.request.urlopen(delete_request, timeout=20):
            pass
        raise
    return f"{supabase_url}/storage/v1{signed['signedURL']}"


def upload_temporary_pdf(
    supabase_url: str,
    secret_key: str,
    bucket: str,
    pdf: bytes,
    download_filename: str | None = None,
) -> str:
    return upload_temporary_file(supabase_url, secret_key, bucket, pdf, "application/pdf", "pdf", download_filename)


def pdf_image_reader(data: bytes, max_width: int, max_height: int) -> ImageReader:
    """Resize only the PDF-embedded copy and encode it compactly for downloads."""
    with Image.open(BytesIO(data)) as source:
        image = source.convert("RGB")
        image.thumbnail((max_width, max_height), Image.Resampling.LANCZOS)
        compact = BytesIO()
        image.save(compact, format="JPEG", quality=82, optimize=True, progressive=True)
    compact.seek(0)
    return ImageReader(compact)


def verify_user(supabase_url: str, publishable_key: str, token: str) -> dict:
    raw = request_bytes(
        f"{supabase_url}/auth/v1/user",
        {"apikey": publishable_key, "Authorization": f"Bearer {token}"},
    )
    return json.loads(raw.decode("utf-8"))


def log_usage_event(
    supabase_url: str,
    secret_key: str,
    user_id: str,
    event_type: str,
    textbook: str,
    problem_count: int,
    student_count: int,
    metadata: dict | None = None,
) -> None:
    payload = json.dumps(
        {
            "user_id": user_id,
            "event_type": event_type,
            "textbook": textbook,
            "problem_count": problem_count,
            "student_count": student_count,
            "success": event_type != "generation_failed",
            "metadata": metadata or {},
        },
        ensure_ascii=False,
    ).encode("utf-8")
    # PDF 응답을 이미 보낸 뒤 부르므로, 기록 실패가 응답 스트림에 오류를 덧쓰지 않게 여기서 삼킨다.
    try:
        request_bytes(
            f"{supabase_url}/rest/v1/usage_events",
            {
                "apikey": secret_key,
                "Authorization": f"Bearer {secret_key}",
                "Content-Type": "application/json",
                "Prefer": "return=minimal",
            },
            payload,
            method="POST",
        )
    except Exception as error:
        print("[-] usage event log failed:", type(error).__name__)


def _load_single_image(supabase_url: str, secret_key: str, bucket: str, textbook: str, number: int) -> tuple[int, bytes]:
    cache_key = f"{textbook}:{number:04d}"
    cached = IMAGE_CACHE.get(cache_key)
    if cached is not None:
        return (number, cached)

    if textbook == "synergy-algebra":
        local_cand = Path(r"D:\시너지_대수\문제모음") / f"{number:04d}.png"
        if local_cand.is_file():
            try:
                data = local_cand.read_bytes()
                Image.open(BytesIO(data)).verify()
                IMAGE_CACHE.set(cache_key, data)
                return (number, data)
            except Exception:
                pass
    elif textbook == "synergy-calculus":
        local_cand = Path(r"D:\시너지_미적분\문제모음") / f"{number:04d}.png"
        if not local_cand.is_file():
            local_cand = Path(r"D:\시너지_미적분\905번부터이미지") / f"{number:04d}.png"
        if not local_cand.is_file():
            local_cand = Path(r"D:\시너지_미적분\문제모음_개선본") / f"{number:04d}.png"
        if local_cand.is_file():
            try:
                data = local_cand.read_bytes()
                Image.open(BytesIO(data)).verify()
                IMAGE_CACHE.set(cache_key, data)
                return (number, data)
            except Exception:
                pass
    elif textbook == "ssen-common-math-1":
        local_root = Path(r"D:\공통수학1_쎈\문제모음")
        if local_root.is_dir():
            found_cand = next(local_root.glob(f"*/{number:04d}.png"), None)
            if found_cand and found_cand.is_file():
                try:
                    data = found_cand.read_bytes()
                    Image.open(BytesIO(data)).verify()
                    IMAGE_CACHE.set(cache_key, data)
                    return (number, data)
                except Exception:
                    pass

    headers = {"apikey": secret_key}
    object_path = urllib.parse.quote(f"{bucket}/{textbook}/{number:04d}.png", safe="/")
    url = f"{supabase_url}/storage/v1/object/authenticated/{object_path}"
    try:
        data = request_bytes(url, headers)
        Image.open(BytesIO(data)).verify()
        IMAGE_CACHE.set(cache_key, data)
        return (number, data)
    except urllib.error.HTTPError as error:
        if error.code in (400, 404):
            raise ValueError(f"{number:04d}번 문제가 서버에 없습니다.") from error
        raise


def load_images(supabase_url: str, secret_key: str, bucket: str, textbook: str, numbers: list[int]) -> list[tuple[int, bytes]]:
    if not numbers:
        return []
    max_workers = min(12, max(len(numbers), 1))
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        results = list(executor.map(
            lambda num: _load_single_image(supabase_url, secret_key, bucket, textbook, num),
            numbers,
        ))
    return results


def _load_single_olympus_image(supabase_url: str, secret_key: str, bucket: str, unit_slug: str, type_slug: str, number: int, unit: str, problem_type: str) -> tuple[int, bytes]:
    cache_key = f"olympus:{unit_slug}:{type_slug}:{number:04d}"
    cached = IMAGE_CACHE.get(cache_key)
    if cached is not None:
        return (number, cached)

    headers = {"apikey": secret_key}
    object_path = urllib.parse.quote(
        f"{bucket}/olympus-calculus/{unit_slug}/{type_slug}/{number:04d}.png",
        safe="/",
    )
    try:
        data = request_bytes(f"{supabase_url}/storage/v1/object/authenticated/{object_path}", headers)
        Image.open(BytesIO(data)).verify()
        IMAGE_CACHE.set(cache_key, data)
        return (number, data)
    except urllib.error.HTTPError as error:
        if error.code in (400, 404):
            raise ValueError(f"{unit} / {problem_type}에 {number}번 문제가 없습니다.") from error
        raise


def load_olympus_images(supabase_url: str, secret_key: str, bucket: str, unit: str, problem_type: str, numbers: list[int]) -> list[tuple[int, bytes]]:
    if not numbers:
        return []
    unit_slug = OLYMPUS_UNITS[unit]
    type_slug = OLYMPUS_TYPES[problem_type]
    max_workers = min(12, max(len(numbers), 1))
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        results = list(executor.map(
            lambda num: _load_single_olympus_image(supabase_url, secret_key, bucket, unit_slug, type_slug, num, unit, problem_type),
            numbers,
        ))
    return results


_PROJECT_ROOT = Path(__file__).resolve().parent.parent
# 확인된 정답표를 쓰는 교재. 원본은 저장소(R2)의 {textbook}/answers.json(테스트지만들기와 같이 읽음),
# 아래 data json 은 저장소에서 못 읽을 때 쓰는 비상용 사본이다.
VERIFIED_ANSWER_FILES: dict[str, list[Path]] = {
    "synergy-common-math-1": [
        _PROJECT_ROOT / "data" / "synergy_common_math_1_answers_simple.json",
        Path(r"D:\공퉁수학1_시너지\synergy_common_math_1_answers_simple.json"),
    ],
    "synergy-common-math-2": [
        _PROJECT_ROOT / "data" / "synergy_common_math_2_answers_simple.json",
    ],
    "synergy-probability-statistics": [
        _PROJECT_ROOT / "data" / "synergy_probability_statistics_answers_simple.json",
    ],
    "gojaengi-common-math-1": [
        _PROJECT_ROOT / "data" / "gojaengi_common_math_1_answers.json",
    ],
    "gojaengi-common-math-2": [
        _PROJECT_ROOT / "data" / "gojaengi_common_math_2_answers.json",
    ],
}


# 고쟁이 정답표는 1번~끝 번호가 모두 있어야 한다.
GOJAENGI_LAST_NUMBER = {"gojaengi-common-math-1": 895, "gojaengi-common-math-2": 724}


def parse_answer_json(raw: bytes, textbook: str) -> dict[int, str]:
    """평평한 {"1": "...", ...} 정답표를 읽는다. 모양이 다르거나 문항 수가 모자라면 ValueError."""
    data = json.loads(raw.decode("utf-8-sig"))
    if not isinstance(data, dict):
        raise ValueError("answers.json is not an object")
    answers = {int(key): str(value) for key, value in data.items()}
    if len(answers) < TEXTBOOKS[textbook].get("minimum_answers", 1):
        raise ValueError(f"answers.json has only {len(answers)} answers")
    last = GOJAENGI_LAST_NUMBER.get(textbook)
    if last and (set(answers) != set(range(1, last + 1)) or any(not answer.strip() for answer in answers.values())):
        raise ValueError(f"고쟁이 정답표는 1~{last}번 정답을 모두 포함해야 합니다.")
    return answers


def fetch_storage_answer_json(supabase_url: str, secret_key: str, bucket: str, textbook: str) -> bytes:
    """저장소(R2, quick-answer.pdf 와 같은 교재 폴더)의 answers.json 바이트."""
    object_path = urllib.parse.quote(f"{bucket}/{textbook}/answers.json", safe="/")
    return request_bytes(f"{supabase_url}/storage/v1/object/authenticated/{object_path}", {"apikey": secret_key})


# 교재에 인쇄된 정답을 바로잡은 문항: {교재: {"번호": {"old": 교재 정답, "new": 바른 정답}}}. 테스트지만들기와 같은 모양.
ANSWER_CORRECTIONS_PATH = _PROJECT_ROOT / "data" / "answer_corrections.json"


def load_answer_corrections(textbook: str) -> dict[int, tuple[str, str]]:
    """교재의 정정 목록 {번호: (old, new)}. 모양이 맞지 않는 줄은 건너뛰고, 파일이 없거나 깨졌으면 빈 목록."""
    try:
        entries = json.loads(ANSWER_CORRECTIONS_PATH.read_text(encoding="utf-8-sig")).get(textbook) or {}
        result = {}
        for number, item in entries.items():
            if not (isinstance(item, dict) and number.isdecimal()):
                continue
            old, new = item.get("old"), item.get("new")
            if isinstance(old, str) and old and isinstance(new, str) and new:
                result[int(number)] = (old, new)
        return result
    except Exception as error:
        print("[-] answer corrections skipped:", type(error).__name__)
        return {}


# 문제 자체에 오류가 있는 문항: {교재: {"번호": "까닭"}}. 정답 값은 바꾸지 않고 안내만 찍는다. 테스트지만들기와 같은 내용.
PROBLEM_ERRORS_PATH = _PROJECT_ROOT / "data" / "problem_errors.json"
# 문제 그림의 오류를 이미 바로잡은 문항: {교재: {"번호": "고친 내용"}}. 고친 뒤에는 정상 문제라 팝업 없이 안내만 찍는다. 테스트지만들기·트윈과 같은 내용.
PROBLEM_CORRECTIONS_PATH = _PROJECT_ROOT / "data" / "problem_corrections.json"


def _load_number_notes(path: Path, textbook: str) -> dict[int, str]:
    """교재의 {번호: 글}. 모양이 맞지 않는 줄은 건너뛰고, 파일이 없거나 깨졌으면 빈 목록."""
    try:
        entries = json.loads(path.read_text(encoding="utf-8-sig")).get(textbook) or {}
        return {int(number): text for number, text in entries.items()
                if number.isdecimal() and isinstance(text, str) and text.strip()}
    except Exception as error:
        print(f"[-] {path.name} skipped:", type(error).__name__)
        return {}


def load_problem_errors(textbook: str) -> dict[int, str]:
    """교재의 문제 오류 목록 {번호: 까닭}."""
    return _load_number_notes(PROBLEM_ERRORS_PATH, textbook)


def load_problem_corrections(textbook: str) -> dict[int, str]:
    """교재의 문제를 고친 문항 목록 {번호: 고친 내용}."""
    return _load_number_notes(PROBLEM_CORRECTIONS_PATH, textbook)


def apply_answer_corrections(textbook: str, answers: dict[int, str]) -> dict[int, str]:
    """정답표(answers.json·빠른정답 PDF)에서 읽은 값이 정정 목록의 old 와 같을 때만 new 로 바꾼다. 다르면 그대로 두고 로그만 남긴다."""
    corrected = dict(answers)
    for number, (old, new) in load_answer_corrections(textbook).items():
        current = answers.get(number)
        if current == old:
            corrected[number] = new
        elif current != new:
            print(f"[-] answer correction not applied ({textbook} {number}): expected {old!r}, found {current!r}")
    return corrected


def load_quick_answers(supabase_url: str, secret_key: str, bucket: str, textbook: str) -> dict[int, str]:
    cache_key = f"quick-answers:{textbook}"
    with ANSWER_CACHE_LOCK:
        if cache_key in ANSWER_CACHE:
            return dict(ANSWER_CACHE[cache_key])

    if textbook in VERIFIED_ANSWER_FILES:
        # ① 저장소의 확인된 정답표(answers.json). 실패하면 로그만 남기고 ② 로 넘어간다.
        try:
            answers = parse_answer_json(fetch_storage_answer_json(supabase_url, secret_key, bucket, textbook), textbook)
            # 저장소 정답표에 교재의 옛 정답이 남아 있어도 정정 목록대로 찍는다(이미 바른 값이면 그대로).
            answers = apply_answer_corrections(textbook, answers)
            with ANSWER_CACHE_LOCK:
                ANSWER_CACHE[cache_key] = answers
            return dict(answers)
        except Exception as error:
            print(f"[-] answers.json load failed ({textbook}), using local copy:", type(error).__name__)

        # ② 비상용 사본(data json) → 그것도 없으면 아래 빠른정답 PDF 파싱
        for cand in VERIFIED_ANSWER_FILES[textbook]:
            if cand.is_file():
                try:
                    answers = apply_answer_corrections(textbook, parse_answer_json(cand.read_bytes(), textbook))
                    with ANSWER_CACHE_LOCK:
                        ANSWER_CACHE[cache_key] = answers
                    return dict(answers)
                except Exception:
                    pass

    config = TEXTBOOKS[textbook]
    if "answer_pages" not in config:
        raise ValueError("정답표를 읽지 못했습니다.")
    headers = {"apikey": secret_key}
    object_path = urllib.parse.quote(f"{bucket}/{textbook}/quick-answer.pdf", safe="/")
    pdf_data = request_bytes(f"{supabase_url}/storage/v1/object/authenticated/{object_path}", headers)
    reader = PdfReader(BytesIO(pdf_data))
    first_page, last_page = config["answer_pages"]
    if len(reader.pages) < last_page:
        raise ValueError("빠른정답 PDF의 페이지 구성을 확인해 주세요.")
    text = "\n".join((page.extract_text() or "") for page in reader.pages[first_page:last_page])
    pattern = re.compile(
        r"(?<!\d)(\d{4})[\s\x00-\x1f]*"
        r"(해설참조|[①②③④⑤]|(?:\(\d+\)\s*[-+]?\d+\w*\s*)+|[-+]?\d+(?:\s*\(원\)|m)?)"
        r"(-(?!\S))?"
    )
    # 공통수학2 빠른정답 PDF 는 음수의 마이너스가 숫자 뒤에 붙어 나온다('1422 5- 1423'). 정수 답일 때만 음수로 바꾼다.
    answers = {
        int(number): f"-{answer}" if trailing_minus and re.fullmatch(r"[0-9]+", answer) else answer
        for number, answer, trailing_minus in pattern.findall(text)
    }
    if len(answers) < config["minimum_answers"]:
        raise ValueError("빠른정답 PDF에서 정답을 완전히 읽지 못했습니다.")
    # 정답표 json 이 없는 교재(시너지 미적분)는 PDF 의 인쇄 오류를 여기서 바로잡는다.
    answers = apply_answer_corrections(textbook, answers)

    with ANSWER_CACHE_LOCK:
        ANSWER_CACHE[cache_key] = answers
    return dict(answers)


def crop_synergy_algebra_answer(img_bytes: bytes) -> bytes:
    """Crops the right-side answer symbol from a synergy-algebra quick answer image, removing near-white background."""
    with Image.open(BytesIO(img_bytes)).convert("RGBA") as img:
        w, h = img.size
        start_x = int(w * 0.30)
        min_x, min_y, max_x, max_y = w, h, 0, 0
        found = False
        for x in range(start_x, w):
            for y in range(h):
                r, g, b, _ = img.getpixel((x, y))
                if r < 160 and g < 160 and b < 160:
                    found = True
                    if x < min_x: min_x = x
                    if x > max_x: max_x = x
                    if y < min_y: min_y = y
                    if y > max_y: max_y = y
        if found:
            cropped = img.crop((max(0, min_x - 3), max(0, min_y - 3), min(w, max_x + 4), min(h, max_y + 4)))
        else:
            cropped = img.crop((int(w * 0.35), 0, w, h))

        cw, ch = cropped.size
        out = Image.new("RGBA", (cw, ch))
        for x in range(cw):
            for y in range(ch):
                r, g, b, a = cropped.getpixel((x, y))
                if r > 225 and g > 225 and b > 225:
                    out.putpixel((x, y), (255, 255, 255, 0))
                else:
                    out.putpixel((x, y), (r, g, b, a))

        buf = BytesIO()
        out.save(buf, format="PNG")
        return buf.getvalue()


def _load_single_algebra_answer(supabase_url: str, secret_key: str, bucket: str, number: int) -> tuple[int, bytes | None]:
    cache_key = f"synergy-algebra-ans:{number:04d}"
    cached = IMAGE_CACHE.get(cache_key)
    if cached is not None:
        return (number, cached)

    img_bytes = None
    local_cand = Path(r"D:\시너지_대수\빠른정답모음") / f"{number:04d}.png"
    if local_cand.is_file():
        try:
            img_bytes = local_cand.read_bytes()
        except Exception:
            pass
    if not img_bytes:
        object_path = urllib.parse.quote(f"{bucket}/synergy-algebra/answers/{number:04d}.png", safe="/")
        url = f"{supabase_url}/storage/v1/object/authenticated/{object_path}"
        headers = {"apikey": secret_key}
        try:
            img_bytes = request_bytes(url, headers)
        except Exception as e:
            print(f"[-] Supabase answer fetch error (synergy-algebra/{number:04d}):", e)

    if img_bytes:
        try:
            cropped = crop_synergy_algebra_answer(img_bytes)
            IMAGE_CACHE.set(cache_key, cropped)
            return (number, cropped)
        except Exception as e:
            print(f"[-] Error cropping answer for {number}:", e)
            IMAGE_CACHE.set(cache_key, img_bytes)
            return (number, img_bytes)
    return (number, None)


def load_synergy_algebra_answers(supabase_url: str, secret_key: str, bucket: str, numbers: list[int]) -> dict[int, bytes | str]:
    """정답 {번호: 빠른정답 그림에서 자른 바이트}. 정정 목록에 있는 문항만 그림 대신 바른 답(글자)."""
    corrected = {num: new for num, (_, new) in load_answer_corrections("synergy-algebra").items() if num in numbers}
    numbers = [num for num in numbers if num not in corrected]
    if not numbers:
        return corrected
    max_workers = min(12, max(len(numbers), 1))
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        pairs = list(executor.map(
            lambda num: _load_single_algebra_answer(supabase_url, secret_key, bucket, num),
            numbers,
        ))
    return corrected | {num: data for num, data in pairs if data is not None}


def append_ssen_selected_answers(pdf_data: bytes, numbers: list[int]) -> bytes:
    """Append only the selected Ssen answers using the verified local answer index."""
    index_path = Path(__file__).resolve().parent / "ssen_answer_index.json"
    cache_dir = Path(__file__).resolve().parent / "ssen_answer_cache"
    if not index_path.exists() or not cache_dir.exists():
        return pdf_data
    try:
        index = {int(k): v for k, v in json.loads(index_path.read_text(encoding="utf-8")).items()}
    except Exception:
        return pdf_data
    writer = PdfWriter()
    for page in PdfReader(BytesIO(pdf_data)).pages:
        writer.add_page(page)
    packet = BytesIO()
    c = canvas.Canvas(packet, pagesize=A4)
    left, top = PRINT_SIDE_MARGIN, A4[1] - 18 * mm
    c.setFillColorRGB(0.12, 0.27, 0.48)
    pdfmetrics.registerFont(UnicodeCIDFont("HYGothic-Medium"))
    c.setFont("HYGothic-Medium", 22)
    c.drawString(left, top, "빠른 정답")
    c.setFont("HYGothic-Medium", 9)
    c.setFillColorRGB(0.35, 0.35, 0.35)
    c.drawRightString(A4[0] - left, top + mm, f"오답 {len(numbers)}문제")
    c.setStrokeColorRGB(0.12, 0.27, 0.48)
    c.line(left, top - 4 * mm, A4[0] - left, top - 4 * mm)
    cols, rows = (2 if len(numbers) <= 24 else 3), math.ceil(len(numbers) / (2 if len(numbers) <= 24 else 3))
    cell_w = (A4[0] - 2 * left - 5 * mm * (cols - 1)) / cols
    cell_h = min(11 * mm, (top - 32 * mm) / max(rows, 1))
    for i, number in enumerate(numbers):
        col, row = i // rows, i % rows
        x, y = left + col * (cell_w + 5 * mm), top - 14 * mm - (row + 1) * cell_h
        c.setFillColorRGB(0.96, 0.97, 0.99 if row % 2 == 0 else 1)
        c.rect(x, y, cell_w, cell_h, stroke=0, fill=1)
        c.setFillColorRGB(0.12, 0.12, 0.12)
        c.setFont("HYGothic-Medium", 10)
        c.drawString(x + 3 * mm, y + 3.5 * mm, f"No. {number:04d}")
        item = index.get(number)
        if item:
            image = Image.open(cache_dir / f"page_{int(item['page'])}.png")
            x0, y0 = float(item['x']), float(item['y'])
            same_row = [v for n, v in index.items() if n != number and int(v['page']) == int(item['page']) and abs(float(v['y']) - y0) < max(12, float(item['h']) * .75) and float(v['x']) > x0]
            x1 = min(image.width - 5, max(x0 + 70, min((float(v['x']) for v in same_row), default=x0 + 120) - 5))
            snippet = image.crop((max(0, x0 + 35), max(0, y0 - 4), x1, min(image.height, y0 + float(item['h']) + 5)))
            iw, ih = snippet.size
            scale = min((cell_w - 24 * mm) / iw, (cell_h - 2 * mm) / ih)
            c.drawImage(ImageReader(snippet), x + cell_w - iw * scale - 2.5 * mm, y + (cell_h - ih * scale) / 2, iw * scale, ih * scale, mask="auto")
    c.setFillColorRGB(0.45, 0.45, 0.45)
    c.setFont("HYGothic-Medium", 7.5)
    c.drawString(left, 13.5 * mm, "출처: 쎈 수학 중2하 빠른정답")
    c.showPage(); c.save(); packet.seek(0)
    for page in PdfReader(packet).pages:
        writer.add_page(page)
    output = BytesIO(); writer.write(output)
    return output.getvalue()


def draw_test_cover(
    c: canvas.Canvas,
    student_name: str = "홍길동",
    title: str = "시너지_미적분",
    academy_name: str = "다산미래학원",
    subtitle: str = "학생 맞춤형 클리닉 & 실전 평가",
    date_str: str | None = None,
    total_problems: int = 0,
    include_character: bool = True,
    custom_character_bytes: bytes | None = None,
    textbook: str = "synergy-calculus",
    department: str | None = None,
    badge_override: tuple[str, str] | None = None,
    cover_academy_name: str | None = None,
) -> None:
    page_width, page_height = A4
    pdfmetrics.registerFont(UnicodeCIDFont("HYGothic-Medium"))
    font_name = "HYGothic-Medium"

    if not date_str:
        now = datetime.now()
        date_str = f"{now.year}년 {now.month}월 {now.day}일"

    # Color Palette: Deep Midnight Navy & Vivid Royal Cobalt
    C_MIDNIGHT = (0.07, 0.11, 0.22)   # #121C38
    C_COBALT = (0.13, 0.42, 0.90)     # #216BE6
    C_COBALT_ICE = (0.93, 0.96, 1.0)  # #EDF5FF
    C_SLATE_TXT = (0.38, 0.45, 0.55)  # #61738C
    C_BORDER = (0.80, 0.85, 0.92)     # #CCD9EB
    C_BG_PAGE = (0.988, 0.990, 0.996)

    # 1. Double Border & Canvas Tone
    c.setFillColorRGB(*C_BG_PAGE)
    c.rect(30, 30, page_width - 60, page_height - 60, stroke=0, fill=1)

    c.setStrokeColorRGB(*C_MIDNIGHT)
    c.setLineWidth(1.6)
    c.rect(30, 30, page_width - 60, page_height - 60, stroke=1, fill=0)

    c.setStrokeColorRGB(*C_COBALT)
    c.setLineWidth(0.6)
    c.rect(36, 36, page_width - 72, page_height - 72, stroke=1, fill=0)

    # Architectural Corner Markers
    c.setStrokeColorRGB(*C_COBALT)
    c.setFillColorRGB(*C_COBALT)
    c.setLineWidth(1.5)
    corners = [
        (36, 36, 1, 1),
        (page_width - 36, 36, -1, 1),
        (36, page_height - 36, 1, -1),
        (page_width - 36, page_height - 36, -1, -1),
    ]
    for cx, cy, dx, dy in corners:
        c.line(cx, cy, cx + dx * 16, cy)
        c.line(cx, cy, cx, cy + dy * 16)
        c.rect(cx + dx * 4 - 1.5, cy + dy * 4 - 1.5, 3, 3, stroke=0, fill=1)

    # Top Subject Badge
    if "대수" in title or "algebra" in textbook:
        badge_text = "고등 수학 영역  |  대수"
        eng_sub = "SYNERGY ALGEBRA CUSTOM TEST" if "시너지" in title else "ALGEBRA CUSTOM TEST"
    elif "확률과 통계" in title or "probability-statistics" in textbook:
        badge_text = "고등 수학 영역  |  확률과 통계"
        eng_sub = "SYNERGY PROBABILITY & STATISTICS CUSTOM TEST" if "시너지" in title else "PROBABILITY & STATISTICS CUSTOM TEST"
    elif "미적분" in title or "calculus" in textbook:
        badge_text = "고등 수학 영역  |  미적분"
        eng_sub = "SYNERGY CALCULUS CUSTOM TEST" if "시너지" in title else "CALCULUS CUSTOM TEST"
    elif "공통수학1" in title or "common-math-1" in textbook or "공수1" in title:
        badge_text = "고등 수학 영역  |  공통수학1"
        eng_sub = "COMMON MATHEMATICS I CUSTOM TEST"
    elif "공통수학" in title or "common-math-2" in textbook:
        badge_text = "고등 수학 영역  |  공통수학2"
        eng_sub = "COMMON MATHEMATICS II CUSTOM TEST"
    elif "3-1" in textbook or "middle-3" in textbook or "3-1" in title:
        badge_text = "중등 수학 영역  |  중3-1"
        eng_sub = "MIDDLE SCHOOL MATHEMATICS TEST"
    elif "중2" in textbook or "middle" in textbook:
        badge_text = "중등 수학 영역  |  중2-2"
        eng_sub = "MIDDLE SCHOOL MATHEMATICS TEST"
    else:
        badge_text = "고등 수학 영역  |  맞춤 클리닉"
        eng_sub = "MATHEMATICS CLINIC TEST"
    if badge_override:
        badge_text, eng_sub = badge_override

    badge_w = 175
    badge_h = 26
    badge_x = 50
    badge_y = page_height - 56 - badge_h
    c.setFillColorRGB(*C_COBALT_ICE)
    c.setStrokeColorRGB(*C_BORDER)
    c.setLineWidth(0.8)
    c.rect(badge_x, badge_y, badge_w, badge_h, stroke=1, fill=1)

    # Left indicator
    c.setFillColorRGB(*C_COBALT)
    c.rect(badge_x, badge_y, 6, badge_h, stroke=0, fill=1)

    c.setFillColorRGB(*C_MIDNIGHT)
    c.setFont(font_name, 9.5)
    c.drawString(badge_x + 16, badge_y + 8, badge_text)

    # Top Right Academy Name
    if cover_academy_name is None:
        cover_academy_name = academy_name
    if cover_academy_name:
        academy_right = page_width - badge_x
        academy_padding = 15
        academy_max_width = academy_right - (badge_x + badge_w) - 18
        academy_font_size = 19.0
        academy_text_width = c.stringWidth(cover_academy_name, font_name, academy_font_size)
        academy_text_limit = academy_max_width - 2 * academy_padding
        if academy_text_width > academy_text_limit:
            academy_font_size *= academy_text_limit / academy_text_width
            academy_text_width = academy_text_limit

        academy_width = max(106, academy_text_width + 2 * academy_padding)
        academy_height = 30
        academy_x = academy_right - academy_width
        academy_center_y = badge_y + badge_h / 2
        academy_y = academy_center_y - academy_height / 2

        c.saveState()
        c.setFillColorRGB(*C_MIDNIGHT)
        c.rect(academy_x, academy_y, academy_width, academy_height, stroke=0, fill=1)
        c.setFillColorRGB(*C_COBALT)
        c.rect(academy_x, academy_y, 5, academy_height, stroke=0, fill=1)

        c.setFillColorRGB(1, 1, 1)
        c.setStrokeColorRGB(1, 1, 1)
        c.setLineWidth(academy_font_size * 0.016)
        c.setFont(font_name, academy_font_size)
        c.drawCentredString(
            academy_x + (academy_width + 5) / 2,
            academy_center_y - academy_font_size * 0.32,
            cover_academy_name,
            mode=2,
        )
        c.restoreState()

    center_x = page_width / 2.0
    slot_center_y = page_height - 195.0

    # 1-1. Center Mascot / Logo Stage (방안 A: 배경 투명화 + 세련된 더블 테두리 링 유지)
    if include_character:
        c.setStrokeColorRGB(*C_BORDER)
        c.setLineWidth(0.8)
        c.circle(center_x, slot_center_y, 74, stroke=1, fill=0)

        c.setStrokeColorRGB(0.78, 0.84, 0.92)
        c.setLineWidth(0.6)
        c.circle(center_x, slot_center_y, 67, stroke=1, fill=0)

        # 4 Crosshair Ticks
        c.setStrokeColorRGB(*C_COBALT)
        c.setLineWidth(1.0)
        for deg_dx, deg_dy in [(0, -74), (0, 74), (-74, 0), (74, 0)]:
            c.line(center_x + deg_dx * 0.94, slot_center_y + deg_dy * 0.94,
                   center_x + deg_dx * 1.06, slot_center_y + deg_dy * 1.06)

        char_bytes = custom_character_bytes
        if not char_bytes:
            base_dir = os.path.dirname(os.path.abspath(__file__))
            is_middle = (department == "middle") or ("middle" in str(textbook).lower())
            if is_middle:
                candidates = [
                    os.path.join(base_dir, "middle-logo.png"),
                    os.path.join(base_dir, "..", "public", "middle-logo.png"),
                    os.path.join(base_dir, "dasan-mirae-logo.png"),
                    os.path.join(base_dir, "..", "public", "dasan-mirae-logo.png"),
                    os.path.join(base_dir, "character.png"),
                    os.path.join(base_dir, "..", "public", "character.png"),
                ]
            else:
                candidates = [
                    os.path.join(base_dir, "character.png"),
                    os.path.join(base_dir, "..", "public", "character.png"),
                    os.path.join(base_dir, "middle-logo.png"),
                    os.path.join(base_dir, "..", "public", "middle-logo.png"),
                    os.path.join(base_dir, "dasan-mirae-logo.png"),
                    os.path.join(base_dir, "..", "public", "dasan-mirae-logo.png"),
                ]
            for cand in candidates:
                if os.path.exists(cand):
                    try:
                        with open(cand, "rb") as f:
                            char_bytes = f.read()
                        break
                    except Exception:
                        pass

        if char_bytes:
            try:
                pil_img = Image.open(BytesIO(char_bytes))
                iw, ih = pil_img.size
                aspect = ih / iw if iw > 0 else 1.0
                max_w, max_h = 98.0, 112.0
                tw = max_w
                th = tw * aspect
                if th > max_h:
                    th = max_h
                    tw = th / aspect
                c.drawImage(ImageReader(BytesIO(char_bytes)), center_x - tw / 2, slot_center_y - th / 2, tw, th, mask="auto")
            except Exception as e:
                print("[-] Cover character insert error:", e)

    # 2. Center Title Area
    center_y = page_height - 385.0
    c.setStrokeColorRGB(*C_BORDER)
    c.setLineWidth(0.8)
    c.line(100, center_y + 75, page_width - 100, center_y + 75)
    c.setStrokeColorRGB(*C_COBALT)
    c.setLineWidth(1.8)
    c.line(center_x - 45, center_y + 75, center_x + 45, center_y + 75)

    # English Sub Label
    c.setFillColorRGB(*C_COBALT)
    c.setFont("Helvetica-Bold", 9.5)
    c.drawCentredString(center_x, center_y + 52, eng_sub)

    # Main Title
    c.setFillColorRGB(*C_MIDNIGHT)
    # 긴 제목(내신 '동화고 고1 2025 2학기 기말고사' 등)만 줄여서 표지 폭 안에 넣는다. 기존 교재 제목은 36 그대로.
    title_size = 36.0
    while title_size > 18 and c.stringWidth(title, font_name, title_size) > page_width - 120:
        title_size -= 1
    c.setFont(font_name, title_size)
    c.drawCentredString(center_x, center_y + 5, title)

    # Subtitle
    c.setFillColorRGB(*C_SLATE_TXT)
    subtitle_size = 13.5
    while subtitle_size > 9 and c.stringWidth(subtitle, font_name, subtitle_size) > page_width - 120:
        subtitle_size -= 0.5
    c.setFont(font_name, subtitle_size)
    c.drawCentredString(center_x, center_y - 32, subtitle)

    # Bottom Accent Line & Diamond Jewel
    c.setStrokeColorRGB(*C_BORDER)
    c.setLineWidth(0.8)
    c.line(100, center_y - 65, page_width - 100, center_y - 65)
    c.setStrokeColorRGB(*C_COBALT)
    c.setLineWidth(1.8)
    c.line(center_x - 45, center_y - 65, center_x + 45, center_y - 65)

    # Diamond Jewel
    c.saveState()
    c.translate(center_x, center_y - 65)
    c.rotate(45)
    c.setFillColorRGB(*C_COBALT)
    c.rect(-4.5, -4.5, 9, 9, stroke=0, fill=1)
    c.setFillColorRGB(1, 1, 1)
    c.rect(-1.5, -1.5, 3, 3, stroke=0, fill=1)
    c.restoreState()

    # 3. Bottom Student Info Card
    card_w = 400
    card_h = 168
    card_x = (page_width - card_w) / 2
    card_y = page_height - 595 - card_h

    # Card background & border
    c.setFillColorRGB(1, 1, 1)
    c.setStrokeColorRGB(*C_BORDER)
    c.setLineWidth(1.0)
    c.rect(card_x, card_y, card_w, card_h, stroke=1, fill=1)

    # Card Header Band
    c.setFillColorRGB(*C_MIDNIGHT)
    c.rect(card_x, card_y + card_h - 36, card_w, 36, stroke=0, fill=1)
    c.setFillColorRGB(*C_COBALT)
    c.rect(card_x, card_y + card_h - 36, 6, 36, stroke=0, fill=1)

    c.setFillColorRGB(1, 1, 1)
    c.setFont(font_name, 11.5)
    c.drawString(card_x + 22, card_y + card_h - 23, "수험생 및 평가 정보")

    c.setFont("Helvetica-Bold", 8)
    c.setFillColorRGB(0.70, 0.80, 0.95)
    c.drawRightString(card_x + card_w - 18, card_y + card_h - 22, "CUSTOM CLINIC")

    # Info Items
    total_pages = max(1, (total_problems + 3) // 4)
    disp_name = (
        student_name
        if ("," in student_name or "\n" in student_name or "외" in student_name or student_name.endswith("학생"))
        else f"{student_name} 학생"
    )
    info_items = [
        ("학 생 성 명", disp_name, True),
        ("소 속 학 원", academy_name, False),
        ("출 제 문 항", f"총 {total_problems}문항 ({total_pages}페이지)", False),
        ("응 시 일 자", date_str, False),
    ]

    row_y = card_y + card_h - 60
    for idx, (lbl, val, is_hl) in enumerate(info_items):
        if idx % 2 == 1:
            c.setFillColorRGB(0.975, 0.985, 0.995)
            c.rect(card_x + 4, row_y - 5, card_w - 8, 22, stroke=0, fill=1)

        c.setFillColorRGB(*C_COBALT)
        c.circle(card_x + 24, row_y + 5, 2.5, stroke=0, fill=1)

        c.setFillColorRGB(*C_SLATE_TXT)
        c.setFont(font_name, 10.5)
        c.drawString(card_x + 36, row_y + 2, lbl)
        c.drawString(card_x + 118, row_y + 2, ":")

        if is_hl:
            c.setFillColorRGB(*C_COBALT)
            font_sz = 13.0
            if len(val) > 20:
                font_sz = 9.5
            elif len(val) > 13:
                font_sz = 11.0
            c.setFont(font_name, font_sz)
            c.drawString(card_x + 138, row_y + 2, val)
        else:
            c.setFillColorRGB(*C_MIDNIGHT)
            c.setFont(font_name, 10.5)
            c.drawString(card_x + 138, row_y + 2, val)

        row_y -= 24.5

    # Bottom Footer Guide Quote
    guide_text = f"{academy_name}  |  성실한 풀이와 오답 정리가 실력을 만듭니다."
    c.setFillColorRGB(*C_SLATE_TXT)
    c.setFont(font_name, 9)
    c.drawCentredString(center_x, 38, guide_text)


def draw_cover(
    c: canvas.Canvas,
    student: str,
    grade: str,
    page_width: float,
    page_height: float,
    textbook: str,
    cover_options: dict | None = None,
) -> None:
    """Delegates to draw_test_cover for complete test generator styling."""
    opts = cover_options or {}
    draw_test_cover(
        c,
        student_name=student,
        title=opts.get("title") or TEXTBOOKS.get(textbook, {}).get("title", "맞춤 오답노트"),
        academy_name=opts.get("academy_name") or "다산미래학원",
        subtitle=opts.get("subtitle") or "학생 맞춤형 클리닉 & 실전 평가",
        date_str=opts.get("date_str") or None,
        total_problems=opts.get("total_problems", 0),
        include_character=opts.get("include_character", True),
        custom_character_bytes=opts.get("custom_character_bytes"),
        textbook=textbook,
        department=opts.get("department"),
        badge_override=opts.get("badge_override"),
        cover_academy_name=opts.get("cover_academy_name"),
    )


def draw_footer(c: canvas.Canvas, page_number: int, page_width: float, academy_name: str = "다산미래학원") -> None:
    left = PRINT_SIDE_MARGIN
    right = page_width - PRINT_SIDE_MARGIN
    c.setStrokeColorRGB(0.72, 0.72, 0.72)
    c.setLineWidth(0.45)
    c.line(left, 9.5 * mm, right, 9.5 * mm)
    c.setFillColorRGB(0.16, 0.16, 0.16)
    c.setFont("HYSMyeongJo-Medium", 8)
    c.drawString(left, 5.2 * mm, academy_name)
    c.drawRightString(right, 5.2 * mm, str(page_number))


CORRECTION_FONT_SIZE = 8
CORRECTION_LINE_HEIGHT = 4.5 * mm


def answer_page_notes(textbook: str, numbers: list[int], answers: dict[int, Any]) -> list[str]:
    """정답표 아래 안내를 문항 차례로: 정답 정정(실제로 바로잡은 값 new 가 찍히는 문항만), 문제를 고친 문항, 문제 오류.
    테스트지만들기와 같은 문구. 단 오답노트에는 시험지 순번이 없어 교재 번호만 쓴다."""
    corrections = load_answer_corrections(textbook)
    fixed_problems = load_problem_corrections(textbook)
    errors = load_problem_errors(textbook)
    notes = []
    for number in sorted(set(numbers)):
        old, new = corrections.get(number, (None, None))
        if new is not None and answers.get(number) == new:
            notes.append(f"※ 교재 {number}번: 교재 정답 오류로 고쳤습니다. (교재 {old} → 바른 답 {new})")
        if number in fixed_problems:
            notes.append(f"※ 교재 {number}번: 문제 오류로 고쳤습니다. ({fixed_problems[number]})")
        if number in errors:
            notes.append(f"※ 교재 {number}번: 문제에 오류가 있습니다. ({errors[number]})")
    return notes


def wrap_note_lines(c: canvas.Canvas, notes: list[str], max_width: float) -> list[str]:
    lines = []
    for note in notes:
        line = ""
        for ch in note:
            if c.stringWidth(line + ch, "HYSMyeongJo-Medium", CORRECTION_FONT_SIZE) > max_width:
                lines.append(line)
                line = ""
            line += ch
        lines.append(line)
    return lines


def split_long_answer(text: str, fits: Callable[[str], bool]) -> list[str]:
    """긴 정답을 칸에 들어가는 줄로 나눈다. 두 줄이면 되면 소문항(⑵⑶)·"또는" 앞, 다음은 괄호 밖 쉼표 뒤에서('(0, -1)' 이 쪼개지지 않게), 아니면 글자 단위로."""
    spaces = [i for i, ch in enumerate(text[:-1]) if ch == " "]
    parts = [i for i in spaces if text[i + 1] in "⑵⑶⑷⑸" or text.startswith("또는", i + 1)]
    commas = [i for i in spaces if text[i - 1] == "," and text[:i].count("(") == text[:i].count(")")]
    for spot in parts[::-1] + commas[::-1]:
        if fits(text[:spot]) and fits(text[spot + 1:]):
            return [text[:spot], text[spot + 1:]]
    lines = [""]
    for ch in text:
        if not fits(lines[-1] + ch):
            lines.append("")
        lines[-1] += ch
    return lines


def lay_out_answer(c: canvas.Canvas, text: str, room: float) -> tuple[float, list[str], bool]:
    """정답 한 칸의 (글자 크기, 줄, 온전한가). 온전하지 않음 = 식 중간에서 끊겼거나 끝이 … 로 잘림."""
    font = "HYSMyeongJo-Medium"
    size = 12.0
    while size > 8.5 and c.stringWidth(text, font, size) > room:
        size -= 0.5
    if c.stringWidth(text, font, size) <= room:
        return size, [text], True
    # 서술형처럼 긴 정답: 7pt 로 칸 안에서 두 줄까지, 넘치면 5.5pt 까지 줄이고 그래도 넘치면 끝을 … 로
    size = 7.0
    lines = split_long_answer(text, lambda part: c.stringWidth(part, font, size) <= room)
    while len(lines) > 2 and size > 5.5:
        size -= 0.5
        lines = split_long_answer(text, lambda part: c.stringWidth(part, font, size) <= room)
    if len(lines) > 2:
        lines = lines[:2]
        while c.stringWidth(lines[1] + "…", font, size) > room:
            lines[1] = lines[1][:-1]
        lines[1] += "…"
    return size, [line.strip() for line in lines], " ".join(lines) == text


def draw_answer_text(c: canvas.Canvas, x_right: float, y: float, text: str, size: float) -> None:
    """정답 한 줄을 오른쪽 맞춤으로. ⁴ 는 글꼴에 없어 빈칸으로 나오는 보기 프로그램이 있어 작은 4 를 올려 찍는다."""
    font = "HYSMyeongJo-Medium"  # 부르는 쪽이 이미 이 글꼴·size 로 맞춰 둠
    if "⁴" not in text:
        c.drawRightString(x_right, y, text)
        return
    step = c.stringWidth("³", font, size)  # ³ 과 같은 폭(⁴ 는 폭 정보도 없어 한 글자 폭으로 잡힌다)
    x = x_right - c.stringWidth(text.replace("⁴", "³"), font, size)
    for index, part in enumerate(text.split("⁴")):
        if index:
            c.setFont(font, size * 0.6)
            c.drawString(x + size * 0.08, y + size * 0.36, "4")
            c.setFont(font, size)
            x += step
        c.drawString(x, y, part)
        x += c.stringWidth(part, font, size)


def draw_answer_page(c: canvas.Canvas, numbers: list[int], answers: dict[int, Any], page_number: int, page_width: float, page_height: float, textbook: str, academy_name: str = "다산미래학원", labels: dict[int, str] | None = None, answer_source: str | None = None) -> None:
    left = PRINT_SIDE_MARGIN
    right = page_width - PRINT_SIDE_MARGIN
    top = page_height - 18 * mm
    c.setFillColorRGB(0.12, 0.27, 0.48)
    c.setFont("HYSMyeongJo-Medium", 22)
    c.drawString(left, top, "빠른 정답")
    c.setFillColorRGB(0.35, 0.35, 0.35)
    c.setFont("HYSMyeongJo-Medium", 9)
    c.drawRightString(right, top + 1 * mm, f"오답 {len(numbers)}문제")
    c.setStrokeColorRGB(0.12, 0.27, 0.48)
    c.setLineWidth(1.2)
    c.line(left, top - 4 * mm, right, top - 4 * mm)

    gap = 6 * mm
    columns = 2 if len(numbers) <= 24 else 3 if len(numbers) <= 48 else 4
    if columns > 2 and TEXTBOOKS.get(textbook, {}).get("whole_long_answers"):
        room = (right - left - gap * (columns - 1)) / columns - 9 * mm - c.stringWidth("0000", "HYSMyeongJo-Medium", 12)
        if not all(lay_out_answer(c, answers[number], room)[2] for number in numbers if isinstance(answers.get(number), str)):
            columns = 2
    rows = (len(numbers) + columns - 1) // columns
    area_top = top - 14 * mm
    area_bottom = 19 * mm
    # labels(내신)일 때 numbers 는 순번이라 교재 번호와 다르다 → 안내 없음
    note_lines = [] if labels else wrap_note_lines(c, answer_page_notes(textbook, numbers, answers), right - left)
    if note_lines:
        # 정답 줄은 7mm 까지만 줄이고 문구 자리를 만든다. 그래도 넘치면 더 있다는 것만 알린다.
        room = int((area_top - area_bottom - rows * 7 * mm) / CORRECTION_LINE_HEIGHT) - 1
        if len(note_lines) > room:
            note_lines = note_lines[:room - 1] + ["※ 이 밖에도 안내할 문항이 더 있습니다."]
        area_bottom += (len(note_lines) + 1) * CORRECTION_LINE_HEIGHT
    row_height = min(11 * mm, (area_top - area_bottom) / max(rows, 1))
    column_width = (right - left - gap * (columns - 1)) / columns
    for index, number in enumerate(numbers):
        column = index // rows
        row = index % rows
        x = left + column * (column_width + gap)
        y = area_top - (row + 1) * row_height
        c.setFillColorRGB(0.96, 0.97, 0.99) if row % 2 == 0 else c.setFillColorRGB(1, 1, 1)
        c.rect(x, y, column_width, row_height, stroke=0, fill=1)
        c.setFillColorRGB(0.18, 0.18, 0.18)
        c.setFont("HYSMyeongJo-Medium", 12)
        number_text = labels.get(number, str(number)) if labels else f"{number:04d}"
        c.drawString(x + 3 * mm, y + (row_height - 12) / 2 + 1, number_text)

        ans_val = answers.get(number)
        if isinstance(ans_val, str):
            # 긴 정답(내신·고쟁이, 시너지 공수1 270번 등)은 번호 글자와 겹치지 않게 줄인다. 들어가면 12pt 그대로
            room = column_width - 9 * mm - c.stringWidth(number_text, "HYSMyeongJo-Medium", 12)
            size, lines, _ = lay_out_answer(c, ans_val, room)
            c.setFont("HYSMyeongJo-Medium", size)
            if size >= 8.5:
                draw_answer_text(c, x + column_width - 3 * mm, y + (row_height - size) / 2 + 1, lines[0], size)
            else:
                top = y + row_height / 2 + (len(lines) - 1) * size * 0.6 - size * 0.35
                for line_index, line in enumerate(lines):
                    draw_answer_text(c, x + column_width - 3 * mm, top - line_index * size * 1.2, line, size)
        elif ans_val:
            reader = ImageReader(BytesIO(ans_val))
            iw, ih = reader.getSize()
            max_w = column_width - 24 * mm
            max_h = row_height - 2 * mm
            scale = min(max_w / iw, max_h / ih)
            dw, dh = iw * scale, ih * scale
            img_x = x + column_width - dw - 3 * mm
            img_y = y + (row_height - dh) / 2
            c.drawImage(reader, img_x, img_y, dw, dh, mask="auto")

    if note_lines:
        c.setFillColorRGB(0.3, 0.3, 0.3)
        c.setFont("HYSMyeongJo-Medium", CORRECTION_FONT_SIZE)
        table_bottom = area_top - rows * row_height
        for line_index, line in enumerate(note_lines, start=1):
            c.drawString(left, table_bottom - (line_index + 0.3) * CORRECTION_LINE_HEIGHT, line)

    c.setFillColorRGB(0.45, 0.45, 0.45)
    c.setFont("HYSMyeongJo-Medium", 7.5)
    c.drawString(left, 13.5 * mm, answer_source if answer_source is not None else TEXTBOOKS.get(textbook, {}).get("answer_source", ""))
    draw_footer(c, page_number, page_width, academy_name)


def draw_page_header(c: canvas.Canvas, text: str, page_width: float, page_height: float) -> None:
    """문항 페이지 맨 위 머리말(내신: 학교·학년·시험 이름). 칸 위 10mm 여백 안에만 그린다."""
    c.setFillColorRGB(0.12, 0.27, 0.48)
    c.setFont("HYGothic-Medium", 8.5)
    c.drawRightString(page_width - PRINT_SIDE_MARGIN, page_height - 7.2 * mm, text)
    c.setFillColorRGB(0, 0, 0)


SOLUTION_QR_SIZE = 20 * mm
SOLUTION_QR_ZONE = 3 * mm + SOLUTION_QR_SIZE + 1 * mm  # QR 이 있는 칸은 이 높이만큼 문제 그림을 위쪽에만 배치


def draw_solution_qr(c: canvas.Canvas, url: str, cell_x: float, cell_y: float, cell_w: float) -> None:
    """칸 오른쪽 아래 손풀이 QR: 인쇄물은 휴대폰으로 찍고, 패드에서는 QR 을 누르면 열린다."""
    qr_x, qr_y = cell_x + cell_w - 3 * mm - SOLUTION_QR_SIZE, cell_y + 3 * mm
    # 흰 여백을 2칸으로 줄여 같은 크기에서 무늬를 크게(패드 화면을 휴대폰으로 찍을 때 유리)
    widget = QrCodeWidget(url, barLevel="M", barBorder=2)
    x1, y1, x2, y2 = widget.getBounds()
    drawing = Drawing(SOLUTION_QR_SIZE, SOLUTION_QR_SIZE,
                      transform=[SOLUTION_QR_SIZE / (x2 - x1), 0, 0, SOLUTION_QR_SIZE / (y2 - y1), 0, 0])
    drawing.add(widget)
    renderPDF.draw(drawing, c, qr_x, qr_y)
    c.linkURL(url, (qr_x, qr_y, qr_x + SOLUTION_QR_SIZE, qr_y + SOLUTION_QR_SIZE), relative=0, thickness=0)


def draw_item_label(c: canvas.Canvas, text: str, x: float, y: float) -> None:
    """내신 칸 번호: '3번'은 남색, '3번 변형1'은 '변형1'만 주황 글자로 구분."""
    base, _, variant = text.partition(" ")
    c.setFont("HYGothic-Medium", 10)
    c.setFillColorRGB(0.07, 0.11, 0.22)
    c.drawString(x, y, base)
    if variant:
        offset = c.stringWidth(base + " ", "HYGothic-Medium", 10)
        c.setFillColorRGB(0.80, 0.36, 0.05)
        c.drawString(x + offset, y, variant)
    c.setFillColorRGB(0, 0, 0)


def create_pdf(student: str, grade: str, images: list[tuple[int, bytes]], answers: dict[int, str] | None, textbook: str, cover_options: dict | None = None, solution_links: dict[int, str] | None = None, labels: dict[int, str] | None = None) -> bytes:
    """교재 오답노트 2x2. labels 가 있으면(내신) images 의 정수는 순번이고, 칸·정답표에는 labels 글자를 쓴다."""
    solution_links = solution_links or {}
    opts = cover_options or {}
    include_cover = opts.get("include_cover", True)
    academy_name = opts.get("academy_name") or "다산미래학원"
    page_header = opts.get("page_header")
    pdfmetrics.registerFont(UnicodeCIDFont("HYSMyeongJo-Medium"))
    if labels or page_header:
        pdfmetrics.registerFont(UnicodeCIDFont("HYGothic-Medium"))
    output = BytesIO()
    page_width, page_height = A4
    c = canvas.Canvas(output, pagesize=A4, pageCompression=1)
    if include_cover:
        opts_with_prob = dict(opts)
        opts_with_prob.setdefault("total_problems", len(images))
        draw_cover(c, student, grade, page_width, page_height, textbook, opts_with_prob)
        c.showPage()

    side, bottom, gap = PRINT_SIDE_MARGIN, 14 * mm, 5 * mm
    cell_w = (page_width - side * 2 - gap) / 2
    cell_h = (page_height - 10 * mm - bottom - gap) / 2
    boxes = [(side, bottom + cell_h + gap), (side + cell_w + gap, bottom + cell_h + gap), (side, bottom), (side + cell_w + gap, bottom)]
    for page_index, page_start in enumerate(range(0, len(images), 4), start=1):
        for index, (number, data) in enumerate(images[page_start:page_start + 4]):
            x, y = boxes[index]
            c.roundRect(x, y, cell_w, cell_h, 2 * mm)
            if labels:
                draw_item_label(c, labels.get(number, str(number)), x + 3 * mm, y + cell_h - 6 * mm)
            else:
                c.setFont("Helvetica-Bold", 9)
                label_number = f"{number:04d}" if "ssen" in textbook else str(number)
                c.drawString(x + 3 * mm, y + cell_h - 6 * mm, f"No. {label_number}")
            reader = pdf_image_reader(data, 900, 1150)
            iw, ih = reader.getSize()
            solution_url = solution_links.get(number)
            available_w = cell_w - 6 * mm
            available_h = cell_h - 14 * mm - (SOLUTION_QR_ZONE if solution_url else 0)
            scale = min(available_w / iw, available_h / ih)
            dw, dh = iw * scale, ih * scale
            c.drawImage(reader, x + (cell_w - dw) / 2, y + cell_h - 10 * mm - dh, dw, dh, preserveAspectRatio=True)
            if solution_url:
                draw_solution_qr(c, solution_url, x, y, cell_w)
        if page_header:
            draw_page_header(c, page_header, page_width, page_height)
        draw_footer(c, page_index, page_width, academy_name)
        c.showPage()
    if answers is not None:
        numbers = [number for number, _ in images]
        answer_chunks = [numbers[i:i + 60] for i in range(0, len(numbers), 60)]
        first_answer_page = (len(images) + 3) // 4 + 1
        for index, chunk in enumerate(answer_chunks):
            draw_answer_page(c, chunk, answers, first_answer_page + index, page_width, page_height, textbook, academy_name,
                             labels=labels, answer_source=opts.get("answer_source"))
            if page_header:
                draw_page_header(c, page_header, page_width, page_height)
            if index < len(answer_chunks) - 1:
                c.showPage()
    c.save()
    return output.getvalue()


def parse_olympus_answer_block(block: str) -> dict[int, str]:
    answers: dict[int, str] = {}
    def find_marker(number: int, start: int) -> tuple[int, int] | None:
        match = re.search(rf"(?<!\d){number:02d}\s+", block[start:])
        return None if match is None else (start + match.start(), start + match.end())

    current = 1
    marker = find_marker(current, 0)
    while marker is not None:
        next_marker = find_marker(current + 1, marker[1])
        end = next_marker[0] if next_marker is not None else len(block)
        value = " ".join(block[marker[1]:end].split())
        if value:
            answers[current] = value
        if next_marker is None:
            break
        current += 1
        marker = next_marker
    return answers


# 해설 PDF 의 분수·근호는 수식 글꼴이라 글자로 읽으면 깨진다. 513문항을 정답 쪽 그림과 모두 견줘 이 두 꼴(세 문항)뿐임을 확인(2027-01-02).
OLYMPUS_GARBLED_ANSWERS = {";2!;": "1/2", "'¶26": "√26"}


def load_olympus_answers(supabase_url: str, secret_key: str, bucket: str) -> dict[tuple[int, str, int], str]:
    cache_key = "olympus-answers"
    with ANSWER_CACHE_LOCK:
        if cache_key in ANSWER_CACHE:
            return dict(ANSWER_CACHE[cache_key])

    headers = {"apikey": secret_key}
    object_path = urllib.parse.quote(f"{bucket}/olympus-calculus/answers.pdf", safe="/")
    data = request_bytes(f"{supabase_url}/storage/v1/object/authenticated/{object_path}", headers)
    texts = [page.extract_text() or "" for page in PdfReader(BytesIO(data)).pages]
    headings = {
        "유형완성하기": "유형 완성하기",
        "서술형완성하기": "서술형 완성하기",
        "고난도도전": "내신 + 수능 고난도 도전",
    }
    result: dict[tuple[int, str, int], str] = {}
    for problem_type, heading in headings.items():
        unit_index = 0
        for text_value in texts:
            start = 0
            while True:
                position = text_value.find(heading, start)
                if position < 0:
                    break
                answer_start = position + len(heading)
                answer_end = text_value.find("본문", answer_start)
                if answer_end >= 0:
                    parsed = parse_olympus_answer_block(text_value[answer_start:answer_end])
                    if parsed:
                        unit_index += 1
                        for number, answer in parsed.items():
                            result[(unit_index, problem_type, number)] = OLYMPUS_GARBLED_ANSWERS.get(answer, answer)
                start = answer_start
    with ANSWER_CACHE_LOCK:
        ANSWER_CACHE[cache_key] = result
    return dict(result)


def create_olympus_pdf(student: str, grade: str, items: list[tuple[str, str, int, bytes]], answers: dict[tuple[int, str, int], str], cover_options: dict | None = None) -> bytes:
    opts = cover_options or {}
    include_cover = opts.get("include_cover", True)
    academy_name = opts.get("academy_name") or "다산미래학원"
    pdfmetrics.registerFont(UnicodeCIDFont("HYSMyeongJo-Medium"))
    output = BytesIO()
    width, height = A4
    c = canvas.Canvas(output, pagesize=A4, pageCompression=1)
    if include_cover:
        opts_with_prob = dict(opts)
        opts_with_prob.setdefault("total_problems", len(items))
        draw_cover(c, student, grade, width, height, "olympus-calculus", opts_with_prob)
        c.showPage()
    side, bottom, gap = PRINT_SIDE_MARGIN, 14 * mm, 5 * mm
    # 사용자가 단원을 임의 순서로 추가해도 PDF는 교재 단원 순서로 정렬한다.
    ordered_items = sorted(items, key=lambda item: int(item[0].split(".", 1)[0]))
    groups = []
    current_group = []
    current_wide = None
    for item in ordered_items:
        item_wide = item[1] == "고난도도전"
        if current_group and (item_wide != current_wide or len(current_group) >= 4):
            groups.append(current_group)
            current_group = []
        current_group.append(item)
        current_wide = item_wide
    if current_group:
        groups.append(current_group)
    normal_w = (width - side * 2 - gap) / 2
    for page_index, group in enumerate(groups, start=1):
        wide = group[0][1] == "고난도도전"
        rows = 4 if wide else 2
        cell_h = (height - 10 * mm - bottom - gap * (rows - 1)) / rows
        slots = []
        for row in range(rows):
            y = height - 10 * mm - (row + 1) * cell_h - row * gap
            if wide:
                slots.append((side, y, width - side * 2, cell_h))
            else:
                slots.extend(((side, y, normal_w, cell_h), (side + normal_w + gap, y, normal_w, cell_h)))
        for index, (unit, problem_type, number, data) in enumerate(group):
            x, y, box_w, box_h = slots[index]
            c.roundRect(x, y, box_w, box_h, 2 * mm)
            c.setFont("HYSMyeongJo-Medium", 8.5)
            c.drawString(x + 3 * mm, y + box_h - 5.3 * mm, f"{unit} · {problem_type} · {number}번")
            reader = pdf_image_reader(data, 1550 if wide else 900, 650 if wide else 1150)
            iw, ih = reader.getSize()
            scale = min((box_w - 6 * mm) / iw, (box_h - 14 * mm) / ih)
            dw, dh = iw * scale, ih * scale
            top_padding = 8 * mm if wide else 10 * mm
            c.drawImage(reader, x + (box_w - dw) / 2, y + box_h - top_padding - dh, dw, dh, preserveAspectRatio=True)
        draw_footer(c, page_index, width, academy_name)
        c.showPage()
    selected = [
        (unit, problem_type, number, answers.get((int(unit.split(".", 1)[0]), problem_type, number)))
        for unit, problem_type, number, _ in ordered_items
    ]
    missing = [f"{unit} / {problem_type} / {number}번" for unit, problem_type, number, answer in selected if not answer]
    if missing:
        raise ValueError("빠른정답에 없는 문제번호입니다: " + ", ".join(missing))
    answer_chunks = [selected[i:i + 40] for i in range(0, len(selected), 40)]
    for index, chunk in enumerate(answer_chunks):
        draw_olympus_answer_page(c, chunk, len(groups) + index + 1, width, height, academy_name)
        if index < len(answer_chunks) - 1:
            c.showPage()
    c.save()
    return output.getvalue()


def draw_olympus_answer_page(c: canvas.Canvas, items: list[tuple[str, str, int, str]], page_number: int, width: float, height: float, academy_name: str = "다산미래학원") -> None:
    left, right, top = PRINT_SIDE_MARGIN, width - PRINT_SIDE_MARGIN, height - 18 * mm
    c.setFillColorRGB(0.12, 0.27, 0.48)
    c.setFont("HYSMyeongJo-Medium", 22)
    c.drawString(left, top, "빠른 정답")
    c.setFillColorRGB(0.35, 0.35, 0.35)
    c.setFont("HYSMyeongJo-Medium", 9)
    c.drawRightString(right, top + 1 * mm, f"오답 {len(items)}문제")
    c.setStrokeColorRGB(0.12, 0.27, 0.48)
    c.setLineWidth(1.2)
    c.line(left, top - 4 * mm, right, top - 4 * mm)
    columns = 2
    rows = (len(items) + 1) // 2
    area_top, row_height, gap = top - 14 * mm, 11 * mm, 6 * mm
    column_width = (right - left - gap) / 2
    short_type = {"유형완성하기": "유형", "서술형완성하기": "서술", "고난도도전": "고난도"}
    for index, (unit, problem_type, number, answer) in enumerate(items):
        column, row = index // rows, index % rows
        x = left + column * (column_width + gap)
        y = area_top - (row + 1) * row_height
        c.setFillColorRGB(0.96, 0.97, 0.99) if row % 2 == 0 else c.setFillColorRGB(1, 1, 1)
        c.rect(x, y, column_width, row_height, stroke=0, fill=1)
        c.setFillColorRGB(0.18, 0.18, 0.18)
        c.setFont("HYSMyeongJo-Medium", 9)
        label = f"{unit.split('.', 1)[0]}단원 {short_type[problem_type]} {number}번"
        c.drawString(x + 2 * mm, y + 3.5 * mm, label)
        c.drawRightString(x + column_width - 2 * mm, y + 3.5 * mm, str(answer))
    c.setFillColorRGB(0.45, 0.45, 0.45)
    c.setFont("HYSMyeongJo-Medium", 7.5)
    c.drawString(left, 13.5 * mm, TEXTBOOKS["olympus-calculus"]["answer_source"])
    draw_footer(c, page_number, width, academy_name)


BLACKLABEL_CHAPTER_SLUGS = {
    "I. 삼각형의 성질": "ch1",
    "II. 사각형의 성질": "ch2",
    "III. 도형의 닮음": "ch3",
    "IV. 피타고라스 정리": "ch4",
    "V. 확률": "ch5",
}

BLACKLABEL_STAGE_SLUGS = {
    "시험에 꼭 나오는 문제": "must",
    "A등급을 위한 문제": "grade-a",
    "종합 사고력 도전 문제": "challenge",
    "미리보는 학력평가": "mock",
    "대단원평가": "review",
}


def load_blacklabel_image(supabase_url: str, secret_key: str, bucket: str, chapter: str, subunit: str, stage: str, number_str: str, textbook: str = "blacklabel-middle-2-2") -> bytes:
    cache_key = f"blacklabel:{textbook}:{chapter}:{subunit}:{stage}:{number_str}"
    cached = IMAGE_CACHE.get(cache_key)
    if cached is not None:
        return cached

    headers = {"apikey": secret_key}
    num = int(number_str) if number_str.isdigit() else None
    candidates: list[str] = []
    if num is not None:
        candidates.append(f"{num:04d}.png")
        candidates.append(f"{num}.png")
        candidates.append(f"{num:02d}.png")
    candidates.append(f"{number_str}.png")
    if num is not None:
        candidates.append(f"{num}-1.png")

    if textbook == "blacklabel-middle-3-1":
        c_slug = "ch" + chapter[:2]
        s_slug = stage.lower()
        for filename in candidates:
            object_path = urllib.parse.quote(f"{bucket}/blacklabel-middle-3-1/{c_slug}/{s_slug}/{filename}", safe="/")
            try:
                data = request_bytes(f"{supabase_url}/storage/v1/object/authenticated/{object_path}", headers)
                IMAGE_CACHE.set(cache_key, data)
                return data
            except urllib.error.HTTPError as err:
                if err.code in (400, 404):
                    continue
                raise
        clean_ch = chapter.replace("_", " ")
        raise ValueError(f"블랙라벨 문제 이미지를 찾을 수 없습니다: [{clean_ch} > {stage}] {number_str}번")

    c_slug = BLACKLABEL_CHAPTER_SLUGS.get(chapter, "ch1")
    sub_slug = "sub" + subunit.strip().split()[0]
    s_slug = BLACKLABEL_STAGE_SLUGS.get(stage, "must")

    for filename in candidates:
        object_path = urllib.parse.quote(f"{bucket}/blacklabel-middle-2-2/{c_slug}/{sub_slug}/{s_slug}/{filename}", safe="/")
        try:
            data = request_bytes(f"{supabase_url}/storage/v1/object/authenticated/{object_path}", headers)
            IMAGE_CACHE.set(cache_key, data)
            return data
        except urllib.error.HTTPError as err:
            if err.code in (400, 404):
                continue
            raise
    raise ValueError(f"블랙라벨 문제 이미지를 찾을 수 없습니다: [{subunit} > {stage}] {number_str}번 (해당 단계의 제공 번호를 확인해 주세요)")


def load_blacklabel_answers(supabase_url: str, secret_key: str, bucket: str) -> dict[str, str]:
    cache_key = "blacklabel-answers:2-2"
    with ANSWER_CACHE_LOCK:
        if cache_key in ANSWER_CACHE:
            return dict(ANSWER_CACHE[cache_key])

    local_path = Path(__file__).resolve().parent / "blacklabel_answers.json"
    if local_path.is_file():
        ans = json.loads(local_path.read_text(encoding="utf-8"))
        with ANSWER_CACHE_LOCK:
            ANSWER_CACHE[cache_key] = ans
        return dict(ans)
    headers = {"apikey": secret_key}
    object_path = urllib.parse.quote(f"{bucket}/blacklabel-middle-2-2/blacklabel_answers.json", safe="/")
    data = request_bytes(f"{supabase_url}/storage/v1/object/authenticated/{object_path}", headers)
    ans = json.loads(data.decode("utf-8"))
    with ANSWER_CACHE_LOCK:
        ANSWER_CACHE[cache_key] = ans
    return dict(ans)


def draw_blacklabel_answer_page(
    c: canvas.Canvas,
    items: list[tuple[str, str, str, str, bytes]],
    answers: dict[str, str],
    page_number: int,
    page_width: float,
    page_height: float,
    answer_page_index: int,
    total_answer_pages: int,
    academy_name: str = "다산미래학원",
) -> None:
    left = PRINT_SIDE_MARGIN
    right = page_width - PRINT_SIDE_MARGIN
    top = page_height - 18 * mm

    c.setFillColorRGB(0.08, 0.13, 0.22)
    c.setFont("HYSMyeongJo-Medium", 22)
    title = "빠른 정답"
    if total_answer_pages > 1:
        title += f" ({answer_page_index}/{total_answer_pages})"
    c.drawString(left, top, title)

    c.setFillColorRGB(0.35, 0.35, 0.35)
    c.setFont("HYSMyeongJo-Medium", 9)
    c.drawRightString(right, top + 1 * mm, f"오답 {len(items)}문제")

    c.setStrokeColorRGB(0.08, 0.13, 0.22)
    c.setLineWidth(1.2)
    c.line(left, top - 4 * mm, right, top - 4 * mm)

    columns = 2 if len(items) <= 24 else 3
    rows = (len(items) + columns - 1) // columns
    area_top = top - 14 * mm
    area_bottom = 19 * mm
    row_height = min(11 * mm, (area_top - area_bottom) / max(rows, 1))
    gap = 6 * mm
    column_width = (right - left - gap * (columns - 1)) / columns

    for index, (chapter, subunit, stage, num_str, _) in enumerate(items):
        column = index // rows
        row = index % rows
        x = left + column * (column_width + gap)
        y = area_top - (row + 1) * row_height

        c.setFillColorRGB(0.96, 0.97, 0.99) if row % 2 == 0 else c.setFillColorRGB(1, 1, 1)
        c.rect(x, y, column_width, row_height, stroke=0, fill=1)

        c.setFillColorRGB(0.18, 0.18, 0.18)
        c.setFont("HYSMyeongJo-Medium", 8.5)
        clean_sub = subunit.split(" ", 1)[-1] if " " in subunit else subunit
        short_stage = stage[:4]
        c.drawString(x + 2 * mm, y + 3.5 * mm, f"{clean_sub} {short_stage} {num_str}번")

        num_int = int(num_str) if num_str.isdigit() else None
        keys = [
            f"{chapter}/{subunit}/{stage}/{num_str}",
            f"{chapter}/{subunit}/{stage}/{num_int}" if num_int is not None else None,
            f"{chapter}/{subunit}/{stage}/{num_int:04d}" if num_int is not None else None,
        ]
        ans = next((answers[k] for k in keys if k and k in answers), "해설참조")
        c.drawRightString(x + column_width - 2 * mm, y + 3.5 * mm, str(ans))

    c.setFillColorRGB(0.45, 0.45, 0.45)
    c.setFont("HYSMyeongJo-Medium", 7.5)
    c.drawString(left, 13.5 * mm, TEXTBOOKS["blacklabel-middle-2-2"]["answer_source"])
    draw_footer(c, page_number, page_width, academy_name)


def create_blacklabel_pdf(
    student: str,
    grade: str,
    items: list[tuple[str, str, str, str, bytes]],
    answers: dict[str, str],
    cover_options: dict | None = None,
    textbook: str = "blacklabel-middle-2-2",
) -> bytes:
    opts = cover_options or {}
    include_cover = opts.get("include_cover", True)
    academy_name = opts.get("academy_name") or "다산미래학원"
    pdfmetrics.registerFont(UnicodeCIDFont("HYSMyeongJo-Medium"))
    output = BytesIO()
    width, height = A4
    c = canvas.Canvas(output, pagesize=A4, pageCompression=1)
    if include_cover:
        opts_with_prob = dict(opts)
        opts_with_prob.setdefault("total_problems", len(items))
        draw_cover(c, student, grade, width, height, textbook, opts_with_prob)
        c.showPage()

    side, bottom, gap = PRINT_SIDE_MARGIN, 14 * mm, 5 * mm
    cell_w = (width - side * 2 - gap) / 2
    cell_h = (height - 10 * mm - bottom - gap) / 2
    boxes = [
        (side, bottom + cell_h + gap),
        (side + cell_w + gap, bottom + cell_h + gap),
        (side, bottom),
        (side + cell_w + gap, bottom),
    ]

    total_prob_pages = (len(items) + 3) // 4
    for p in range(total_prob_pages):
        chunk = items[p * 4 : (p + 1) * 4]
        for idx, (chapter, subunit, stage, num_str, data) in enumerate(chunk):
            x, y = boxes[idx]
            c.roundRect(x, y, cell_w, cell_h, 2 * mm)
            c.setFont("HYSMyeongJo-Medium", 8.5)
            disp_unit = subunit if subunit and subunit != "-" else chapter.replace("_", " ")
            c.drawString(x + 3 * mm, y + cell_h - 5.5 * mm, f"[{disp_unit}] {stage} {num_str}번")
            reader = pdf_image_reader(data, 900, 1150)
            iw, ih = reader.getSize()
            available_w, available_h = cell_w - 6 * mm, cell_h - 14 * mm
            scale = min(available_w / iw, available_h / ih)
            dw, dh = iw * scale, ih * scale
            c.drawImage(reader, x + (cell_w - dw) / 2, y + cell_h - 9.5 * mm - dh, dw, dh, preserveAspectRatio=True)
        draw_footer(c, p + 1, width, academy_name)
        c.showPage()

    if answers:
        answer_chunks = [items[i:i + 48] for i in range(0, len(items), 48)]
        for chunk_idx, chunk in enumerate(answer_chunks, start=1):
            draw_blacklabel_answer_page(
                c, chunk, answers, total_prob_pages + chunk_idx, width, height, chunk_idx, len(answer_chunks), academy_name
            )
            if chunk_idx < len(answer_chunks):
                c.showPage()

    c.save()
    return output.getvalue()


CONCEPT_STAGE_SLUGS = {
    "01_개념익히기": "concept",
    "01_개념익히기_1": "concept1",
    "01_개념익히기_2": "concept2",
    "02_핵심유형": "type",
    "02_핵심유형_1": "type1",
    "02_핵심유형_2": "type2",
    "03_실력UP문제": "power",
    "04_실전테스트": "test",
}


def load_concept_image(supabase_url: str, secret_key: str, bucket: str, chapter: str, subunit: str, stage: str, number_str: str, textbook: str = "concept-middle-2-2") -> bytes:
    cache_key = f"concept:{textbook}:{chapter}:{subunit}:{stage}:{number_str}"
    cached = IMAGE_CACHE.get(cache_key)
    if cached is not None:
        return cached

    headers = {"apikey": secret_key}
    num = int(number_str) if number_str.isdigit() else None
    candidates: list[str] = []
    if num is not None:
        candidates.append(f"{num:04d}.png")
        candidates.append(f"{num}.png")
    candidates.append(f"{number_str}.png")
    if num is not None:
        candidates.append(f"{num}-1.png")

    if textbook == "concept-middle-3-1":
        c_slug = "ch" + chapter[:2]
        s_slug = "finish" if "마무리" in stage else "type"
        for filename in candidates:
            object_path = urllib.parse.quote(f"{bucket}/concept-middle-3-1/{c_slug}/{s_slug}/{filename}", safe="/")
            try:
                data = request_bytes(f"{supabase_url}/storage/v1/object/authenticated/{object_path}", headers)
                IMAGE_CACHE.set(cache_key, data)
                return data
            except urllib.error.HTTPError as err:
                if err.code in (400, 404):
                    continue
                raise
        clean_ch = chapter.replace("_", " ")
        clean_stg = stage.replace("_", " ")
        raise ValueError(f"개념유형(파워) 문제 이미지를 찾을 수 없습니다: [{clean_ch} > {clean_stg}] {number_str}번")

    c_slug = "ch" + chapter[:2]
    sub_slug = "sub" + subunit[:2]
    s_slug = CONCEPT_STAGE_SLUGS.get(stage, stage)

    for filename in candidates:
        object_path = urllib.parse.quote(f"{bucket}/concept-middle-2-2/{c_slug}/{sub_slug}/{s_slug}/{filename}", safe="/")
        try:
            data = request_bytes(f"{supabase_url}/storage/v1/object/authenticated/{object_path}", headers)
            IMAGE_CACHE.set(cache_key, data)
            return data
        except urllib.error.HTTPError as err:
            if err.code in (400, 404):
                continue
            raise
    clean_sub = subunit.replace("_", " ")
    clean_stg = stage.replace("_", " ")
    raise ValueError(f"개념유형파워 문제 이미지를 찾을 수 없습니다: [{clean_sub} > {clean_stg}] {number_str}번 (해당 단계의 제공 번호를 확인해 주세요)")


def create_concept_pdf(
    student: str,
    grade: str,
    items: list[tuple[str, str, str, str, bytes]],
    cover_options: dict | None = None,
    textbook: str = "concept-middle-2-2",
) -> bytes:
    opts = cover_options or {}
    include_cover = opts.get("include_cover", True)
    academy_name = opts.get("academy_name") or "다산미래학원"
    pdfmetrics.registerFont(UnicodeCIDFont("HYSMyeongJo-Medium"))
    output = BytesIO()
    width, height = A4
    c = canvas.Canvas(output, pagesize=A4, pageCompression=1)
    if include_cover:
        opts_with_prob = dict(opts)
        opts_with_prob.setdefault("total_problems", len(items))
        draw_cover(c, student, grade, width, height, textbook, opts_with_prob)
        c.showPage()

    concept_items = [it for it in items if "개념익히기" in it[2] or "01_개념" in it[2]]
    grid_items = [it for it in items if "개념익히기" not in it[2] and "01_개념" not in it[2]]

    current_page = 1
    side, bottom, gap = PRINT_SIDE_MARGIN, 14 * mm, 5 * mm

    if concept_items:
        groups = [concept_items[i:i + 4] for i in range(0, len(concept_items), 4)]
        cell_h = (height - 10 * mm - bottom - gap * 3) / 4
        box_w = width - side * 2
        for group in groups:
            for idx, (chapter, subunit, stage, num_str, data) in enumerate(group):
                y = height - 10 * mm - (idx + 1) * cell_h - idx * gap
                c.roundRect(side, y, box_w, cell_h, 2 * mm)
                c.setFont("HYSMyeongJo-Medium", 8.5)
                clean_sub = subunit.replace("_", " ")
                clean_stg = stage.replace("_", " ")
                c.drawString(side + 3 * mm, y + cell_h - 5.3 * mm, f"[{clean_sub}] {clean_stg}")
                c.drawRightString(side + box_w - 3 * mm, y + cell_h - 5.3 * mm, f"No. {num_str}")
                reader = pdf_image_reader(data, 1550, 650)
                iw, ih = reader.getSize()
                scale = min((box_w - 6 * mm) / iw, (cell_h - 12 * mm) / ih)
                dw, dh = iw * scale, ih * scale
                c.drawImage(reader, side + 3 * mm, y + cell_h - 9 * mm - dh, dw, dh, preserveAspectRatio=True)
            draw_footer(c, current_page, width, academy_name)
            c.showPage()
            current_page += 1

    if grid_items:
        groups = [grid_items[i:i + 4] for i in range(0, len(grid_items), 4)]
        cell_w = (width - side * 2 - gap) / 2
        cell_h = (height - 10 * mm - bottom - gap) / 2
        boxes = [
            (side, bottom + cell_h + gap),
            (side + cell_w + gap, bottom + cell_h + gap),
            (side, bottom),
            (side + cell_w + gap, bottom),
        ]
        for group in groups:
            for idx, (chapter, subunit, stage, num_str, data) in enumerate(group):
                x, y = boxes[idx]
                c.roundRect(x, y, cell_w, cell_h, 2 * mm)
                c.setFont("HYSMyeongJo-Medium", 8.5)
                clean_sub = subunit.replace("_", " ")
                clean_stg = stage.replace("_", " ")
                c.drawString(x + 3 * mm, y + cell_h - 5.3 * mm, f"[{clean_sub}] {clean_stg}")
                c.drawRightString(x + cell_w - 3 * mm, y + cell_h - 5.3 * mm, f"No. {num_str}")
                reader = pdf_image_reader(data, 900, 1150)
                iw, ih = reader.getSize()
                available_w, available_h = cell_w - 6 * mm, cell_h - 14 * mm
                scale = min(available_w / iw, available_h / ih)
                dw, dh = iw * scale, ih * scale
                c.drawImage(reader, x + 3 * mm, y + cell_h - 9 * mm - dh, dw, dh, preserveAspectRatio=True)
            draw_footer(c, current_page, width, academy_name)
            c.showPage()
            current_page += 1

    c.save()
    return output.getvalue()


BASIC_SSEN_CHAPTER_SLUGS = {
    "I. 도형의 성질": "ch1",
    "II. 도형의 닮음": "ch2",
    "III. 피타고라스 정리": "ch3",
    "IV. 확률": "ch4",
}


def basic_ssen_stage_slug(stage: str) -> str:
    if "기본&핵심유형 1" in stage:
        return "basic1"
    if "기본&핵심유형 2" in stage:
        return "basic2"
    if "기본&핵심유형 3" in stage:
        return "basic3"
    if "학교시험기출" in stage:
        return "school"
    return stage


def load_basic_ssen_image(
    supabase_url: str,
    secret_key: str,
    bucket: str,
    chapter: str,
    subunit: str,
    stage: str,
    number_str: str,
) -> bytes:
    cache_key = f"basic-ssen:{chapter}:{subunit}:{stage}:{number_str}"
    cached = IMAGE_CACHE.get(cache_key)
    if cached is not None:
        return cached

    num = int(number_str) if number_str.isdigit() else None
    filename = f"{num:04d}.png" if num is not None else f"{number_str}.png"

    # Local-first fast resolution
    for stg_cand in (stage, f"자신감 {stage}" if not stage.startswith("자신감") else stage):
        local_source = Path(r"D:\중등부교재작업\중2학년2학기\베이직쎈\문제모음_인쇄용") / chapter / subunit / stg_cand / filename
        if local_source.is_file():
            try:
                data = local_source.read_bytes()
                IMAGE_CACHE.set(cache_key, data)
                return data
            except Exception:
                pass

    c_slug = BASIC_SSEN_CHAPTER_SLUGS.get(chapter, "ch1")
    sub_slug = "sub" + subunit.strip().split()[0]
    s_slug = basic_ssen_stage_slug(stage)

    candidates = [filename]
    if num is not None:
        candidates.extend([f"{num}.png", f"{num:02d}.png"])

    headers = {"apikey": secret_key}
    for cand in candidates:
        object_path = urllib.parse.quote(f"{bucket}/basic-ssen-middle-2-2/{c_slug}/{sub_slug}/{s_slug}/{cand}", safe="/")
        try:
            data = request_bytes(f"{supabase_url}/storage/v1/object/authenticated/{object_path}", headers)
            IMAGE_CACHE.set(cache_key, data)
            return data
        except urllib.error.HTTPError as err:
            if err.code in (400, 404):
                continue
            raise
    clean_sub = subunit.replace("_", " ")
    clean_stg = stage.replace("_", " ")
    raise ValueError(f"베이직쎈 문제 이미지를 찾을 수 없습니다: [{clean_sub} > {clean_stg}] {number_str}번 (해당 단계의 제공 번호를 확인해 주세요)")


BASIC_SSEN_STAGE_ANSWER_MAP: dict[tuple[str, str], int] = {
    ("01 삼각형의 성질 (1)", "기본&핵심유형 1 (11~15쪽)"): 1,
    ("01 삼각형의 성질 (1)", "기본&핵심유형 2 (19~21쪽)"): 1,
    ("01 삼각형의 성질 (1)", "꼭 나오는 학교시험기출 (22~23쪽)"): 1,

    ("02 삼각형의 성질 (2)", "기본&핵심유형 1 (29~31쪽)"): 1,
    ("02 삼각형의 성질 (2)", "기본&핵심유형 2 (36~40쪽)"): 1,
    ("02 삼각형의 성질 (2)", "꼭 나오는 학교시험기출 (41~42쪽)"): 1,

    ("03 사각형의 성질 (1)", "기본&핵심유형 1 (47~50쪽)"): 2,
    ("03 사각형의 성질 (1)", "기본&핵심유형 2 (54~57쪽)"): 2,
    ("03 사각형의 성질 (1)", "꼭 나오는 학교시험기출 (58~59쪽)"): 2,

    ("04 사각형의 성질 (2)", "기본&핵심유형 1 (66~68쪽)"): 2,
    ("04 사각형의 성질 (2)", "기본&핵심유형 2 (72~74쪽)"): 2,
    ("04 사각형의 성질 (2)", "기본&핵심유형 3 (77~81쪽)"): 2,
    ("04 사각형의 성질 (2)", "꼭 나오는 학교시험기출 (82~84쪽)"): 2,

    ("05 도형의 닮음", "기본&핵심유형 1 (91~94쪽)"): 3,
    ("05 도형의 닮음", "기본&핵심유형 2 (98~101쪽)"): 3,
    ("05 도형의 닮음", "꼭 나오는 학교시험기출 (102~104쪽)"): 3,

    ("06 평행선 사이의 선분의 길이의 비", "기본&핵심유형 1 (109~111쪽)"): 3,
    ("06 평행선 사이의 선분의 길이의 비", "기본&핵심유형 2 (114~115쪽)"): 3,
    ("06 평행선 사이의 선분의 길이의 비", "꼭 나오는 학교시험기출 (116~117쪽)"): 3,

    ("07 삼각형의 무게중심과 닮음의 활용", "기본&핵심유형 1 (121~124쪽)"): 3,
    ("07 삼각형의 무게중심과 닮음의 활용", "기본&핵심유형 2 (128~130쪽)"): 3,
    ("07 삼각형의 무게중심과 닮음의 활용", "기본&핵심유형 3 (133~135쪽)"): 4,
    ("07 삼각형의 무게중심과 닮음의 활용", "꼭 나오는 학교시험기출 (136~138쪽)"): 4,

    ("08 피타고라스 정리", "기본&핵심유형 1 (144~147쪽)"): 4,
    ("08 피타고라스 정리", "기본&핵심유형 2 (150~151쪽)"): 4,
    ("08 피타고라스 정리", "기본&핵심유형 3 (155~156쪽)"): 4,
    ("08 피타고라스 정리", "꼭 나오는 학교시험기출 (157~158쪽)"): 4,

    ("09 경우의 수", "기본&핵심유형 1 (165~170쪽)"): 4,
    ("09 경우의 수", "기본&핵심유형 2 (175~178쪽)"): 5,
    ("09 경우의 수", "꼭 나오는 학교시험기출 (179~180쪽)"): 5,

    ("10 확률", "기본&핵심유형 1 (187~189쪽)"): 5,
    ("10 확률", "기본&핵심유형 2 (193~195쪽)"): 5,
    ("10 확률", "꼭 나오는 학교시험기출 (196~197쪽)"): 5,
}


def get_basic_ssen_answer_page(subunit: str, stage: str) -> int:
    clean_stage = stage.replace("자신감 ", "").strip()
    for (sub, stg), page_num in BASIC_SSEN_STAGE_ANSWER_MAP.items():
        clean_stg = stg.replace("자신감 ", "").strip()
        if (sub in subunit or subunit in sub) and (clean_stg in clean_stage or clean_stage in clean_stg):
            return page_num
    sub_digits = "".join(c for c in subunit if c.isdigit())
    if sub_digits in ("01", "1", "02", "2"):
        return 1
    if sub_digits in ("03", "3", "04", "4"):
        return 2
    if sub_digits in ("05", "5", "06", "6"):
        return 3
    if sub_digits in ("07", "7"):
        return 4 if ("3" in stage or "학교" in stage) else 3
    if sub_digits in ("08", "8"):
        return 4
    if sub_digits in ("09", "9"):
        return 5 if ("2" in stage or "학교" in stage) else 4
    if sub_digits in ("10",):
        return 5
    return 1


def load_basic_ssen_answers_pdf(supabase_url: str = "", secret_key: str = "", bucket: str = "textbook-problems") -> bytes | None:
    cache_key = "basic-ssen-answers-pdf"
    cached = IMAGE_CACHE.get(cache_key)
    if cached is not None:
        return cached

    api_cand = Path(__file__).resolve().parent / "basic_ssen_answers.pdf"
    if api_cand.is_file():
        try:
            data = api_cand.read_bytes()
            IMAGE_CACHE.set(cache_key, data)
            return data
        except Exception:
            pass
    local_cand = Path(r"D:\중등부교재작업\중2학년2학기\베이직쎈\중2-2 베이직쎈 빠른정답.pdf")
    if local_cand.is_file():
        try:
            data = local_cand.read_bytes()
            IMAGE_CACHE.set(cache_key, data)
            return data
        except Exception:
            pass
    if supabase_url and secret_key:
        object_path = urllib.parse.quote(f"{bucket}/basic-ssen-middle-2-2/answers.pdf", safe="/")
        url = f"{supabase_url}/storage/v1/object/authenticated/{object_path}"
        headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
        try:
            data = request_bytes(url, headers)
            IMAGE_CACHE.set(cache_key, data)
            return data
        except Exception as e:
            print("[-] Error loading basic_ssen_answers from Supabase:", e)
    return None


def load_basic_ssen_answers(supabase_url: str = "", secret_key: str = "", bucket: str = "textbook-problems") -> dict[str, str]:
    cache_key = "basic-ssen-answers"
    with ANSWER_CACHE_LOCK:
        if cache_key in ANSWER_CACHE:
            return dict(ANSWER_CACHE[cache_key])

    api_cand = Path(__file__).resolve().parent / "basic_ssen_answers.json"
    if api_cand.is_file():
        try:
            ans = json.loads(api_cand.read_text(encoding="utf-8"))
            with ANSWER_CACHE_LOCK:
                ANSWER_CACHE[cache_key] = ans
            return dict(ans)
        except Exception:
            pass
    return {}


def draw_basic_ssen_answer_page(
    c: canvas.Canvas,
    items: list[tuple[str, str, str, str, bytes]],
    answers: dict[str, str],
    page_number: int,
    page_width: float,
    page_height: float,
    answer_page_index: int,
    total_answer_pages: int,
    academy_name: str = "다산미래학원",
) -> None:
    left = PRINT_SIDE_MARGIN
    right = page_width - PRINT_SIDE_MARGIN
    top = page_height - 18 * mm

    c.setFillColorRGB(0.08, 0.13, 0.22)
    c.setFont("HYSMyeongJo-Medium", 22)
    title = "빠른 정답"
    if total_answer_pages > 1:
        title += f" ({answer_page_index}/{total_answer_pages})"
    c.drawString(left, top, title)

    c.setFillColorRGB(0.35, 0.35, 0.35)
    c.setFont("HYSMyeongJo-Medium", 9)
    c.drawRightString(right, top + 1 * mm, f"오답 {len(items)}문제")

    c.setStrokeColorRGB(0.08, 0.13, 0.22)
    c.setLineWidth(1.2)
    c.line(left, top - 4 * mm, right, top - 4 * mm)

    columns = 2 if len(items) <= 24 else 3
    rows = (len(items) + columns - 1) // columns
    area_top = top - 14 * mm
    area_bottom = 19 * mm
    row_height = min(11 * mm, (area_top - area_bottom) / max(rows, 1))
    gap = 6 * mm
    column_width = (right - left - gap * (columns - 1)) / columns

    for index, (chapter, subunit, stage, num_str, _) in enumerate(items):
        column = index // rows
        row = index % rows
        x = left + column * (column_width + gap)
        y = area_top - (row + 1) * row_height

        c.setFillColorRGB(0.96, 0.97, 0.99) if row % 2 == 0 else c.setFillColorRGB(1, 1, 1)
        c.rect(x, y, column_width, row_height, stroke=0, fill=1)

        c.setFillColorRGB(0.18, 0.18, 0.18)
        c.setFont("HYSMyeongJo-Medium", 8.5)
        clean_sub = subunit.split(" ", 1)[-1] if " " in subunit else subunit
        clean_stg = stage.replace("자신감 ", "")
        short_stage = "기본" if "기본" in clean_stg else ("학교" if "학교" in clean_stg else clean_stg[:3])
        c.drawString(x + 2 * mm, y + 3.5 * mm, f"{clean_sub} {short_stage} {num_str}번")

        num_int = int(num_str) if num_str.isdigit() else None
        keys = [
            f"{chapter}/{subunit}/{clean_stg}/{num_str}",
            f"{chapter}/{subunit}/{clean_stg}/{num_int}" if num_int is not None else None,
            f"{chapter}/{subunit}/{clean_stg}/{num_int:04d}" if num_int is not None else None,
            f"{chapter}/{subunit}/{stage}/{num_str}",
            f"{chapter}/{subunit}/{stage}/{num_int}" if num_int is not None else None,
            f"{chapter}/{subunit}/{stage}/{num_int:04d}" if num_int is not None else None,
        ]
        ans = next((answers[k] for k in keys if k and k in answers), "해설참조")
        c.drawRightString(x + column_width - 2 * mm, y + 3.5 * mm, str(ans))

    c.setFillColorRGB(0.45, 0.45, 0.45)
    c.setFont("HYSMyeongJo-Medium", 7.5)
    c.drawString(left, 13.5 * mm, "출처: 베이직쎈 중2-2 빠른정답")
    draw_footer(c, page_number, page_width, academy_name)


def create_basic_ssen_pdf(
    student: str,
    grade: str,
    items: list[tuple[str, str, str, str, bytes]],
    cover_options: dict | None = None,
    supabase_url: str = "",
    secret_key: str = "",
    bucket: str = "textbook-problems",
) -> bytes:
    opts = cover_options or {}
    include_cover = opts.get("include_cover", True)
    academy_name = opts.get("academy_name") or "다산미래학원"
    pdfmetrics.registerFont(UnicodeCIDFont("HYSMyeongJo-Medium"))
    output = BytesIO()
    width, height = A4
    c = canvas.Canvas(output, pagesize=A4, pageCompression=1)
    if include_cover:
        opts_with_prob = dict(opts)
        opts_with_prob.setdefault("total_problems", len(items))
        draw_cover(c, student, grade, width, height, "basic-ssen-middle-2-2", opts_with_prob)
        c.showPage()

    current_page = 1
    side, bottom, gap = PRINT_SIDE_MARGIN, 14 * mm, 5 * mm
    groups = [items[i:i + 4] for i in range(0, len(items), 4)]
    cell_w = (width - side * 2 - gap) / 2
    cell_h = (height - 10 * mm - bottom - gap) / 2
    boxes = [
        (side, bottom + cell_h + gap),
        (side + cell_w + gap, bottom + cell_h + gap),
        (side, bottom),
        (side + cell_w + gap, bottom),
    ]
    for group in groups:
        for idx, (chapter, subunit, stage, num_str, data) in enumerate(group):
            x, y = boxes[idx]
            c.roundRect(x, y, cell_w, cell_h, 2 * mm)
            c.setFont("HYSMyeongJo-Medium", 8.5)
            clean_sub = subunit.replace("_", " ")
            clean_stg = stage.replace("_", " ")
            c.drawString(x + 3 * mm, y + cell_h - 5.3 * mm, f"[{clean_sub}] {clean_stg}")
            c.drawRightString(x + cell_w - 3 * mm, y + cell_h - 5.3 * mm, f"No. {num_str}")
            reader = pdf_image_reader(data, 900, 1150)
            iw, ih = reader.getSize()
            available_w, available_h = cell_w - 6 * mm, cell_h - 14 * mm
            scale = min((available_w / iw), (available_h / ih))
            dw, dh = iw * scale, ih * scale
            c.drawImage(reader, x + 3 * mm, y + cell_h - 9 * mm - dh, dw, dh, preserveAspectRatio=True)
        draw_footer(c, current_page, width, academy_name)
        c.showPage()
        current_page += 1

    # Check for structured JSON answers first (selected-problems-only table)
    basic_ssen_answers = load_basic_ssen_answers(supabase_url, secret_key, bucket)
    if basic_ssen_answers:
        total_prob_pages = current_page - 1
        answer_chunks = [items[i:i + 48] for i in range(0, len(items), 48)]
        for chunk_idx, chunk in enumerate(answer_chunks, start=1):
            draw_basic_ssen_answer_page(
                c, chunk, basic_ssen_answers, total_prob_pages + chunk_idx, width, height, chunk_idx, len(answer_chunks), academy_name
            )
            if chunk_idx < len(answer_chunks):
                c.showPage()
        c.save()
        return output.getvalue()

    c.save()
    pdf_bytes = output.getvalue()

    # Fallback: Append raw fast answer pages if json answers are unavailable
    needed_pages = sorted(set(
        get_basic_ssen_answer_page(subunit, stage)
        for _, subunit, stage, _, _ in items
    ))
    if not needed_pages:
        needed_pages = [1]

    ans_pdf_bytes = load_basic_ssen_answers_pdf(supabase_url, secret_key, bucket)
    if ans_pdf_bytes:
        try:
            ans_reader = PdfReader(BytesIO(ans_pdf_bytes))
            main_reader = PdfReader(BytesIO(pdf_bytes))
            writer = PdfWriter()
            for p in main_reader.pages:
                writer.add_page(p)

            total_ans = len(needed_pages)
            for idx, p_num in enumerate(needed_pages, start=1):
                if 1 <= p_num <= len(ans_reader.pages):
                    ans_page = ans_reader.pages[p_num - 1]
                    ans_page.scale_to(width, height)

                    overlay_pkt = BytesIO()
                    oc = canvas.Canvas(overlay_pkt, pagesize=A4)
                    oc.setFont("HYSMyeongJo-Medium", 8)
                    oc.setFillColorRGB(0.35, 0.35, 0.35)
                    oc.drawString(PRINT_SIDE_MARGIN, 5.2 * mm, f"{academy_name} | 베이직쎈 빠른 정답")
                    ans_label = f"빠른 정답 ({idx}/{total_ans})" if total_ans > 1 else "빠른 정답"
                    oc.drawRightString(width - PRINT_SIDE_MARGIN, 5.2 * mm, ans_label)
                    oc.showPage()
                    oc.save()
                    overlay_reader = PdfReader(BytesIO(overlay_pkt.getvalue()))
                    ans_page.merge_page(overlay_reader.pages[0])

                    writer.add_page(ans_page)

            out_stream = BytesIO()
            writer.write(out_stream)
            return out_stream.getvalue()
        except Exception as e:
            print("[-] Error appending basic ssen answer pages:", e)

    return pdf_bytes


class handler(BaseHTTPRequestHandler):
    def send_json_data(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status: int, message: str) -> None:
        self.send_json_data(status, {"error": message})

    def do_GET(self):
        body = json.dumps(
            {"status": "ok", "textbooks": sorted(TEXTBOOKS)},
            ensure_ascii=False,
        ).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        try:
            supabase_url = os.environ["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
            publishable_key = os.environ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]
            secret_key = os.environ["SUPABASE_SECRET_KEY"]
            bucket = os.environ.get("SUPABASE_STORAGE_BUCKET", "textbook-problems")
            auth = self.headers.get("Authorization", "")
            if not auth.startswith("Bearer "):
                return self.send_json(401, "로그인이 필요합니다.")
            user = verify_user(supabase_url, publishable_key, auth[7:])
            user_id = str(user.get("id", ""))
            if not user_id:
                raise ValueError("로그인 사용자 정보를 확인할 수 없습니다.")
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length))
            student = str(payload.get("student", "")).strip()
            grade = str(payload.get("grade", "")).strip()
            textbook = str(payload.get("textbook", ""))
            if not student or grade not in {"1학년", "2학년", "3학년"}:
                raise ValueError("학생 이름과 학년을 확인해 주세요.")
            if textbook not in TEXTBOOKS:
                raise ValueError("지원하지 않는 교재입니다.")

            # Cover & Styling options
            include_cover = payload.get("includeCover", True)
            if isinstance(include_cover, str):
                include_cover = include_cover.lower() not in ("false", "0", "no")
            else:
                include_cover = bool(include_cover)

            include_character = payload.get("includeCharacter", True)
            if isinstance(include_character, str):
                include_character = include_character.lower() not in ("false", "0", "no")
            else:
                include_character = bool(include_character)

            cover_title = payload.get("coverTitle") or None
            academy_name = payload.get("academyName") or "다산미래학원"
            cover_academy_name = payload.get("coverAcademyName")
            cover_subtitle = payload.get("coverSubtitle") or None
            test_date = payload.get("testDate") or None
            custom_character_str = payload.get("customCharacter")
            custom_character_bytes = None
            if custom_character_str and isinstance(custom_character_str, str):
                try:
                    if "," in custom_character_str:
                        custom_character_str = custom_character_str.split(",", 1)[1]
                    custom_character_bytes = base64.b64decode(custom_character_str)
                except Exception as e:
                    print("[-] Failed to decode customCharacter:", e)

            cover_options = {
                "include_cover": include_cover,
                "include_character": include_character,
                "title": cover_title,
                "academy_name": academy_name,
                "cover_academy_name": cover_academy_name.strip() if isinstance(cover_academy_name, str) else None,
                "subtitle": cover_subtitle,
                "date_str": test_date,
                "custom_character_bytes": custom_character_bytes,
                "department": payload.get("department"),
            }

            # Student(s) parsing (support single student or batch list)
            is_preview = bool(payload.get("preview", False))
            # 관리자 다운목록 [다시 받기](lib/reissue.ts): PDF 는 같은 경로로 만들고 사용량 기록에만 표시한다.
            # 오답 기록(wrong_answer_records)은 이 함수가 원래 쓰지 않는다(화면이 /api/wrong-records 로 따로 남김).
            reissue_meta = {"reissue": True} if payload.get("reissue") is True else {}
            is_batch_req = bool(payload.get("isBatch", False))
            raw_students = payload.get("studentNames")
            student_list: list[str] = []
            if raw_students:
                if isinstance(raw_students, str):
                    student_list = [n.strip() for n in raw_students.replace(",", "\n").split("\n") if n.strip()]
                elif isinstance(raw_students, list):
                    student_list = [str(n).strip() for n in raw_students if str(n).strip()]

            if not student_list:
                single_s = str(payload.get("student", "")).strip()
                if not single_s:
                    raise ValueError("학생 이름을 입력해 주세요.")
                student_list = [single_s]

            seen = set()
            unique_students: list[str] = []
            for s in student_list:
                if s not in seen:
                    unique_students.append(s)
                    seen.add(s)

            if not unique_students:
                raise ValueError("학생 이름을 1명 이상 입력해 주세요.")

            is_batch = (len(unique_students) > 1 and not is_preview and is_batch_req)

            if textbook == "olympus-calculus":
                raw_items = payload.get("olympusItems")
                if not isinstance(raw_items, list) or not raw_items:
                    raise ValueError("올림포스 문제를 목록에 추가해 주세요.")
                olympus_items = []
                total = 0
                for item in raw_items:
                    if not isinstance(item, dict):
                        raise ValueError("올림포스 입력 목록을 확인해 주세요.")
                    unit = str(item.get("unit", ""))
                    problem_type = str(item.get("problemType", ""))
                    if unit not in OLYMPUS_UNITS or problem_type not in OLYMPUS_TYPES:
                        raise ValueError("올림포스 단원과 문제유형을 확인해 주세요.")
                    numbers = parse_numbers(str(item.get("numbers", "")))
                    total += len(numbers)
                    if total > 100:
                        raise ValueError("전체 목록에서 최대 100문제까지 만들 수 있습니다.")
                    images = load_olympus_images(supabase_url, secret_key, bucket, unit, problem_type, numbers)
                    olympus_items.extend((unit, problem_type, number, data) for number, data in images)
                olympus_answers = load_olympus_answers(supabase_url, secret_key, bucket)
                problem_count = total

                def make_pdf(st: str) -> bytes:
                    return create_olympus_pdf(st, grade, olympus_items, olympus_answers, cover_options)

            elif textbook in ("blacklabel-middle-2-2", "blacklabel-middle-3-1"):
                raw_items = payload.get("blacklabelItems")
                if not isinstance(raw_items, list) or not raw_items:
                    raise ValueError("블랙라벨 문제를 목록에 추가해 주세요.")
                blacklabel_items = []
                total = 0
                for item in raw_items:
                    if not isinstance(item, dict):
                        raise ValueError("블랙라벨 입력 목록을 확인해 주세요.")
                    chapter = str(item.get("chapter", "")).strip()
                    subunit = str(item.get("subunit", "")).strip()
                    stage = str(item.get("stage", "")).strip()
                    tokens = parse_problem_tokens(str(item.get("numbers", "")))
                    total += len(tokens)
                    if total > 100:
                        raise ValueError("전체 목록에서 최대 100문제까지 만들 수 있습니다.")
                    max_workers = min(12, max(len(tokens), 1))
                    with ThreadPoolExecutor(max_workers=max_workers) as executor:
                        fetched = list(executor.map(
                            lambda n_str: (chapter, subunit, stage, n_str, load_blacklabel_image(supabase_url, secret_key, bucket, chapter, subunit, stage, n_str, textbook=textbook)),
                            tokens,
                        ))
                    blacklabel_items.extend(fetched)
                blacklabel_answers = load_blacklabel_answers(supabase_url, secret_key, bucket) if textbook == "blacklabel-middle-2-2" else {}
                problem_count = total

                def make_pdf(st: str) -> bytes:
                    return create_blacklabel_pdf(st, grade, blacklabel_items, blacklabel_answers, cover_options, textbook=textbook)

            elif textbook in ("concept-middle-2-2", "concept-middle-3-1"):
                raw_items = payload.get("conceptItems")
                if not isinstance(raw_items, list) or not raw_items:
                    raise ValueError("개념유형파워 문제를 목록에 추가해 주세요.")
                concept_items = []
                total = 0
                for item in raw_items:
                    if not isinstance(item, dict):
                        raise ValueError("개념유형파워 입력 목록을 확인해 주세요.")
                    chapter = str(item.get("chapter", "")).strip()
                    subunit = str(item.get("subunit", "")).strip()
                    stage = str(item.get("stage", "")).strip()
                    tokens = parse_problem_tokens(str(item.get("numbers", "")))
                    total += len(tokens)
                    if total > 100:
                        raise ValueError("전체 목록에서 최대 100문제까지 만들 수 있습니다.")
                    max_workers = min(12, max(len(tokens), 1))
                    with ThreadPoolExecutor(max_workers=max_workers) as executor:
                        fetched = list(executor.map(
                            lambda n_str: (chapter, subunit, stage, n_str, load_concept_image(supabase_url, secret_key, bucket, chapter, subunit, stage, n_str, textbook=textbook)),
                            tokens,
                        ))
                    concept_items.extend(fetched)
                problem_count = total

                def make_pdf(st: str) -> bytes:
                    return create_concept_pdf(st, grade, concept_items, cover_options, textbook=textbook)

            elif textbook == "basic-ssen-middle-2-2":
                raw_items = payload.get("basicSsenItems")
                if not isinstance(raw_items, list) or not raw_items:
                    raise ValueError("베이직쎈 문제를 목록에 추가해 주세요.")
                basic_ssen_items = []
                total = 0
                for item in raw_items:
                    if not isinstance(item, dict):
                        raise ValueError("베이직쎈 입력 목록을 확인해 주세요.")
                    chapter = str(item.get("chapter", "")).strip()
                    subunit = str(item.get("subunit", "")).strip()
                    stage = str(item.get("stage", "")).strip()
                    tokens = parse_problem_tokens(str(item.get("numbers", "")))
                    total += len(tokens)
                    if total > 100:
                        raise ValueError("전체 목록에서 최대 100문제까지 만들 수 있습니다.")
                    max_workers = min(12, max(len(tokens), 1))
                    with ThreadPoolExecutor(max_workers=max_workers) as executor:
                        fetched = list(executor.map(
                            lambda n_str: (chapter, subunit, stage, n_str, load_basic_ssen_image(supabase_url, secret_key, bucket, chapter, subunit, stage, n_str)),
                            tokens,
                        ))
                    basic_ssen_items.extend(fetched)
                problem_count = total

                def make_pdf(st: str) -> bytes:
                    return create_basic_ssen_pdf(
                        st,
                        grade,
                        basic_ssen_items,
                        cover_options,
                        supabase_url=supabase_url,
                        secret_key=secret_key,
                        bucket=bucket,
                    )

            else:
                numbers = parse_numbers(str(payload.get("numbers", "")))
                problem_count = len(numbers)
                images = load_images(supabase_url, secret_key, bucket, textbook, numbers)
                selected_answers = None
                if textbook == "synergy-algebra":
                    selected_answers = load_synergy_algebra_answers(supabase_url, secret_key, bucket, numbers)
                elif textbook not in ("ssen-middle-2-2", "ssen-middle-3-1", "ssen-common-math-1"):
                    all_answers = load_quick_answers(supabase_url, secret_key, bucket, textbook)
                    missing_answers = [number for number in numbers if number not in all_answers]
                    if missing_answers:
                        listed = ", ".join(f"{number:04d}" for number in missing_answers)
                        raise ValueError(f"빠른정답에 없는 문제번호입니다: {listed}")
                    selected_answers = {number: all_answers[number] for number in numbers}

                solution_qr_links: dict[int, str] = {}
                include_solution_qr = payload.get("includeSolutionQr", True)
                if isinstance(include_solution_qr, str):
                    include_solution_qr = include_solution_qr.lower() not in ("false", "0", "no")
                if include_solution_qr and textbook in SOLUTION_SOURCES:
                    try:
                        solution_qr_links = fetch_solution_links(textbook, numbers)
                    except Exception as error:
                        # 손풀이 링크를 못 가져와도 오답노트는 QR 없이 만든다
                        print("[-] solution links lookup failed:", type(error).__name__)

                def make_pdf(st: str) -> bytes:
                    result = create_pdf(st, grade, images, selected_answers, textbook, cover_options, solution_qr_links)
                    if textbook == "ssen-middle-2-2":
                        result = append_ssen_selected_answers(result, numbers)
                    return result

            title_label = cover_title or TEXTBOOKS.get(textbook, {}).get("title", "오답노트")

            if is_batch:
                # 인쇄는 ZIP 대신 학생별 PDF를 하나의 인쇄용 PDF로 합친다.
                if payload.get("printBatch"):
                    writer = PdfWriter()
                    for st_name in unique_students:
                        for page in PdfReader(BytesIO(make_pdf(st_name))).pages:
                            writer.add_page(page)
                    print_buffer = BytesIO()
                    writer.write(print_buffer)
                    print_bytes = print_buffer.getvalue()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/pdf")
                    self.send_header("Content-Disposition", 'inline; filename="wrong-answer-notes-print.pdf"')
                    self.send_header("Content-Length", str(len(print_bytes)))
                    self.end_headers()
                    self.wfile.write(print_bytes)
                    log_usage_event(
                        supabase_url, secret_key, user_id, "print_started", textbook,
                        problem_count, len(unique_students), {"mode": "batch"},
                    )
                    return

                zip_buffer = BytesIO()
                with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as zf:
                    for idx, st_name in enumerate(unique_students):
                        safe_name = "".join(c for c in st_name if c.isalnum() or c in (" ", "_", "-")).strip() or f"학생{idx+1}"
                        pdf_data = make_pdf(st_name)
                        zf.writestr(f"{safe_name}_{title_label}_오답노트.pdf", pdf_data)

                zip_bytes = zip_buffer.getvalue()
                zip_filename = f"{title_label}_학생별_오답노트_모음.zip"
                if len(zip_bytes) > 4_300_000:
                    download_url = upload_temporary_file(
                        supabase_url, secret_key, bucket, zip_bytes, "application/zip", "zip", zip_filename
                    )
                    if not is_preview:
                        log_usage_event(
                            supabase_url, secret_key, user_id, "pdf_generated", textbook,
                            problem_count, len(unique_students), {"format": "zip"},
                        )
                    return self.send_json_data(
                        200,
                        {
                            "downloadUrl": download_url,
                            "expiresIn": 1800,
                            "filename": zip_filename,
                        },
                    )
                self.send_response(200)
                self.send_header("Content-Type", "application/zip")
                encoded_zip_name = urllib.parse.quote(zip_filename)
                self.send_header(
                    "Content-Disposition",
                    f'attachment; filename="{encoded_zip_name}"; filename*=UTF-8\'\'{encoded_zip_name}',
                )
                self.send_header("Access-Control-Expose-Headers", "Content-Disposition, Content-Type")
                self.send_header("Content-Length", str(len(zip_bytes)))
                self.end_headers()
                self.wfile.write(zip_bytes)
                if not is_preview:
                    log_usage_event(
                        supabase_url, secret_key, user_id, "pdf_generated", textbook,
                        problem_count, len(unique_students), {"format": "zip"},
                    )
                return

            pdf = make_pdf(unique_students[0])
            if len(pdf) > 4_300_000:
                download_name = f"{unique_students[0]}_{grade}_{title_label}_오답노트.pdf"
                download_url = upload_temporary_pdf(
                    supabase_url, secret_key, bucket, pdf, None if is_preview else download_name
                )
                if not is_preview:
                    log_usage_event(
                        supabase_url, secret_key, user_id,
                        "print_started" if payload.get("printBatch") else "pdf_generated",
                        textbook, problem_count, 1, {"format": "pdf", "temporary": True, **reissue_meta},
                    )
                return self.send_json_data(
                    200,
                    {
                        "downloadUrl": download_url,
                        "expiresIn": 1800,
                    },
                )
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
            self.send_header("Content-Disposition", 'attachment; filename="wrong-answer-note.pdf"')
            self.send_header("Content-Length", str(len(pdf)))
            self.end_headers()
            self.wfile.write(pdf)
            if not is_preview:
                log_usage_event(
                    supabase_url, secret_key, user_id,
                    "print_started" if payload.get("printBatch") else "pdf_generated",
                    textbook, problem_count, 1, {"format": "pdf", **reissue_meta},
                )
        except KeyError:
            self.send_json(503, "서버 연결 설정이 아직 완료되지 않았습니다.")
        except urllib.error.HTTPError as error:
            err_msg = "로그인 또는 저장소 접근을 확인해 주세요."
            try:
                err_body = json.loads(error.read().decode("utf-8", errors="ignore"))
                if err_body.get("message"):
                    err_msg = err_body["message"]
            except Exception:
                pass
            self.send_json(401 if error.code in (401, 403) else 502, err_msg)
        except (ValueError, json.JSONDecodeError) as error:
            self.send_json(400, str(error))
        except Exception as err:
            self.send_json(500, f"PDF 생성 중 오류가 발생했습니다: {err}")
