"""Bilingual flow-index provenance and bounded keyword regressions (#240)."""
import copy
import json
import tempfile
import unittest
from pathlib import Path

from report_archive import entry_search_text, flow_index, load_search_titles

ROOT = Path(__file__).resolve().parents[1]


class PRSearchIndexTests(unittest.TestCase):
    def test_published_index_is_reproducible_and_preserves_fixed_links(self):
        root = ROOT / "public" / "word-reports"
        catalog = json.loads((root / "catalog.json").read_text(encoding="utf8"))
        actual = flow_index(root, catalog)
        self.assertEqual(actual, json.loads((root / "flow-index.json").read_text(encoding="utf8")))
        expected = {"20427": "sleep", "18604": "offload", "21256": "offload", "67279": "workspaces"}
        for number, keyword in expected.items():
            rows = [row for row in actual["entries"] if row["workId"].endswith("#" + number)]
            self.assertTrue(rows)
            self.assertTrue(any(keyword in row["originalTitle"].lower() for row in rows))
            for row in rows:
                self.assertEqual(row["version"], catalog["days"][row["day"]]["current"])
        self.assertLess(len(json.dumps(actual).encode()), 800_000)

    def test_keywords_only_use_entry_text_with_a_fixed_budget(self):
        entry = {"paragraphs": [[{"text": "KV-Cache cuBLAS KV-Cache", "url": "https://unrelated.example/secret-alias"}]]}
        self.assertEqual(entry_search_text(entry), "kv-cache cublas")
        self.assertNotIn("secret-alias", entry_search_text(entry))
        many = {"paragraphs": [[{"text": " ".join("word" + str(i) for i in range(1000))}]]}
        self.assertEqual(len(entry_search_text(many).split()), 128)

    def test_original_titles_do_not_leak_to_another_report_version(self):
        titles = load_search_titles()
        key = next(iter(titles))
        self.assertNotIn(("0" * 64, key[1]), titles)

    def test_registry_rejects_mismatched_sources_and_duplicate_versions(self):
        data = json.loads((ROOT / "data" / "pr-search-titles.json").read_text())
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "titles.json"
            bad = copy.deepcopy(data)
            bad["entries"][0]["url"] = "https://github.com/other/repo/pull/1"
            path.write_text(json.dumps(bad))
            with self.assertRaises(ValueError):
                load_search_titles(path)
            bad = copy.deepcopy(data)
            bad["entries"].append(bad["entries"][0])
            path.write_text(json.dumps(bad))
            with self.assertRaises(ValueError):
                load_search_titles(path)


if __name__ == "__main__":
    unittest.main()
