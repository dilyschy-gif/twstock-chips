# -*- coding: utf-8 -*-
"""High 第 7、8 項修復測試（stub 外部相依，不連網、不連 Sheets）。"""
import gzip
import importlib.util
import json
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).parent
sys.path.insert(0, str(ROOT))

# ---- stub 外部相依 ----
gspread = types.ModuleType("gspread")


class _WorksheetNotFound(Exception):
    pass


gspread.WorksheetNotFound = _WorksheetNotFound
gspread.exceptions = types.SimpleNamespace(WorksheetNotFound=_WorksheetNotFound)
sys.modules.setdefault("gspread", gspread)
sys.modules.setdefault("requests", types.ModuleType("requests"))
google = types.ModuleType("google")
oauth2 = types.ModuleType("google.oauth2")
sa = types.ModuleType("google.oauth2.service_account")
sa.Credentials = object
sys.modules.setdefault("google", google)
sys.modules.setdefault("google.oauth2", oauth2)
sys.modules.setdefault("google.oauth2.service_account", sa)


def load(name, relpath):
    spec = importlib.util.spec_from_file_location(name, ROOT / relpath)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


v_reversal = load("v_reversal", "v_reversal.py")
scanner = load("main_stock_scanner", "main_stock_scanner.py")
contrarian = load("fetch_contrarian", "fetch_contrarian.py")
stock_db = load("fetch_stock_database", "fetch_stock_database.py")
us_market = load("fetch_us_market", "fetch_us_market.py")
exporter = load("export_sheet_to_data_json", "export_sheet_to_data_json.py")
foreign = load("foreign_chips", "scripts/foreign_chips.py")
day_trading = load("day_trading", "scripts/day_trading.py")
active_etf = load("fetch_active_etf_changes", "fetch_active_etf_changes.py")


def make_history(last_day=24, days=40):
    rows = []
    for i in range(days):
        day = last_day - (days - 1 - i)
        month = 12 if day >= 1 else 11
        d = day if day >= 1 else 30 + day
        close = 100.0 - i * 0.5
        rows.append({
            "date": f"2026-{month:02d}-{d:02d}",
            "open": close, "high": close + 1, "low": close - 1,
            "close": close, "volume": 1_000_000,
        })
    return rows


class FakeWS:
    def __init__(self, row_count=1000, col_count=20, fail_update=False):
        self.row_count = row_count
        self.col_count = col_count
        self.fail_update = fail_update
        self.calls = []

    def update(self, range_name=None, values=None, **kw):
        self.calls.append(("update", range_name, values))
        if self.fail_update:
            raise RuntimeError("update failed")

    def batch_clear(self, ranges):
        self.calls.append(("batch_clear", ranges))

    def clear(self):
        self.calls.append(("clear",))

    def freeze(self, rows=1):
        self.calls.append(("freeze", rows))


class TestVReversalDates(unittest.TestCase):
    def test_future_bar_truncated_same_result(self):
        hist = make_history(24)
        funnel_a, funnel_b = {}, {}
        a = v_reversal.evaluate_v_reversal(hist, expected_latest_date="2026-12-24", funnel=funnel_a)
        future = hist + [{
            "date": "2026-12-25", "open": 200, "high": 201, "low": 199,
            "close": 200, "volume": 1_000_000,
        }]
        b = v_reversal.evaluate_v_reversal(future, expected_latest_date="2026-12-24", funnel=funnel_b)
        self.assertEqual(a, b)
        self.assertEqual(funnel_b.get("future_bars_truncated"), 1)
        self.assertNotIn("stale_or_unsettled_data", funnel_b)

    def test_stale_logs_sample_dates(self):
        funnel = {}
        result = v_reversal.evaluate_v_reversal(
            make_history(24), expected_latest_date="2026-12-26", funnel=funnel)
        self.assertIsNone(result)
        self.assertEqual(funnel.get("stale_or_unsettled_data"), 1)
        self.assertIn("2026-12-24", funnel["stale_sample"])
        self.assertIn("2026-12-26", funnel["stale_sample"])

    def test_resolve_data_date_uses_mode_not_outlier_max(self):
        chips = {str(i): {"latest_chip_date": "2026-12-24"} for i in range(100)}
        chips["9999"] = {"latest_chip_date": "2027-01-05"}
        self.assertEqual(scanner.resolve_data_date(chips), "2026-12-24")


class TestOverwriteValues(unittest.TestCase):
    def test_update_then_clear_residuals(self):
        ws = FakeWS(row_count=100, col_count=10)
        scanner._overwrite_values(ws, [["a", "b"], ["c", "d"]])
        kinds = [c[0] for c in ws.calls]
        self.assertEqual(kinds, ["update", "batch_clear"])
        self.assertEqual(ws.calls[1][1], ["A3:J100", "C1:J2"])

    def test_failed_update_never_clears(self):
        ws = FakeWS(fail_update=True)
        with self.assertRaises(RuntimeError):
            scanner._overwrite_values(ws, [["a"]])
        self.assertNotIn("batch_clear", [c[0] for c in ws.calls])
        self.assertNotIn("clear", [c[0] for c in ws.calls])

    def test_contrarian_single_update_no_clear(self):
        ws = FakeWS(row_count=500, col_count=20)
        contrarian.get_sheet = lambda gc: types.SimpleNamespace(worksheet=lambda title: ws)
        row = {"code": "2330", "name": "台積電", "price": 1, "change_pct": 1,
               "volume_lots": 1, "rel_strength": 1, "trust_streak": 1,
               "foreign_streak": 1, "n_target": 1, "signal": "x", "bandwidth": 1,
               "institutional_score": 1, "ntheory_score": 1,
               "contrarian_score": 1, "total_score": 1}
        contrarian.write_results(None, [row], [], "平燈", 0, 0, 50)
        kinds = [c[0] for c in ws.calls]
        self.assertEqual(kinds, ["update", "batch_clear"])
        values = ws.calls[0][2]
        self.assertEqual(len(values), 4)          # meta/空白/表頭/1 檔
        self.assertEqual(values[2][0], "類別")     # 表頭在第 3 列
        self.assertEqual(values[3][1], "2330")    # 資料在第 4 列

    def test_stock_database_no_clear(self):
        ws = FakeWS(row_count=2000, col_count=5)
        sh = types.SimpleNamespace(worksheet=lambda title: ws)
        stock_db.write_stock_database(sh, [["上市", "2330", "台積電", "半導體"]], [])
        kinds = [c[0] for c in ws.calls]
        self.assertNotIn("clear", kinds)
        self.assertEqual(kinds[0], "update")

    def test_us_market_writes_before_clear_and_empty_keeps_old(self):
        ws = FakeWS(row_count=1000, col_count=12)
        wb = types.SimpleNamespace(worksheet=lambda title: ws)
        us_market.write_to_sheets(wb, [["x"] * 12] * 3)
        kinds = [c[0] for c in ws.calls]
        self.assertEqual(kinds, ["update", "batch_clear"])
        self.assertEqual(ws.calls[1][1], ["A5:L1000"])
        ws2 = FakeWS()
        wb2 = types.SimpleNamespace(worksheet=lambda title: ws2)
        us_market.write_to_sheets(wb2, [])
        self.assertEqual(ws2.calls, [])


class TestAtomicJson(unittest.TestCase):
    def test_atomic_writers_roundtrip_no_tmp_left(self):
        with tempfile.TemporaryDirectory() as td:
            for mod in (exporter, foreign, day_trading):
                path = os.path.join(td, f"{mod.__name__}.json")
                mod._atomic_write_json(path, {"a": "台"}, ensure_ascii=False)
                self.assertEqual(json.load(open(path, encoding="utf-8")), {"a": "台"})
                self.assertFalse(os.path.exists(path + ".tmp"))

    def test_failed_dump_keeps_original(self):
        with tempfile.TemporaryDirectory() as td:
            path = os.path.join(td, "x.json")
            foreign._atomic_write_json(path, {"ok": 1})
            with self.assertRaises(TypeError):
                foreign._atomic_write_json(path, {"bad": object()})
            self.assertEqual(json.load(open(path)), {"ok": 1})

    def test_active_etf_atomic_plain_and_gzip(self):
        with tempfile.TemporaryDirectory() as td:
            plain = Path(td) / "active-etf.json"
            active_etf._atomic_write_json(plain, {"a": 1})
            self.assertEqual(json.loads(plain.read_text(encoding="utf-8")), {"a": 1})
            gz = Path(td) / "snapshots.json.gz"
            active_etf._atomic_write_json(gz, {"b": 2}, gzip_compress=True)
            with gzip.open(gz, "rt", encoding="utf-8") as f:
                self.assertEqual(json.load(f), {"b": 2})
            self.assertEqual(sorted(os.listdir(td)), ["active-etf.json", "snapshots.json.gz"])


if __name__ == "__main__":
    unittest.main()
