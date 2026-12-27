"""손풀이 링크 동기화 계산 시험 (노션·Supabase 를 부르지 않음): python scripts/test_solution_links.py"""
import re
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import solution_links as sl  # noqa: E402

BOOK = "synergy-probability-statistics"


def video(name, stamps, url="https://youtu.be/Tw-mld3N9Kc"):
    return {"id": "p1", "last_edited_time": "2026-12-05T11:19:00.000Z", "properties": {
        "이름": {"type": "title", "title": [{"plain_text": name}]},
        "URL": {"type": "url", "url": url},
        "단원": {"type": "select", "select": {"name": "1. 중복순열"}},
        "타임스탬프목록": {"type": "rich_text", "rich_text": [{"plain_text": stamps}]}}}


class VideoRows(unittest.TestCase):
    def rows(self, *pages):
        return sl._video_rows(BOOK, list(pages))

    def test_one_video_one_problem(self):
        rows, problems = self.rows(video("확통_시너지 문풀(1.중복순열 : 0005)", "0005 | 00:00 | 0"))
        self.assertEqual(problems, [])
        self.assertEqual((rows[5]["link_url"], rows[5]["start_seconds"], rows[5]["unit"]),
                         ("https://youtu.be/Tw-mld3N9Kc?t=0", 0, "1. 중복순열"))

    def test_one_video_many_problems(self):
        rows, problems = self.rows(video("문풀(9.이항분포 : 1035~1036)", "1035 | 00:00 | 0\n1036 | 02:10 | 130",
                                         url="https://www.youtube.com/watch?v=Tw-mld3N9Kc&t=9s"))
        self.assertEqual((problems, rows[1036]["link_url"]), ([], "https://youtu.be/Tw-mld3N9Kc?t=130"))

    def test_mismatch_and_bad_link_are_left_out(self):
        rows, problems = self.rows(video("문풀(1.중복순열 : 0005)", "0006 | 00:00 | 0"),
                                   video("문풀(1.중복순열 : 0007)", ""),
                                   video("문풀(1.중복순열 : 0008)", "0008 | 00:00 | 0", url="https://example.com/a"))
        self.assertEqual((rows, len(problems)), ({}, 3))

    def test_two_videos_for_one_problem_are_left_out(self):
        a = video("문풀(1.중복순열 : 0005)", "0005 | 00:00 | 0")
        rows, problems = self.rows(a, a, a)
        self.assertEqual((rows, len(problems)), ({}, 1))


class SyncOnly(unittest.TestCase):
    def test_only_touches_one_textbook(self):
        calls = []

        def fake(method, path, body=None, prefer=None):
            calls.append((method, path, body))
            return [] if method == "GET" else None

        page = video("문풀(1.중복순열 : 0005)", "0005 | 00:00 | 0")
        with mock.patch.object(sl, "_supabase", fake), \
                mock.patch.object(sl, "_notion_query_all", return_value=[page]) as notion:
            dry = sl.sync_all(dry_run=True, only=BOOK)
            self.assertEqual([c[0] for c in calls], ["GET"])
            sl.sync_all(only=BOOK)
        self.assertEqual((dry[BOOK]["added"], dry[BOOK]["changed"], dry[BOOK]["removed"]), ([5], [], []))
        self.assertEqual({c.args[0] for c in notion.call_args_list}, {sl.SOLUTION_SOURCES[BOOK]})
        self.assertEqual({row["textbook"] for c in calls if c[0] == "POST" for row in c[2]}, {BOOK})
        self.assertNotIn("DELETE", [c[0] for c in calls])

    def test_unknown_textbook(self):
        with self.assertRaises(ValueError):
            sl.sync_all(dry_run=True, only="none")


class SameList(unittest.TestCase):
    def test_screen_and_server_use_the_same_textbooks(self):
        text = (ROOT / "app/page.tsx").read_text(encoding="utf-8")
        screen = set(re.findall(r"'([^']+)'", re.search(r"SOLUTION_QR_TEXTBOOKS = new Set\(\[(.*?)\]\)", text)[1]))
        self.assertEqual(screen, set(sl.SOLUTION_SOURCES) - {"olympus-calculus"})


if __name__ == "__main__":
    unittest.main()
