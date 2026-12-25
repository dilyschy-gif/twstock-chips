"""High 第 5、6 項修復的單元測試（stub 外部相依，不連網、不連 Sheets）。

執行：python -m unittest test_high5_6_fixes
"""
import sys
import types
import unittest


def _stub_modules():
    gspread = types.ModuleType("gspread")

    class WorksheetNotFound(Exception):
        pass

    gspread.WorksheetNotFound = WorksheetNotFound
    gspread.authorize = lambda creds: None
    sys.modules.setdefault("gspread", gspread)

    requests = types.ModuleType("requests")
    requests.RequestException = type("RequestException", (Exception,), {})
    requests.get = lambda *a, **k: None
    sys.modules.setdefault("requests", requests)

    pandas = types.ModuleType("pandas")
    pandas.DataFrame = object
    pandas.to_numeric = lambda s, errors=None: s
    sys.modules.setdefault("pandas", pandas)

    google = types.ModuleType("google")
    oauth2 = types.ModuleType("google.oauth2")
    service_account = types.ModuleType("google.oauth2.service_account")
    service_account.Credentials = object
    sys.modules.setdefault("google", google)
    sys.modules.setdefault("google.oauth2", oauth2)
    sys.modules.setdefault("google.oauth2.service_account", service_account)
    return gspread


gspread = _stub_modules()
import fetch_volume_breakout as fvb
import monthly_revenue_fetch as mrf

HEADERS = ["日期", "代號", "名稱", "市場", "外資買賣超(張)", "投信買賣超(張)"]


class FakeSheet:
    def __init__(self, values=None, error=None):
        self._values = values or []
        self._error = error

    def get_all_values(self):
        if self._error:
            raise self._error
        return self._values


class FakeWorkbook:
    def __init__(self, sheet=None, missing=False):
        self._sheet = sheet
        self._missing = missing

    def worksheet(self, title):
        if self._missing:
            raise gspread.WorksheetNotFound(title)
        return self._sheet


class TestGetCandidateCodes(unittest.TestCase):
    def test_missing_sheet_unpacks(self):
        candidates, name_market = fvb.get_candidate_codes(FakeWorkbook(missing=True))
        self.assertEqual(candidates, [])
        self.assertEqual(name_market, {})

    def test_empty_sheet_unpacks(self):
        wb = FakeWorkbook(FakeSheet([HEADERS]))
        candidates, name_market = fvb.get_candidate_codes(wb)
        self.assertEqual((candidates, name_market), ([], {}))

    def test_missing_headers_unpacks(self):
        wb = FakeWorkbook(FakeSheet([["日期"], ["2026-12-24"]]))
        candidates, name_market = fvb.get_candidate_codes(wb)
        self.assertEqual((candidates, name_market), ([], {}))

    def test_short_rows_do_not_crash(self):
        values = [
            HEADERS,
            [],                                  # 空列
            ["2026-12-24"],                      # 短列（缺代號等欄位）
            ["2026-12-24", "2330", "台積電"],     # 短列（缺市場/法人欄位）
            ["2026-12-24", "2317", "鴻海", "上市", "100", "50"],
        ]
        candidates, name_market = fvb.get_candidate_codes(FakeWorkbook(FakeSheet(values)))
        self.assertEqual(candidates, ["2317"])
        self.assertEqual(name_market["2317"], ("鴻海", "上市"))


class TestGetExistingKeys(unittest.TestCase):
    def test_read_error_fails_closed(self):
        sheet = FakeSheet(error=RuntimeError("transient API error"))
        with self.assertRaises(RuntimeError):
            mrf.get_existing_keys(sheet)

    def test_header_mismatch_fails_closed(self):
        sheet = FakeSheet([["foo", "bar"], ["1", "2"]])
        with self.assertRaises(RuntimeError):
            mrf.get_existing_keys(sheet)

    def test_header_only_sheet_is_empty(self):
        sheet = FakeSheet([["資料年月", "代號"]])
        self.assertEqual(mrf.get_existing_keys(sheet), set())

    def test_existing_keys_parsed(self):
        sheet = FakeSheet([
            ["資料年月", "代號"],
            ["202611", "2330"],
            ["202611"],  # 短列跳過
        ])
        self.assertEqual(mrf.get_existing_keys(sheet), {("2330", "202611")})


if __name__ == "__main__":
    unittest.main()
