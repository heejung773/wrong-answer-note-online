"""이 컴퓨터에서 써 볼 때 켜는 PDF 서버. 운영과 같은 api/generate.py 를 부르되 R2 에는 읽기만 한다.

- R2 로 나가는 요청은 GetObject·HeadObject 만 통과시키고 나머지(올리기·지우기)는 막는다.
- 4.3MB 가 넘어 R2 에 잠깐 올리던 PDF 는 이 프로그램의 기억에만 두고 127.0.0.1 주소로 준다.
- 로그인 확인·사용량은 NEXT_PUBLIC_SUPABASE_URL(가짜 서버)로 간다. 127.0.0.1 이 아니면 켜지지 않는다.
"""
from __future__ import annotations

from http.server import ThreadingHTTPServer
import os
from pathlib import Path
import sys
from urllib.parse import quote, urlsplit
import uuid

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
FILES: dict[str, tuple[bytes, str, str]] = {}


def read_only(params, model, **_) -> None:
    if model.name not in {"GetObject", "HeadObject"}:
        raise PermissionError(f"로컬에서는 R2 에 쓰지 않습니다: {model.name}")


def main(port: int) -> None:
    if urlsplit(os.environ.get("NEXT_PUBLIC_SUPABASE_URL", "")).hostname != "127.0.0.1":
        raise SystemExit("[중단] 가짜 Supabase 주소(127.0.0.1)가 아닙니다. scripts/tracking_local/start.mjs 로 켜 주세요.")
    os.environ.setdefault("TEXTBOOK_STORAGE_BACKEND", "r2")
    import storage_backend

    storage_backend.r2_client().meta.events.register_first("before-call.s3", read_only)

    def keep_here(key, data, content_type, download_filename=None):
        file_id = uuid.uuid4().hex
        FILES[file_id] = (data, content_type, download_filename or "note.pdf")
        while len(FILES) > 6:
            FILES.pop(next(iter(FILES)))
        return f"http://127.0.0.1:{port}/file/{file_id}"

    storage_backend.upload_r2_temporary = keep_here
    from api import generate

    generate.upload_r2_temporary = keep_here

    class Local(generate.handler):
        def do_GET(self):
            path = urlsplit(self.path).path
            if not path.startswith("/file/"):
                return super().do_GET()
            found = FILES.get(path.rsplit("/", 1)[-1])
            if not found:
                return self.send_json(404, "파일이 없습니다. 다시 만들어 주세요.")
            data, content_type, name = found
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            if "download=" in self.path:
                self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quote(name, safe='')}")
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):  # 학생 이름이 화면에 남지 않게
            pass

    class Server(ThreadingHTTPServer):
        def handle_error(self, request, client_address):  # 번호를 바꿔 미리보기를 그만둔 것은 오류가 아니다
            if not isinstance(sys.exc_info()[1], ConnectionError):
                super().handle_error(request, client_address)

    print(f"pdf: 127.0.0.1:{port} (R2 읽기만)", flush=True)
    Server(("127.0.0.1", port), Local).serve_forever()


if __name__ == "__main__":
    main(int(sys.argv[1]))
