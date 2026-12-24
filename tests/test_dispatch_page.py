import unittest

from dispatch import build


class DispatchPage(unittest.TestCase):
    def test_the_committed_page_matches_its_source(self):
        saved = (build.HERE / "index.html").read_text(encoding="utf-8")
        self.assertEqual(saved, build.build())
        self.assertNotIn("export ", saved.split("const roads = network")[0][-20000:])


if __name__ == "__main__":
    unittest.main()
