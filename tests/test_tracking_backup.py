"""사본 만들기와 되살리기: 지어낸 학생과 이 컴퓨터 안의 가짜 Supabase 로만. python -m unittest tests.test_tracking_backup"""
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import gzip
import io
import json
from contextlib import redirect_stdout
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest import mock
from urllib.parse import parse_qsl, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import tracking_backup as B  # noqa: E402
import tracking_restore as R  # noqa: E402

KEY = "sb_secret_이것은새지않아야함".encode("ascii", "ignore").decode() + "zzz"


class Fake(BaseHTTPRequestHandler):
    """PostgREST 가운데 이 도구가 쓰는 것만. 한 번에 1000줄까지만 준다"""
    tables: dict = {}
    wrote: list = []
    extra = None  # 읽는 사이에 끼어드는 일
    lie = 0  # 서버가 말하는 줄 수를 틀리게

    def log_message(self, *_):
        pass

    def reply(self, code, body, headers=()):
        raw = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        for k, v in headers:
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def parts(self):
        url = urlsplit(self.path)
        return url.path.rsplit("/", 1)[1], dict(parse_qsl(url.query))

    def body(self):
        return json.loads(self.rfile.read(int(self.headers["Content-Length"])))

    def do_GET(self):
        table, q = self.parts()
        if not table:
            pk = {"id": {"description": "<pk/>"}}
            return self.reply(200, {"definitions": {t: {"properties": pk} for t in self.tables}})
        if table not in self.tables:
            return self.reply(404, {"code": "PGRST205", "message": "비밀"})
        rows = sorted(self.tables[table], key=lambda r: [str(r[c]) for c in q["order"].split(",")])
        page = rows[int(q["offset"]):][:min(int(q["limit"]), 1000)]
        if Fake.extra:
            todo, Fake.extra = Fake.extra, None
            todo()
        return self.reply(200, page, [("Content-Range", f"0-{len(page)}/{len(rows) + Fake.lie}")])

    def do_POST(self):
        table, q = self.parts()
        pk = q["on_conflict"].split(",")
        have = {tuple(r[c] for c in pk) for r in self.tables[table]}
        new = [r for r in self.body() if tuple(r[c] for c in pk) not in have]
        if table != "tracking_students" and table.startswith("tracking_") and any(r["student_id"] not in {s["id"] for s in self.tables["tracking_students"]} for r in new):
            return self.reply(409, {"code": "23503"})
        self.tables[table] += new
        Fake.wrote.append(("POST", table, len(new)))
        return self.reply(201, None)

    def do_PATCH(self):
        table, q = self.parts()
        hit = [r for r in self.tables[table] if all(str(r[k]) == v[3:] for k, v in q.items() if k != "select")]
        for r in hit:
            r.update(self.body())
        Fake.wrote.append(("PATCH", table, len(hit)))
        return self.reply(200, [{"id": 1} for _ in hit])


def rows():
    people = [{"id": f"s{i}", "name": n, "tag": t, "name_key": n, "tag_key": t, "rev": 1} for i, (n, t) in enumerate([("가상하나", ""), ("가상둘", "도농"), ("가상둘", "동화")])]
    return {
        "tracking_students": people,
        "tracking_grades": [{"student_id": p["id"], "school_year": 2027, "grade": "고1"} for p in people],
        "tracking_records": [{"id": f"r{i:04}", "student_id": f"s{i % 3}", "content_hash": f"h{i}", "wrong": [i], "rev": 1} for i in range(2400)],
        "tracking_sheets": [{"id": "p1", "student_id": "s0", "title": "가상 문제지"}],
        "wrong_answer_records": [{"id": i, "source": "fix", "student_key": "가상하나", "textbook": "t", "problem_key": str(i), "recorded_on": "2027-01-02"} for i in range(30)],
        "tracking_new": [{"id": 1}],
        "solution_links": [{"id": 1}],
    }


class Backup(unittest.TestCase):
    def setUp(self):
        Fake.tables, Fake.wrote, Fake.extra, Fake.lie = rows(), [], None, 0
        web = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=web.serve_forever, daemon=True).start()
        self.addCleanup(web.server_close)
        self.addCleanup(web.shutdown)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.place, self.env = Path(temp.name) / "백업", Path(temp.name) / "env"
        self.env.write_text(f'NEXT_PUBLIC_SUPABASE_URL="http://127.0.0.1:{web.server_port}"\nSUPABASE_SECRET_KEY={KEY}\n', encoding="utf-8")
        patch = mock.patch.object(B.time, "sleep")
        patch.start()
        self.addCleanup(patch.stop)

    def run_tool(self, tool, *args):
        out = io.StringIO()
        out.reconfigure = lambda **_: None
        with mock.patch.object(sys, "argv", ["x", "--자리", str(self.place), "--설정", str(self.env), *args]), redirect_stdout(out):
            code = tool.main()
        self.assertNotIn(KEY, out.getvalue())
        return code, out.getvalue()

    def status(self):
        text = (self.place / "상태.md").read_text(encoding="utf-8")
        for secret in (KEY, "가상하나", "가상둘", "127.0.0.1"):
            self.assertNotIn(secret, text)
        return text

    def today(self):
        return f"{datetime.now():%Y-%m-%d}"

    def test_all_pages_and_new_tables(self):
        code, out = self.run_tool(B)
        self.assertEqual(code, 0, out)
        folder = self.place / self.today()
        saved = json.loads(gzip.decompress((folder / "tracking_records.json.gz").read_bytes()))
        self.assertEqual(saved, sorted(Fake.tables["tracking_records"], key=lambda r: r["id"]))
        self.assertEqual({p.name for p in folder.iterdir()}, {"목록.json", *(f"{t}.json.gz" for t in Fake.tables if t != "solution_links")})
        self.assertIn("**정상**", self.status())
        self.assertIn("| tracking_records | 2400 | - |", self.status())
        self.assertEqual(Fake.wrote, [])
        # 같은 날 또 돌리면 새 폴더, 있던 것은 그대로
        before = {p.name: p.read_bytes() for p in folder.iterdir()}
        self.assertEqual(self.run_tool(B)[0], 0)
        self.assertEqual({p.name: p.read_bytes() for p in folder.iterdir()}, before)
        self.assertEqual(len(B.copies(self.place)), 2)

    def test_failure_keeps_old_copy(self):
        self.run_tool(B)
        before = sorted(p.name for p in self.place.iterdir())
        for broken, words in ((lambda: setattr(Fake, "lie", 3), "다릅니다"), (lambda: Fake.tables.pop("tracking_sheets"), "404"), (lambda: Fake.tables["tracking_students"].pop(), "학생 표에 없는 학생")):
            with self.subTest(words):
                Fake.tables, Fake.lie = rows(), 0
                broken()
                code, out = self.run_tool(B)
                self.assertEqual(code, 1)
                self.assertIn(words, self.status())
                self.assertIn("**실패**", self.status())
                self.assertIn(f"마지막으로 된 사본: {self.today()}", self.status())
                self.assertEqual(sorted(p.name for p in self.place.iterdir()), before)
        self.env.write_text("NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9\nSUPABASE_SECRET_KEY=" + KEY, encoding="utf-8")
        self.assertEqual(self.run_tool(B)[0], 1)
        self.assertIn("닿지 않았습니다", self.status())

    def test_changed_while_reading_is_read_again(self):
        Fake.extra = lambda: Fake.tables["wrong_answer_records"].append({**Fake.tables["wrong_answer_records"][0], "id": 99})
        Fake.extra, later = None, Fake.extra
        Fake.extra = lambda: (later(), Fake.tables["tracking_records"].append({"id": "r9999", "student_id": "s0", "content_hash": "x", "wrong": [], "rev": 1}))
        self.assertEqual(self.run_tool(B)[0], 0)

    def test_sudden_drop(self):
        self.run_tool(B)
        Fake.tables["tracking_records"] = Fake.tables["tracking_records"][:1900]  # 20.8%
        code, _ = self.run_tool(B)
        self.assertEqual(code, 2)
        self.assertIn("**확인 필요**", self.status())
        self.assertIn("tracking_records: 2400 → 1900", self.status())
        self.assertEqual(self.run_tool(B)[0], 0)  # 다음 날은 정상이어도 알림은 남아 있다
        self.assertIn("**정상**", self.status())
        self.assertIn("2400 → 1900", self.status())
        del Fake.tables["tracking_records"][1600:]  # 15.8%: 알리지 않는다
        self.assertEqual(self.run_tool(B)[0], 0)

    def test_old_copies(self):
        today = date(2027, 12, 31)
        made = [(self.place / f"{today - timedelta(days=n)}", {"알림": []}) for n in range(364, -1, -1)]
        gone = B.old_copies(made, today)
        left = [f.name for f, _ in made if f not in gone]
        self.assertEqual(len([x for x in left if x >= "2027-11-01"]), 61)
        self.assertEqual([x for x in left if x < "2027-11-01"], [f"2027-{m:02}-01" for m in range(1, 11)])
        made[100][1]["알림"] = ["줄었음"]
        gone = B.old_copies(made, today)
        self.assertNotIn(made[100][0], gone)
        self.assertNotIn(made[99][0], gone)

    def test_prune_only_when_asked(self):
        self.run_tool(B)
        for name in ("2026-01-01", "2026-01-02"):
            (self.place / self.today()).rename(self.place / name)
            about = json.loads((self.place / name / "목록.json").read_text(encoding="utf-8"))
            (self.place / name / "목록.json").write_text(json.dumps({**about, "만든때": name}), encoding="utf-8")
            self.run_tool(B)
        self.assertEqual(len(B.copies(self.place)), 3)
        self.run_tool(B, "--정리")
        self.assertEqual([f.name[:10] for f, _ in B.copies(self.place)], ["2026-01-01", self.today(), self.today()])

    def test_never_in_repository(self):
        inside = Path(__file__).resolve().parents[1] / "output" / "백업"
        with mock.patch.object(Path, "exists", lambda p: p.name == ".git"):
            self.assertRaises(B.Stop, B.check_place, inside)
        self.assertRaises(B.Stop, B.check_place, Path("G:/내 드라이브/백업"))
        B.check_place(self.place)

    def test_restore_preview_writes_nothing(self):
        self.run_tool(B)
        Fake.tables["tracking_records"] = Fake.tables["tracking_records"][:5]
        before = json.dumps(Fake.tables)
        code, out = self.run_tool(R, "--사본", self.today(), "--모두")
        self.assertEqual(code, 0, out)
        self.assertIn("미리보기(쓰지 않음)", out)
        self.assertIn("tracking_records: 다시 넣을 줄 2395", out)
        self.assertEqual((json.dumps(Fake.tables), Fake.wrote), (before, []))
        self.assertEqual(len(B.copies(self.place)), 1)

    def test_restore_one_student(self):
        self.run_tool(B)
        was = json.loads(json.dumps(Fake.tables))
        for table in ("tracking_students", "tracking_grades", "tracking_records"):  # 둘째와 셋째가 통째로 없어짐
            Fake.tables[table] = [r for r in Fake.tables[table] if R.owner(r) == "s0"]
        self.assertIn("같은 이름이 둘 이상", self.run_tool(R, "--사본", self.today(), "--학생", "가상둘")[1])
        self.assertIn("없습니다", self.run_tool(R, "--사본", self.today(), "--학생", "없는이름")[1])
        code, out = self.run_tool(R, "--사본", self.today(), "--학생", "가상둘(도농)", "--실행")
        self.assertEqual(code, 0, out)
        self.assertIn("다시 읽어 확인했습니다", out)
        for table in ("tracking_students", "tracking_grades", "tracking_records"):
            key = lambda r: str(r)  # noqa: E731
            self.assertEqual(sorted(Fake.tables[table], key=key), sorted((r for r in was[table] if R.owner(r) in ("s0", "s1")), key=key))
        self.assertEqual(Fake.tables["wrong_answer_records"], was["wrong_answer_records"])
        self.assertEqual(len(B.copies(self.place)), 2)  # 쓰기 바로 앞 사본
        self.assertIn("되살릴 것이 없습니다", self.run_tool(R, "--사본", self.today(), "--학생", "가상둘(도농)", "--실행")[1])

    def test_changed_rows_only_when_asked(self):
        self.run_tool(B)
        row = Fake.tables["tracking_records"][7]
        row.update(wrong=[999], rev=4)
        Fake.tables["tracking_records"].append({"id": "new", "student_id": "s0", "content_hash": "new", "wrong": [], "rev": 1})
        args = ("--사본", self.today(), "--표", "tracking_records")
        out = self.run_tool(R, *args, "--실행")[1]
        self.assertIn("그대로 둘 줄 1(--덮어쓰기", out)
        self.assertEqual(row["wrong"], [999])
        code, out = self.run_tool(R, *args, "--덮어쓰기", "--실행")
        self.assertEqual(code, 0, out)
        self.assertEqual((row["wrong"], row["rev"]), ([7], 5))
        self.assertIn("new", [r["id"] for r in Fake.tables["tracking_records"]])  # 새로 생긴 것은 지우지 않는다

    def test_same_content_is_not_doubled(self):
        self.run_tool(B)
        Fake.tables["tracking_records"][3]["id"] = "다른줄"  # 지운 뒤 같은 것을 다시 넣은 꼴
        out = self.run_tool(R, "--사본", self.today(), "--표", "tracking_records", "--실행")[1]
        self.assertIn("못 넣는 줄 1", out)
        self.assertEqual(len(Fake.tables["tracking_records"]), 2400)

    def test_production_needs_two_words(self):
        self.run_tool(B)
        with mock.patch.object(B.urllib.parse, "urlparse", return_value=mock.Mock(hostname="x.supabase.co")):
            code, out = self.run_tool(R, "--사본", self.today(), "--모두", "--실행")
        self.assertEqual(code, 1)
        self.assertIn("--운영에쓰기", out)
        self.assertEqual(Fake.wrote, [])

    def test_damaged_copy(self):
        self.run_tool(B)
        file = self.place / self.today() / "tracking_records.json.gz"
        file.write_bytes(gzip.compress(b"[]"))
        self.assertIn("만들 때와 다릅니다", self.run_tool(R, "--사본", self.today(), "--모두")[1])
        file.write_bytes(b"x")
        self.assertIn("열지 못했습니다", self.run_tool(R, "--사본", self.today(), "--모두")[1])


if __name__ == "__main__":
    unittest.main()
