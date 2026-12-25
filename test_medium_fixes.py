# -*- coding: utf-8 -*-
"""Medium suffix bug 與資料/數學錯誤修復測試（stub 外部相依，不連網）。"""
import importlib.util
import json
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).parent
sys.path.insert(0, str(ROOT))

gspread = types.ModuleType("gspread")


class _WorksheetNotFound(Exception):
    pass


gspread.WorksheetNotFound = _WorksheetNotFound
gspread.exceptions = types.SimpleNamespace(WorksheetNotFound=_WorksheetNotFound)
sys.modules.setdefault("gspread", gspread)

requests_stub = types.ModuleType("requests")


class _RequestException(Exception):
    pass


requests_stub.RequestException = _RequestException
requests_stub.Session = object
requests_stub.Response = object
sys.modules.setdefault("requests", requests_stub)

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


scanner = load("main_stock_scanner", "main_stock_scanner.py")
contrarian = load("fetch_contrarian", "fetch_contrarian.py")
exporter = load("export_sheet_to_data_json", "export_sheet_to_data_json.py")
us_market = load("fetch_us_market", "fetch_us_market.py")
v_reversal = load("v_reversal", "v_reversal.py")
foreign = load("foreign_chips", "scripts/foreign_chips.py")
day_trading = load("day_trading", "scripts/day_trading.py")


class TestSuffix(unittest.TestCase):
    def test_normalize_code_two(self):
        self.assertEqual(scanner.normalize_code("8069.TWO"), "8069")
        self.assertEqual(scanner.normalize_code("2330.TW"), "2330")
        self.assertEqual(scanner.normalize_code("0050"), "0050")

    def test_contrarian_rows_code(self):
        rows = [["8069.TWO", "元太"], ["2330.TW", "台積電"]]
        col_map = {"code": 0, "name": 1}
        results = contrarian.rows_to_scan_results(rows, col_map)
        self.assertIn("8069", results)
        self.assertNotIn("8069O", results)
        self.assertIn("2330", results)


class TestNanInf(unittest.TestCase):
    def test_export_parse_num(self):
        self.assertEqual(exporter.parse_num("NaN"), 0.0)
        self.assertEqual(exporter.parse_num("Infinity"), 0.0)
        self.assertEqual(exporter.parse_num("-inf"), 0.0)
        self.assertEqual(exporter.parse_num("1,234.5"), 1234.5)

    def test_contrarian_parse_num(self):
        self.assertEqual(contrarian.parse_num("nan"), 0)
        self.assertEqual(contrarian.parse_num("inf"), 0)

    def test_v_reversal_number(self):
        self.assertEqual(v_reversal._number(float("nan")), 0.0)
        self.assertEqual(v_reversal._number("inf"), 0.0)
        self.assertEqual(v_reversal._number("12.5"), 12.5)

    def test_foreign_day_to_float(self):
        self.assertIsNone(foreign.to_float("NaN"))
        self.assertIsNone(day_trading.to_float("Infinity"))
        self.assertEqual(foreign.to_float("10.5"), 10.5)


class TestVReversalDedupe(unittest.TestCase):
    def test_sanitize_dedupes_by_date(self):
        base = {"open": 10, "high": 11, "low": 9, "close": 10, "volume": 100}
        history = [
            dict(base, date="2026-12-22"),
            dict(base, date="2026-12-23", close=10.5),
            dict(base, date="2026-12-23", close=10.8),  # 重複日，保留最後
            dict(base, date="2026-12-24", close=float("nan")),  # 無效列剔除
        ]
        rows = v_reversal.sanitize_history(history)
        self.assertEqual([r["date"] for r in rows],
                         ["2026-12-22", "2026-12-23"])
        self.assertEqual(rows[-1]["close"], 10.8)


class TestContrarian(unittest.TestCase):
    def test_market_light_unknown(self):
        light, threshold = contrarian.determine_market_light(None, None, None)
        self.assertTrue(light.startswith("未知"))
        self.assertEqual(threshold, 50)
        # MA20 未知時不判綠燈
        light, _ = contrarian.determine_market_light(1.0, 100, None)
        self.assertEqual(light, "平燈")
        light, _ = contrarian.determine_market_light(1.0, 100, 90)
        self.assertEqual(light, "綠燈")

    def _fake_response(self, closes, volumes):
        payload = {"chart": {"result": [
            {"indicators": {"quote": [{"close": closes, "volume": volumes}]}}]}}
        resp = types.SimpleNamespace(
            raise_for_status=lambda: None, json=lambda: payload)
        return resp

    def test_stock_daily_change_aligned_and_zero(self):
        # volume 中間 None：量必須取與最後收盤同日的量，不是錯位的前一日量
        closes = [10.0, 10.5, 11.0]
        volumes = [1000, None, 3000]
        with patch.object(contrarian.requests, "get",
                          return_value=self._fake_response(closes, volumes),
                          create=True):
            result = contrarian.fetch_stock_daily_change("2330")
        self.assertEqual(result["volume"], 3000)
        self.assertAlmostEqual(result["change_pct"], 4.76, places=2)

        # 前收為 0 不除零
        with patch.object(contrarian.requests, "get",
                          return_value=self._fake_response([0, 10.0], [1, 2]),
                          create=True):
            self.assertIsNone(contrarian.fetch_stock_daily_change("2330"))

    def test_market_index_failure_is_none(self):
        def boom(*a, **k):
            raise RuntimeError("network down")
        with patch.object(contrarian.requests, "get", boom, create=True):
            self.assertEqual(contrarian.fetch_market_index_change(),
                             (None, None, None))
            self.assertIsNone(contrarian.fetch_market_index_ma20())


class TestForeignChips(unittest.TestCase):
    def _summary(self, tmp, days):
        daily = Path(tmp) / "daily"
        daily.mkdir(parents=True)
        for day in days:
            (daily / f"{day['date']}.json").write_text(
                json.dumps(day), encoding="utf-8")
        return foreign.build_summary(tmp, window=60)

    def test_dealer_share_capped_and_stale_close(self):
        days = [
            {"date": "20261223", "items": [{
                "code": "2330", "name": "台積電", "kind": "stock",
                "net": 1000, "net_ex_dealer": 1000, "net_dealer": 0,
                "volume": 100000, "close": 100.0, "diff": 1.0}]},
            # 最新日：不含自營 +100、自營 -99 近乎抵銷；MI_INDEX 失敗無收盤
            {"date": "20261224", "items": [{
                "code": "2330", "name": "台積電", "kind": "stock",
                "net": 1, "net_ex_dealer": 100, "net_dealer": -99,
                "volume": None, "close": None, "diff": None}]},
        ]
        with tempfile.TemporaryDirectory() as tmp:
            summary = self._summary(tmp, days)
        item = summary["items"][0]
        self.assertLessEqual(item["ds"], 100.0)
        self.assertAlmostEqual(item["ds"], 49.7, places=1)
        # 過舊收盤價不沿用：px/chg/amt 留空
        self.assertIsNone(item["px"])
        self.assertIsNone(item["chg"])
        self.assertIsNone(item["amt"])

    def test_fresh_close_used(self):
        days = [{"date": "20261224", "items": [{
            "code": "2330", "name": "台積電", "kind": "stock",
            "net": 1000000, "net_ex_dealer": 1000000, "net_dealer": 0,
            "volume": 10000000, "close": 100.0, "diff": 1.0}]}]
        with tempfile.TemporaryDirectory() as tmp:
            summary = self._summary(tmp, days)
        item = summary["items"][0]
        self.assertEqual(item["px"], 100.0)
        self.assertEqual(item["amt"], 1.0)


class TestDayTrading(unittest.TestCase):
    def test_tpex_tries_next_format(self):
        calls = []

        def fake_get(url, headers=None, params=None, timeout=None):
            calls.append(params["date"])
            if int(params["date"].split("/")[0]) > 1911:
                payload = {"tables": []}  # 西元年格式無資料
            else:
                payload = {"tables": [{
                    "fields": ["代號", "名稱", "收盤", "漲跌", "開盤",
                               "最高", "最低", "成交股數", "成交金額"],
                    "data": [["8069", "元太", "100", "1", "99", "101",
                              "98", "1000000", "100000000"]],
                }]}
            return types.SimpleNamespace(
                status_code=200, text=json.dumps(payload),
                json=lambda: payload)

        with patch.object(day_trading.requests, "get", fake_get, create=True), \
                patch.object(day_trading.time, "sleep", lambda s: None):
            result = day_trading.fetch_tpex_quotes("20261224")
        self.assertIsNotNone(result)
        self.assertIn("8069", result)
        self.assertGreaterEqual(len(calls), 2)  # 沒有提早 return


class TestChurn(unittest.TestCase):
    def test_write_if_changed(self):
        for mod in (foreign, day_trading):
            with tempfile.TemporaryDirectory() as tmp:
                path = os.path.join(tmp, "out.json")
                obj = {"generated_at": "t1", "data": [1, 2]}
                self.assertTrue(mod._write_json_if_changed(
                    path, obj, ("generated_at",)))
                # 只差 generated_at → 不重寫
                obj2 = {"generated_at": "t2", "data": [1, 2]}
                self.assertFalse(mod._write_json_if_changed(
                    path, obj2, ("generated_at",)))
                self.assertEqual(json.load(open(path))["generated_at"], "t1")
                # 資料變了 → 重寫並更新時間戳
                obj3 = {"generated_at": "t3", "data": [1, 3]}
                self.assertTrue(mod._write_json_if_changed(
                    path, obj3, ("generated_at",)))
                self.assertEqual(json.load(open(path))["generated_at"], "t3")


class TestExportSignalPerformance(unittest.TestCase):
    def test_tpex_close_merged_and_coverage(self):
        with tempfile.TemporaryDirectory() as tmp:
            foreign_dir = Path(tmp) / "foreign"
            day_dir = Path(tmp) / "day"
            foreign_dir.mkdir()
            day_dir.mkdir()
            # 上市日檔：只有 2330
            for i, date in enumerate(
                    ["20261201", "20261202", "20261203", "20261204",
                     "20261205", "20261208"]):
                (foreign_dir / f"{date}.json").write_text(json.dumps({
                    "date": date, "items": [
                        {"code": "2330", "close": 100 + i}]}),
                    encoding="utf-8")
                # 當沖快照：含上櫃 8069
                (day_dir / f"{date}.json").write_text(json.dumps({
                    "date": date, "items": [
                        {"code": "8069", "market": "上櫃",
                         "close": 50 + i}]}),
                    encoding="utf-8")
            with patch.object(exporter, "FOREIGN_DAILY_GLOB",
                              str(foreign_dir / "*.json")), \
                    patch.object(exporter, "DAY_TRADING_DAILY_GLOB",
                                 str(day_dir / "*.json")):
                dates, series = exporter.load_close_series()
            self.assertEqual(series["2026-12-08"]["8069"], 55)
            self.assertEqual(series["2026-12-08"]["2330"], 105)

    def test_data_date_not_scan_time(self):
        col = exporter.build_col_map(["代號", "名稱"])
        stock = exporter.row_to_stock(
            ["2330", "台積電"], col, "contrarian",
            {"掃描時間": "2026/12/27 09:00"})
        self.assertEqual(stock["data_date"], "")
        stock = exporter.row_to_stock(
            ["2330", "台積電"], col, "contrarian",
            {"掃描時間": "2026/12/27 09:00", "資料日期": "2026-12-24"})
        self.assertEqual(stock["data_date"], "2026-12-24")


class TestUsMarketLabel(unittest.TestCase):
    def test_spcx_not_spacex(self):
        entry = [w for w in us_market.US_WATCHLIST
                 if w["ticker"] == "SPCX"][0]
        self.assertNotEqual(entry["name"], "SpaceX")
        self.assertIn("SPAC", entry["name"])


if __name__ == "__main__":
    unittest.main()
