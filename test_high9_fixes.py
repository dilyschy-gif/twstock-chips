# -*- coding: utf-8 -*-
"""High 第 9 項：data.json 不含 sheet_id、note 不含 raw exception、唯讀 scopes。"""
import json
import os
import tempfile
import unittest
from unittest import mock

import export_sheet_to_data_json as exp

FAKE_ID = "FAKE-SHEET-ID-DO-NOT-LEAK"
FAKE_SECRET = "FAKE-SECRET-DO-NOT-LEAK"


class _RaisingSheet:
    def worksheet(self, name):
        raise RuntimeError(f"open failed id={FAKE_ID} token={FAKE_SECRET} /home/x/creds.json")


class TestHigh9(unittest.TestCase):
    def test_note_has_no_raw_exception(self):
        result = exp.build_signal_performance(_RaisingSheet())
        self.assertNotIn(FAKE_ID, result["note"])
        self.assertNotIn(FAKE_SECRET, result["note"])
        self.assertNotIn("/home/", result["note"])
        self.assertIn("RuntimeError", result["note"])

    def test_scopes_readonly(self):
        self.assertTrue(all(s.endswith(".readonly") for s in exp.SCOPES))

    def test_export_payload_has_no_sheet_id(self):
        fake_sh = mock.Mock()
        fake_gc = mock.Mock()
        fake_gc.open_by_key.return_value = fake_sh
        with tempfile.TemporaryDirectory() as td:
            out = os.path.join(td, "data.json")
            with mock.patch.object(exp, "get_client", return_value=fake_gc), \
                 mock.patch.object(exp, "SHEET_ID", FAKE_ID), \
                 mock.patch.object(exp, "OUTPUT_PATH", out), \
                 mock.patch.object(exp, "read_sheet_rows", return_value=([], "選股結果", "2026-12-24")), \
                 mock.patch.object(exp, "read_optional_first_sheet", return_value=([], "", "")), \
                 mock.patch.object(exp, "build_signal_performance",
                                   return_value={"note": "", "total_signals": 0}):
                exp.export_data_json()
            text = open(out, encoding="utf-8").read()
            payload = json.loads(text)
        self.assertNotIn("sheet_id", payload)
        self.assertNotIn(FAKE_ID, text)
        self.assertEqual(payload["sheet_tab"], "選股結果")


if __name__ == "__main__":
    unittest.main()
