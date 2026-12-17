const demoStocks = [
  { code: "2330", name: "台積電", signal: "strong", score: 92, note: "法人買超，量價同步轉強", market: "上市" },
  { code: "2317", name: "鴻海", signal: "watch", score: 73, note: "籌碼回溫，等待突破確認", market: "上市" },
  { code: "2454", name: "聯發科", signal: "strong", score: 86, note: "外資連續加碼，趨勢偏多", market: "上市" },
  { code: "2603", name: "長榮", signal: "risk", score: 48, note: "短線賣壓偏高，先控風險", market: "上市" },
  { code: "2881", name: "富邦金", signal: "watch", score: 68, note: "金融股穩定，等待量能放大", market: "上市" }
];

let datasets = { main: [...demoStocks], contrarian: [], brewing: [], v_reversal: [] };
let currentMode = "main";
let dataSource = "Demo";
let datasetMeta = {};
let signalPerformance = null;
let showAllWatch = false;
const WATCH_PREVIEW_LIMIT = 30;
let chartState = null;
let chartRangeDays = 60;
let chartTooltipPinned = false;
let chartTouchStart = null;

// ══════════ 資料新鮮度（2026-08 BUG-1 修正） ══════════
// 修正前：render() 直接用 new Date() 當「最後更新」，那是**使用者開啟網頁的時間**，
//         不是資料的時間。data.json 三天沒更新，畫面照樣顯示「剛剛」，
//         等於把資料管線中斷這件事藏起來——最危險的一種假新鮮。
// 修正後：只顯示 data.json 帶進來的兩個時間：
//         data_date            資料對應的交易日（由 export_sheet_to_data_json.py
//                              從 chipsDetail 開頭日期解析）
//         generated_at_taipei  匯出當下的台北時間
//         再依落後幾個交易日決定顏色與是否加 ⚠。
//
// 交易日差以「跳過週六日」計算。台灣國定假日沒有納入（前端沒有行事曆），
// 所以長假後可能出現一次善意的誤報。寧可多提醒，不要漏報。
let payloadMeta = { generatedAt: "", generatedAtTaipei: "", dataDate: "", isDemo: true };

const FRESHNESS_WARN_SESSIONS = 2;   // 落後 2 個交易日以上 → 橘字提醒
const FRESHNESS_ALERT_SESSIONS = 4;  // 落後 4 個交易日以上 → 紅字警示

const freshnessStyles = {
  demo: { color: "#6b7280", weight: "400" },
  unknown: { color: "#6b7280", weight: "400" },
  fresh: { color: "#0f766e", weight: "400" },
  warn: { color: "#b45309", weight: "700" },
  alert: { color: "#b91c1c", weight: "700" }
};

const chartColors = {
  up: "#dc2626",
  down: "#047857",
  ma5: "#f97316",
  ma20: "#2563eb",
  neckline: "#8b5cf6",
  support: "#0f766e",
  target: "#b45309"
};

const signalLabel = { strong: "強勢", watch: "觀察", risk: "風險" };

const modeCopy = {
  main: {
    title: "主升段掃描結果",
    eyebrow: "Main Scan",
    sideTitle: "主升段邏輯",
    notes: ["法人買超是門檻。", "N 字突破與波段新高是進場核心。", "技術分、籌碼分、量能分一起排序。"]
  },
  contrarian: {
    title: "逆勢抗跌掃描結果",
    eyebrow: "Contrarian Scan",
    sideTitle: "逆勢抗跌邏輯",
    notes: ["依大盤燈號調整門檻。", "市場弱勢時提高個股篩選標準。", "優先找相對強、籌碼穩、止跌轉強標的。"]
  },
  brewing: {
    title: "右腳醞釀精選",
    eyebrow: "Right-Foot Brewing",
    sideTitle: "右腳醞釀邏輯",
    notes: [
      "N字突破：剛越過局部頸線，右腳啟動。",
      "未創波段新高：還沒噴出，避免追高。",
      "投信連買 ≥ 5 日：法人已先進駐。",
      "★帶寬收斂為加分項：能量壓縮，優先關注。"
    ]
  },
  v_reversal: {
    title: "V型反轉早期掃描",
    eyebrow: "V-Reversal Scan",
    sideTitle: "V型狀態定義",
    notes: [
      "V0：連跌超賣，等待第一根合格紅K。",
      "V1：強紅K收近最高、無長上影，先守紅K中值。",
      "V2：站上第一確認價；V3：已收復跌幅50%，不再視為最早買點。",
      "VX：已失效（跌破V底／連兩日破紅K中值／第三日未站回MA5），排在最後。"
    ]
  }
};

const elements = {
  runtimeStatus: document.getElementById("runtimeStatus"),
  runtimeDetail: document.getElementById("runtimeDetail"),
  stockSearch: document.getElementById("stockSearch"),
  signalFilter: document.getElementById("signalFilter"),
  runBtn: document.getElementById("runBtn"),
  loadBtn: document.getElementById("loadBtn"),
  totalCount: document.getElementById("totalCount"),
  strongCount: document.getElementById("strongCount"),
  datasetWarning: document.getElementById("datasetWarning"),
  showAllBtn: document.getElementById("showAllBtn"),
  perfSummary: document.getElementById("perfSummary"),
  watchCount: document.getElementById("watchCount"),
  dataSource: document.getElementById("dataSource"),
  lastUpdated: document.getElementById("lastUpdated"),
  stockRows: document.getElementById("stockRows"),
  mainModeBtn: document.getElementById("mainModeBtn"),
  contrarianModeBtn: document.getElementById("contrarianModeBtn"),
  brewingModeBtn: document.getElementById("brewingModeBtn"),
  vReversalModeBtn: document.getElementById("vReversalModeBtn"),
  resultEyebrow: document.getElementById("resultEyebrow"),
  resultTitle: document.getElementById("resultTitle"),
  sideTitle: document.getElementById("sideTitle"),
  sideNotes: document.getElementById("sideNotes"),
  chartModal: document.getElementById("chartModal"),
  chartTitle: document.getElementById("chartTitle"),
  chartSubtitle: document.getElementById("chartSubtitle"),
  chartCloseBtn: document.getElementById("chartCloseBtn"),
  chartStatus: document.getElementById("chartStatus"),
  chartCanvas: document.getElementById("chartCanvas"),
  chartTooltip: document.getElementById("chartTooltip"),
  chartStats: document.getElementById("chartStats"),
  chartRangeButtons: Array.from(document.querySelectorAll(".chart-range-button"))
};

function normalizeStock(item) {
  const note = String(item.note ?? item.reason ?? item.badges ?? "").trim();
  const badges = String(item.badges ?? "").trim();
  const combined = note + "；" + badges;
  const trustMatch = combined.match(/投信連買(\d+)日/);
  const numberOrNull = (value) => {
    const number = Number(value);
    return value !== "" && value !== null && value !== undefined && Number.isFinite(number) ? number : null;
  };
  return {
    code: String(item.code ?? item.stock_id ?? "").trim(),
    name: String(item.name ?? item.stock_name ?? "未命名").trim(),
    signal: ["strong", "watch", "risk"].includes(item.signal) ? item.signal : "watch",
    score: Number(item.score ?? item.chip_score ?? item.totalScore ?? 0),
    note: note,
    badges: badges,
    bbSignal: note.split("；")[0].trim(),
    trustStreak: trustMatch ? Number(trustMatch[1]) : 0,
    market: String(item.market ?? item.market_type ?? "").trim(),
    marketLight: String(item.market_light ?? item.marketLight ?? "").trim(),
    // 退場參考所需（2026-08 新增）。price 是最新收盤，用來判斷是否已觸及價位。
    price: numberOrNull(item.price),
    nTarget: numberOrNull(item.n_target ?? item.nTarget),
    startPrice: numberOrNull(item.start_price ?? item.startPrice),
    // 逐檔資料日：由 export_sheet_to_data_json.py 從 chipsDetail 解析。
    // README 檢驗流程第 4 步「新鮮度」用得到——掛舊日期代表該股所屬市場資料缺漏。
    dataDate: String(item.data_date ?? item.dataDate ?? "").trim(),
    isStale: Boolean(item.is_stale),
    targetReached: Boolean(item.target_reached),
    remainingUpsidePct: numberOrNull(item.remaining_upside_pct),
    vState: String(item.v_state ?? item.vState ?? "").trim(),
    leftDropPct: numberOrNull(item.left_drop_pct ?? item.leftDropPct),
    rsi14: numberOrNull(item.rsi14),
    blackCount: numberOrNull(item.black_count ?? item.blackCount),
    leftPeak: numberOrNull(item.left_peak ?? item.leftPeak),
    vBottom: numberOrNull(item.v_bottom ?? item.vBottom),
    triggerMid: numberOrNull(item.trigger_mid ?? item.triggerMid),
    v2Confirm: numberOrNull(item.v2_confirm ?? item.v2Confirm),
    recover50: numberOrNull(item.recover_50 ?? item.recover50),
    recover618: numberOrNull(item.recover_618 ?? item.recover618),
    invalidPrice: numberOrNull(item.invalid_price ?? item.invalidPrice),
    triggerDate: String(item.trigger_date ?? item.triggerDate ?? "").trim()
  };
}

// ══════════ 右腳醞釀精選 ══════════
// 必要條件：N字突破（剛越過局部頸線，右腳啟動）
//        ＋ 未創波段新高（還沒噴出，避免追高）
//        ＋ 投信連買 >= 5 日（法人已進駐）
// 加分項：帶寬收斂（能量壓縮，蓄勢待發）→ 名單中以 ★ 標記並排在最前
// 注意：「未創波段新高」包含「波段新高」子字串，判斷前必須先移除，
//       否則所有醞釀股都會被誤判為已創新高而漏掉。
const BREWING_MIN_TRUST_STREAK = 5;

function isBrewingCandidate(stock) {
  const text = stock.note + "；" + stock.badges;
  const textClean = text.replaceAll("未創波段新高", "");
  const hasBreakout = text.includes("N字突破");
  const notNewHigh = !textClean.includes("波段新高");
  const trustBacked = stock.trustStreak >= BREWING_MIN_TRUST_STREAK;
  return hasBreakout && notNewHigh && trustBacked;
}

function hasSqueeze(stock) {
  return stock.bbSignal.includes("收斂") || (stock.note + stock.badges).includes("帶寬收斂");
}

function buildBrewingList(mainStocks) {
  return mainStocks
    .filter(isBrewingCandidate)
    .map((stock) => Object.assign({}, stock, {
      squeeze: hasSqueeze(stock),
      note: (hasSqueeze(stock) ? "★帶寬收斂｜" : "") + "投信連買" + stock.trustStreak + "日｜" + stock.note
    }))
    .sort((a, b) => (Number(b.squeeze) - Number(a.squeeze)) || (b.score - a.score) || (b.trustStreak - a.trustStreak));
}

function activeStocks() {
  return datasets[currentMode] || [];
}

function setStatus(title, detail) {
  elements.runtimeStatus.textContent = title;
  elements.runtimeDetail.textContent = detail;
}

function setMode(mode) {
  currentMode = mode;
  elements.mainModeBtn.classList.toggle("active", mode === "main");
  elements.contrarianModeBtn.classList.toggle("active", mode === "contrarian");
  if (elements.brewingModeBtn) {
    elements.brewingModeBtn.classList.toggle("active", mode === "brewing");
  }
  if (elements.vReversalModeBtn) {
    elements.vReversalModeBtn.classList.toggle("active", mode === "v_reversal");
  }
  render();
}

function getFilteredStocks() {
  const keyword = elements.stockSearch.value.trim().toLowerCase();
  const signal = elements.signalFilter.value;
  return activeStocks().filter((stock) => {
    const matchesKeyword = !keyword || stock.code.toLowerCase().includes(keyword) || stock.name.toLowerCase().includes(keyword);
    const matchesSignal = signal === "all" || stock.signal === signal;
    return matchesKeyword && matchesSignal;
  });
}

// ══════════ 資料新鮮度計算 ══════════

function startOfToday() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function parseIsoDateOnly(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(text + "T00:00:00");
  return Number.isNaN(date.getTime()) ? null : date;
}

// 兩個日期之間隔了幾個交易日（跳過週六日；不含國定假日）。
function tradingDaysBetween(fromDate, toDate) {
  if (!fromDate || !toDate || toDate <= fromDate) return 0;
  let count = 0;
  const cursor = new Date(fromDate.getTime());
  // 上限 400 天，避免資料異常時無限迴圈。
  for (let guard = 0; guard < 400 && cursor < toDate; guard += 1) {
    cursor.setDate(cursor.getDate() + 1);
    const weekday = cursor.getDay();
    if (weekday !== 0 && weekday !== 6) count += 1;
  }
  return count;
}

// 目前分頁的資料日：優先用該 dataset 自己的，退回全域值。
function currentDataDate() {
  const meta = datasetMeta[currentMode] || {};
  return String(meta.data_date || payloadMeta.dataDate || "").trim();
}

function buildDataFreshness() {
  if (payloadMeta.isDemo) {
    return { level: "demo", text: "示範資料（未載入 data.json）" };
  }

  const rawDataDate = currentDataDate();
  const parts = [];
  parts.push(rawDataDate ? "資料日 " + formatDate(rawDataDate) : "資料日 未知");
  if (payloadMeta.generatedAtTaipei) {
    parts.push("匯出 " + payloadMeta.generatedAtTaipei);
  }
  const baseText = parts.join(" · ");

  const dataDate = parseIsoDateOnly(rawDataDate);
  if (!dataDate) {
    return { level: "unknown", text: baseText };
  }

  const lag = tradingDaysBetween(dataDate, startOfToday());
  if (lag >= FRESHNESS_ALERT_SESSIONS) {
    return { level: "alert", text: baseText + "（落後約 " + lag + " 個交易日）" };
  }
  if (lag >= FRESHNESS_WARN_SESSIONS) {
    return { level: "warn", text: baseText + "（落後約 " + lag + " 個交易日）" };
  }
  return { level: "fresh", text: baseText };
}

function renderLastUpdated() {
  const freshness = buildDataFreshness();
  const style = freshnessStyles[freshness.level] || freshnessStyles.unknown;
  const needsFlag = freshness.level === "warn" || freshness.level === "alert";
  elements.lastUpdated.textContent = (needsFlag ? "⚠ " : "") + freshness.text;
  elements.lastUpdated.style.color = style.color;
  elements.lastUpdated.style.fontWeight = style.weight;
  elements.lastUpdated.title = payloadMeta.generatedAt
    ? "generated_at：" + payloadMeta.generatedAt
    : "尚未載入 data.json";
}

// ══════════ 退場參考價位（2026-08 新增） ══════════
// 重要：這是「參考價位」，不是「退場訊號」。程式不會叫你賣。
//
// 這兩組數字主掃描與 v_reversal 一直都有算，也一直寫在試算表裡，
// 只是從來沒被帶到看得見的地方。這裡只做一件事：停止隱藏。
//
//   主升段／右腳／逆勢：停利 = N字目標、停損 = 起漲點
//   V型反轉：           失效 = 失效價、防守 = 紅K中值
//
// 真正的退場訊號（訊號失效偵測、停損％、時間停損）需要持倉表與進場當下的
// 條件快照，尚未實作。在有真實命中率之前，那些門檻設多少都是憑感覺。
function buildExitLevels(stock) {
  const usable = (value) => Number.isFinite(value) && value > 0;
  const parts = [];

  if (stock.vState) {
    if (stock.vState === "VX") parts.push("已失效");
    if (usable(stock.invalidPrice)) parts.push("失效 " + formatPrice(stock.invalidPrice));
    if (usable(stock.triggerMid)) parts.push("防守 " + formatPrice(stock.triggerMid));
    return parts.join(" · ");
  }

  const price = stock.price;
  if (usable(stock.nTarget)) {
    const reached = stock.targetReached || (usable(price) && price >= stock.nTarget);
    const upside = Number.isFinite(stock.remainingUpsidePct)
      ? stock.remainingUpsidePct
      : (usable(price) ? (stock.nTarget / price - 1) * 100 : null);
    if (reached) {
      parts.push("✓已達 N 目標 " + formatPrice(stock.nTarget));
    } else {
      parts.push("N 目標 " + formatPrice(stock.nTarget) +
        (upside !== null ? "（剩餘空間 " + upside.toFixed(1) + "%）" : ""));
    }
  }
  if (usable(stock.startPrice)) {
    const broken = usable(price) && price <= stock.startPrice;
    parts.push((broken ? "⚠已破停損 " : "停損 ") + formatPrice(stock.startPrice));
  }
  return parts.join(" · ");
}

function renderModeText() {
  const copy = modeCopy[currentMode];
  const meta = datasetMeta[currentMode] || {};
  elements.resultEyebrow.textContent = copy.eyebrow;
  elements.resultTitle.textContent = copy.title;
  elements.sideTitle.textContent = copy.sideTitle;
  elements.sideNotes.innerHTML = copy.notes.map((item) => "<li>" + escapeHtml(item) + "</li>").join("");
  elements.dataSource.textContent = meta.sheet_tab || dataSource;
}

function renderDatasetWarning() {
  if (!elements.datasetWarning) return;
  const meta = datasetMeta[currentMode] || {};
  const warning = meta.warning || (meta.stale ? "此分頁資料日不明，名單可能不是最新交易日。" : "");
  elements.datasetWarning.textContent = warning ? "⚠ " + warning : "";
  elements.datasetWarning.style.display = warning ? "" : "none";
}

function renderPerformance() {
  if (!elements.perfSummary) return;
  if (!signalPerformance) {
    elements.perfSummary.textContent = "訊號績效：尚無資料（下一次匯出後顯示）。";
    return;
  }
  const parts = ["訊號績效（正式訊號累計 " + (signalPerformance.total_signals || 0) + " 筆）"];
  const horizons = signalPerformance.horizons || {};
  ["5", "10", "20"].forEach((h) => {
    const item = horizons[h];
    if (!item || !item.n) {
      parts.push(h + "日：樣本不足（n=0）");
    } else {
      parts.push(h + "日：n=" + item.n + "，勝率 " + item.win_rate_pct + "%，平均 " +
        item.avg_return_pct + "%，中位數 " + item.median_return_pct + "%");
    }
  });
  if (signalPerformance.note) parts.push(signalPerformance.note);
  elements.perfSummary.textContent = parts.join("｜");
}

function render() {
  renderDatasetWarning();
  renderPerformance();
  let filteredStocks = getFilteredStocks();
  // watch 預設只顯示分數前 30 檔（strong/risk 全顯示），可展開。
  const watchStocks = filteredStocks.filter((stock) => stock.signal === "watch")
    .slice().sort((a, b) => b.score - a.score);
  const hiddenWatch = showAllWatch ? 0 : Math.max(0, watchStocks.length - WATCH_PREVIEW_LIMIT);
  if (hiddenWatch > 0) {
    const keep = new Set(watchStocks.slice(0, WATCH_PREVIEW_LIMIT).map((stock) => stock.code));
    filteredStocks = filteredStocks.filter((stock) => stock.signal !== "watch" || keep.has(stock.code));
  }
  if (elements.showAllBtn) {
    elements.showAllBtn.style.display = (hiddenWatch > 0 || showAllWatch) ? "" : "none";
    elements.showAllBtn.textContent = showAllWatch
      ? "收合觀察清單"
      : "展開全部觀察清單（另有 " + hiddenWatch + " 檔）";
  }
  const stocks = activeStocks();
  const strongCount = stocks.filter((stock) => stock.signal === "strong").length;
  const watchCount = stocks.filter((stock) => stock.signal === "watch").length;

  renderModeText();
  elements.totalCount.textContent = String(stocks.length);
  elements.strongCount.textContent = String(strongCount);
  elements.watchCount.textContent = String(watchCount);
  // 顯示資料本身的時間，不是瀏覽器現在的時間。
  renderLastUpdated();

  if (filteredStocks.length === 0) {
    elements.stockRows.innerHTML = '<tr><td colspan="6">沒有符合條件的股票。</td></tr>';
    return;
  }

  elements.stockRows.innerHTML = filteredStocks.map((stock) => {
    const staleTag = stock.isStale ? "⚠資料較舊（" + (stock.dataDate || "日期不明") + "）｜" : "";
    const note = staleTag + (stock.marketLight ? "[" + stock.marketLight + "] " + stock.note : stock.note);
    const exitLevels = buildExitLevels(stock);
    const exitAlert = exitLevels.includes("已達") || exitLevels.includes("已破") || exitLevels.includes("已失效");
    const exitCell = exitAlert
      ? '<td style="color:#b45309;font-weight:700;">' + escapeHtml(exitLevels) + '</td>'
      : '<td>' + escapeHtml(exitLevels || "-") + '</td>';
    return '<tr class="stock-row" data-code="' + escapeHtml(stock.code) + '" tabindex="0" title="點擊查看 K 線圖">' +
      '<td><strong>' + escapeHtml(stock.code) + '</strong></td>' +
      '<td>' + escapeHtml(stock.name) + '</td>' +
      '<td><span class="badge ' + stock.signal + '">' + signalLabel[stock.signal] + '</span></td>' +
      '<td>' + (Number.isFinite(stock.score) ? stock.score : 0) + '</td>' +
      exitCell +
      '<td>' + escapeHtml(note || "-") + '</td>' +
    '</tr>';
  }).join("");
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

async function loadJsonData() {
  setStatus("讀取資料中", "正在嘗試載入 data.json");
  try {
    const response = await fetch("data.json", { cache: "no-store" });
    if (!response.ok) throw new Error("找不到 data.json");
    const payload = await response.json();
    const mainRows = Array.isArray(payload) ? payload : payload.stocks;
    const contrarianRows = Array.isArray(payload.contrarian_stocks) ? payload.contrarian_stocks : [];
    const vReversalRows = Array.isArray(payload.v_reversal_stocks) ? payload.v_reversal_stocks : [];
    if (!Array.isArray(mainRows)) throw new Error("data.json 格式需要包含 stocks 陣列");

    const mainList = mainRows.map(normalizeStock).filter((stock) => stock.code);
    datasets = {
      main: mainList,
      contrarian: contrarianRows.map(normalizeStock).filter((stock) => stock.code),
      brewing: buildBrewingList(mainList),
      v_reversal: vReversalRows.map(normalizeStock).filter((stock) => stock.code)
    };
    datasetMeta = payload.datasets || {
      main: { sheet_tab: payload.sheet_tab || "選股結果" },
      contrarian: { sheet_tab: payload.contrarian_sheet_tab || "逆勢抗跌" },
      v_reversal: { sheet_tab: payload.v_reversal_sheet_tab || "V型反轉掃描" }
    };
    if (!datasetMeta.brewing) {
      datasetMeta.brewing = { sheet_tab: "選股結果（前端精選）" };
    }
    if (!datasetMeta.v_reversal) {
      datasetMeta.v_reversal = { sheet_tab: payload.v_reversal_sheet_tab || "V型反轉掃描" };
    }
    // 右腳醞釀是從主升段前端過濾出來的，資料日與主升段相同。
    if (datasetMeta.main && datasetMeta.main.data_date && !datasetMeta.brewing.data_date) {
      datasetMeta.brewing.data_date = datasetMeta.main.data_date;
    }

    // 時間戳一律取自 payload；舊版 data.json 沒有這些欄位時留空，
    // 前端會顯示「資料日 未知」，而不是拿瀏覽器時間充數。
    payloadMeta = {
      generatedAt: String(payload.generated_at || "").trim(),
      generatedAtTaipei: String(payload.generated_at_taipei || "").trim(),
      dataDate: String(payload.data_date || "").trim(),
      isDemo: false
    };

    signalPerformance = payload.signal_performance || null;
    dataSource = payload.source || "data.json";
    render();

    const freshness = buildDataFreshness();
    const countDetail =
      "主升段 " + datasets.main.length + " 筆；逆勢抗跌 " + datasets.contrarian.length +
      " 筆；右腳醞釀 " + datasets.brewing.length + " 筆；V型反轉 " + datasets.v_reversal.length + " 筆";

    if (freshness.level === "alert" || freshness.level === "warn") {
      setStatus("資料可能過期", freshness.text + "｜" + countDetail);
    } else {
      setStatus("資料已更新", countDetail);
    }
  } catch (error) {
    dataSource = "Demo";
    datasets = { main: [...demoStocks], contrarian: [], brewing: [], v_reversal: [] };
    payloadMeta = { generatedAt: "", generatedAtTaipei: "", dataDate: "", isDemo: true };
    datasetMeta = {};
    signalPerformance = null;
    render();
    setStatus("使用示範資料", error.message);
  }
}

function runFrontendProgram() {
  const filteredCount = getFilteredStocks().length;
  render();
  setStatus("篩選已套用", "目前顯示 " + filteredCount + " 筆符合條件的股票");
}

function findStockByCode(code) {
  return activeStocks().find((stock) => stock.code === code);
}

async function openChart(stock) {
  chartRangeDays = 60;
  setRangeButtons();
  elements.chartModal.classList.add("open");
  elements.chartModal.setAttribute("aria-hidden", "false");
  await loadChart(stock, chartRangeDays);
}

async function loadChart(stock, days) {
  elements.chartTitle.textContent = stock.name + "（" + stock.code + "）";
  const isVReversal = Boolean(stock.vState);
  elements.chartSubtitle.textContent = isVReversal
    ? "近 " + days + " 日 K 線 · MA5 · MA20 · V底 · 紅K中值 · 確認價"
    : "近 " + days + " 日 K 線 · MA5 · MA20 · 頸線 · N 理論價格區間";
  elements.chartStatus.textContent = "讀取 " + days + " 日 K 線資料中...";
  elements.chartStatus.hidden = false;
  elements.chartStats.innerHTML = "";
  elements.chartTooltip.hidden = true;
  chartTooltipPinned = false;
  chartTouchStart = null;
  chartState = null;
  clearChart();

  try {
    const params = new URLSearchParams({ code: stock.code, market: stock.market || "", days: String(days) });
    const response = await fetch("/api/kline?" + params.toString(), { cache: "no-store" });
    if (!response.ok) {
      const errorPayload = await response.json().catch(() => ({}));
      throw new Error(errorPayload.error || "K 線資料讀取失敗");
    }

    const payload = await response.json();
    const candles = payload.candles.map((item) => ({
      date: item.date,
      open: Number(item.open),
      high: Number(item.high),
      low: Number(item.low),
      close: Number(item.close),
      volume: Number(item.volume || 0),
      // partial=true 代表這根 K 棒由 /api/kline 用收盤價補齊（當日尚未結算）
      partial: Boolean(item.partial)
    })).filter((item) => Number.isFinite(item.close));

    if (candles.length < 20) throw new Error("K 線資料不足，暫時無法畫出區間");

    // K 線來自 Yahoo、掃描訊號來自 Google Sheet，是兩個獨立資料源。
    // 這裡不強求同步，但要讓不同步「看得見」。
    const freshness = buildFreshnessInfo(stock, candles, payload);

    const levels = isVReversal ? buildVReversalLevels(stock, candles) : calculateNTheoryLevels(candles);
    chartState = { stock, candles, levels, hoverIndex: null, symbol: payload.symbol, days, mode: isVReversal ? "v_reversal" : "n", freshness };
    elements.chartStatus.hidden = true;
    renderChartStats(stock, candles, levels, payload.symbol, days, freshness);
    drawChart();

    if (freshness.stale) {
      setStatus("K 線資料落後", stock.code + " 圖表最新 " + freshness.chartDate + "，訊號日 " + freshness.signalDate);
    } else {
      setStatus("K 線已載入", stock.code + " 近 " + candles.length + " 日資料");
    }
  } catch (error) {
    elements.chartStatus.hidden = false;
    elements.chartStatus.textContent = error.message;
    setStatus("K 線讀取失敗", error.message);
  }
}

function closeChart() {
  elements.chartModal.classList.remove("open");
  elements.chartModal.setAttribute("aria-hidden", "true");
  elements.chartTooltip.hidden = true;
  chartTooltipPinned = false;
  chartTouchStart = null;
}

function clearChart() {
  const ctx = elements.chartCanvas.getContext("2d");
  ctx.clearRect(0, 0, elements.chartCanvas.width, elements.chartCanvas.height);
}

function calculateMovingAverage(candles, windowSize) {
  return candles.map((_, index) => {
    if (index + 1 < windowSize) return null;
    const slice = candles.slice(index + 1 - windowSize, index + 1);
    return slice.reduce((total, candle) => total + candle.close, 0) / windowSize;
  });
}

function calculateNTheoryLevels(candles) {
  const usable = candles;
  const firstLowLimit = Math.max(10, Math.floor(usable.length * 0.45));
  const pointAIndex = findExtremeIndex(usable.slice(0, firstLowLimit), "low");
  const afterA = usable.slice(pointAIndex + 1);
  const pointBRelative = findExtremeIndex(afterA, "high");
  const pointBIndex = pointAIndex + 1 + pointBRelative;
  const afterB = usable.slice(pointBIndex + 1);
  const pointCRelative = afterB.length ? findExtremeIndex(afterB, "low") : 0;
  const pointCIndex = afterB.length ? pointBIndex + 1 + pointCRelative : Math.max(pointBIndex - 1, pointAIndex);
  const pointA = usable[pointAIndex];
  const pointB = usable[pointBIndex];
  const pointC = usable[pointCIndex];
  const neckline = pointB.high;
  const support = pointC.low;
  const waveHeight = Math.max(0, pointB.high - pointA.low);
  const target = pointC.low + waveHeight;
  return {
    pointAIndex,
    pointBIndex,
    pointCIndex,
    support,
    neckline,
    target,
    entryLow: neckline * 0.985,
    entryHigh: neckline * 1.015
  };
}

function buildVReversalLevels(stock, candles) {
  const recent = candles.slice(-12);
  const fallbackBottom = Math.min(...recent.map((candle) => candle.low));
  const fallbackPeak = Math.max(...recent.map((candle) => candle.high));
  const support = Number.isFinite(stock.vBottom) ? stock.vBottom : fallbackBottom;
  const neckline = Number.isFinite(stock.v2Confirm) ? stock.v2Confirm : fallbackPeak;
  const target = Number.isFinite(stock.recover50) ? stock.recover50 : support + (fallbackPeak - support) * 0.5;
  const hasTriggerMid = Number.isFinite(stock.triggerMid);
  return {
    type: "v_reversal",
    support,
    neckline,
    target,
    entryLow: hasTriggerMid ? stock.triggerMid : support,
    entryHigh: neckline,
    recover618: Number.isFinite(stock.recover618) ? stock.recover618 : support + (fallbackPeak - support) * 0.618,
    hasTriggerMid
  };
}

function findExtremeIndex(rows, field) {
  let bestIndex = 0;
  let bestValue = rows[0] ? rows[0][field] : 0;
  for (let index = 1; index < rows.length; index += 1) {
    const value = rows[index][field];
    if ((field === "low" && value < bestValue) || (field === "high" && value > bestValue)) {
      bestValue = value;
      bestIndex = index;
    }
  }
  return bestIndex;
}

// 比對「圖表最新日」與「掃描訊號日」，回傳可供顯示的落後資訊。
// stock.triggerDate 來自 Google Sheet 的轉折日；chartDate 來自 /api/kline。
// 主升段沒有轉折日，退回用該檔的 dataDate（chipsDetail 解析出的資料日）。
function buildFreshnessInfo(stock, candles, payload) {
  const latest = candles[candles.length - 1] || null;
  const chartDate = String((payload && payload.lastDate) || (latest && latest.date) || "").trim();
  const signalDate = String((stock && (stock.triggerDate || stock.dataDate)) || "").trim();
  const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value);

  return {
    chartDate: chartDate,
    signalDate: signalDate,
    // 只有兩邊都是合法日期、且圖表日「早於」訊號日，才算落後。
    // 圖表比訊號新是正常的（盤中已更新但掃描尚未重跑），不示警。
    stale: isDate(chartDate) && isDate(signalDate) && chartDate < signalDate,
    partial: Boolean(latest && latest.partial),
    fetchedAt: String((payload && payload.fetchedAt) || "").trim(),
    dropped: Number((payload && payload.dropped) || 0)
  };
}

function renderFreshnessNotice(freshness) {
  if (!freshness) return "";

  if (freshness.stale) {
    const detail = "圖表資料到 " + formatDate(freshness.chartDate) +
      "，但掃描訊號日是 " + formatDate(freshness.signalDate) +
      "。價位線來自試算表（已是最新），K 線尚未跟上，請以價位線為準。";
    return '<span style="grid-column:1/-1;color:#b45309;background:rgba(180,83,9,0.08);' +
      'border-left:3px solid #b45309;padding:8px 10px;border-radius:4px;">' +
      '<strong>⚠ 資料落後</strong>' + escapeHtml(detail) + '</span>';
  }

  if (freshness.partial) {
    return '<span style="grid-column:1/-1;color:#0f766e;">' +
      '<strong>盤中資料</strong>最後一根 K 棒尚未結算，僅收盤價可信。</span>';
  }

  return "";
}

function renderChartStats(stock, candles, levels, symbol, days, freshness) {
  const latest = candles[candles.length - 1];
  const latestDate = formatDate(latest.date);
  const notice = renderFreshnessNotice(freshness);
  if (levels.type === "v_reversal") {
    const midpointText = levels.hasTriggerMid ? formatPrice(levels.entryLow) : "尚未出現";
    elements.chartStats.innerHTML = [
      notice,
      '<span><strong>狀態 / 期間</strong>' + escapeHtml(stock.vState || "V型") + ' · ' + escapeHtml(String(days)) + ' 日</span>',
      '<span><strong>最新收盤</strong>' + escapeHtml(formatPrice(latest.close)) + '（' + escapeHtml(latestDate) + '）</span>',
      '<span><strong>防守</strong>V底 ' + escapeHtml(formatPrice(levels.support)) + ' · 紅K中值 ' + escapeHtml(midpointText) + '</span>',
      '<span><strong>確認 / 收復</strong>' + escapeHtml(formatPrice(levels.neckline)) + ' · 50% ' + escapeHtml(formatPrice(levels.target)) + ' · 61.8% ' + escapeHtml(formatPrice(levels.recover618)) + '</span>'
    ].join("");
    return;
  }
  const rangeText = "防守區 " + formatPrice(levels.support) + " - " + formatPrice(levels.neckline) + "；突破區 " + formatPrice(levels.entryLow) + " - " + formatPrice(levels.entryHigh) + "；N 目標 " + formatPrice(levels.target);
  elements.chartStats.innerHTML = [
    notice,
    '<span><strong>期間</strong>' + escapeHtml(String(days)) + ' 日 · ' + escapeHtml(symbol || "") + '</span>',
    '<span><strong>最新收盤</strong>' + escapeHtml(formatPrice(latest.close)) + '（' + escapeHtml(latestDate) + '）</span>',
    '<span><strong>頸線</strong>' + escapeHtml(formatPrice(levels.neckline)) + '</span>',
    '<span><strong>N 理論區間</strong>' + escapeHtml(rangeText) + '</span>'
  ].join("");
}

function drawChart() {
  if (!chartState) return;
  const canvas = elements.chartCanvas;
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.floor(rect.width * dpr);
  canvas.height = Math.floor(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const width = rect.width;
  const height = rect.height;
  const padding = { top: 28, right: 72, bottom: 44, left: 52 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;
  const candles = chartState.candles;
  const ma5 = calculateMovingAverage(candles, 5);
  const ma20 = calculateMovingAverage(candles, 20);
  const levels = chartState.levels;
  const valueList = candles.flatMap((candle) => [candle.high, candle.low]).concat([levels.support, levels.neckline, levels.target, levels.entryLow, levels.entryHigh]);
  const minValue = Math.min(...valueList);
  const maxValue = Math.max(...valueList);
  const padValue = Math.max((maxValue - minValue) * 0.12, maxValue * 0.01);
  const yMin = minValue - padValue;
  const yMax = maxValue + padValue;
  const xFor = (index) => padding.left + (plotW / Math.max(candles.length - 1, 1)) * index;
  const yFor = (value) => padding.top + ((yMax - value) / (yMax - yMin)) * plotH;
  const candleW = Math.max(3, Math.min(14, plotW / candles.length * 0.55));

  ctx.clearRect(0, 0, width, height);
  drawGrid(ctx, padding, width, plotW, plotH, yMin, yMax, yFor);
  drawZone(ctx, padding, plotW, yFor(levels.target), yFor(levels.neckline), "rgba(180, 83, 9, 0.10)");
  drawZone(ctx, padding, plotW, yFor(levels.neckline), yFor(levels.support), "rgba(15, 118, 110, 0.10)");
  const levelLabels = [];
  if (levels.type === "v_reversal") {
    levelLabels.push({ y: yFor(levels.neckline), color: chartColors.neckline, label: "V2確認 " + formatPrice(levels.neckline) });
    if (levels.hasTriggerMid) {
      levelLabels.push({ y: yFor(levels.entryLow), color: chartColors.ma5, label: "紅K中值 " + formatPrice(levels.entryLow) });
    }
    levelLabels.push(
      { y: yFor(levels.support), color: chartColors.support, label: "V底 " + formatPrice(levels.support) },
      { y: yFor(levels.target), color: chartColors.target, label: "50%收復 " + formatPrice(levels.target) }
    );
  } else {
    levelLabels.push(
      { y: yFor(levels.neckline), color: chartColors.neckline, label: "頸線 " + formatPrice(levels.neckline) },
      { y: yFor(levels.support), color: chartColors.support, label: "支撐 " + formatPrice(levels.support) },
      { y: yFor(levels.target), color: chartColors.target, label: "N目標 " + formatPrice(levels.target) }
    );
  }
  const chartObstacles = candles.map((candle, index) => ({
    left: xFor(index) - candleW / 2 - 3,
    right: xFor(index) + candleW / 2 + 3,
    top: yFor(candle.high) - 3,
    bottom: yFor(candle.low) + 3
  }));
  if (levels.type !== "v_reversal") {
    [
      [levels.pointAIndex, candles[levels.pointAIndex]?.low],
      [levels.pointBIndex, candles[levels.pointBIndex]?.high],
      [levels.pointCIndex, candles[levels.pointCIndex]?.low]
    ].forEach(([index, value]) => {
      if (!Number.isInteger(index) || !Number.isFinite(value)) return;
      const x = xFor(index);
      const y = yFor(value);
      chartObstacles.push({ left: x - 7, right: x + 22, top: y - 21, bottom: y + 7 });
    });
  }
  const arrangedLevelLabels = prepareLevels(
    ctx,
    padding,
    plotW,
    plotH,
    levelLabels,
    chartObstacles
  );

  candles.forEach((candle, index) => {
    const x = xFor(index);
    const openY = yFor(candle.open);
    const closeY = yFor(candle.close);
    const highY = yFor(candle.high);
    const lowY = yFor(candle.low);
    const isUp = candle.close >= candle.open;
    ctx.strokeStyle = isUp ? chartColors.up : chartColors.down;
    ctx.fillStyle = isUp ? chartColors.up : chartColors.down;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, highY);
    ctx.lineTo(x, lowY);
    ctx.stroke();
    ctx.fillRect(x - candleW / 2, Math.min(openY, closeY), candleW, Math.max(Math.abs(openY - closeY), 2));
  });

  drawLine(ctx, ma5, xFor, yFor, chartColors.ma5, 2);
  drawLine(ctx, ma20, xFor, yFor, chartColors.ma20, 2);
  if (levels.type !== "v_reversal") {
    drawSwingPoint(ctx, xFor(levels.pointAIndex), yFor(candles[levels.pointAIndex]?.low), "A");
    drawSwingPoint(ctx, xFor(levels.pointBIndex), yFor(candles[levels.pointBIndex]?.high), "B");
    drawSwingPoint(ctx, xFor(levels.pointCIndex), yFor(candles[levels.pointCIndex]?.low), "C");
  }
  drawXAxis(ctx, candles, xFor, padding, height);
  drawLegend(ctx, padding, height, levels.type);
  if (chartState.hoverIndex !== null) drawHoverGuide(ctx, candles, chartState.hoverIndex, xFor, yFor, padding, plotH);
  // Labels belong on the top layer. Drawing them last prevents candles,
  // moving averages and swing-point markers from covering their values.
  drawPreparedLevelLabels(ctx, padding, plotW, arrangedLevelLabels);
}

function drawGrid(ctx, padding, width, plotW, plotH, yMin, yMax, yFor) {
  ctx.strokeStyle = "#e5e7eb";
  ctx.fillStyle = "#667085";
  ctx.font = "12px Arial";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i += 1) {
    const value = yMin + ((yMax - yMin) / 4) * i;
    const y = yFor(value);
    ctx.beginPath();
    ctx.moveTo(padding.left, y);
    ctx.lineTo(width - padding.right, y);
    ctx.stroke();
    ctx.fillText(formatPrice(value), width - padding.right + 10, y + 4);
  }
  ctx.strokeStyle = "#cfd8e3";
  ctx.strokeRect(padding.left, padding.top, plotW, plotH);
}

function drawZone(ctx, padding, plotW, y1, y2, fillStyle) {
  ctx.fillStyle = fillStyle;
  ctx.fillRect(padding.left, Math.min(y1, y2), plotW, Math.abs(y2 - y1));
}

function layoutLevelLabels(items, top, bottom, minGap = 18) {
  const arranged = items
    .filter((item) => Number.isFinite(item.y))
    .map((item) => ({ ...item, labelY: Math.max(top, Math.min(bottom, item.y)) }))
    .sort((a, b) => a.labelY - b.labelY);

  for (let index = 1; index < arranged.length; index += 1) {
    arranged[index].labelY = Math.max(arranged[index].labelY, arranged[index - 1].labelY + minGap);
  }
  if (arranged.length && arranged[arranged.length - 1].labelY > bottom) {
    arranged[arranged.length - 1].labelY = bottom;
    for (let index = arranged.length - 2; index >= 0; index -= 1) {
      arranged[index].labelY = Math.min(arranged[index].labelY, arranged[index + 1].labelY - minGap);
    }
  }
  return arranged;
}

function rectanglesOverlap(a, b) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function findClearLabelX(labelY, textWidth, obstacles, plotLeft, plotRight) {
  const boxWidth = textWidth + 8;
  const minX = plotLeft + 6;
  const maxX = Math.max(minX, plotRight - boxWidth - 6);
  const labelBoxAt = (x) => ({
    left: x - 4,
    right: x + boxWidth,
    top: labelY - 17,
    bottom: labelY + 2
  });
  let bestX = maxX;
  let fewestCollisions = Infinity;

  // Prefer the latest-price side, but move left until the whole label clears
  // candle bodies and wicks. Keep a least-colliding fallback for very dense charts.
  for (let x = maxX; x >= minX; x -= 4) {
    const labelBox = labelBoxAt(x);
    const collisions = obstacles.reduce(
      (count, obstacle) => count + (rectanglesOverlap(labelBox, obstacle) ? 1 : 0),
      0
    );
    if (collisions === 0) return x;
    if (collisions < fewestCollisions) {
      fewestCollisions = collisions;
      bestX = x;
    }
  }
  return bestX;
}

function prepareLevels(ctx, padding, plotW, plotH, items, chartObstacles = []) {
  const arranged = layoutLevelLabels(items, padding.top + 10, padding.top + plotH - 8);
  arranged.forEach((item) => drawLevel(ctx, padding, plotW, item.y, item.color));

  ctx.save();
  ctx.font = "12px Arial";
  const prepared = arranged.map((item) => {
    const textWidth = ctx.measureText(item.label).width;
    const labelX = findClearLabelX(
      item.labelY,
      textWidth,
      chartObstacles,
      padding.left,
      padding.left + plotW
    );
    return { ...item, textWidth, labelX };
  });
  ctx.restore();
  return prepared;
}

function drawPreparedLevelLabels(ctx, padding, plotW, arranged) {
  ctx.save();
  ctx.font = "12px Arial";
  arranged.forEach((item) => {
    const textY = item.labelY - 5;
    const labelX = item.labelX;
    const textWidth = item.textWidth;
    if (Math.abs(item.labelY - item.y) > 2 || labelX < padding.left + plotW - textWidth - 18) {
      ctx.strokeStyle = item.color;
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(labelX - 9, item.y);
      ctx.lineTo(labelX - 2, item.labelY);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
    ctx.fillRect(labelX - 3, textY - 11, textWidth + 6, 15);
    ctx.fillStyle = item.color;
    ctx.fillText(item.label, labelX, textY);
  });
  ctx.restore();
}

function drawLevel(ctx, padding, plotW, y, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.setLineDash([6, 5]);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(padding.left, y);
  ctx.lineTo(padding.left + plotW, y);
  ctx.stroke();
  ctx.restore();
}

function drawLine(ctx, values, xFor, yFor, color, lineWidth) {
  const firstValidIndex = values.findIndex((item) => item !== null);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  values.forEach((value, index) => {
    if (value === null) return;
    const x = xFor(index);
    const y = yFor(value);
    if (index === firstValidIndex) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

function drawSwingPoint(ctx, x, y, label) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  ctx.fillStyle = "#111827";
  ctx.beginPath();
  ctx.arc(x, y, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = "700 12px Arial";
  ctx.fillText(label, x + 7, y - 7);
}

function drawXAxis(ctx, candles, xFor, padding, height) {
  ctx.fillStyle = "#667085";
  ctx.font = "12px Arial";
  [0, Math.floor(candles.length / 2), candles.length - 1].forEach((index) => {
    ctx.fillText(formatDate(candles[index].date).slice(5), xFor(index) - 18, height - padding.bottom + 26);
  });
}

function drawLegend(ctx, padding, height, levelType) {
  const items = [
    ["漲K", chartColors.up],
    ["跌K", chartColors.down],
    ["MA5", chartColors.ma5],
    ["MA20", chartColors.ma20],
    [levelType === "v_reversal" ? "V確認" : "頸線", chartColors.neckline]
  ];
  let x = padding.left;
  const y = height - 12;
  ctx.font = "12px Arial";
  items.forEach(([label, color]) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y - 8, 18, 4);
    ctx.fillStyle = "#374151";
    ctx.fillText(label, x + 24, y - 4);
    x += 76;
  });
}

function drawHoverGuide(ctx, candles, index, xFor, yFor, padding, plotH) {
  const candle = candles[index];
  const x = xFor(index);
  ctx.strokeStyle = "rgba(17, 24, 39, 0.35)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, padding.top);
  ctx.lineTo(x, padding.top + plotH);
  ctx.stroke();
  ctx.fillStyle = "#111827";
  ctx.beginPath();
  ctx.arc(x, yFor(candle.close), 4, 0, Math.PI * 2);
  ctx.fill();
}

function showChartTooltip(event) {
  if (!chartState) return;
  const canvas = elements.chartCanvas;
  const rect = canvas.getBoundingClientRect();
  const candles = chartState.candles;
  const padding = { left: 52, right: 72 };
  const plotW = rect.width - padding.left - padding.right;
  const x = event.clientX - rect.left;
  const rawIndex = Math.round(((x - padding.left) / plotW) * (candles.length - 1));
  const index = Math.max(0, Math.min(candles.length - 1, rawIndex));
  const candle = candles[index];
  chartState.hoverIndex = index;
  drawChart();
  elements.chartTooltip.hidden = false;
  elements.chartTooltip.style.left = Math.min(rect.width - 180, Math.max(12, event.clientX - rect.left + 14)) + "px";
  elements.chartTooltip.style.top = Math.max(12, event.clientY - rect.top - 16) + "px";
  elements.chartTooltip.innerHTML = "<strong>" + escapeHtml(formatDate(candle.date)) + "</strong><span>收盤 " + escapeHtml(formatPrice(candle.close)) + "</span><span>開 " + escapeHtml(formatPrice(candle.open)) + " 高 " + escapeHtml(formatPrice(candle.high)) + " 低 " + escapeHtml(formatPrice(candle.low)) + "</span>";
}

function hideChartTooltip() {
  if (!chartState || chartTooltipPinned) return;
  clearChartTooltip();
}

function clearChartTooltip() {
  if (!chartState) return;
  chartTooltipPinned = false;
  chartState.hoverIndex = null;
  elements.chartTooltip.hidden = true;
  drawChart();
}

function handleChartPointerMove(event) {
  if (event.pointerType && event.pointerType !== "mouse") return;
  chartTooltipPinned = false;
  showChartTooltip(event);
}

function handleChartPointerDown(event) {
  if (event.pointerType === "mouse") return;
  chartTouchStart = {
    pointerId: event.pointerId,
    clientX: event.clientX,
    clientY: event.clientY
  };
}

function handleChartPointerUp(event) {
  if (!chartTouchStart || chartTouchStart.pointerId !== event.pointerId) return;
  const movedX = event.clientX - chartTouchStart.clientX;
  const movedY = event.clientY - chartTouchStart.clientY;
  chartTouchStart = null;
  if (Math.hypot(movedX, movedY) > 10) return;
  chartTooltipPinned = true;
  showChartTooltip(event);
}

function handleChartPointerCancel() {
  chartTouchStart = null;
}

function setRangeButtons() {
  elements.chartRangeButtons.forEach((button) => {
    button.classList.toggle("active", Number(button.dataset.days) === chartRangeDays);
  });
}

function formatPrice(value) {
  return Number(value).toLocaleString("zh-TW", { maximumFractionDigits: 2 });
}

function formatDate(value) {
  const date = new Date(value + "T00:00:00");
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit" });
}

elements.mainModeBtn.addEventListener("click", () => setMode("main"));
elements.contrarianModeBtn.addEventListener("click", () => setMode("contrarian"));
if (elements.brewingModeBtn) {
  elements.brewingModeBtn.addEventListener("click", () => setMode("brewing"));
}
if (elements.vReversalModeBtn) {
  elements.vReversalModeBtn.addEventListener("click", () => setMode("v_reversal"));
}
elements.runBtn.addEventListener("click", runFrontendProgram);
if (elements.showAllBtn) {
  elements.showAllBtn.addEventListener("click", () => { showAllWatch = !showAllWatch; render(); });
}
elements.loadBtn.addEventListener("click", loadJsonData);
elements.stockSearch.addEventListener("input", render);
elements.signalFilter.addEventListener("change", render);
elements.stockRows.addEventListener("click", (event) => {
  const row = event.target.closest(".stock-row");
  if (!row) return;
  const stock = findStockByCode(row.dataset.code);
  if (stock) openChart(stock);
});
elements.stockRows.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const row = event.target.closest(".stock-row");
  if (!row) return;
  event.preventDefault();
  const stock = findStockByCode(row.dataset.code);
  if (stock) openChart(stock);
});
elements.chartRangeButtons.forEach((button) => {
  button.addEventListener("click", async () => {
    if (!chartState) return;
    chartRangeDays = Number(button.dataset.days);
    setRangeButtons();
    await loadChart(chartState.stock, chartRangeDays);
  });
});
elements.chartCloseBtn.addEventListener("click", closeChart);
elements.chartModal.addEventListener("click", (event) => {
  if (event.target === elements.chartModal) closeChart();
});
elements.chartModal.addEventListener("pointerdown", (event) => {
  if (event.target !== elements.chartCanvas) clearChartTooltip();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && elements.chartModal.classList.contains("open")) closeChart();
});
elements.chartCanvas.addEventListener("pointermove", handleChartPointerMove);
elements.chartCanvas.addEventListener("pointerdown", handleChartPointerDown);
elements.chartCanvas.addEventListener("pointerup", handleChartPointerUp);
elements.chartCanvas.addEventListener("pointercancel", handleChartPointerCancel);
elements.chartCanvas.addEventListener("pointerleave", hideChartTooltip);
window.addEventListener("resize", () => {
  if (chartState && elements.chartModal.classList.contains("open")) drawChart();
});

render();
loadJsonData();
