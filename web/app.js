/**
 * DataPort v3.0 — Контролер аналітики ДМВВТ
 */
(function () {
  "use strict";

  (function ensureDbBridge() {
    const sb = window.supabaseClient || window.sbClient || {};
    const demo = window.DEMO_DATA || window.demoData || {};
    if (!window.DataPortDB) window.DataPortDB = {};
    const d = window.DataPortDB;

    if (typeof d.isSupabaseConfigured !== "function") d.isSupabaseConfigured = () => (typeof sb.hasValidCredentials === "function" ? sb.hasValidCredentials() : false);
    if (typeof d.hasSession !== "function") d.hasSession = () => (typeof sb.hasSession === "function" ? sb.hasSession() : sessionStorage.getItem("dataport_session_active") === "1");
    if (typeof d.getUser !== "function") d.getUser = () => (typeof sb.getUser === "function" ? sb.getUser() : { email: sessionStorage.getItem("dataport_user_email") || "analyst@mtu.gov.ua" });
    if (typeof d.signIn !== "function") {
      d.signIn = async (email, password) => {
        if (typeof sb.signIn !== "function") throw new Error("Клієнт Supabase не завантажений.");
        const res = await sb.signIn(email, password);
        if (res && res.error) throw res.error;
        try { sessionStorage.setItem("dataport_session_active", "1"); if (email) sessionStorage.setItem("dataport_user_email", email); } catch (_) {}
        return res;
      };
    }
    if (typeof d.signOut !== "function") {
      d.signOut = async () => {
        try { sessionStorage.removeItem("dataport_session_active"); sessionStorage.removeItem("dataport_user_email"); sessionStorage.removeItem("dataport_local_user"); } catch (_) {}
        if (typeof sb.signOut === "function") return await sb.signOut();
        return { error: null };
      };
    }
    if (typeof d.loadAllData !== "function") {
      d.loadAllData = async () => {
        let live = null, liveError = null;
        try { if (typeof sb.fetchAllData === "function") live = await sb.fetchAllData(); } catch (e) { liveError = e; }
        if (live && Array.isArray(live.cargo)) {
          return {
            source: "supabase", cargoView: live.cargo || [], portVessels: live.portVessels || [],
            notes: live.notes || [], operators: live.operatorsDict || [], corridorsCargo: live.corridors || [],
            corridorsVessels: live.corridorsVessels || [], corridorsAttacks: live.attacks || [],
            shipCalls: live.shipCalls || [], cargoByBerth: live.berths || [], warnings: live.warnings || []
          };
        }
        if (typeof sb.hasValidCredentials === "function" && sb.hasValidCredentials()) {
          throw liveError || new Error("Не вдалося завантажити дані з Supabase.");
        }
        return {
          source: "demo", cargoView: demo.cargo || demo.cargoView || [], portVessels: demo.portVessels || [],
          notes: demo.notes || [], operators: demo.operatorsDict || demo.operators || [],
          corridorsCargo: demo.corridors || demo.corridorsCargo || [], corridorsVessels: demo.corridorsVessels || [],
          corridorsAttacks: demo.attacks || demo.corridorsAttacks || [], shipCalls: demo.shipCalls || [],
          cargoByBerth: demo.berths || demo.cargoByBerth || [], warnings: []
        };
      };
    }
  })();

  const PALETTE = ["#0b1f3a", "#0284c7", "#0d9488", "#059669", "#4f46e5", "#d97706", "#0891b2", "#475569"];
  const MONTH_NAMES = [
    ["01", "01 — Січень"], ["02", "02 — Лютий"], ["03", "03 — Березень"],
    ["04", "04 — Квітень"], ["05", "05 — Травень"], ["06", "06 — Червень"],
    ["07", "07 — Липень"], ["08", "08 — Серпень"], ["09", "09 — Вересень"],
    ["10", "10 — Жовтень"], ["11", "11 — Листопад"], ["12", "12 — Грудень"]
  ];
  const MONTH_SHORT = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];
  const PLANNER_KEY = "dataport_planner_tasks_v1";
  const THEME_KEY = "dataport_theme_v1";

  const state = {
    data: null,
    filteredCargo: [],
    filteredCalls: [],
    filteredBerths: [],
    charts: {},
    currentPage: "dashboard",
    periodMode: "single",
    horizonMode: "all",
    chartTypes: {
      ports: "hbar",
      cargo: "bar",
      trend: "yoy_area",
      directions: "hbar",
      clusters: "hbar_yoy"
    },
    corridorUi: { groupBy: "month", cargoMode: "stacked", scale: "linear", atkMode: "delta" },
    repChart2Mode: "doughnut",
    opSort: { key: "volume", dir: "desc" },
    callSort: { key: "arrival_ts", dir: "desc" },
    berthSort: { key: "volume", dir: "desc" },
    matVSort: { key: "arrival_ts", dir: "desc" },
    corSort: { key: "period", dir: "desc" },
    atkSort: { key: "event_date", dir: "desc" },
    repSort: { key: "volume", dir: "desc" },
    noteSort: { key: "period", dir: "desc" },
    opDictSort: { key: "total_vol", dir: "desc" },
    quickSearch: "",
    autoRefreshTimer: null,
    crossFilters: { operator: "", cargo: "" },
    filters: { year: "", month: "", port: "", cluster: "", direction: "", cargoGroup: "" },
    pages: {
      dashOps: { page: 1, size: 25 }, olap: { page: 1, size: 25 }, matVessels: { page: 1, size: 25 },
      berths: { page: 1, size: 25 }, calls: { page: 1, size: 25 }, attacks: { page: 1, size: 25 },
      corCargo: { page: 1, size: 25 },
      report: { page: 1, size: 25 }, notes: { page: 1, size: 25 }, opsDict: { page: 1, size: 25 }
    },
    calMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
    calSelectedDate: toIsoDate(new Date())
  };

  const $ = (id) => document.getElementById(id);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function toIsoDate(d) {
    const dt = d instanceof Date ? d : new Date();
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  }
  function escapeHtml(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function fmtNum(n, digits = 2) {
    if (n == null || Number.isNaN(Number(n))) return "—";
    return Number(n).toLocaleString("uk-UA", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }
  function uniqueSorted(arr) {
    return [...new Set(arr.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), "uk"));
  }
  function uniqueNaturalSorted(arr) {
    return [...new Set(arr.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), "uk", { numeric: true, sensitivity: "base" }));
  }
  function inferCluster(portName, existing) {
    const low = String(portName || "").toLowerCase();
    if (/одес|півден|чорномор/.test(low)) return "Велика Одеса";
    if (/ізмаїл|рені|дунай/.test(low)) return "Дунайський кластер";
    return existing && existing !== "Інші" ? existing : "Інші";
  }

  function getEffectiveGroup2(r) {
    const rawName = String(r?.cargo_name || "").toLowerCase();
    if (/зерно/.test(rawName)) return "Зерно";
    if (/хлібн/.test(rawName)) return /всього/.test(rawName) ? "Хлібні - всього" : "Хлібні (інші)";
    if (/інші сипуч/.test(rawName)) return "Інші сипучі";
    return r?.group_level_2 || r?.group_level_1 || "Інше";
  }

  function getDisplayCargoName(cargoName) {
    const raw = String(cargoName || "").trim();
    const low = raw.toLowerCase();
    if (low === "з них зерно") return "Зерно (з хлібних)";
    if (low === "хлібні (інші / без деталізації)") return "Хлібні (інші, крім зерна)";
    return raw || "Інше";
  }

  function getGroup2OptionLabel(g2) {
    if (g2 === "Зерно") return "Зерно (з хлібних)";
    if (g2 === "Хлібні (інші)") return "Хлібні (інші, крім зерна)";
    if (g2 === "Інші сипучі") return "Інші сипучі вантажі";
    return g2;
  }

  function classifyForm12Cargo(cargoName) {
    const low = String(cargoName || "").toLowerCase();
    if (!low || low === "—") return "Без зазначення";
    if (/зерн|хлібн|кукурудз|пшениц|ячмін|соя|ріпак|шрот/.test(low)) return "Зернові та хлібні";
    if (/руда|вугіл|кокс|будівел|цемент|добрив|цукор|сипуч/.test(low)) return "Руда та інші сипучі";
    if (/олія|нафт|хімічн.*налив|налив/.test(low)) return "Наливні (олія, нафтопродукти, хімічні)";
    if (/метал|чавун|прокат|брухт/.test(low)) return "Чорні та кольорові метали";
    if (/контейнер|teu/.test(low)) return "Контейнери";
    return "Тарно-штучні та продовольчі";
  }

  function show(el, on = true) { if (el) el.style.display = on ? "" : "none"; }
  function setText(id, text) { const el = $(id); if (el) el.textContent = text; }
  function showNotice(msg) { const b = $("globalNotice"); if (b) { b.textContent = msg || ""; b.style.display = msg ? "" : "none"; } }
  function hideSplash() { const s = $("splashScreen"); if (s) { s.classList.add("hidden"); s.style.display = "none"; } }
  function showAuth() { hideSplash(); show($("appShell"), false); const g = $("authGate"); if (g) { g.style.display = ""; g.classList.remove("hidden"); } }
  function showApp() { hideSplash(); const g = $("authGate"); if (g) { g.style.display = "none"; g.classList.add("hidden"); } const s = $("appShell"); if (s) { s.style.display = ""; s.classList.remove("hidden"); } }

  function openDetailModal(title, bodyHtml, actionLabel = "", onAction = null) {
    const modalEl = $("drillModal");
    if (!modalEl || !window.bootstrap) return;
    setText("drillModalTitle", title);
    if ($("drillModalBody")) $("drillModalBody").innerHTML = bodyHtml;
    const btn = $("drillModalFilterBtn");
    if (btn) {
      if (actionLabel && typeof onAction === "function") {
        btn.style.display = "";
        btn.textContent = actionLabel;
        btn.onclick = () => {
          window.bootstrap.Modal.getInstance(modalEl)?.hide();
          onAction();
        };
      } else {
        btn.style.display = "none";
        btn.onclick = null;
      }
    }
    new window.bootstrap.Modal(modalEl).show();
  }

  function sortItems(list, sortObj) {
    const { key, dir } = sortObj;
    return [...list].sort((a, b) => {
      const va = a[key], vb = b[key];
      if (typeof va === "number" || typeof vb === "number") {
        const na = va == null ? -Infinity : va, nb = vb == null ? -Infinity : vb;
        return dir === "asc" ? na - nb : nb - na;
      }
      const cmp = String(va ?? "").localeCompare(String(vb ?? ""), "uk", { numeric: true });
      return dir === "asc" ? cmp : -cmp;
    });
  }

  function renderPagedList(items, pagerKey, pagerId, onPageChange) {
    const pg = state.pages[pagerKey];
    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / pg.size));
    if (pg.page > totalPages) pg.page = totalPages;
    if (pg.page < 1) pg.page = 1;
    const start = (pg.page - 1) * pg.size;
    const slice = items.slice(start, start + pg.size);

    const host = $(pagerId);
    if (host) {
      if (!total) host.innerHTML = `<span class="text-muted">Записів: 0</span>`;
      else {
        host.innerHTML = `
          <div class="text-muted">Показано <b>${start + 1}–${Math.min(start + pg.size, total)}</b> з <b>${total}</b></div>
          <div class="d-flex align-items-center gap-2">
            <select class="form-select form-select-sm pager-size" style="width:auto;">
              ${[25, 50, 100, 250].map((s) => `<option value="${s}"${pg.size === s ? " selected" : ""}>${s} / стор.</option>`).join("")}
            </select>
            <div class="btn-group btn-group-sm">
              <button type="button" class="btn btn-outline-secondary pager-prev"${pg.page <= 1 ? " disabled" : ""}>‹</button>
              <span class="btn btn-outline-secondary disabled">${pg.page} / ${totalPages}</span>
              <button type="button" class="btn btn-outline-secondary pager-next"${pg.page >= totalPages ? " disabled" : ""}>›</button>
            </div>
          </div>`;
        host.querySelector(".pager-size")?.addEventListener("change", (e) => { pg.size = Number(e.target.value) || 25; pg.page = 1; onPageChange(); });
        host.querySelector(".pager-prev")?.addEventListener("click", () => { if (pg.page > 1) { pg.page -= 1; onPageChange(); } });
        host.querySelector(".pager-next")?.addEventListener("click", () => { if (pg.page < totalPages) { pg.page += 1; onPageChange(); } });
      }
    }
    return slice;
  }

  async function handleLogin(e) {
    e.preventDefault();
    const email = ($("accessEmail")?.value || "").trim();
    const password = ($("accessPassword")?.value || "").trim();
    const errBox = $("authError");
    if (errBox) { errBox.style.display = "none"; errBox.textContent = ""; }
    try {
      if (!email || !password) throw new Error("Введіть електронну пошту та пароль доступу.");
      if (!window.DataPortDB.isSupabaseConfigured()) throw new Error("Supabase не налаштовано.");
      const res = await window.DataPortDB.signIn(email, password);
      if (res && res.error) throw res.error;
      sessionStorage.setItem("dataport_session_active", "1");
      await bootApp();
    } catch (err) {
      if (errBox) { errBox.textContent = err?.message || String(err); errBox.style.display = "block"; }
    }
  }

  async function handleLogout() {
    if (state.autoRefreshTimer) { clearInterval(state.autoRefreshTimer); state.autoRefreshTimer = null; }
    await window.DataPortDB.signOut();
    destroyCharts();
    state.data = null;
    showAuth();
  }

  function getLatestYear(rows) {
    const yrs = uniqueSorted((rows || []).map((r) => String(r.period || "").slice(0, 4)).filter((y) => /^\d{4}$/.test(y)));
    return yrs.length ? yrs[yrs.length - 1] : "";
  }

  function getLatestPeriod(rows) {
    const ps = uniqueSorted((rows || []).map((r) => String(r.period || "")).filter((p) => /^\d{4}-\d{2}$/.test(p)));
    return ps.length ? ps[ps.length - 1] : "";
  }

  function matchesYearMonth(rowPeriod, year, month, mode = "single") {
    if (mode === "all") return true;
    const rp = String(rowPeriod || "");
    if (!rp) return false;
    const [ry, rm] = rp.split("-");
    if (mode === "ytd") {
      const targetYear = year || getLatestYear(state.data?.cargoView || []);
      const targetMonth = month || "12";
      if (!targetYear) return true;
      return ry === targetYear && rm <= targetMonth;
    }
    if (year && ry !== year) return false;
    if (month && rm !== month) return false;
    return true;
  }

  function matchesCargoGroupFilter(row, filterVal) {
    if (!filterVal) return true;
    if (filterVal.startsWith("g1:")) return row.group_level_1 === filterVal.slice(3);
    if (filterVal.startsWith("g2:")) return getEffectiveGroup2(row) === filterVal.slice(3);
    return row.group_level_1 === filterVal || getEffectiveGroup2(row) === filterVal;
  }

  function matchesBaseFilters(r, { ignoreDirection = false, ignorePort = false, ignorePeriod = false } = {}) {
    const f = state.filters;
    if (!ignorePeriod && !matchesYearMonth(r.period, f.year, f.month, state.periodMode)) return false;
    if (!ignorePort && f.port && r.port_name !== f.port) return false;
    if (f.cluster && inferCluster(r.port_name, r.cluster) !== f.cluster) return false;
    if (!ignoreDirection && f.direction && r.direction !== f.direction) return false;
    if (!matchesCargoGroupFilter(r, f.cargoGroup)) return false;
    if (state.crossFilters.operator && r.operator_name !== state.crossFilters.operator) return false;
    if (state.crossFilters.cargo && r.cargo_name !== state.crossFilters.cargo) return false;
    if (state.quickSearch) {
      const q = state.quickSearch.toLowerCase();
      if (!`${r.port_name} ${r.operator_name} ${r.cargo_name} ${getDisplayCargoName(r.cargo_name)} ${r.cluster}`.toLowerCase().includes(q)) return false;
    }
    return true;
  }

  function applyFilters(ignoreDirection = false) {
    if (!state.data) return [];
    const rows = (state.data.cargoView || []).filter((r) => matchesBaseFilters(r, { ignoreDirection }));
    if (!ignoreDirection) state.filteredCargo = rows;
    return rows;
  }

  function getSliceLabel() {
    const parts = [];
    if (state.periodMode === "all") parts.push("Усі періоди");
    else if (state.periodMode === "ytd") {
      const y = state.filters.year || getLatestYear(state.data?.cargoView || []);
      const m = state.filters.month || "12";
      parts.push(y ? `YTD ${y}-01..${y}-${m}` : "YTD");
    } else {
      if (state.filters.year && state.filters.month) parts.push(`${state.filters.year}-${state.filters.month}`);
      else if (state.filters.year) parts.push(`${state.filters.year} рік (усі місяці)`);
      else if (state.filters.month) parts.push(`${MONTH_SHORT[Number(state.filters.month) - 1] || state.filters.month} (усі роки)`);
      else parts.push("Усі періоди");
    }
    if (state.filters.cluster) parts.push(state.filters.cluster);
    if (state.filters.port) parts.push(state.filters.port);
    if (state.filters.direction) parts.push(state.filters.direction);
    if (state.filters.cargoGroup) parts.push(getGroup2OptionLabel(state.filters.cargoGroup.replace(/^g[12]:/, "")));
    if (state.crossFilters.operator) parts.push(`Оператор: ${state.crossFilters.operator}`);
    if (state.crossFilters.cargo) parts.push(`Вантаж: ${getDisplayCargoName(state.crossFilters.cargo)}`);
    return parts.join(" · ") || "Усі дані";
  }

  function fillSelect(id, values, selected, allLabel = "Усі") {
    const el = $(id);
    if (!el) return;
    const prev = selected !== undefined ? selected : el.value;
    el.innerHTML = `<option value="">${escapeHtml(allLabel)}</option>` + values.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");
    if (prev && values.includes(prev)) el.value = prev;
  }

  function fillYearMonthSelects(yearId, monthId, periods, selYear, selMonth, yearAllLabel = "Усі роки", monthAllLabel = "Усі місяці") {
    const years = uniqueSorted((periods || []).map((p) => String(p).slice(0, 4)).filter((y) => /^\d{4}$/.test(y))).reverse();
    const yEl = $(yearId);
    if (yEl) {
      const prevY = selYear !== undefined ? selYear : yEl.value;
      yEl.innerHTML = `<option value="">${escapeHtml(yearAllLabel)}</option>` + years.map((y) => `<option value="${escapeHtml(y)}">${escapeHtml(y)} р.</option>`).join("");
      if (prevY && years.includes(prevY)) yEl.value = prevY;
    }
    const mEl = $(monthId);
    if (mEl) {
      const prevM = selMonth !== undefined ? selMonth : mEl.value;
      mEl.innerHTML = `<option value="">${escapeHtml(monthAllLabel)}</option>` + MONTH_NAMES.map(([val, lbl]) => `<option value="${val}">${escapeHtml(lbl)}</option>`).join("");
      if (prevM && MONTH_NAMES.some(([v]) => v === prevM)) mEl.value = prevM;
    }
  }

  function populateCargoGroupSelect() {
    const el = $("dashCargoGroup");
    if (!el) return;
    const cargo = state.data?.cargoView || [];
    const prev = state.filters.cargoGroup || el.value || "";

    const g1Order = ["Наливні", "Суховантажні сипучі", "Тарно-штучні", "Спецпоказники"];
    const g1Present = uniqueSorted(cargo.map((r) => r.group_level_1));
    const g1List = [...g1Order.filter((g) => g1Present.includes(g)), ...g1Present.filter((g) => !g1Order.includes(g))];

    const byG1 = new Map();
    g1List.forEach((g1) => byG1.set(g1, new Set()));
    cargo.forEach((r) => {
      const g1 = r.group_level_1 || "Інше";
      const g2 = getEffectiveGroup2(r);
      if (!byG1.has(g1)) byG1.set(g1, new Set());
      if (g2 && g2 !== g1 && g2 !== "Хлібні - всього") byG1.get(g1).add(g2);
    });

    const parts = [`<option value="">Усі групи вантажів</option>`];
    parts.push(`<optgroup label="Узагальнені групи (рівень 1)">`);
    g1List.forEach((g1) => parts.push(`<option value="g1:${escapeHtml(g1)}">${escapeHtml(g1)} (усі)</option>`));
    parts.push(`</optgroup>`);

    for (const [g1, set2] of byG1.entries()) {
      const list2 = uniqueSorted(Array.from(set2));
      if (!list2.length) continue;
      parts.push(`<optgroup label="${escapeHtml(g1)} — підгрупи">`);
      list2.forEach((g2) => parts.push(`<option value="g2:${escapeHtml(g2)}">${escapeHtml(getGroup2OptionLabel(g2))}</option>`));
      parts.push(`</optgroup>`);
    }

    el.innerHTML = parts.join("");
    if (prev && Array.from(el.options).some((o) => o.value === prev)) el.value = prev;
  }

  function populateBerthsCascadingFilters() {
    const bYear = $("berthYear")?.value || "";
    const bMonth = $("berthMonth")?.value || "";
    const topPort = $("berthPort")?.value || "";
    const callsPort = $("callsPortFilter")?.value || "";
    const callsGroup = $("callsCargoGroupFilter")?.value || "";
    const berthsPort = $("berthsPortFilter")?.value || "";

    const callsByPeriod = (state.data?.shipCalls || []).filter((r) => matchesYearMonth(r.period, bYear, bMonth, "single"));
    const berthsByPeriod = (state.data?.cargoByBerth || []).filter((r) => matchesYearMonth(r.period, bYear, bMonth, "single"));

    const effCallsPort = callsPort || topPort;
    const callsScoped = callsByPeriod.filter((c) => !effCallsPort || c.port_name === effCallsPort);
    const allF12Groups = uniqueSorted(callsScoped.map((c) => classifyForm12Cargo(c.cargo_name)));
    fillSelect("callsCargoGroupFilter", allF12Groups, callsGroup, "Група вантажів: Усі");

    const callsByGroup = callsScoped.filter((c) => !callsGroup || classifyForm12Cargo(c.cargo_name) === callsGroup);
    fillSelect("callsFlagFilter", uniqueSorted(callsByGroup.map((c) => c.flag)), undefined, "Прапор: Усі");
    fillSelect("callsCargoFilter", uniqueSorted(callsByGroup.map((c) => c.cargo_name)), undefined, "Вантаж: Усі");

    const effBerthsPort = berthsPort || topPort;
    const berthsScoped = berthsByPeriod.filter((b) => !effBerthsPort || b.port_name === effBerthsPort);

    const berthSel = $("berthsBerthFilter");
    if (berthSel) {
      const prevVal = berthSel.value;
      const opts = [`<option value="">Причал: Усі</option>`];
      if (effBerthsPort) {
        uniqueNaturalSorted(berthsScoped.map((b) => b.berth_name)).forEach((bn) => {
          opts.push(`<option value="${escapeHtml(bn)}">Причал ${escapeHtml(bn)}</option>`);
        });
      } else {
        const byPort = new Map();
        berthsScoped.forEach((b) => {
          if (!b.berth_name) return;
          if (!byPort.has(b.port_name)) byPort.set(b.port_name, new Set());
          byPort.get(b.port_name).add(b.berth_name);
        });
        uniqueSorted(Array.from(byPort.keys())).forEach((pn) => {
          const shortP = pn.replace("морський порт", "МП");
          opts.push(`<optgroup label="${escapeHtml(pn)}">`);
          uniqueNaturalSorted(Array.from(byPort.get(pn))).forEach((bn) => {
            opts.push(`<option value="${escapeHtml(`${pn}||${bn}`)}">${escapeHtml(shortP)} · Причал ${escapeHtml(bn)}</option>`);
          });
          opts.push(`</optgroup>`);
        });
      }
      berthSel.innerHTML = opts.join("");
      if (prevVal && Array.from(berthSel.options).some((o) => o.value === prevVal)) berthSel.value = prevVal;
    }

    const selBerthVal = berthSel?.value || "";
    const berthsAfterBerth = berthsScoped.filter((b) => {
      if (!selBerthVal) return true;
      if (selBerthVal.includes("||")) {
        const [p, bn] = selBerthVal.split("||");
        return b.port_name === p && b.berth_name === bn;
      }
      return b.berth_name === selBerthVal;
    });
    fillSelect("berthsOpFilter", uniqueSorted(berthsAfterBerth.map((b) => b.operator_name)), undefined, "Оператор: Усі");
    fillSelect("berthsCargoFilter", uniqueSorted(berthsAfterBerth.map((b) => b.cargo_name)), undefined, "Вантаж: Усі");
  }

  function populateFilterControls() {
    const cargo = state.data?.cargoView || [];
    const periods = uniqueSorted(cargo.map((r) => r.period));
    const ports = uniqueSorted(cargo.map((r) => r.port_name));
    const clusters = uniqueSorted(cargo.map((r) => inferCluster(r.port_name, r.cluster)));
    const dirs = uniqueSorted(cargo.map((r) => r.direction));

    fillYearMonthSelects("dashYear", "dashMonth", periods, state.filters.year, state.filters.month);
    fillSelect("dashPort", ports, state.filters.port);
    fillSelect("dashCluster", clusters, state.filters.cluster);
    fillSelect("dashDirection", dirs, state.filters.direction);
    populateCargoGroupSelect();
    fillSelect("horizonPortQuickSelect", ports, state.filters.port, "Швидкий вибір порту...");
    fillSelect("opsPortFilter", ports, undefined, "Усі порти");

    const f1213Periods = uniqueSorted([...(state.data?.cargoByBerth || []).map((r) => r.period), ...(state.data?.shipCalls || []).map((r) => r.period)]);
    const f1213Ports = uniqueSorted([...(state.data?.cargoByBerth || []).map((r) => r.port_name), ...(state.data?.shipCalls || []).map((r) => r.port_name)]);
    const latestF1213 = getLatestPeriod(f1213Periods.map((p) => ({ period: p })));
    fillYearMonthSelects("berthYear", "berthMonth", f1213Periods, latestF1213 ? latestF1213.slice(0, 4) : "", latestF1213 ? latestF1213.slice(5, 7) : "");
    fillSelect("berthPort", f1213Ports, undefined, "Усі порти");

    const calls = state.data?.shipCalls || [];
    const berths = state.data?.cargoByBerth || [];
    fillSelect("callsPortFilter", uniqueSorted(calls.map((c) => c.port_name)), undefined, "Порт: Усі");
    fillSelect("berthsPortFilter", uniqueSorted(berths.map((b) => b.port_name)), undefined, "Порт: Усі");
    populateBerthsCascadingFilters();

    fillSelect("matVesselsPeriodFilter", f1213Periods, latestF1213 || "", "Усі періоди Ф12");
    fillSelect("matVesselsPortFilter", uniqueSorted(calls.map((r) => r.port_name)), undefined, "Порт: Усі");
    fillSelect("matVesselsFlagFilter", uniqueSorted(calls.map((r) => r.flag)), undefined, "Прапор: Усі");

    fillYearMonthSelects("matYear", "matMonth", periods, state.filters.year, state.filters.month);
    fillSelect("matUnit", uniqueSorted(cargo.map((r) => r.unit)), "тис. тонн", "Усі одиниці");

    const cor = state.data?.corridorsCargo || [];
    const corPeriods = uniqueSorted(cor.map((r) => r.period));
    const atkPeriods = uniqueSorted((state.data?.corridorsAttacks || []).map((a) => String(a.event_date || "").slice(0, 7)));
    const corPorts = uniqueSorted(cor.map((r) => r.port_name));
    fillYearMonthSelects("corYear", "corMonth", corPeriods, "", "");
    fillSelect("corCluster", uniqueSorted(cor.map((r) => inferCluster(r.port_name, r.cluster))), undefined, "Усі кластери");
    fillSelect("corPort", corPorts, undefined, "Усі порти");
    fillYearMonthSelects("corTblYearFilter", "corTblMonthFilter", corPeriods, "", "", "Рік: Усі", "Міс.: Усі");
    fillSelect("corTblPortFilter", corPorts, undefined, "Порт: Усі");
    fillYearMonthSelects("attacksYearFilter", "attacksMonthFilter", atkPeriods, "", "", "Рік: Усі", "Міс.: Усі");

    fillYearMonthSelects("repYear", "repMonth", periods, state.filters.year, state.filters.month);
    fillSelect("repCluster", clusters, undefined, "Усі кластери");
    fillSelect("repPort", ports, undefined, "Усі порти");
    fillSelect("repDirection", dirs, undefined, "Усі напрямки");

    fillSelect("dirPeriodFilter", uniqueSorted((state.data?.notes || []).map((n) => n.period)), undefined, "Період: Усі");
    fillSelect("dirPortFilter", uniqueSorted([...(state.data?.notes || []).map((n) => n.port_name), ...(state.data?.operators || []).map((o) => o.port_name)]), undefined, "Порт: Усі");
  }

  function readDashFilters() {
    state.filters.year = $("dashYear")?.value || "";
    state.filters.month = $("dashMonth")?.value || "";
    state.filters.port = $("dashPort")?.value || "";
    state.filters.cluster = $("dashCluster")?.value || "";
    state.filters.direction = $("dashDirection")?.value || "";
    state.filters.cargoGroup = $("dashCargoGroup")?.value || "";
    if ($("horizonPortQuickSelect")) $("horizonPortQuickSelect").value = state.filters.port;
    state.pages.dashOps.page = 1;
  }

  function computeTruePrevBreakdown(currRows, { ignoreDirection = false, ignorePort = false, customFilterFn = null } = {}) {
    const allCargo = state.data?.cargoView || [];
    const currPeriods = uniqueSorted(currRows.map((r) => r.period));
    if (!currPeriods.length) return { hasActualPrev: false, total: 0, byPort: {}, byCluster: {}, byOp: {}, byCargo: {} };

    const prevPeriods = new Set(currPeriods.map((p) => {
      const y = Number(p.slice(0, 4));
      return Number.isFinite(y) ? `${y - 1}-${p.slice(5, 7)}` : "";
    }).filter(Boolean));

    const prevUniverse = allCargo.filter((r) => prevPeriods.has(r.period));
    if (!prevUniverse.length) {
      const byPort = {}, byCluster = {}, byOp = {}, byCargo = {};
      let total = 0;
      currRows.forEach((r) => {
        const pv = Number(r.prev_year) || 0;
        total += pv;
        const p = r.port_name || "—";
        byPort[p] = (byPort[p] || 0) + pv;
        const cl = inferCluster(p, r.cluster);
        byCluster[cl] = (byCluster[cl] || 0) + pv;
        const op = `${r.operator_name || "—"}||${p}`;
        byOp[op] = (byOp[op] || 0) + pv;
        const cg = r.cargo_name || r.group_level_1 || "Інше";
        byCargo[cg] = (byCargo[cg] || 0) + pv;
      });
      return { hasActualPrev: false, total, byPort, byCluster, byOp, byCargo };
    }

    const filteredPrev = prevUniverse.filter((r) => (customFilterFn ? customFilterFn(r) : matchesBaseFilters(r, { ignoreDirection, ignorePort, ignorePeriod: true })));
    const byPort = {}, byCluster = {}, byOp = {}, byCargo = {};
    let total = 0;
    filteredPrev.forEach((r) => {
      const v = Number(r.volume) || 0;
      total += v;
      const p = r.port_name || "—";
      byPort[p] = (byPort[p] || 0) + v;
      const cl = inferCluster(p, r.cluster);
      byCluster[cl] = (byCluster[cl] || 0) + v;
      const op = `${r.operator_name || "—"}||${p}`;
      byOp[op] = (byOp[op] || 0) + v;
      const cg = r.cargo_name || r.group_level_1 || "Інше";
      byCargo[cg] = (byCargo[cg] || 0) + v;
    });
    return { hasActualPrev: true, total, byPort, byCluster, byOp, byCargo };
  }

  function buildCargoDirectionsMatrix(year = "", month = "", unitFilter = "", mode = "single") {
    const rows = (state.data?.cargoView || []).filter((r) => {
      if (!matchesYearMonth(r.period, year, month, mode)) return false;
      if (unitFilter && r.unit !== unitFilter) return false;
      return true;
    });
    const getVal = (r) => (unitFilter && unitFilter !== "тис. тонн" ? Number(r.raw_volume ?? r.teu ?? 0) : Number(r.volume) || 0);
    const byPort = {};
    rows.forEach((r) => {
      const p = r.port_name || "—";
      if (!byPort[p]) byPort[p] = { port_name: p, total: 0, exportVol: 0, importVol: 0, domesticVol: 0, transitVol: 0 };
      const v = getVal(r);
      byPort[p].total += v;
      const d = String(r.direction || "").toLowerCase();
      if (d.includes("експорт")) byPort[p].exportVol += v;
      else if (d.includes("імпорт")) byPort[p].importVol += v;
      else if (d.includes("внутр")) byPort[p].domesticVol += v;
      else if (d.includes("транзит")) byPort[p].transitVol += v;
    });
    return Object.values(byPort).sort((a, b) => b.total - a.total);
  }

  function resolveForm1213Filter(year, month) {
    const sc = state.data?.shipCalls || [], bh = state.data?.cargoByBerth || [];
    if (!year && !month) return { year: "", month: "", fallbackLabel: "" };
    const hasMatch = sc.some((x) => matchesYearMonth(x.period, year, month, "single")) || bh.some((x) => matchesYearMonth(x.period, year, month, "single"));
    if (hasMatch) return { year, month, fallbackLabel: "" };
    const latest = getLatestPeriod([...sc, ...bh]);
    return latest ? { year: latest.slice(0, 4), month: latest.slice(5, 7), fallbackLabel: latest } : { year, month, fallbackLabel: "" };
  }

  function buildVesselsOpsSummary(year = "", month = "", mode = "single") {
    const cargoRows = (state.data?.cargoView || []).filter((r) => matchesYearMonth(r.period, year, month, mode));
    const pvRows = (state.data?.portVessels || []).filter((r) => matchesYearMonth(r.period, year, month, mode));
    const resolved = mode === "single" ? resolveForm1213Filter(year, month) : { year, month, fallbackLabel: "" };
    const berthRows = (state.data?.cargoByBerth || []).filter((r) => matchesYearMonth(r.period, resolved.year, resolved.month, mode));
    const scRows = (state.data?.shipCalls || []).filter((r) => matchesYearMonth(r.period, resolved.year, resolved.month, mode));
    const ports = uniqueSorted([...cargoRows.map((r) => r.port_name), ...berthRows.map((r) => r.port_name), ...pvRows.map((r) => r.port_name), ...scRows.map((r) => r.port_name)]);
    return {
      f12PeriodUsed: resolved.fallbackLabel,
      f12Fallback: Boolean(resolved.fallbackLabel),
      rows: ports.map((portName) => {
        const pv = pvRows.filter((x) => x.port_name === portName).reduce((s, x) => s + (Number(x.vessels_count) || 0), 0);
        const sc = scRows.filter((x) => x.port_name === portName).length;
        const cargos = uniqueSorted([...cargoRows.filter((x) => x.port_name === portName && Number(x.volume) > 0).map((x) => getDisplayCargoName(x.cargo_name)), ...berthRows.filter((x) => x.port_name === portName).map((x) => x.cargo_name)]);
        const berths = uniqueNaturalSorted(berthRows.filter((x) => x.port_name === portName).map((x) => String(x.berth_name || "").trim()));
        const operators = uniqueSorted([...cargoRows.filter((x) => x.port_name === portName && Number(x.volume) > 0).map((x) => x.operator_name), ...berthRows.filter((x) => x.port_name === portName).map((x) => x.operator_name)]);
        const fmtList = (arr, max = 4) => (arr.length ? `${arr.length} (${arr.slice(0, max).join(", ")}${arr.length > max ? ` + ще ${arr.length - max}` : ""})` : "—");
        return {
          port_name: portName, vesselsCount: pv > 0 ? pv : sc,
          cargosList: cargos, berthsList: berths, operatorsList: operators,
          cargosText: fmtList(cargos, 4), berthsText: fmtList(berths, 4), operatorsText: fmtList(operators, 4)
        };
      })
    };
  }

  function computeTrendComparisonData(trendBase) {
    const targetYear = state.filters.year || getLatestYear(trendBase) || getLatestYear(state.data?.cargoView || []);
    const prevYear = targetYear ? String(Number(targetYear) - 1) : "";

    const currByM = {}, prevByM = {}, prevFallbackByM = {};
    let hasActualPrevRows = false;

    trendBase.forEach((r) => {
      const p = String(r.period || "");
      const yr = p.slice(0, 4), mo = p.slice(5, 7);
      if (!mo) return;
      if (yr === targetYear) {
        currByM[mo] = (currByM[mo] || 0) + (Number(r.volume) || 0);
        prevFallbackByM[mo] = (prevFallbackByM[mo] || 0) + (Number(r.prev_year) || 0);
      } else if (prevYear && yr === prevYear) {
        hasActualPrevRows = true;
        prevByM[mo] = (prevByM[mo] || 0) + (Number(r.volume) || 0);
      }
    });

    const activeMonths = MONTH_NAMES.map(([m]) => m).filter((m) => currByM[m] != null || (hasActualPrevRows ? prevByM[m] != null : prevFallbackByM[m] > 0));
    const maxM = activeMonths.length ? activeMonths[activeMonths.length - 1] : "12";
    const months = MONTH_NAMES.filter(([m]) => m <= maxM);

    return {
      targetYear,
      prevYear,
      points: months.map(([m]) => {
        const curr = currByM[m] != null ? currByM[m] : null;
        const prev = hasActualPrevRows ? (prevByM[m] ?? 0) : (prevFallbackByM[m] ?? 0);
        return { month: m, label: MONTH_SHORT[Number(m) - 1], curr, prev };
      })
    };
  }

  function computeFullContext(rows, customPrevFilterFn = null) {
    const volume = rows.reduce((s, r) => s + (Number(r.volume) || 0), 0);
    const prevBreakdown = computeTruePrevBreakdown(rows, { customFilterFn: customPrevFilterFn });
    const prevVolume = prevBreakdown.total;
    const teu = rows.reduce((s, r) => s + (Number(r.teu) || 0), 0);

    const pvRows = (state.data?.portVessels || []).filter((v) => {
      if (!matchesYearMonth(v.period, state.filters.year, state.filters.month, state.periodMode)) return false;
      if (state.filters.port && v.port_name !== state.filters.port) return false;
      if (state.filters.cluster && inferCluster(v.port_name, v.cluster) !== state.filters.cluster) return false;
      return true;
    });
    const vessels = pvRows.length ? pvRows.reduce((s, v) => s + (Number(v.vessels_count) || 0), 0) : rows.reduce((s, r) => s + (Number(r.vessels) || 0), 0);
    const exportVol = rows.filter((r) => /експорт/i.test(String(r.direction || ""))).reduce((s, r) => s + (Number(r.volume) || 0), 0);
    const exportShare = volume > 0 ? (exportVol / volume) * 100 : 0;
    const yoyPct = prevVolume > 0 ? ((volume - prevVolume) / prevVolume) * 100 : null;

    const byPort = {};
    rows.forEach((r) => {
      const k = r.port_name || "—";
      if (!byPort[k]) byPort[k] = { port_name: k, cluster: inferCluster(k, r.cluster), volume: 0, prev_year: 0 };
      byPort[k].volume += Number(r.volume) || 0;
    });
    Object.values(byPort).forEach((p) => { p.prev_year = prevBreakdown.byPort[p.port_name] || 0; });
    const ports = Object.values(byPort).map((p) => ({
      ...p,
      yoy_pct: p.prev_year > 0 ? ((p.volume - p.prev_year) / p.prev_year) * 100 : null,
      share: volume > 0 ? (p.volume / volume) * 100 : 0
    })).sort((a, b) => b.volume - a.volume);

    const byOp = {};
    rows.forEach((r) => {
      const op = r.operator_name || "—";
      const pn = r.port_name || "—";
      const k = `${op}||${pn}`;
      if (!byOp[k]) byOp[k] = { operator_name: op, port_name: pn, volume: 0, prev_year: 0 };
      byOp[k].volume += Number(r.volume) || 0;
      if (!prevBreakdown.hasActualPrev) byOp[k].prev_year += Number(r.prev_year) || 0;
    });
    if (prevBreakdown.hasActualPrev) {
      Object.entries(byOp).forEach(([k, o]) => { o.prev_year = prevBreakdown.byOp[k] || 0; });
    }
    const operators = Object.values(byOp).map((o) => ({
      ...o,
      yoy_pct: o.prev_year > 0 ? ((o.volume - o.prev_year) / o.prev_year) * 100 : null,
      share: volume > 0 ? (o.volume / volume) * 100 : 0
    })).sort((a, b) => b.volume - a.volume);

    const byCargo = {};
    rows.forEach((r) => {
      const rawKey = r.cargo_name || r.group_level_1 || "Інше";
      const disp = getDisplayCargoName(rawKey);
      const grpLabel = `${r.group_level_1 || "—"} · ${getGroup2OptionLabel(getEffectiveGroup2(r))}`;
      if (!byCargo[rawKey]) byCargo[rawKey] = { raw_name: rawKey, cargo_name: disp, group_label: grpLabel, volume: 0, prev_year: 0 };
      byCargo[rawKey].volume += Number(r.volume) || 0;
      if (!prevBreakdown.hasActualPrev) byCargo[rawKey].prev_year += Number(r.prev_year) || 0;
    });
    if (prevBreakdown.hasActualPrev) {
      Object.values(byCargo).forEach((c) => { c.prev_year = prevBreakdown.byCargo[c.raw_name] || 0; });
    }
    const cargosTop = Object.values(byCargo)
      .map((c) => ({ ...c, yoy_pct: c.prev_year > 0 ? ((c.volume - c.prev_year) / c.prev_year) * 100 : null, share: volume > 0 ? (c.volume / volume) * 100 : 0 }))
      .sort((a, b) => b.volume - a.volume);

    const cr3 = operators.slice(0, 3).reduce((s, o) => s + o.share, 0);
    const cr5 = operators.slice(0, 5).reduce((s, o) => s + o.share, 0);
    const hhi = operators.reduce((s, o) => s + o.share * o.share, 0);
    const vs = buildVesselsOpsSummary(state.filters.year, state.filters.month, state.periodMode);

    const trendBase = (state.data?.cargoView || []).filter((r) => matchesBaseFilters(r, { ignorePeriod: true }));
    const trendData = computeTrendComparisonData(trendBase);

    return {
      sliceLabel: getSliceLabel(),
      kpi: { volume, prevVolume, yoyPct, vessels, exportVol, exportShare, teu },
      ports, operators, cargosTop,
      periodTrend: trendData.points,
      trendTargetYear: trendData.targetYear,
      trendPrevYear: trendData.prevYear,
      cargoDirections: buildCargoDirectionsMatrix(state.filters.year, state.filters.month, "", state.periodMode),
      vesselsSummary: vs.rows,
      berths: state.data?.cargoByBerth || [],
      shipCalls: state.data?.shipCalls || [],
      notes: state.data?.notes || [],
      concentration: { cr3, cr5, hhi },
      corridors: state.data?.corridorsCargo || [],
      corridorsAttacks: [...(state.data?.corridorsAttacks || [])].sort((a, b) => String(b.event_date).localeCompare(String(a.event_date)))
    };
  }

  // ---------- МОДАЛЬНІ КАРТКИ ДЛЯ ВСІХ ТАБЛИЦЬ ----------
  function openOperatorDrilldown(opName) {
    const rows = applyFilters().filter((r) => r.operator_name === opName);
    const byCargo = {};
    rows.forEach((r) => {
      const k = `${r.direction || "—"}||${r.cargo_name || "—"}`;
      if (!byCargo[k]) byCargo[k] = { dir: r.direction || "—", cargo: getDisplayCargoName(r.cargo_name), vol: 0, prev: 0 };
      byCargo[k].vol += Number(r.volume) || 0; byCargo[k].prev += Number(r.prev_year) || 0;
    });
    const list = Object.values(byCargo).sort((a, b) => b.vol - a.vol);
    const total = list.reduce((s, r) => s + r.vol, 0);

    openDetailModal(
      `Оператор: ${opName}`,
      `<p class="small text-muted mb-2">Зріз: <b>${escapeHtml(getSliceLabel())}</b> · Сумарно: <b>${fmtNum(total)} тис. т</b></p>
      <div class="table-wrap"><table class="table table-striped table-sm table-hover mb-0">
        <thead><tr><th>Напрямок</th><th>Номенклатура вантажу</th><th class="text-end">Обсяг, тис. т</th><th class="text-end">Минулий рік</th><th class="text-end">Частка</th></tr></thead>
        <tbody>${list.map((c) => `<tr><td>${escapeHtml(c.dir)}</td><td>${escapeHtml(c.cargo)}</td><td class="text-end tabular-nums">${fmtNum(c.vol)}</td><td class="text-end tabular-nums">${fmtNum(c.prev)}</td><td class="text-end tabular-nums">${fmtNum(total > 0 ? (c.vol / total) * 100 : 0, 1)}%</td></tr>`).join("")}</tbody>
      </table></div>`,
      state.crossFilters.operator === opName ? "Зняти фільтр оператора" : "Фільтрувати дашборд за оператором",
      () => {
        state.crossFilters.operator = state.crossFilters.operator === opName ? "" : opName;
        navigate("dashboard");
      }
    );
  }

  function openVesselCallModal(call) {
    const arr = call.arrival_ts ? String(call.arrival_ts).replace("T", " ").slice(0, 16) : "—";
    const dep = call.departure_ts ? String(call.departure_ts).replace("T", " ").slice(0, 16) : "—";
    openDetailModal(
      `Паспорт суднозаходу: ${call.ship_name || "—"}`,
      `<div class="row g-2 mb-3">
        <div class="col-md-6"><div class="p-2 rounded border bg-light"><div class="small text-muted">ІМО №</div><div class="fw-bold">${escapeHtml(call.imo || "БН")}</div></div></div>
        <div class="col-md-6"><div class="p-2 rounded border bg-light"><div class="small text-muted">Порт заходу</div><div class="fw-bold">${escapeHtml(call.port_name)}</div></div></div>
        <div class="col-md-4"><div class="p-2 rounded border"><div class="small text-muted">Прапор</div><div class="fw-semibold">${escapeHtml(call.flag || "—")}</div></div></div>
        <div class="col-md-4"><div class="p-2 rounded border"><div class="small text-muted">Тип судна</div><div class="fw-semibold">${escapeHtml(call.ship_type || "—")}</div></div></div>
        <div class="col-md-4"><div class="p-2 rounded border"><div class="small text-muted">Дедвейт (DWT)</div><div class="fw-semibold tabular-nums">${call.dwt != null ? `${fmtNum(call.dwt, 0)} т` : "—"}</div></div></div>
        <div class="col-md-6"><div class="p-2 rounded border"><div class="small text-muted">Прибуття / Відхід</div><div class="fw-semibold small">${escapeHtml(arr)} → ${escapeHtml(dep)}</div></div></div>
        <div class="col-md-6"><div class="p-2 rounded border"><div class="small text-muted">Мета заходу / Агент</div><div class="fw-semibold small">${escapeHtml(call.purpose || "—")} · ${escapeHtml(call.agent || "—")}</div></div></div>
        <div class="col-md-6"><div class="p-2 rounded border"><div class="small text-muted">Вантаж</div><div class="fw-bold">${escapeHtml(call.cargo_name || "—")}</div></div></div>
        <div class="col-md-6"><div class="p-2 rounded border"><div class="small text-muted">Обсяг вантажу</div><div class="fw-bold tabular-nums">${fmtNum(call.tonnage, 2)} тис. т</div></div></div>
      </div>`
    );
  }

function openBerthDetailModal(row) {
    const sameBerth = (state.data?.cargoByBerth || []).filter((b) => b.port_name === row.port_name && b.berth_name === row.berth_name);
    const total = sameBerth.reduce((s, r) => s + (Number(r.volume) || 0), 0);
    const gts = matchGtsForBerth(row.port_name, row.berth_name, row.operator_name);
    const loadPerMeter = gts?.length_m > 0 ? total / gts.length_m : null;

    const gtsBlock = gts ? `
      <div class="p-3 rounded border bg-light mb-3">
        <div class="d-flex justify-content-between align-items-center mb-2">
          <span class="fw-bold text-primary">Паспорт ГТС: ${escapeHtml(gts.gts_code)} (${escapeHtml(gts.structure_name)})</span>
          <span class="badge bg-secondary">${escapeHtml(gts.register_no || "—")}</span>
        </div>
        <div class="row g-2 small">
          <div class="col-md-3"><b>Довжина:</b> ${gts.length_m ? `${fmtNum(gts.length_m, 2)} м` : "—"}</div>
          <div class="col-md-3"><b>Глибина:</b> ${gts.depth_m ? `${fmtNum(gts.depth_m, 2)} м` : "—"}</div>
          <div class="col-md-3"><b>Рік введення:</b> ${escapeHtml(gts.built_year || "—")}</div>
          <div class="col-md-3"><b>Навантаження:</b> ${loadPerMeter != null ? `<b>${fmtNum(loadPerMeter, 2)} тис. т/м</b>` : "—"}</div>
          <div class="col-12"><b>Експлуатант:</b> ${escapeHtml(gts.operator_info || "—")}</div>
          <div class="col-12"><b>Власник:</b> ${escapeHtml(gts.owner_info || "—")}</div>
          <div class="col-12"><b>Свідоцтво Регістра:</b> ${escapeHtml(gts.cert_info || "—")}</div>
        </div>
      </div>` : "";

    openDetailModal(
      `Причал ${row.berth_name || "—"} · ${row.port_name}`,
      `${gtsBlock}
      <p class="small text-muted mb-2">Усі записи Форми 13 по цьому причалу (${sameBerth.length}) · Сумарно: <b>${fmtNum(total)} тис. т</b></p>
      <div class="table-wrap"><table class="table table-striped table-sm mb-0">
        <thead><tr><th>Період</th><th>Оператор</th><th>Вантаж</th><th>Напрямок</th><th class="text-end">Обсяг, тис. т</th></tr></thead>
        <tbody>${sameBerth.sort((a, b) => String(b.period).localeCompare(String(a.period))).map((b) => `<tr><td>${escapeHtml(b.period)}</td><td>${escapeHtml(b.operator_name || "—")}</td><td>${escapeHtml(b.cargo_name || "—")}</td><td>${escapeHtml(b.direction || "—")}</td><td class="text-end tabular-nums">${fmtNum(b.volume)}</td></tr>`).join("")}</tbody>
      </table></div>`
    );
  }

  function openPortMatrixModal(portName, year = "", month = "") {
    const rows = (state.data?.cargoView || []).filter((r) => r.port_name === portName && matchesYearMonth(r.period, year, month, "single"));
    const total = rows.reduce((s, r) => s + (Number(r.volume) || 0), 0);
    const byCargo = {};
    rows.forEach((r) => { const k = getDisplayCargoName(r.cargo_name); byCargo[k] = (byCargo[k] || 0) + (Number(r.volume) || 0); });
    const cargos = Object.entries(byCargo).sort((a, b) => b[1] - a[1]);
    openDetailModal(
      `Зріз порту: ${portName}`,
      `<p class="small text-muted mb-2">Період: <b>${year || "Усі роки"} ${month || ""}</b> · Сумарно: <b>${fmtNum(total)} тис. т</b></p>
      <div class="table-wrap"><table class="table table-striped table-sm mb-0">
        <thead><tr><th>Номенклатура вантажу</th><th class="text-end">Обсяг, тис. т</th><th class="text-end">Частка</th></tr></thead>
        <tbody>${buildPortGtsSummaryHtml(portName)}<tr><td>${cargos.map(([name, v]) => `<tr><td>${escapeHtml(name)}</td><td class="text-end tabular-nums">${fmtNum(v)}</td><td class="text-end tabular-nums">${fmtNum(total > 0 ? (v / total) * 100 : 0, 1)}%</td></tr>`).join("")}</tbody>
      </table></div>`,
      "Відкрити порт на Дашборді",
      () => {
        state.filters.port = portName;
        if ($("dashPort")) $("dashPort").value = portName;
        navigate("dashboard");
      }
    );
  }

  function openResourcesModal(summaryRow) {
    const renderChips = (arr, cls) => arr.length ? arr.map((x) => `<span class="badge ${cls} me-1 mb-1">${escapeHtml(x)}</span>`).join("") : `<span class="text-muted small">—</span>`;
    openDetailModal(
      `Ресурси порту: ${buildPortGtsSummaryHtml(portName)}<tr><td>${summaryRow.port_name}`,
      `<div class="mb-3"><strong>Оброблено суден:</strong> <span class="badge bg-primary fs-6">${fmtNum(summaryRow.vesselsCount, 0)}</span></div>
      <div class="mb-3"><div class="small fw-bold text-muted mb-1">Номенклатура вантажів (${summaryRow.cargosList.length}):</div>${renderChips(summaryRow.cargosList, "bg-light text-dark border")}</div>
      <div class="mb-3"><div class="small fw-bold text-muted mb-1">Активні причали (${summaryRow.berthsList.length}):</div>${renderChips(summaryRow.berthsList, "bg-info bg-opacity-10 text-dark border border-info")}</div>
      <div><div class="small fw-bold text-muted mb-1">Портові оператори (${summaryRow.operatorsList.length}):</div>${renderChips(summaryRow.operatorsList, "bg-success bg-opacity-10 text-dark border border-success")}</div>`
    );
  }

  function openCorridorPortModal(row) {
    const list = (state.data?.corridorsCargo || []).filter((r) => r.port_name === row.port_name).sort((a, b) => String(b.period).localeCompare(String(a.period)));
    const tot = list.reduce((s, r) => s + (Number(r.total_volume) || 0), 0);
    const gr = list.reduce((s, r) => s + (Number(r.grain_volume) || 0), 0);
    const ves = list.reduce((s, r) => s + (Number(r.vessels) || 0), 0);
    openDetailModal(
      `Коридор · ${row.port_name}`,
      `<p class="small text-muted mb-2">Усього за період спостережень: <b>${fmtNum(tot, 1)} тис. т</b> (Зерно: <b>${fmtNum(gr, 1)} тис. т</b>, Суден: <b>${fmtNum(ves, 0)}</b>)</p>
      <div class="table-wrap"><table class="table table-striped table-sm mb-0">
        <thead><tr><th>Період</th><th class="text-end">Всього, тис. т</th><th class="text-end">Зерно, тис. т</th><th class="text-end">Незернові</th><th class="text-end">Судна</th></tr></thead>
        <tbody>${list.map((c) => `<tr><td>${escapeHtml(c.period)}</td><td class="text-end tabular-nums fw-bold">${fmtNum(c.total_volume, 1)}</td><td class="text-end tabular-nums">${fmtNum(c.grain_volume, 1)}</td><td class="text-end tabular-nums">${fmtNum(Math.max(0, (c.total_volume || 0) - (c.grain_volume || 0)), 1)}</td><td class="text-end tabular-nums">${fmtNum(c.vessels, 0)}</td></tr>`).join("")}</tbody>
      </table></div>`
    );
  }

  function openAttackDetailModal(a) {
    openDetailModal(
      `Безпекова ситуація станом на ${a.event_date}`,
      `<div class="row g-2 mb-3">
        <div class="col-md-4"><div class="p-3 rounded border text-center"><div class="small text-muted">Пошкоджені об'єкти</div><div class="fs-4 fw-bold">${a.objects_total ?? "—"}</div><div class="mt-1">Приріст: ${formatDeltaBadge(a.objects_delta)}</div></div></div>
        <div class="col-md-4"><div class="p-3 rounded border text-center"><div class="small text-muted">Пошкоджені судна</div><div class="fs-4 fw-bold">${a.vessels_total ?? "—"}</div><div class="mt-1">Приріст: ${formatDeltaBadge(a.vessels_delta)}</div></div></div>
        <div class="col-md-4"><div class="p-3 rounded border text-center"><div class="small text-muted">Постраждалі особи</div><div class="fs-4 fw-bold">${a.casualties_total ?? "—"}</div><div class="mt-1">Приріст: ${formatDeltaBadge(a.casualties_delta)}</div></div></div>
      </div>
      <p class="small text-muted mb-0">Джерело: файл <code>Коридори.xlsx</code>, аркуш «Атаки». Показник Δ відображає зміну відносно попередньої контрольної дати.</p>`
    );
  }

  function openNoteDetailModal(n) {
    const cargoRows = (state.data?.cargoView || []).filter((r) => r.period === n.period && r.port_name === n.port_name && r.operator_name === n.operator_name);
    const vol = cargoRows.reduce((s, r) => s + (Number(r.volume) || 0), 0);
    const prev = cargoRows.reduce((s, r) => s + (Number(r.prev_year) || 0), 0);
    const yoy = prev > 0 ? ((vol - prev) / prev) * 100 : null;
    openDetailModal(
      `Пояснення оператора · ${n.operator_name}`,
      `<div class="row g-2 mb-3">
        <div class="col-md-4"><div class="p-2 rounded border"><div class="small text-muted">Період</div><div class="fw-bold">${escapeHtml(n.period)}</div></div></div>
        <div class="col-md-4"><div class="p-2 rounded border"><div class="small text-muted">Порт</div><div class="fw-bold">${escapeHtml(n.port_name)}</div></div></div>
        <div class="col-md-4"><div class="p-2 rounded border"><div class="small text-muted">Вантажообіг (23-м)</div><div class="fw-bold tabular-nums">${fmtNum(vol)} тис. т ${yoy != null ? `(${yoy >= 0 ? "+" : ""}${fmtNum(yoy, 1)}%)` : ""}</div></div></div>
      </div>
      <div class="p-3 rounded border bg-light mb-2"><div class="small fw-bold text-muted mb-1">Причини зміни вантажообігу:</div><div>${escapeHtml(n.reasons || "Не зазначено")}</div></div>
      <div class="p-3 rounded border bg-light"><div class="small fw-bold text-muted mb-1">Проведена робота / вжиті заходи:</div><div>${escapeHtml(n.actions || "Не зазначено")}</div></div>`,
      "Переглянути на Дашборді",
      () => {
        state.filters.year = n.period.slice(0, 4);
        state.filters.month = n.period.slice(5, 7);
        state.crossFilters.operator = n.operator_name;
        populateFilterControls();
        navigate("dashboard");
      }
    );
  }

  function openOpDictModal(o) {
    const rows = (state.data?.cargoView || []).filter((r) => r.operator_name === o.canonical_name || r.operator_name === o.raw_name);
    const byP = {};
    rows.forEach((r) => { byP[r.period] = (byP[r.period] || 0) + (Number(r.volume) || 0); });
    const periods = Object.entries(byP).sort((a, b) => b[0].localeCompare(a[0]));
    const tot = periods.reduce((s, [, v]) => s + v, 0);
    openDetailModal(
      `Довідник: ${o.canonical_name}`,
      `<div class="row g-2 mb-3">
        <div class="col-md-6"><div class="p-2 rounded border"><div class="small text-muted">Вхідна назва</div><div class="fw-semibold">${escapeHtml(o.raw_name)}</div></div></div>
        <div class="col-md-6"><div class="p-2 rounded border"><div class="small text-muted">Порт</div><div class="fw-semibold">${escapeHtml(o.port_name || "—")}</div></div></div>
        <div class="col-md-6"><div class="p-2 rounded border"><div class="small text-muted">Форма власності</div><div class="fw-semibold">${escapeHtml(o.ownership_type || "Не визначено")}</div></div></div>
        <div class="col-md-6"><div class="p-2 rounded border"><div class="small text-muted">Сумарний обсяг (усі періоди)</div><div class="fw-bold tabular-nums">${fmtNum(tot)} тис. т</div></div></div>
      </div>
      <div class="table-wrap"><table class="table table-striped table-sm mb-0">
        <thead><tr><th>Період</th><th class="text-end">Обсяг, тис. т</th></tr></thead>
        <tbody>${periods.length ? periods.map(([p, v]) => `<tr><td>${escapeHtml(p)}</td><td class="text-end tabular-nums">${fmtNum(v)}</td></tr>`).join("") : `<tr><td colspan="2" class="empty-cell">Немає записів 23-м</td></tr>`}</tbody>
      </table></div>`,
      "Фільтрувати дашборд за оператором",
      () => {
        state.crossFilters.operator = o.canonical_name;
        navigate("dashboard");
      }
    );
  }

  function openPeriodSummaryModal(p) {
    const rows = (state.data?.cargoView || []).filter((r) => r.period === p.period);
    const byPort = {};
    rows.forEach((r) => { byPort[r.port_name] = (byPort[r.port_name] || 0) + (Number(r.volume) || 0); });
    const portList = Object.entries(byPort).sort((a, b) => b[1] - a[1]);
    openDetailModal(
      `Зведений звіт за період ${p.period}`,
      `<div class="row g-2 mb-3">
        <div class="col-4"><div class="p-2 rounded border text-center"><div class="small text-muted">Вантажообіг</div><div class="fw-bold">${fmtNum(p.vol)} тис. т</div></div></div>
        <div class="col-4"><div class="p-2 rounded border text-center"><div class="small text-muted">Суднозаходи (Ф12)</div><div class="fw-bold">${p.calls}</div></div></div>
        <div class="col-4"><div class="p-2 rounded border text-center"><div class="small text-muted">Причали (Ф13)</div><div class="fw-bold">${p.berths}</div></div></div>
      </div>
      <div class="table-wrap"><table class="table table-striped table-sm mb-0">
        <thead><tr><th>Порт</th><th class="text-end">Обсяг, тис. т</th><th class="text-end">Частка</th></tr></thead>
        <tbody>${portList.map(([pn, v]) => `<tr><td>${escapeHtml(pn)}</td><td class="text-end tabular-nums">${fmtNum(v)}</td><td class="text-end tabular-nums">${fmtNum(p.vol > 0 ? (v / p.vol) * 100 : 0, 1)}%</td></tr>`).join("")}</tbody>
      </table></div>`,
      `Відкрити ${p.period} на Дашборді`,
      () => {
        state.filters.year = p.period.slice(0, 4);
        state.filters.month = p.period.slice(5, 7);
        state.periodMode = "single";
        populateFilterControls();
        navigate("dashboard");
      }
    );
  }

  function openConcentrationItemModal(item, dimType, scopedRows) {
    let subRows = [];
    if (dimType === "ports") subRows = scopedRows.filter((r) => r.port_name === item.name);
    else if (dimType === "cargos") subRows = scopedRows.filter((r) => r.cargo_name === item.raw_name);
    else subRows = scopedRows.filter((r) => r.operator_name === item.name && (!item.port_name || item.port_name === "—" || r.port_name === item.port_name));

    const bySub = {};
    subRows.forEach((r) => {
      const key = dimType === "cargos" ? r.port_name : getDisplayCargoName(r.cargo_name);
      bySub[key] = (bySub[key] || 0) + (Number(r.volume) || 0);
    });
    const list = Object.entries(bySub).sort((a, b) => b[1] - a[1]);
    const tot = item.volume || 1;
    openDetailModal(
      `Позиція на ринку: ${item.name}`,
      `<div class="row g-2 mb-3">
        <div class="col-md-3"><div class="p-2 rounded border text-center"><div class="small text-muted">Ранг</div><div class="fw-bold">#${item.rank}</div></div></div>
        <div class="col-md-3"><div class="p-2 rounded border text-center"><div class="small text-muted">Обсяг</div><div class="fw-bold">${fmtNum(item.volume)} тис. т</div></div></div>
        <div class="col-md-3"><div class="p-2 rounded border text-center"><div class="small text-muted">Частка ринку</div><div class="fw-bold">${fmtNum(item.share, 2)}%</div></div></div>
        <div class="col-md-3"><div class="p-2 rounded border text-center"><div class="small text-muted">Внесок в HHI</div><div class="fw-bold">${fmtNum(item.hhiContrib, 1)}</div></div></div>
      </div>
      <div class="table-wrap"><table class="table table-striped table-sm mb-0">
        <thead><tr><th>${dimType === "cargos" ? "Порт" : "Номенклатура вантажу"}</th><th class="text-end">Обсяг, тис. т</th><th class="text-end">Частка</th></tr></thead>
        <tbody>${list.map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td class="text-end tabular-nums">${fmtNum(v)}</td><td class="text-end tabular-nums">${fmtNum((v / tot) * 100, 1)}%</td></tr>`).join("")}</tbody>
      </table></div>`
    );
  }

  function renderCrossFilters() {
    const bar = $("activeCrossFilters");
    if (!bar) return;
    const chips = [];
    if (state.crossFilters.operator) chips.push(`<span class="xf-chip">Оператор: ${escapeHtml(state.crossFilters.operator)} <button type="button" data-clear-xf="operator">×</button></span>`);
    if (state.crossFilters.cargo) chips.push(`<span class="xf-chip">Вантаж: ${escapeHtml(getDisplayCargoName(state.crossFilters.cargo))} <button type="button" data-clear-xf="cargo">×</button></span>`);
    bar.innerHTML = chips.join("");
    bar.querySelectorAll("[data-clear-xf]").forEach((btn) => btn.addEventListener("click", () => { state.crossFilters[btn.getAttribute("data-clear-xf")] = ""; refreshDashboard(); }));
  }

  function renderDirectionPills() {
    const host = $("directionPills");
    if (!host) return;
    const base = applyFilters(true);
    const total = base.reduce((s, r) => s + (Number(r.volume) || 0), 0);
    const byDir = {};
    base.forEach((r) => { const k = r.direction || "Інше"; byDir[k] = (byDir[k] || 0) + (Number(r.volume) || 0); });
    const dirs = ["Експорт", "Імпорт", "Транзит", "Внутрішнє сполучення"].filter((d) => byDir[d] > 0 || state.filters.direction === d);
    const active = state.filters.direction;
    host.innerHTML = [
      `<button type="button" class="btn status-pill-btn${!active ? " is-active" : ""}" data-dir-pill="">Усі напрямки · <b>${fmtNum(total, 1)}</b></button>`,
      ...dirs.map((d) => `<button type="button" class="btn status-pill-btn${active === d ? " is-active" : ""}" data-dir-pill="${escapeHtml(d)}">${escapeHtml(d === "Внутрішнє сполучення" ? "Внутрішнє" : d)} · <b>${fmtNum(byDir[d] || 0, 1)}</b></button>`)
    ].join("");
    host.querySelectorAll("[data-dir-pill]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.getAttribute("data-dir-pill") || "";
        state.filters.direction = val;
        if ($("dashDirection")) $("dashDirection").value = val;
        refreshDashboard();
      });
    });
  }

  function renderPortHorizonGrid(rows) {
    const grid = $("portHorizonGrid");
    if (!grid) return;
    const base = (state.data?.cargoView || []).filter((r) => matchesBaseFilters(r, { ignorePort: true }));
    const prevBreakdown = computeTruePrevBreakdown(base, { ignorePort: true });

    const byPort = {};
    base.forEach((r) => {
      const k = r.port_name || "—";
      if (!byPort[k]) byPort[k] = { port: k, vol: 0, prev: 0 };
      byPort[k].vol += Number(r.volume) || 0;
    });
    Object.values(byPort).forEach((p) => { p.prev = prevBreakdown.byPort[p.port] || 0; });

    const total = Object.values(byPort).reduce((s, p) => s + p.vol, 0) || 1;
    const sorted = Object.values(byPort).sort((a, b) => b.vol - a.vol);
    const list = state.horizonMode === "top4" ? sorted.slice(0, 4) : sorted;

    if (!list.length) { grid.innerHTML = `<div class="text-muted small p-3">Немає даних по портах</div>`; return; }

    grid.innerHTML = list.map((p, i) => {
      const yoy = p.prev > 0 ? ((p.vol - p.prev) / p.prev) * 100 : null;
      const isAct = state.filters.port === p.port ? " is-active" : "";
      const yoyCls = yoy == null ? "text-muted" : yoy >= 0 ? "text-success" : "text-danger";
      const yoyTxt = yoy == null ? "YoY: —" : `${yoy >= 0 ? "+" : ""}${fmtNum(yoy, 1)}% YoY`;
      return `<div class="horizon-tile${isAct}" data-horizon-port="${escapeHtml(p.port)}" tabindex="0">
        <div class="d-flex align-items-center justify-content-between mb-1">
          <span class="small fw-semibold text-truncate" title="${escapeHtml(p.port)}">
            <span class="d-inline-block rounded-circle me-1" style="width:8px;height:8px;background:${PALETTE[i % PALETTE.length]};"></span>${escapeHtml(p.port.replace("морський порт", "МП"))}
          </span>
          <span class="badge bg-light text-dark border">${fmtNum((p.vol / total) * 100, 1)}%</span>
        </div>
        <div class="h5 fw-bold mb-0 tabular-nums">${fmtNum(p.vol, 1)} <small class="fs-6 fw-normal text-muted">тис. т</small></div>
        <div class="small fw-semibold ${yoyCls}">${yoyTxt}</div>
      </div>`;
    }).join("");

    grid.querySelectorAll("[data-horizon-port]").forEach((tile) => {
      tile.addEventListener("click", () => {
        const port = tile.getAttribute("data-horizon-port");
        const next = state.filters.port === port ? "" : port;
        state.filters.port = next;
        if ($("dashPort")) $("dashPort").value = next;
        if ($("horizonPortQuickSelect")) $("horizonPortQuickSelect").value = next;
        refreshDashboard();
      });
    });
  }

  function renderKPIs(rows) {
    const ctx = computeFullContext(rows);
    const { volume, yoyPct, vessels, exportVol, exportShare, teu } = ctx.kpi;
    const topOp = ctx.operators[0];
    setText("kpiVolume", fmtNum(volume));
    setText("kpiYoyMom", yoyPct == null ? "YoY: —" : `YoY: ${yoyPct >= 0 ? "+" : ""}${fmtNum(yoyPct, 1)}%`);
    setText("kpiVessels", fmtNum(vessels, 0));
    setText("kpiAvgBatch", vessels > 0 ? `${fmtNum(volume / vessels)} тис. т` : "—");
    setText("kpiExportShare", `${fmtNum(exportShare, 1)}%`);
    setText("kpiExportVol", `${fmtNum(exportVol)} тис. т`);
    setText("kpiTeu", fmtNum(teu, 0));
    setText("kpiActiveOps", String(ctx.operators.length));
    setText("kpiTopOpShare", topOp ? `Лідер: ${topOp.operator_name} (${fmtNum(topOp.share, 1)}%)` : "Лідер: —");

    let badgeTxt = "Усі";
    if (state.periodMode === "ytd") badgeTxt = `YTD ${state.filters.year || ""}`;
    else if (state.periodMode !== "all") {
      if (state.filters.year && state.filters.month) badgeTxt = `${state.filters.year}-${state.filters.month}`;
      else if (state.filters.year) badgeTxt = `${state.filters.year} р.`;
      else if (state.filters.month) badgeTxt = `Міс. ${state.filters.month}`;
    }
    setText("kpiPeriodBadge", badgeTxt);
    setText("printSliceLabel", ctx.sliceLabel);
    setText("printDateLabel", new Date().toLocaleString("uk-UA"));
  }

  function destroyCharts() {
    Object.values(state.charts).forEach((c) => { try { c.destroy(); } catch (_) {} });
    state.charts = {};
  }
  function makeChart(canvasId, config) {
    const canvas = $(canvasId);
    if (!canvas || typeof Chart === "undefined") return null;
    if (state.charts[canvasId]) { try { state.charts[canvasId].destroy(); } catch (_) {} }
    state.charts[canvasId] = new Chart(canvas.getContext("2d"), config);
    return state.charts[canvasId];
  }

  function barLabelOpts(horizontal = false) {
    const isDark = document.body.classList.contains("theme-dark");
    return {
      display: (ctx) => Number(ctx.dataset.data[ctx.dataIndex] || 0) > 0,
      anchor: "end",
      align: horizontal ? "right" : "top",
      offset: 3,
      color: isDark ? "#f1f5f9" : "#0b1f3a",
      font: { weight: "700", size: 10.5 },
      formatter: (v) => fmtNum(v, 1)
    };
  }
  function radialLabelOpts() {
    return {
      display: (ctx) => {
        const sum = ctx.dataset.data.reduce((a, b) => a + (Number(b) || 0), 0) || 1;
        return Number(ctx.dataset.data[ctx.dataIndex] || 0) / sum > 0.05;
      },
      color: "#ffffff",
      font: { weight: "700", size: 10.5 },
      formatter: (v, ctx) => {
        const sum = ctx.dataset.data.reduce((a, b) => a + (Number(b) || 0), 0) || 1;
        return `${((Number(v) / sum) * 100).toFixed(1)}%`;
      }
    };
  }

  function buildFlexibleChart(canvasId, labels, values, rawKeys, mode, onClickKey) {
    const isRadial = mode === "doughnut" || mode === "pie" || mode === "polarArea";
    const isHBar = mode === "hbar";
    const isLine = mode === "line";
    const chartJsType = isHBar ? "bar" : mode;
    const isDark = document.body.classList.contains("theme-dark");
    const shortLabels = labels.map((l) => (!isHBar && !isRadial && String(l).length > 24 ? String(l).slice(0, 22) + "…" : l));

    return makeChart(canvasId, {
      type: chartJsType,
      data: {
        labels: shortLabels,
        datasets: [{
          label: "тис. т",
          data: values,
          backgroundColor: isLine ? "rgba(2,132,199,0.16)" : labels.map((_, i) => PALETTE[i % PALETTE.length]),
          borderColor: isLine ? "#0284c7" : "#ffffff",
          borderWidth: isRadial ? 2 : (isLine ? 2.5 : 0),
          borderRadius: 4, borderSkipped: "start", maxBarThickness: 38,
          fill: isLine, tension: 0.3
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false, _areaFill: isLine, indexAxis: isHBar ? "y" : "x",
        layout: isRadial ? { padding: 6 } : { padding: { top: 22, right: isHBar ? 62 : 10 } },
        plugins: {
          legend: { display: isRadial, position: "bottom", labels: { color: isDark ? "#e2e8f0" : "#1e293b", boxWidth: 12 } },
          tooltip: { callbacks: { title: (items) => labels[items[0]?.dataIndex ?? 0] || "" } },
          datalabels: isRadial ? radialLabelOpts() : (isLine ? { display: false } : barLabelOpts(isHBar))
        },
        onClick: (_e, els) => { if (els.length && typeof onClickKey === "function") onClickKey(rawKeys[els[0].index]); }
      }
    });
  }

  function renderCharts(rows) {
    const isDark = document.body.classList.contains("theme-dark");

    const byPort = {};
    rows.forEach((r) => { const k = r.port_name || "—"; byPort[k] = (byPort[k] || 0) + (Number(r.volume) || 0); });
    const portKeys = Object.keys(byPort).sort((a, b) => byPort[b] - byPort[a]);
    buildFlexibleChart("chartPortsBar", portKeys.map((p) => p.replace("морський порт", "МП")), portKeys.map((k) => byPort[k]), portKeys, state.chartTypes.ports, (port) => {
      const next = state.filters.port === port ? "" : port;
      state.filters.port = next;
      if ($("dashPort")) $("dashPort").value = next;
      if ($("horizonPortQuickSelect")) $("horizonPortQuickSelect").value = next;
      refreshDashboard();
    });

    const byCargo = {};
    rows.forEach((r) => { const k = r.cargo_name || r.group_level_1 || "Інше"; byCargo[k] = (byCargo[k] || 0) + (Number(r.volume) || 0); });
    const cargoKeys = Object.keys(byCargo).sort((a, b) => byCargo[b] - byCargo[a]).slice(0, 8);
    buildFlexibleChart("chartCargoMix", cargoKeys.map(getDisplayCargoName), cargoKeys.map((k) => byCargo[k]), cargoKeys, state.chartTypes.cargo, (cargo) => {
      state.crossFilters.cargo = state.crossFilters.cargo === cargo ? "" : cargo;
      refreshDashboard();
    });

    const trendBase = (state.data?.cargoView || []).filter((r) => matchesBaseFilters(r, { ignorePeriod: true }));
    const tm = state.chartTypes.trend;
    const isTrendBar = tm === "bar" || tm === "yoy_bar";
    const showYoy = tm === "yoy_area" || tm === "yoy_bar";
    const isArea = tm === "area" || tm === "yoy_area";

    if (showYoy) {
      const cmp = computeTrendComparisonData(trendBase);
      const hasPrev = cmp.points.some((p) => p.prev > 0);
      const trendDatasets = [{
        label: `${cmp.targetYear || "Поточний"} рік, тис. т`,
        data: cmp.points.map((p) => p.curr),
        borderColor: "#0284c7",
        backgroundColor: isTrendBar ? "#0b1f3a" : "rgba(2,132,199,0.14)",
        borderRadius: 4, fill: isArea, tension: 0.3, spanGaps: false
      }];
      if (hasPrev) {
        trendDatasets.push({
          label: `${cmp.prevYear || "Минулий"} рік, тис. т`,
          data: cmp.points.map((p) => (p.prev > 0 ? p.prev : null)),
          borderColor: "#d97706",
          backgroundColor: isTrendBar ? "#f59e0b" : "rgba(217,119,6,0.10)",
          borderDash: isTrendBar ? undefined : [5, 4],
          borderRadius: 4, fill: isArea, tension: 0.3, spanGaps: false
        });
      }
      makeChart("chartMonthlyTrend", {
        type: isTrendBar ? "bar" : "line",
        data: { labels: cmp.points.map((p) => p.label), datasets: trendDatasets },
        options: {
          responsive: true, maintainAspectRatio: false, _areaFill: isArea,
          layout: { padding: { top: isTrendBar ? 20 : 6 } },
          plugins: {
            legend: { display: true, position: "top", labels: { color: isDark ? "#e2e8f0" : "#1e293b" } },
            datalabels: { display: false }
          }
        }
      });
    } else {
      const seqBase = state.filters.year ? trendBase.filter((r) => String(r.period || "").startsWith(state.filters.year + "-")) : trendBase;
      const byPeriod = {};
      seqBase.forEach((r) => { const k = r.period || "—"; byPeriod[k] = (byPeriod[k] || 0) + (Number(r.volume) || 0); });
      const periods = Object.keys(byPeriod).filter((p) => p !== "—").sort();
      makeChart("chartMonthlyTrend", {
        type: isTrendBar ? "bar" : "line",
        data: {
          labels: periods,
          datasets: [{
            label: "Вантажообіг, тис. т",
            data: periods.map((k) => byPeriod[k]),
            borderColor: "#0284c7", backgroundColor: isTrendBar ? "#0b1f3a" : "rgba(2,132,199,0.14)",
            borderRadius: 4, fill: isArea, tension: 0.3
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false, _areaFill: isArea,
          layout: { padding: { top: isTrendBar ? 20 : 6 } },
          plugins: { legend: { display: false }, datalabels: isTrendBar ? barLabelOpts(false) : { display: false } }
        }
      });
    }

    const dirBase = applyFilters(true);
    const dirNames = ["Експорт", "Імпорт", "Транзит", "Внутрішнє сполучення"];
    buildFlexibleChart("chartDirectionsPill", ["Експорт", "Імпорт", "Транзит", "Внутрішнє"], dirNames.map((d) => dirBase.filter((r) => r.direction === d).reduce((s, r) => s + (Number(r.volume) || 0), 0)), dirNames, state.chartTypes.directions, (d) => {
      const next = state.filters.direction === d ? "" : d;
      state.filters.direction = next;
      if ($("dashDirection")) $("dashDirection").value = next;
      refreshDashboard();
    });

    const prevBreakdown = computeTruePrevBreakdown(rows);
    const clMap = {};
    rows.forEach((r) => {
      const k = inferCluster(r.port_name, r.cluster);
      if (!clMap[k]) clMap[k] = { curr: 0, prev: 0 };
      clMap[k].curr += Number(r.volume) || 0;
    });
    Object.keys(clMap).forEach((k) => { clMap[k].prev = prevBreakdown.byCluster[k] || 0; });

    const clLabels = Object.keys(clMap).sort((a, b) => clMap[b].curr - clMap[a].curr);
    const cm = state.chartTypes.clusters;
    if (cm === "doughnut") {
      buildFlexibleChart("chartClustersYoy", clLabels, clLabels.map((k) => clMap[k].curr), clLabels, "doughnut", (cl) => {
        const next = state.filters.cluster === cl ? "" : cl;
        state.filters.cluster = next;
        if ($("dashCluster")) $("dashCluster").value = next;
        refreshDashboard();
      });
    } else {
      const isH = cm === "hbar_yoy";
      const isStacked = cm === "stacked";
      makeChart("chartClustersYoy", {
        type: "bar",
        data: {
          labels: clLabels,
          datasets: [
            { label: "Поточний рік", data: clLabels.map((k) => clMap[k].curr), backgroundColor: "#0b1f3a", borderRadius: 4, maxBarThickness: 36 },
            { label: "Минулий рік", data: clLabels.map((k) => clMap[k].prev), backgroundColor: "#0284c7", borderRadius: 4, maxBarThickness: 36 }
          ]
        },
        options: {
          indexAxis: isH ? "y" : "x", responsive: true, maintainAspectRatio: false,
          layout: { padding: { top: 20, right: isH ? 62 : 8 } },
          scales: isStacked ? { x: { stacked: true }, y: { stacked: true } } : undefined,
          plugins: {
            legend: { display: true, position: "top", labels: { color: isDark ? "#e2e8f0" : "#1e293b" } },
            datalabels: isStacked ? { display: false } : barLabelOpts(isH)
          },
          onClick: (_e, els) => {
            if (!els.length) return;
            const cl = clLabels[els[0].index];
            const next = state.filters.cluster === cl ? "" : cl;
            state.filters.cluster = next;
            if ($("dashCluster")) $("dashCluster").value = next;
            refreshDashboard();
          }
        }
      });
    }
  }

  function renderOperatorsTable(rows) {
    const tbody = $("dashOperatorsBody"), tfoot = $("dashOperatorsFoot");
    if (!tbody) return;
    const ctx = computeFullContext(rows);
    const opsSearch = ($("opsSearchInput")?.value || "").trim().toLowerCase();
    const opsPort = $("opsPortFilter")?.value || "";
    const opsYoy = $("opsYoyFilter")?.value || "";

    let list = ctx.operators.filter((r) => {
      if (opsPort && r.port_name !== opsPort) return false;
      if (opsSearch && !`${r.operator_name} ${r.port_name}`.toLowerCase().includes(opsSearch)) return false;
      if (opsYoy === "pos" && (r.yoy_pct == null || r.yoy_pct < 0)) return false;
      if (opsYoy === "neg" && (r.yoy_pct == null || r.yoy_pct >= 0)) return false;
      return true;
    });
    list = sortItems(list, state.opSort);

    const totalVol = list.reduce((s, r) => s + r.volume, 0);
    const totalPrev = list.reduce((s, r) => s + r.prev_year, 0);
    const maxShare = list.length ? Math.max(...list.map((x) => x.share)) : 1;
    const pageItems = renderPagedList(list, "dashOps", "dashOperatorsPager", () => renderOperatorsTable(state.filteredCargo));

    tbody.innerHTML = pageItems.length
      ? pageItems.map((r) => {
          const selected = state.crossFilters.operator === r.operator_name ? " is-selected" : "";
          const yoyCls = r.yoy_pct == null ? "" : r.yoy_pct >= 0 ? "delta-pos" : "delta-neg";
          const yoyTxt = r.yoy_pct == null ? "—" : `${r.yoy_pct >= 0 ? "+" : ""}${fmtNum(r.yoy_pct, 1)}%`;
          const barW = maxShare > 0 ? Math.max(4, Math.round((r.share / maxShare) * 100)) : 0;
          return `<tr class="clickable-row${selected}" data-op-name="${escapeHtml(r.operator_name)}">
            <td class="fw-semibold">${escapeHtml(r.operator_name)}</td><td>${escapeHtml(r.port_name)}</td>
            <td class="text-end tabular-nums">${fmtNum(r.volume)}</td><td class="text-end tabular-nums">${fmtNum(r.prev_year)}</td>
            <td class="text-end tabular-nums ${yoyCls}">${yoyTxt}</td>
            <td class="text-end tabular-nums"><span class="mini-bar-track"><span class="mini-bar-fill" style="width:${barW}%"></span></span>${fmtNum(r.share, 1)}%</td>
          </tr>`;
        }).join("")
      : `<tr><td colspan="6" class="empty-cell">Немає даних за обраним фільтром</td></tr>`;

    tbody.querySelectorAll("tr[data-op-name]").forEach((tr) => tr.addEventListener("click", () => openOperatorDrilldown(tr.getAttribute("data-op-name"))));
    if (tfoot) {
      const totYoy = totalPrev > 0 ? ((totalVol - totalPrev) / totalPrev) * 100 : null;
      tfoot.innerHTML = `<tr class="total-row"><td colspan="2">Разом (${list.length})</td><td class="text-end tabular-nums">${fmtNum(totalVol)}</td><td class="text-end tabular-nums">${fmtNum(totalPrev)}</td><td class="text-end tabular-nums">${totYoy == null ? "—" : `${totYoy >= 0 ? "+" : ""}${fmtNum(totYoy, 1)}%`}</td><td class="text-end tabular-nums">${fmtNum(list.reduce((s, r) => s + r.share, 0), 1)}%</td></tr>`;
    }
  }

  function refreshDashboard() {
    renderCrossFilters();
    renderDirectionPills();
    const rows = applyFilters();
    renderKPIs(rows);
    renderPortHorizonGrid(rows);
    renderCharts(rows);
    renderOperatorsTable(rows);
    updateStatusBadge();
  }

  // ---------- 8. Зведена матриця ----------
  function renderMatrix() {
    const year = $("matYear")?.value || "";
    const month = $("matMonth")?.value || "";
    const unit = $("matUnit")?.value || "";
    const rowDim = $("matRowDim")?.value || "port_name";
    const colDim = $("matColDim")?.value || "direction";
    const heatmap = Boolean($("matHeatmapChk")?.checked);
    const olapQ = ($("olapSearchInput")?.value || "").trim().toLowerCase();

    const rows = (state.data?.cargoView || []).filter((r) => matchesYearMonth(r.period, year, month, "single") && (!unit || r.unit === unit));
    const getVal = (r) => (unit && unit !== "тис. тонн" ? Number(r.raw_volume ?? r.teu ?? 0) : Number(r.volume) || 0);
    const getDimVal = (r, dim) => {
      if (dim === "cargo_name") return getDisplayCargoName(r.cargo_name);
      if (dim === "group_level_2") return getGroup2OptionLabel(getEffectiveGroup2(r));
      return r[dim] || "—";
    };

    const rowKeys = uniqueSorted(rows.map((r) => getDimVal(r, rowDim))).filter((k) => !olapQ || String(k).toLowerCase().includes(olapQ));
    const colKeys = colDim === "none" ? ["Всього"] : uniqueSorted(rows.map((r) => getDimVal(r, colDim)));

    const map = {}, rowTotals = {}, colTotals = colKeys.map(() => 0);
    let maxCell = 0, grand = 0;
    const rowKeySet = new Set(rowKeys);

    rows.forEach((r) => {
      const rk = getDimVal(r, rowDim);
      if (!rowKeySet.has(rk)) return;
      const ck = colDim === "none" ? "Всього" : getDimVal(r, colDim);
      const v = getVal(r), k = `${rk}||${ck}`;
      map[k] = (map[k] || 0) + v;
      if (map[k] > maxCell) maxCell = map[k];
      rowTotals[rk] = (rowTotals[rk] || 0) + v;
      const ci = colKeys.indexOf(ck);
      if (ci >= 0) colTotals[ci] += v;
      grand += v;
    });

    const sortedRowKeys = [...rowKeys].sort((a, b) => (rowTotals[b] || 0) - (rowTotals[a] || 0));
    const pageRowKeys = renderPagedList(sortedRowKeys, "olap", "matrixOlapPager", renderMatrix);

    const thead = $("matrixThead"), tbody = $("matrixTbody"), tfoot = $("matrixTfoot");
    if (thead && tbody) {
      thead.innerHTML = `<tr><th>Вимір</th>${colKeys.map((c) => `<th class="text-end">${escapeHtml(c)}</th>`).join("")}${colDim === "none" ? "" : '<th class="text-end">Разом</th>'}</tr>`;
      tbody.innerHTML = pageRowKeys.length
        ? pageRowKeys.map((rk) => {
            const cells = colKeys.map((ck) => {
              const v = map[`${rk}||${ck}`] || 0;
              const bg = heatmap && maxCell > 0 && v > 0 ? ` style="background:rgba(2,132,199,${(0.08 + 0.30 * (v / maxCell)).toFixed(2)})"` : "";
              return `<td class="text-end tabular-nums"${bg}>${fmtNum(v)}</td>`;
            });
            return `<tr class="clickable-row" data-olap-key="${escapeHtml(rk)}"><td class="fw-semibold">${escapeHtml(rk)}</td>${cells.join("")}${colDim === "none" ? "" : `<td class="text-end tabular-nums fw-bold">${fmtNum(rowTotals[rk] || 0)}</td>`}</tr>`;
          }).join("")
        : `<tr><td colspan="${colKeys.length + 2}" class="empty-cell">Немає даних для побудови матриці</td></tr>`;
      tbody.querySelectorAll("tr[data-olap-key]").forEach((tr) => tr.addEventListener("click", () => {
        const rk = tr.getAttribute("data-olap-key");
        const subRows = rows.filter((r) => getDimVal(r, rowDim) === rk);
        const byDir = {};
        subRows.forEach((r) => { const d = r.direction || "—"; byDir[d] = (byDir[d] || 0) + getVal(r); });
        openDetailModal(
          `Деталізація матриці: ${rk}`,
          `<p class="small text-muted mb-2">Загальний обсяг: <b>${fmtNum(rowTotals[rk] || 0)}</b> (${escapeHtml(unit || "тис. т")}) · Записів: <b>${subRows.length}</b></p>
          <div class="table-wrap"><table class="table table-striped table-sm mb-0">
            <thead><tr><th>Напрямок</th><th class="text-end">Обсяг</th></tr></thead>
            <tbody>${Object.entries(byDir).sort((a, b) => b[1] - a[1]).map(([d, v]) => `<tr><td>${escapeHtml(d)}</td><td class="text-end tabular-nums">${fmtNum(v)}</td></tr>`).join("")}</tbody>
          </table></div>`
        );
      }));
      if (tfoot) tfoot.innerHTML = `<tr class="total-row"><td>Разом (${sortedRowKeys.length})</td>${colTotals.map((v) => `<td class="text-end tabular-nums">${fmtNum(v)}</td>`).join("")}${colDim === "none" ? "" : `<td class="text-end tabular-nums">${fmtNum(grand)}</td>`}</tr>`;
    }

    const dirRows = buildCargoDirectionsMatrix(year, month, unit, "single");
    if ($("matCargoDirectionsBody")) {
      $("matCargoDirectionsBody").innerHTML = dirRows.length
        ? dirRows.map((d) => `<tr class="clickable-row" data-mat-port="${escapeHtml(d.port_name)}"><td class="fw-semibold">${escapeHtml(d.port_name)}</td><td class="text-end tabular-nums fw-bold">${fmtNum(d.total)}</td><td class="text-end tabular-nums">${fmtNum(d.exportVol)}</td><td class="text-end tabular-nums">${fmtNum(d.importVol)}</td><td class="text-end tabular-nums">${fmtNum(d.domesticVol)}</td><td class="text-end tabular-nums">${fmtNum(d.transitVol)}</td></tr>`).join("")
        : `<tr><td colspan="6" class="empty-cell">Немає даних про вантажі</td></tr>`;
      $("matCargoDirectionsBody").querySelectorAll("tr[data-mat-port]").forEach((tr) => tr.addEventListener("click", () => openPortMatrixModal(tr.getAttribute("data-mat-port"), year, month)));
    }
    if ($("matCargoDirectionsFoot")) {
      const sum = (k) => dirRows.reduce((s, r) => s + r[k], 0);
      $("matCargoDirectionsFoot").innerHTML = `<tr class="total-row"><td>Разом по портах</td><td class="text-end tabular-nums">${fmtNum(sum("total"))}</td><td class="text-end tabular-nums">${fmtNum(sum("exportVol"))}</td><td class="text-end tabular-nums">${fmtNum(sum("importVol"))}</td><td class="text-end tabular-nums">${fmtNum(sum("domesticVol"))}</td><td class="text-end tabular-nums">${fmtNum(sum("transitVol"))}</td></tr>`;
    }

    const vs = buildVesselsOpsSummary(year, month, "single");
    const periodTxt = year && month ? `${year}-${month}` : year ? `${year} р.` : "усі";
    setText("matOpsPeriodHint", vs.f12Fallback && vs.f12PeriodUsed ? `Зведення ресурсів (судна: ${periodTxt} · причали/Форма 13: ${vs.f12PeriodUsed})` : "Клік по рядку порту відкриває повний перелік ресурсів");
    if ($("matOpsSummaryBody")) {
      $("matOpsSummaryBody").innerHTML = vs.rows.length
        ? vs.rows.map((r, idx) => `<tr class="clickable-row" data-res-idx="${idx}"><td class="fw-semibold">${escapeHtml(r.port_name)}</td><td class="text-end tabular-nums fw-bold">${fmtNum(r.vesselsCount, 0)}</td><td class="small">${escapeHtml(r.cargosText)}</td><td class="small">${escapeHtml(r.berthsText)}</td><td class="small">${escapeHtml(r.operatorsText)}</td></tr>`).join("")
        : `<tr><td colspan="5" class="empty-cell">Дані відсутні</td></tr>`;
      $("matOpsSummaryBody").querySelectorAll("tr[data-res-idx]").forEach((tr) => tr.addEventListener("click", () => openResourcesModal(vs.rows[Number(tr.getAttribute("data-res-idx"))])));
    }
    if ($("matOpsSummaryFoot")) {
      $("matOpsSummaryFoot").innerHTML = `<tr class="total-row"><td>Разом (${vs.rows.length} портів)</td><td class="text-end tabular-nums">${fmtNum(vs.rows.reduce((s, r) => s + r.vesselsCount, 0), 0)}</td><td colspan="3">Зведені ресурси портів</td></tr>`;
    }

    renderMatrixVessels();
  }

  function renderMatrixVessels() {
    const tbody = $("matVesselsBody");
    if (!tbody) return;
    const reqPeriod = $("matVesselsPeriodFilter")?.value || "";
    const port = $("matVesselsPortFilter")?.value || "";
    const flag = $("matVesselsFlagFilter")?.value || "";
    const q = ($("matVesselsSearch")?.value || "").trim().toLowerCase();

    let list = (state.data?.shipCalls || []).filter((s) => {
      if (reqPeriod && s.period !== reqPeriod) return false;
      if (port && s.port_name !== port) return false;
      if (flag && s.flag !== flag) return false;
      if (q && !`${s.imo} ${s.ship_name} ${s.flag} ${s.port_name} ${s.cargo_name}`.toLowerCase().includes(q)) return false;
      return true;
    });
    list = sortItems(list, state.matVSort);
    setText("matVesselsPeriodHint", `Записів Форми 12: ${list.length}${reqPeriod ? ` (${reqPeriod})` : ""} · клік по рядку відкриває паспорт судна`);
    const pageRows = renderPagedList(list, "matVessels", "matVesselsPager", renderMatrixVessels);

    tbody.innerHTML = pageRows.length
      ? pageRows.map((s, idx) => `<tr class="clickable-row" data-mv-idx="${idx}">
          <td class="tabular-nums">${escapeHtml(s.imo || "БН")}</td><td class="fw-semibold">${escapeHtml(s.ship_name || s.vessel_name || "—")}</td>
          <td>${escapeHtml(s.flag || "—")}</td><td class="text-end tabular-nums">${s.dwt != null ? fmtNum(s.dwt, 0) : "—"}</td>
          <td>${escapeHtml(s.port_name)}</td><td>${escapeHtml(s.cargo_name || "—")}</td><td>${escapeHtml(s.arrival_ts ? String(s.arrival_ts).slice(0, 10) : s.period)}</td>
        </tr>`).join("")
      : `<tr><td colspan="7" class="empty-cell">Немає даних Форми 12 за обраними фільтрами</td></tr>`;
    tbody.querySelectorAll("tr[data-mv-idx]").forEach((tr) => tr.addEventListener("click", () => openVesselCallModal(pageRows[Number(tr.getAttribute("data-mv-idx"))])));
  }

  // ---------- 9. Причали і суднозаходи ----------
  function renderBerths() {
    const bYear = $("berthYear")?.value || "";
    const bMonth = $("berthMonth")?.value || "";
    const topPort = $("berthPort")?.value || "";
    const topQ = ($("berthCargo")?.value || "").trim().toLowerCase();

    const cPort = $("callsPortFilter")?.value || topPort;
    const cFlag = $("callsFlagFilter")?.value || "";
    const cCargoGroup = $("callsCargoGroupFilter")?.value || "";
    const cCargo = $("callsCargoFilter")?.value || "";
    const cSearch = ($("callsSearchInput")?.value || "").trim().toLowerCase();

    const bPort = $("berthsPortFilter")?.value || topPort;
    const bBerth = $("berthsBerthFilter")?.value || "";
    const bOp = $("berthsOpFilter")?.value || "";
    const bCargo = $("berthsCargoFilter")?.value || "";
    const bSearch = ($("berthsSearchInput")?.value || "").trim().toLowerCase();

    let calls = (state.data?.shipCalls || []).filter((r) => {
      if (!matchesYearMonth(r.period, bYear, bMonth, "single")) return false;
      if (cPort && r.port_name !== cPort) return false;
      if (cFlag && r.flag !== cFlag) return false;
      if (cCargoGroup && classifyForm12Cargo(r.cargo_name) !== cCargoGroup) return false;
      if (cCargo && r.cargo_name !== cCargo) return false;
      if (cSearch && !`${r.imo} ${r.ship_name} ${r.flag} ${r.cargo_name} ${r.port_name}`.toLowerCase().includes(cSearch)) return false;
      if (topQ && !`${r.cargo_name} ${r.ship_name} ${r.imo} ${r.flag} ${r.port_name}`.toLowerCase().includes(topQ)) return false;
      return true;
    });
    calls = sortItems(calls, state.callSort);
    state.filteredCalls = calls;

    let berths = (state.data?.cargoByBerth || []).filter((r) => {
      if (!matchesYearMonth(r.period, bYear, bMonth, "single")) return false;
      if (bPort && r.port_name !== bPort) return false;
      if (bBerth) {
        if (bBerth.includes("||")) {
          const [p, bn] = bBerth.split("||");
          if (r.port_name !== p || r.berth_name !== bn) return false;
        } else if (r.berth_name !== bBerth) {
          return false;
        }
      }
      if (bOp && r.operator_name !== bOp) return false;
      if (bCargo && r.cargo_name !== bCargo) return false;
      if (bSearch && !`${r.berth_name} ${r.operator_name} ${r.cargo_name} ${r.port_name}`.toLowerCase().includes(bSearch)) return false;
      if (topQ && !`${r.cargo_name} ${r.berth_name} ${r.operator_name} ${r.port_name}`.toLowerCase().includes(topQ)) return false;
      return true;
    });
    berths = sortItems(berths, state.berthSort);
    state.filteredBerths = berths;
      if ($("berthTableBody")) {
      $("berthTableBody").innerHTML = bSlice.length
        ? bSlice.map((r, idx) => {
            const gts = matchGtsForBerth(r.port_name, r.berth_name, r.operator_name);
            const gtsCell = gts
              ? `<span class="badge bg-light text-dark border" title="${escapeHtml(gts.structure_name)}">${escapeHtml(gts.gts_code)}</span>` +
                `<div class="small text-muted">${gts.length_m ? `${fmtNum(gts.length_m, 0)} м` : "—"} · ${gts.depth_m ? `${fmtNum(gts.depth_m, 1)} м` : "—"}</div>`
              : `<span class="text-muted small">—</span>`;
            return `<tr class="clickable-row" data-berth-idx="${idx}">
              <td>${escapeHtml(r.period)}</td><td>${escapeHtml(r.port_name)}</td>
              <td class="fw-semibold">${escapeHtml(r.berth_name || "—")}</td>
              <td>${gtsCell}</td>
              <td>${escapeHtml(r.operator_name || "—")}</td>
              <td>${escapeHtml(r.cargo_name || "—")}</td><td class="text-end tabular-nums">${fmtNum(r.volume)}</td>
            </tr>`;
          }).join("")
        : `<tr><td colspan="7" class="empty-cell">Немає даних Форми 13 за обраними фільтрами.</td></tr>`;
      $("berthTableBody").querySelectorAll("tr[data-berth-idx]").forEach((tr) => tr.addEventListener("click", () => openBerthDetailModal(bSlice[Number(tr.getAttribute("data-berth-idx"))])));
    }
    const vol = berths.reduce((s, r) => s + (Number(r.volume) || 0), 0);
    const activeBerths = new Set(berths.map((r) => `${r.port_name}|${r.berth_name}`)).size;
    setText("berthKpiCalls", fmtNum(calls.length, 0));
    setText("berthKpiTonnage", fmtNum(vol));
    setText("berthKpiCount", String(activeBerths));
    setText("berthKpiAvgPerBerth", activeBerths ? `${fmtNum(vol / activeBerths)} тис. т` : "0.00 тис. т");

    const cSlice = renderPagedList(calls, "calls", "callsPager", renderBerths);
    if ($("shipCallsTableBody")) {
      $("shipCallsTableBody").innerHTML = cSlice.length
        ? cSlice.map((c, idx) => `<tr class="clickable-row" data-call-idx="${idx}">
            <td>${escapeHtml(c.arrival_ts ? String(c.arrival_ts).slice(0, 10) : c.period)}</td>
            <td>${escapeHtml(c.port_name)}</td><td class="tabular-nums">${escapeHtml(c.imo || "БН")}</td>
            <td class="fw-semibold">${escapeHtml(c.ship_name || c.vessel_name || "—")}</td>
            <td>${escapeHtml(c.flag || "—")}</td><td class="text-end tabular-nums">${c.dwt != null ? fmtNum(c.dwt, 0) : "—"}</td>
            <td>${escapeHtml(c.cargo_name || "—")}</td><td class="text-end tabular-nums">${fmtNum(c.tonnage, 2)}</td>
          </tr>`).join("")
        : `<tr><td colspan="8" class="empty-cell">Немає даних Форми 12 за обраними фільтрами.</td></tr>`;
      $("shipCallsTableBody").querySelectorAll("tr[data-call-idx]").forEach((tr) => tr.addEventListener("click", () => openVesselCallModal(cSlice[Number(tr.getAttribute("data-call-idx"))])));
    }

    const bSlice = renderPagedList(berths, "berths", "berthsPager", renderBerths);
    if ($("berthTableBody")) {
      $("berthTableBody").innerHTML = bSlice.length
        ? bSlice.map((r, idx) => `<tr class="clickable-row" data-berth-idx="${idx}">
            <td>${escapeHtml(r.period)}</td><td>${escapeHtml(r.port_name)}</td>
            <td class="fw-semibold">${escapeHtml(r.berth_name || "—")}</td><td>${escapeHtml(r.operator_name || "—")}</td>
            <td>${escapeHtml(r.cargo_name || "—")}</td><td class="text-end tabular-nums">${fmtNum(r.volume)}</td>
          </tr>`).join("")
        : `<tr><td colspan="6" class="empty-cell">Немає даних Форми 13 за обраними фільтрами.</td></tr>`;
      $("berthTableBody").querySelectorAll("tr[data-berth-idx]").forEach((tr) => tr.addEventListener("click", () => openBerthDetailModal(bSlice[Number(tr.getAttribute("data-berth-idx"))])));
    }
  }

  // ---------- 10. Морський коридор та безпека ----------
  function formatDeltaBadge(val) {
    if (val == null || Number.isNaN(Number(val))) return `<span class="cor-badge-delta cor-badge-zero">—</span>`;
    const n = Number(val);
    if (n > 0) return `<span class="cor-badge-delta cor-badge-up">+${n}</span>`;
    if (n < 0) return `<span class="cor-badge-delta cor-badge-down">${n}</span>`;
    return `<span class="cor-badge-delta cor-badge-zero">0</span>`;
  }

  function renderCorridors() {
    const corYear = $("corYear")?.value || "";
    const corMonth = $("corMonth")?.value || "";
    const cluster = $("corCluster")?.value || "";
    const port = $("corPort")?.value || "";
    const hideEmpty = Boolean($("corHideEmptyChk")?.checked);

    const cargoAll = (state.data?.corridorsCargo || []).filter((r) => {
      if (!matchesYearMonth(r.period, corYear, corMonth, "single")) return false;
      if (cluster && inferCluster(r.port_name, r.cluster) !== cluster) return false;
      if (port && r.port_name !== port) return false;
      if (hideEmpty && (Number(r.total_volume) || 0) <= 0 && (Number(r.vessels) || 0) <= 0) return false;
      return true;
    }).map((r) => ({ ...r, non_grain: Math.max(0, (Number(r.total_volume) || 0) - (Number(r.grain_volume) || 0)) }));

    const total = cargoAll.reduce((s, r) => s + (Number(r.total_volume) || 0), 0);
    const grain = cargoAll.reduce((s, r) => s + (Number(r.grain_volume) || 0), 0);
    const other = Math.max(0, total - grain);
    const vessels = cargoAll.reduce((s, r) => s + (Number(r.vessels) || 0), 0);

    setText("corKpiTotal", fmtNum(total, 1));
    setText("corKpiOther", `Незернові: ${fmtNum(other, 1)} тис. т`);
    setText("corKpiGrain", fmtNum(grain, 1));
    setText("corKpiGrainShare", total > 0 ? `Частка зерна: ${fmtNum((grain / total) * 100, 1)}%` : "Частка зерна: 0.0%");
    setText("corKpiVessels", fmtNum(vessels, 0));
    setText("corKpiAvgVessel", vessels > 0 ? `Сер. завантаження: ${fmtNum(total / vessels, 2)} тис. т` : "Сер. завантаження: —");

    const atkYr = $("attacksYearFilter")?.value || corYear;
    const atkMo = $("attacksMonthFilter")?.value || corMonth;
    const atkDeltaMode = $("attacksDeltaFilter")?.value || "";
    const atkQ = ($("attacksSearch")?.value || "").trim().toLowerCase();

    const attacksForChart = (state.data?.corridorsAttacks || [])
      .filter((a) => matchesYearMonth(String(a.event_date || "").slice(0, 7), atkYr, atkMo, "single"))
      .sort((a, b) => String(a.event_date).localeCompare(String(b.event_date)));

    const latestAtk = attacksForChart[attacksForChart.length - 1];
    setText("corKpiAttacks", latestAtk ? `${latestAtk.objects_total ?? 0} / ${latestAtk.vessels_total ?? 0}` : "0 / 0");
    const lastDelta = latestAtk ? ` (Δ: ${latestAtk.objects_delta >= 0 ? "+" : ""}${latestAtk.objects_delta ?? 0} об. / ${latestAtk.vessels_delta >= 0 ? "+" : ""}${latestAtk.vessels_delta ?? 0} суд.)` : "";
    setText("corKpiCasualties", `Постраждалих: ${latestAtk?.casualties_total ?? 0}${lastDelta}`);

    // ГРАФІК 1: Динаміка перевезень коридором
    const isDark = document.body.classList.contains("theme-dark");
    const { groupBy, cargoMode, scale } = state.corridorUi;
    const aggMap = {};
    cargoAll.forEach((r) => {
      const key = groupBy === "year" ? String(r.period || "").slice(0, 4) : groupBy === "port" ? (r.port_name || "—") : (r.period || "—");
      if (!aggMap[key]) aggMap[key] = { label: key, grain: 0, other: 0, total: 0, vessels: 0 };
      aggMap[key].grain += Number(r.grain_volume) || 0;
      aggMap[key].other += r.non_grain;
      aggMap[key].total += Number(r.total_volume) || 0;
      aggMap[key].vessels += Number(r.vessels) || 0;
    });
    const keysSorted = groupBy === "port"
      ? Object.keys(aggMap).sort((a, b) => aggMap[b].total - aggMap[a].total)
      : Object.keys(aggMap).filter((k) => k && k !== "—").sort();

    const labels1 = keysSorted.map((k) => (groupBy === "port" ? k.replace("морський порт", "МП") : k));
    const useLog = scale === "log" && cargoMode !== "grain_share";
    let ds1 = [], chartType1 = "bar", stacked1 = false;

    if (cargoMode === "vessels") {
      chartType1 = groupBy === "port" ? "bar" : "line";
      ds1 = [{ label: "Судна в коридорі, од.", data: keysSorted.map((k) => aggMap[k].vessels), borderColor: "#0284c7", backgroundColor: groupBy === "port" ? "#0284c7" : "rgba(2,132,199,0.16)", fill: groupBy !== "port", tension: 0.3, borderRadius: 4 }];
    } else if (cargoMode === "grain_share") {
      chartType1 = "line";
      ds1 = [{ label: "Частка зернових, %", data: keysSorted.map((k) => (aggMap[k].total > 0 ? Number(((aggMap[k].grain / aggMap[k].total) * 100).toFixed(1)) : 0)), borderColor: "#059669", backgroundColor: "rgba(5,150,105,0.14)", fill: true, tension: 0.3 }];
    } else if (cargoMode === "line") {
      chartType1 = "line";
      ds1 = [
        { label: "Усього, тис. т", data: keysSorted.map((k) => aggMap[k].total), borderColor: "#0b1f3a", backgroundColor: "rgba(11,31,58,0.10)", fill: true, tension: 0.25 },
        { label: "Зернові, тис. т", data: keysSorted.map((k) => aggMap[k].grain), borderColor: "#059669", backgroundColor: "rgba(5,150,105,0.08)", fill: false, tension: 0.25 }
      ];
    } else {
      chartType1 = "bar";
      stacked1 = true;
      ds1 = [
        { label: "Зернові, тис. т", data: keysSorted.map((k) => aggMap[k].grain), backgroundColor: "#059669", stack: "vol", borderRadius: 3 },
        { label: "Інші вантажі, тис. т", data: keysSorted.map((k) => aggMap[k].other), backgroundColor: "#0284c7", stack: "vol", borderRadius: 3 }
      ];
    }

    makeChart("chartCorridorCargo", {
      type: chartType1,
      data: { labels: labels1, datasets: ds1 },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: {
          x: { stacked: stacked1, ticks: { autoSkip: true, maxTicksLimit: 16, color: isDark ? "#cbd5e1" : "#334155" } },
          y: {
            stacked: useLog ? false : stacked1,
            type: useLog ? "logarithmic" : "linear",
            max: cargoMode === "grain_share" ? 100 : undefined,
            ticks: { color: isDark ? "#cbd5e1" : "#334155" }
          }
        },
        plugins: {
          legend: { display: true, position: "top", labels: { color: isDark ? "#e2e8f0" : "#1e293b" } },
          datalabels: { display: false }
        }
      }
    });

    // ГРАФІК 2: Безпекова ситуація
    const { atkMode } = state.corridorUi;
    const atkLabels = attacksForChart.map((a) => a.event_date);
    if (atkMode === "cum") {
      makeChart("chartCorridorAttacks", {
        type: "line",
        data: {
          labels: atkLabels,
          datasets: [
            { label: "Об'єкти (всього)", data: attacksForChart.map((a) => a.objects_total), borderColor: "#dc2626", backgroundColor: "rgba(220,38,38,0.10)", fill: true, tension: 0.25 },
            { label: "Судна (всього)", data: attacksForChart.map((a) => a.vessels_total), borderColor: "#d97706", fill: false, tension: 0.25 },
            { label: "Постраждалі (всього)", data: attacksForChart.map((a) => a.casualties_total), borderColor: "#4f46e5", borderDash: [4, 3], fill: false, tension: 0.25 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { display: true, position: "top", labels: { color: isDark ? "#e2e8f0" : "#1e293b" } }, datalabels: { display: false } }
        }
      });
    } else if (atkMode === "combo") {
      makeChart("chartCorridorAttacks", {
        type: "bar",
        data: {
          labels: atkLabels,
          datasets: [
            { type: "bar", label: "Δ Об'єкти", data: attacksForChart.map((a) => a.objects_delta ?? 0), backgroundColor: "rgba(220,38,38,0.75)", yAxisID: "y", borderRadius: 3 },
            { type: "bar", label: "Δ Постраждалі", data: attacksForChart.map((a) => a.casualties_delta ?? 0), backgroundColor: "rgba(79,70,229,0.75)", yAxisID: "y", borderRadius: 3 },
            { type: "line", label: "Об'єкти (кумулятивно)", data: attacksForChart.map((a) => a.objects_total ?? 0), borderColor: "#0b1f3a", backgroundColor: "transparent", yAxisID: "y1", tension: 0.25 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: {
            y: { position: "left", title: { display: true, text: "Приріст Δ", color: isDark ? "#cbd5e1" : "#334155" }, ticks: { color: isDark ? "#cbd5e1" : "#334155" } },
            y1: { position: "right", grid: { drawOnChartArea: false }, title: { display: true, text: "Всього", color: isDark ? "#cbd5e1" : "#334155" }, ticks: { color: isDark ? "#cbd5e1" : "#334155" } }
          },
          plugins: { legend: { display: true, position: "top", labels: { color: isDark ? "#e2e8f0" : "#1e293b" } }, datalabels: { display: false } }
        }
      });
    } else {
      makeChart("chartCorridorAttacks", {
        type: "bar",
        data: {
          labels: atkLabels,
          datasets: [
            { label: "Δ Об'єкти", data: attacksForChart.map((a) => a.objects_delta ?? 0), backgroundColor: "#dc2626", borderRadius: 3 },
            { label: "Δ Судна", data: attacksForChart.map((a) => a.vessels_delta ?? 0), backgroundColor: "#d97706", borderRadius: 3 },
            { label: "Δ Постраждалі", data: attacksForChart.map((a) => a.casualties_delta ?? 0), backgroundColor: "#4f46e5", borderRadius: 3 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { display: true, position: "top", labels: { color: isDark ? "#e2e8f0" : "#1e293b" } }, datalabels: { display: false } }
        }
      });
    }

    // ТАБЛИЦЯ 1: Перевезення коридором
    const tYr = $("corTblYearFilter")?.value || "";
    const tMo = $("corTblMonthFilter")?.value || "";
    const tPort = $("corTblPortFilter")?.value || "";
    const tQ = ($("corTblSearch")?.value || "").trim().toLowerCase();

    let cargoTbl = cargoAll.filter((r) => {
      if (!matchesYearMonth(r.period, tYr, tMo, "single")) return false;
      if (tPort && r.port_name !== tPort) return false;
      if (tQ && !`${r.period} ${r.port_name} ${r.cluster}`.toLowerCase().includes(tQ)) return false;
      return true;
    });
    cargoTbl = sortItems(cargoTbl, state.corSort);
    const tTot = cargoTbl.reduce((s, r) => s + (Number(r.total_volume) || 0), 0);
    const tGr = cargoTbl.reduce((s, r) => s + (Number(r.grain_volume) || 0), 0);
    const tNon = cargoTbl.reduce((s, r) => s + r.non_grain, 0);
    const tVes = cargoTbl.reduce((s, r) => s + (Number(r.vessels) || 0), 0);

    const cSlice = renderPagedList(cargoTbl, "corCargo", "corCargoPager", renderCorridors);
    if ($("corridorCargoTableBody")) {
      $("corridorCargoTableBody").innerHTML = cSlice.length
        ? cSlice.map((r, idx) => `<tr class="clickable-row" data-cor-idx="${idx}">
            <td>${escapeHtml(r.period)}</td>
            <td class="fw-semibold">${escapeHtml(r.port_name)}</td>
            <td class="text-end tabular-nums fw-bold">${fmtNum(r.total_volume, 1)}</td>
            <td class="text-end tabular-nums">${fmtNum(r.grain_volume, 1)}</td>
            <td class="text-end tabular-nums">${fmtNum(r.non_grain, 1)}</td>
            <td class="text-end tabular-nums">${fmtNum(r.vessels, 0)}</td>
          </tr>`).join("")
        : `<tr><td colspan="6" class="empty-cell">Немає даних про перевезення коридором за обраними фільтрами</td></tr>`;
      $("corridorCargoTableBody").querySelectorAll("tr[data-cor-idx]").forEach((tr) => tr.addEventListener("click", () => openCorridorPortModal(cSlice[Number(tr.getAttribute("data-cor-idx"))])));
    }
    if ($("corridorCargoTableFoot")) {
      $("corridorCargoTableFoot").innerHTML = `<tr class="total-row"><td colspan="2">Разом (${cargoTbl.length})</td><td class="text-end tabular-nums">${fmtNum(tTot, 1)}</td><td class="text-end tabular-nums">${fmtNum(tGr, 1)}</td><td class="text-end tabular-nums">${fmtNum(tNon, 1)}</td><td class="text-end tabular-nums">${fmtNum(tVes, 0)}</td></tr>`;
    }

    // ТАБЛИЦЯ 2: Журнал подій та інцидентів безпеки
    let attacksTbl = attacksForChart.filter((a) => {
      if (atkDeltaMode === "any" && !(Number(a.objects_delta) || Number(a.vessels_delta) || Number(a.casualties_delta))) return false;
      if (atkDeltaMode === "obj" && !(Number(a.objects_delta) > 0)) return false;
      if (atkDeltaMode === "ves" && !(Number(a.vessels_delta) > 0)) return false;
      if (atkDeltaMode === "cas" && !(Number(a.casualties_delta) > 0)) return false;
      if (atkQ && !String(a.event_date || "").toLowerCase().includes(atkQ)) return false;
      return true;
    });
    attacksTbl = sortItems(attacksTbl, state.atkSort);

    const aSlice = renderPagedList(attacksTbl, "attacks", "attacksPager", renderCorridors);
    if ($("attacksTableBody")) {
      $("attacksTableBody").innerHTML = aSlice.length
        ? aSlice.map((a, idx) => `<tr class="clickable-row" data-atk-idx="${idx}">
            <td class="fw-semibold tabular-nums">${escapeHtml(a.event_date)}</td>
            <td class="text-end tabular-nums">${a.objects_total ?? "—"}</td>
            <td class="text-end tabular-nums">${formatDeltaBadge(a.objects_delta)}</td>
            <td class="text-end tabular-nums">${a.vessels_total ?? "—"}</td>
            <td class="text-end tabular-nums">${formatDeltaBadge(a.vessels_delta)}</td>
            <td class="text-end tabular-nums">${a.casualties_total ?? "—"}</td>
            <td class="text-end tabular-nums">${formatDeltaBadge(a.casualties_delta)}</td>
          </tr>`).join("")
        : `<tr><td colspan="7" class="empty-cell">Дані аркуша «Атаки» за обраними фільтрами відсутні.</td></tr>`;
      $("attacksTableBody").querySelectorAll("tr[data-atk-idx]").forEach((tr) => tr.addEventListener("click", () => openAttackDetailModal(aSlice[Number(tr.getAttribute("data-atk-idx"))])));
    }
  }

  // ---------- 11. Концентрація ринку (професійна) ----------
  function renderReports() {
    const year = $("repYear")?.value || "", month = $("repMonth")?.value || "";
    const cluster = $("repCluster")?.value || "", port = $("repPort")?.value || "", dir = $("repDirection")?.value || "";
    const dimType = $("repType")?.value || "operators";
    const tierFilter = $("repTierFilter")?.value || "";
    const rq = ($("repSearchInput")?.value || "").trim().toLowerCase();

    const filterFn = (r) => {
      if (cluster && inferCluster(r.port_name, r.cluster) !== cluster) return false;
      if (port && r.port_name !== port) return false;
      if (dir && r.direction !== dir) return false;
      return true;
    };

    const rows = (state.data?.cargoView || []).filter((r) => matchesYearMonth(r.period, year, month, "single") && filterFn(r));
    const prevBreakdown = computeTruePrevBreakdown(rows, { customFilterFn: filterFn });
    const totalVol = rows.reduce((s, r) => s + (Number(r.volume) || 0), 0);

    const byEntity = {};
    rows.forEach((r) => {
      let key = "", name = "", sub = "", raw_name = "";
      if (dimType === "ports") {
        key = r.port_name || "—"; name = key; sub = inferCluster(key, r.cluster);
      } else if (dimType === "cargos") {
        key = r.cargo_name || r.group_level_1 || "Інше"; raw_name = key;
        name = getDisplayCargoName(key);
        sub = `${r.group_level_1 || "—"} · ${getGroup2OptionLabel(getEffectiveGroup2(r))}`;
      } else {
        const op = r.operator_name || "—", pn = r.port_name || "—";
        key = `${op}||${pn}`; name = op; sub = pn;
      }
      if (!byEntity[key]) byEntity[key] = { key, raw_name, name, port_name: sub, volume: 0, prev_year: 0 };
      byEntity[key].volume += Number(r.volume) || 0;
      if (!prevBreakdown.hasActualPrev) byEntity[key].prev_year += Number(r.prev_year) || 0;
    });

    if (prevBreakdown.hasActualPrev) {
      Object.values(byEntity).forEach((it) => {
        if (dimType === "ports") it.prev_year = prevBreakdown.byPort[it.name] || 0;
        else if (dimType === "cargos") it.prev_year = prevBreakdown.byCargo[it.raw_name] || 0;
        else it.prev_year = prevBreakdown.byOp[it.key] || 0;
      });
    }

    const sortedByVol = Object.values(byEntity).sort((a, b) => b.volume - a.volume);
    let cum = 0;
    const enrichedAll = sortedByVol.map((it, idx) => {
      const share = totalVol > 0 ? (it.volume / totalVol) * 100 : 0;
      cum += share;
      const yoy_pct = it.prev_year > 0 ? ((it.volume - it.prev_year) / it.prev_year) * 100 : null;
      const rank = idx + 1;
      const tier = rank <= 3 ? "top3" : rank <= 5 ? "top5" : "other";
      return { ...it, rank, share, cum, yoy_pct, hhiContrib: share * share, tier };
    });

    const cr3 = enrichedAll.slice(0, 3).reduce((s, o) => s + o.share, 0);
    const cr5 = enrichedAll.slice(0, 5).reduce((s, o) => s + o.share, 0);
    const cr10 = enrichedAll.slice(0, 10).reduce((s, o) => s + o.share, 0);
    const hhi = enrichedAll.reduce((s, o) => s + o.hhiContrib, 0);
    const effN = hhi > 0 ? 10000 / hhi : 0;

    setText("repOpsCount", String(enrichedAll.length));
    setText("repEffOps", `Ефективних конкурентів: ${fmtNum(effN, 1)}`);
    setText("repCr3", `${fmtNum(cr3, 1)}%`);
    setText("repCr3Sub", enrichedAll[0] ? `Лідер: ${enrichedAll[0].name} (${fmtNum(enrichedAll[0].share, 1)}%)` : "Лідер: —");
    setText("repCr5", `${fmtNum(cr5, 1)}%`);
    setText("repCr5Sub", `CR10: ${fmtNum(cr10, 1)}%`);
    setText("repHhi", fmtNum(hhi, 0));
    setText("repHhiDesc", hhi >= 2500 ? "Висока концентрація (монополізація)" : hhi >= 1500 ? "Помірна концентрація ринку" : "Низька концентрація (висока конкуренція)");

    // Графіки концентрації
    const isDark = document.body.classList.contains("theme-dark");
    const top12 = enrichedAll.slice(0, 12);
    makeChart("chartRepPareto", {
      type: "bar",
      data: {
        labels: top12.map((x) => (x.name.length > 20 ? x.name.slice(0, 18) + "…" : x.name)),
        datasets: [
          { type: "bar", label: "Обсяг, тис. т", data: top12.map((x) => x.volume), backgroundColor: "#0b1f3a", borderRadius: 4, yAxisID: "y" },
          { type: "line", label: "Накопичена частка, %", data: top12.map((x) => Number(x.cum.toFixed(1))), borderColor: "#d97706", backgroundColor: "rgba(217,119,6,0.12)", yAxisID: "y1", tension: 0.25 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: {
          y: { position: "left", title: { display: true, text: "тис. т", color: isDark ? "#cbd5e1" : "#334155" }, ticks: { color: isDark ? "#cbd5e1" : "#334155" } },
          y1: { position: "right", min: 0, max: 105, grid: { drawOnChartArea: false }, title: { display: true, text: "Накоп. %", color: isDark ? "#cbd5e1" : "#334155" }, ticks: { color: isDark ? "#cbd5e1" : "#334155" } }
        },
        plugins: { legend: { display: true, position: "top", labels: { color: isDark ? "#e2e8f0" : "#1e293b" } }, datalabels: { display: false } }
      }
    });

    if (state.repChart2Mode === "ports_hhi") {
      const byP = {};
      rows.forEach((r) => {
        const pn = r.port_name || "—", op = r.operator_name || "—";
        if (!byP[pn]) byP[pn] = { total: 0, ops: {} };
        const v = Number(r.volume) || 0;
        byP[pn].total += v;
        byP[pn].ops[op] = (byP[pn].ops[op] || 0) + v;
      });
      const portHhi = Object.entries(byP).map(([pn, obj]) => {
        const val = Object.values(obj.ops).reduce((s, v) => {
          const sh = obj.total > 0 ? (v / obj.total) * 100 : 0;
          return s + sh * sh;
        }, 0);
        return { pn: pn.replace("морський порт", "МП"), hhi: Math.round(val) };
      }).sort((a, b) => b.hhi - a.hhi);
      makeChart("chartRepShare", {
        type: "bar",
        data: {
          labels: portHhi.map((p) => p.pn),
          datasets: [{ label: "Індекс HHI", data: portHhi.map((p) => p.hhi), backgroundColor: portHhi.map((p) => (p.hhi >= 2500 ? "#dc2626" : p.hhi >= 1500 ? "#d97706" : "#059669")), borderRadius: 4 }]
        },
        options: {
          indexAxis: "y", responsive: true, maintainAspectRatio: false,
          layout: { padding: { right: 50 } },
          plugins: { legend: { display: false }, datalabels: barLabelOpts(true) }
        }
      });
    } else {
      const top7 = enrichedAll.slice(0, 7);
      const restVol = enrichedAll.slice(7).reduce((s, x) => s + x.volume, 0);
      const sLabels = [...top7.map((x) => x.name), ...(restVol > 0 ? ["Інші"] : [])];
      const sVals = [...top7.map((x) => x.volume), ...(restVol > 0 ? [restVol] : [])];
      buildFlexibleChart("chartRepShare", sLabels, sVals, sLabels, "doughnut");
    }

    // Таблиця концентрації
    let filtered = enrichedAll.filter((r) => {
      if (tierFilter && r.tier !== tierFilter) return false;
      if (rq && !`${r.name} ${r.port_name}`.toLowerCase().includes(rq)) return false;
      return true;
    });
    filtered = sortItems(filtered, state.repSort);
    const slice = renderPagedList(filtered, "report", "reportPager", renderReports);

    const dimHdr = dimType === "ports" ? "Порт" : dimType === "cargos" ? "Номенклатура вантажу" : "Оператор";
    const subHdr = dimType === "ports" ? "Кластер" : dimType === "cargos" ? "Група" : "Порт";
    const tierBadge = (t) => (t === "top3" ? `<span class="tier-badge tier-top3">Топ-3</span>` : t === "top5" ? `<span class="tier-badge tier-top5">CR5</span>` : `<span class="tier-badge tier-other">Інші</span>`);
    const maxSh = enrichedAll[0]?.share || 1;

    if ($("reportThead") && $("reportTbody")) {
      $("reportThead").innerHTML = `<tr>
        <th class="sortable" data-rep-sort="rank"># <span class="sort-ind">↕</span></th>
        <th class="sortable" data-rep-sort="name">${dimHdr} <span class="sort-ind">↕</span></th>
        <th class="sortable" data-rep-sort="port_name">${subHdr} <span class="sort-ind">↕</span></th>
        <th>Сегмент</th>
        <th class="sortable text-end" data-rep-sort="volume">Обсяг, тис. т <span class="sort-ind">↕</span></th>
        <th class="sortable text-end" data-rep-sort="yoy_pct">YoY, % <span class="sort-ind">↕</span></th>
        <th class="sortable text-end" data-rep-sort="share">Частка, % <span class="sort-ind">↕</span></th>
        <th class="sortable text-end" data-rep-sort="cum">Накоп., % <span class="sort-ind">↕</span></th>
        <th class="sortable text-end" data-rep-sort="hhiContrib">Внесок HHI <span class="sort-ind">↕</span></th>
      </tr>`;

      $("reportThead").querySelectorAll("th[data-rep-sort]").forEach((th) => th.addEventListener("click", () => {
        const key = th.getAttribute("data-rep-sort");
        if (state.repSort.key === key) state.repSort.dir = state.repSort.dir === "asc" ? "desc" : "asc";
        else state.repSort = { key, dir: key === "name" || key === "port_name" || key === "rank" ? "asc" : "desc" };
        renderReports();
      }));

      $("reportTbody").innerHTML = slice.length
        ? slice.map((r, idx) => {
            const yoyCls = r.yoy_pct == null ? "" : r.yoy_pct >= 0 ? "delta-pos" : "delta-neg";
            const yoyTxt = r.yoy_pct == null ? "—" : `${r.yoy_pct >= 0 ? "+" : ""}${fmtNum(r.yoy_pct, 1)}%`;
            const barW = Math.max(3, Math.round((r.share / maxSh) * 100));
            return `<tr class="clickable-row" data-rep-idx="${idx}">
              <td>${r.rank}</td>
              <td class="fw-semibold">${escapeHtml(r.name)}</td>
              <td>${escapeHtml(r.port_name)}</td>
              <td>${tierBadge(r.tier)}</td>
              <td class="text-end tabular-nums">${fmtNum(r.volume)}</td>
              <td class="text-end tabular-nums ${yoyCls}">${yoyTxt}</td>
              <td class="text-end tabular-nums"><span class="mini-bar-track"><span class="mini-bar-fill" style="width:${barW}%"></span></span>${fmtNum(r.share, 2)}%</td>
              <td class="text-end tabular-nums">${fmtNum(r.cum, 1)}%</td>
              <td class="text-end tabular-nums text-muted">${fmtNum(r.hhiContrib, 1)}</td>
            </tr>`;
          }).join("")
        : `<tr><td colspan="9" class="empty-cell">Немає даних для звіту</td></tr>`;

      $("reportTbody").querySelectorAll("tr[data-rep-idx]").forEach((tr) => tr.addEventListener("click", () => openConcentrationItemModal(slice[Number(tr.getAttribute("data-rep-idx"))], dimType, rows)));

      if ($("reportTfoot")) {
        const filtVol = filtered.reduce((s, r) => s + r.volume, 0);
        const filtSh = filtered.reduce((s, r) => s + r.share, 0);
        const filtHhi = filtered.reduce((s, r) => s + r.hhiContrib, 0);
        $("reportTfoot").innerHTML = `<tr class="total-row"><td colspan="4">Разом (${filtered.length})</td><td class="text-end tabular-nums">${fmtNum(filtVol)}</td><td class="text-end">—</td><td class="text-end tabular-nums">${fmtNum(filtSh, 2)}%</td><td class="text-end">—</td><td class="text-end tabular-nums">${fmtNum(filtHhi, 0)}</td></tr>`;
      }
    }
  }

  // ---------- 12. Календар і Довідники ----------
  function loadPlannerTasks() { try { return JSON.parse(localStorage.getItem(PLANNER_KEY) || "[]"); } catch (_) { return []; } }
  function savePlannerTasks(tasks) { try { localStorage.setItem(PLANNER_KEY, JSON.stringify(tasks)); } catch (_) {} }

  function buildCalendarEventsMap() {
    const map = {};
    const addEv = (dateStr, ev) => { if (dateStr && /^\d{4}-\d{2}-\d{2}/.test(dateStr)) { const d = dateStr.slice(0, 10); (map[d] ||= []).push(ev); } };
    uniqueSorted((state.data?.cargoView || []).map((r) => r.period)).forEach((p) => addEv(`${p}-01`, { title: `Звіт 23-м (${p})`, kind: "done", system: true }));
    (state.data?.corridorsAttacks || []).forEach((a) => addEv(a.event_date, { title: `Інцидент безпеки (Δоб'єктів: ${a.objects_delta ?? 0})`, kind: "danger", system: true }));
    const callsByDay = {};
    (state.data?.shipCalls || []).forEach((s) => { const d = s.arrival_ts ? String(s.arrival_ts).slice(0, 10) : ""; if (d) callsByDay[d] = (callsByDay[d] || 0) + 1; });
    Object.entries(callsByDay).forEach(([d, cnt]) => addEv(d, { title: `Суднозаходи (Ф12): ${cnt}`, kind: "done", system: true }));
    loadPlannerTasks().forEach((t) => addEv(t.date, t));
    return map;
  }

  function renderCalendar() {
    const grid = $("calGridContainer");
    if (!grid) return;
    const yr = state.calMonth.getFullYear(), mo = state.calMonth.getMonth();
    const monthNames = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];
    setText("calMonthTitle", `${monthNames[mo]} ${yr}`);

    const evMap = buildCalendarEventsMap();
    const firstDay = new Date(yr, mo, 1);
    const startOffset = (firstDay.getDay() + 6) % 7;
    const startDate = new Date(yr, mo, 1 - startOffset);
    const todayIso = toIsoDate(new Date());

    const hdrs = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"].map((h) => `<div class="cal-hdr">${h}</div>`);
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i);
      const iso = toIsoDate(cur), evs = evMap[iso] || [];
      const evHtml = evs.slice(0, 2).map((e) => `<div class="cal-ev cal-ev-${escapeHtml(e.kind || "plan")}" title="${escapeHtml(e.title)}">${escapeHtml(e.title)}</div>`).join("") + (evs.length > 2 ? `<div class="small text-muted fw-semibold">+ ще ${evs.length - 2}</div>` : "");
      cells.push(`<div class="cal-day${cur.getMonth() !== mo ? " other-month" : ""}${iso === todayIso ? " is-today" : ""}${iso === state.calSelectedDate ? " is-selected" : ""}" data-cal-date="${iso}"><div class="cal-day-num"><span>${cur.getDate()}</span>${evs.length ? `<span class="badge bg-light text-dark border">${evs.length}</span>` : ""}</div>${evHtml}</div>`);
    }
    grid.innerHTML = hdrs.join("") + cells.join("");
    grid.querySelectorAll("[data-cal-date]").forEach((el) => el.addEventListener("click", () => { state.calSelectedDate = el.getAttribute("data-cal-date"); renderCalendar(); }));

    setText("calSelectedDateLabel", state.calSelectedDate);
    const list = $("calDayEventsList");
    if (!list) return;
    const dayEvs = evMap[state.calSelectedDate] || [];
    list.innerHTML = dayEvs.length
      ? dayEvs.map((ev) => `<div class="p-2 rounded border d-flex justify-content-between align-items-start gap-2"><div><span class="cal-ev cal-ev-${escapeHtml(ev.kind || "plan")} d-inline-block mb-1">${ev.system ? "Система" : "Планувальник"}</span><div class="small fw-semibold">${escapeHtml(ev.title)}</div></div>${ev.system ? "" : `<div class="btn-group btn-group-sm"><button type="button" class="btn btn-outline-success cal-toggle-task" data-task-id="${escapeHtml(ev.id)}">✓</button><button type="button" class="btn btn-outline-danger cal-del-task" data-task-id="${escapeHtml(ev.id)}">✕</button></div>`}</div>`).join("")
      : `<div class="text-muted small p-3 text-center border rounded">На цю дату подій немає. Додайте нагадування вище.</div>`;

    list.querySelectorAll(".cal-toggle-task").forEach((b) => b.addEventListener("click", () => {
      const id = b.getAttribute("data-task-id");
      savePlannerTasks(loadPlannerTasks().map((t) => (t.id === id ? { ...t, kind: t.kind === "done" ? "plan" : "done" } : t)));
      renderCalendar();
    }));
    list.querySelectorAll(".cal-del-task").forEach((b) => b.addEventListener("click", () => {
      savePlannerTasks(loadPlannerTasks().filter((t) => t.id !== b.getAttribute("data-task-id")));
      renderCalendar();
    }));
  }

  function renderDirectories() {
    renderCalendar();
    const q = ($("dirSearchInput")?.value || "").trim().toLowerCase();
    const dPort = $("dirPortFilter")?.value || "";
    const dPeriod = $("dirPeriodFilter")?.value || "";

    const allPeriods = uniqueSorted((state.data?.cargoView || []).map((r) => r.period));
    setText("dirKpiPeriods", String(allPeriods.length));
    setText("dirKpiOps", String((state.data?.operators || []).length));
    setText("dirKpiNotes", String((state.data?.notes || []).length));
    setText("dirKpiTasks", String(loadPlannerTasks().length));

    let notes = (state.data?.notes || []).filter((n) => (!dPort || n.port_name === dPort) && (!dPeriod || n.period === dPeriod) && (!q || `${n.period} ${n.port_name} ${n.operator_name} ${n.reasons} ${n.actions}`.toLowerCase().includes(q)));
    notes = sortItems(notes, state.noteSort);
    const nSlice = renderPagedList(notes, "notes", "notesPager", renderDirectories);
    if ($("notesTableBody")) {
      $("notesTableBody").innerHTML = nSlice.length
        ? nSlice.map((n, idx) => `<tr class="clickable-row" data-note-idx="${idx}">
            <td><span class="badge bg-light text-dark border">${escapeHtml(n.period)}</span></td>
            <td>${escapeHtml(n.port_name)}</td>
            <td class="fw-semibold">${escapeHtml(n.operator_name)}</td>
            <td><div class="note-preview" title="${escapeHtml(n.reasons || "")}">${escapeHtml(n.reasons || "—")}</div></td>
            <td><div class="note-preview" title="${escapeHtml(n.actions || "")}">${escapeHtml(n.actions || "—")}</div></td>
          </tr>`).join("")
        : `<tr><td colspan="5" class="empty-cell">Пояснення операторів відсутні</td></tr>`;
      $("notesTableBody").querySelectorAll("tr[data-note-idx]").forEach((tr) => tr.addEventListener("click", () => openNoteDetailModal(nSlice[Number(tr.getAttribute("data-note-idx"))])));
    }

    const opVolMap = {};
    (state.data?.cargoView || []).forEach((r) => {
      const op = r.operator_name || "";
      if (op) opVolMap[op] = (opVolMap[op] || 0) + (Number(r.volume) || 0);
    });
    let ops = (state.data?.operators || [])
      .map((o) => ({ ...o, total_vol: opVolMap[o.canonical_name] ?? opVolMap[o.raw_name] ?? 0 }))
      .filter((o) => (!dPort || o.port_name === dPort) && (!q || `${o.raw_name} ${o.canonical_name} ${o.port_name} ${o.ownership_type}`.toLowerCase().includes(q)));
    ops = sortItems(ops, state.opDictSort);
    const oSlice = renderPagedList(ops, "opsDict", "opsDictPager", renderDirectories);
    if ($("operatorsDictBody")) {
      $("operatorsDictBody").innerHTML = oSlice.length
        ? oSlice.map((o, i) => `<tr class="clickable-row" data-opdict-idx="${i}">
            <td class="text-muted tabular-nums">${o.id ?? i + 1}</td>
            <td>${escapeHtml(o.raw_name)}</td>
            <td class="fw-semibold">${escapeHtml(o.canonical_name)}</td>
            <td>${escapeHtml(o.port_name || "—")}</td>
            <td><span class="badge bg-light text-dark border">${escapeHtml(o.ownership_type || "Не визначено")}</span></td>
            <td class="text-end tabular-nums fw-semibold">${fmtNum(o.total_vol, 1)}</td>
          </tr>`).join("")
        : `<tr><td colspan="6" class="empty-cell">Довідник порожній</td></tr>`;
      $("operatorsDictBody").querySelectorAll("tr[data-opdict-idx]").forEach((tr) => tr.addEventListener("click", () => openOpDictModal(oSlice[Number(tr.getAttribute("data-opdict-idx"))])));
    }

    if ($("periodsSummaryBody")) {
      const byP = {};
      (state.data?.cargoView || []).forEach((r) => {
        const k = r.period || "—";
        const p = (byP[k] ||= { period: k, count: 0, vol: 0, ports: new Set(), ops: new Set(), calls: 0, berths: 0 });
        p.count += 1; p.vol += Number(r.volume) || 0;
        if (r.port_name) p.ports.add(r.port_name);
        if (r.operator_name) p.ops.add(r.operator_name);
      });
      (state.data?.shipCalls || []).forEach((s) => { const k = s.period || "—"; (byP[k] ||= { period: k, count: 0, vol: 0, ports: new Set(), ops: new Set(), calls: 0, berths: 0 }).calls += 1; });
      (state.data?.cargoByBerth || []).forEach((b) => { const k = b.period || "—"; (byP[k] ||= { period: k, count: 0, vol: 0, ports: new Set(), ops: new Set(), calls: 0, berths: 0 }).berths += 1; });
      const list = Object.values(byP).sort((a, b) => String(b.period).localeCompare(String(a.period)));
      const maxVol = list.length ? Math.max(...list.map((x) => x.vol), 1) : 1;

      $("periodsSummaryBody").innerHTML = list.length
        ? list.map((p, idx) => {
            const barW = Math.max(4, Math.round((p.vol / maxVol) * 100));
            return `<tr class="clickable-row" data-p-idx="${idx}">
              <td class="fw-semibold">${escapeHtml(p.period)}</td>
              <td class="text-end tabular-nums">${p.count}</td>
              <td class="text-end tabular-nums"><span class="mini-bar-track"><span class="mini-bar-fill" style="width:${barW}%"></span></span>${fmtNum(p.vol)}</td>
              <td class="text-end tabular-nums">${p.ports.size} / ${p.ops.size}</td>
              <td class="text-end tabular-nums">${p.calls ? `<span class="badge bg-success">${p.calls}</span>` : "0"}</td>
              <td class="text-end tabular-nums">${p.berths ? `<span class="badge bg-info text-dark">${p.berths}</span>` : "0"}</td>
            </tr>`;
          }).join("")
        : `<tr><td colspan="6" class="empty-cell">Періоди відсутні</td></tr>`;
      $("periodsSummaryBody").querySelectorAll("tr[data-p-idx]").forEach((tr) => tr.addEventListener("click", () => openPeriodSummaryModal(list[Number(tr.getAttribute("data-p-idx"))])));
    }
  }

  function navigate(page) {
    state.currentPage = page || "dashboard";
    $$(".page").forEach((p) => { const on = p.id === `page-${state.currentPage}`; p.classList.toggle("active", on); p.style.display = on ? "" : "none"; });
    $$(".nav-btn").forEach((btn) => btn.classList.toggle("active", btn.getAttribute("data-page") === state.currentPage));
    if (state.currentPage === "dashboard") refreshDashboard();
    else if (state.currentPage === "berths") renderBerths();
    else if (state.currentPage === "corridors") renderCorridors();
    else if (state.currentPage === "reports") renderReports();
    else if (state.currentPage === "directories") renderDirectories();
    else if (state.currentPage === "matrix") renderMatrix();
  }

  function updateStatusBadge() {
    if ($("dbStatusBadge") && state.data) $("dbStatusBadge").textContent = state.data.source === "supabase" ? "Supabase (online)" : "Демо / локальний";
    if ($("lastSyncBadge")) $("lastSyncBadge").textContent = `Оновлено: ${new Date().toLocaleTimeString("uk-UA")}`;
  }

  function wireImport() {
    const dropzone = $("importDropzone"), fileInput = $("xlsxFileInput"), log = $("importLog"), queueBody = $("importQueueBody");
    const setProgress = (pct, text) => {
      if ($("importProgressBar")) $("importProgressBar").style.width = `${pct}%`;
      setText("importProgressPct", `${pct}%`);
      if (text) setText("importProgressText", text);
    };
    const logMsg = (msg, kind) => {
      if (!log) return;
      const line = document.createElement("div");
      line.textContent = msg;
      if (kind === "err") line.style.color = "#fca5a5"; else if (kind === "ok") line.style.color = "#86efac"; else if (kind === "warn") line.style.color = "#fde68a";
      log.appendChild(line); log.scrollTop = log.scrollHeight;
    };

    const handleFiles = async (fileList, autoSave) => {
      const files = Array.from(fileList || []);
      if (!files.length) { log.textContent = "Оберіть файли .xlsx."; return; }
      if (typeof window.ExcelParserJS === "undefined" || typeof XLSX === "undefined") { log.textContent = "Парсер Excel не завантажений."; return; }
      log.innerHTML = ""; queueBody.innerHTML = "";
      const includePrev = $("includePrevYearChk")?.checked !== false;
      const results = [];
      let ready = 0, skipped = 0, totalRows = 0;

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setProgress(Math.round(((i + 1) / files.length) * (autoSave ? 45 : 100)), `Розбір ${file.name}...`);
        try {
          const result = await window.ExcelParserJS.parseExcelFile(file, includePrev);
          const nRec = (result.records?.length || 0) + (result.form13Records?.length || 0) + (result.corridors?.cargo?.length || 0) + (result.corridors?.vessels?.length || 0) + (result.corridors?.attacks?.length || 0) + (result.vessels?.length || 0);
          const warns = result.warnings || [];
          const rowIdx = results.length;
          if (result.skipped) {
            skipped += 1; results.push({ fileName: file.name, skipped: true, result });
            queueBody.innerHTML += `<tr class="clickable-row" data-imp-idx="${rowIdx}"><td class="small">${escapeHtml(file.name)}</td><td><span class="badge bg-secondary">${escapeHtml(result.fileType || "—")}</span></td><td class="text-end">0</td><td><span class="badge bg-warning text-dark">Пропущено</span></td></tr>`;
            warns.forEach((w) => logMsg(`↷ ${w}`, "warn"));
          } else {
            ready += 1; totalRows += nRec; results.push({ fileName: file.name, result });
            queueBody.innerHTML += `<tr class="clickable-row" data-imp-idx="${rowIdx}"><td class="small fw-semibold">${escapeHtml(file.name)}</td><td><span class="badge bg-primary">${escapeHtml(result.fileType || "?")}</span></td><td class="text-end tabular-nums">${nRec}</td><td><span class="badge bg-success">Готово</span></td></tr>`;
            logMsg(`✓ ${file.name} (${result.fileType}): ${nRec} записів`, "ok");
            warns.slice(0, 4).forEach((w) => logMsg(`  ! ${w}`, "warn"));
          }
        } catch (err) {
          queueBody.innerHTML += `<tr><td class="small">${escapeHtml(file.name)}</td><td>—</td><td class="text-end">0</td><td><span class="badge bg-danger">Помилка</span></td></tr>`;
          logMsg(`✗ ${file.name}: ${err?.message || err}`, "err");
        }
      }

      queueBody.querySelectorAll("tr[data-imp-idx]").forEach((tr) => tr.addEventListener("click", () => {
        const item = results[Number(tr.getAttribute("data-imp-idx"))];
        if (!item) return;
        const w = item.result?.warnings || [];
        openDetailModal(
          `Деталі розбору: ${item.fileName}`,
          `<p class="small">Тип файлу: <b>${escapeHtml(item.result?.fileType || "—")}</b> · Статус: <b>${item.skipped ? "Пропущено" : "Готово"}</b></p>` +
          (w.length ? `<ul class="small mb-0">${w.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>` : `<p class="small text-muted mb-0">Попереджень немає.</p>`)
        );
      }));

      setText("impStatTotal", String(files.length)); setText("impStatReady", String(ready)); setText("impStatSkip", String(skipped)); setText("impStatRows", String(totalRows));
      if (!autoSave) { setProgress(100, "Перевірку завершено"); return; }

      const sb = window.supabaseClient || window.sbClient;
      if (!sb?.hasValidCredentials?.()) { logMsg("Supabase не налаштовано.", "err"); return; }
      try {
        await sb.saveParsedBatch(results, (msg, kind, done, tot) => { logMsg(msg, kind); if (tot > 0) setProgress(45 + Math.round((done / tot) * 55), msg); });
        state.data = await window.DataPortDB.loadAllData();
        populateFilterControls();
        navigate(state.currentPage || "dashboard");
        setProgress(100, "Успішно збережено в Supabase");
      } catch (e) { logMsg(`Помилка запису: ${e?.message || e}`, "err"); setProgress(100, "Помилка запису"); }
    };

    dropzone?.addEventListener("dragover", (e) => { e.preventDefault(); dropzone.classList.add("is-dragover"); });
    dropzone?.addEventListener("dragleave", () => dropzone.classList.remove("is-dragover"));
    dropzone?.addEventListener("drop", (e) => { e.preventDefault(); dropzone.classList.remove("is-dragover"); if (e.dataTransfer?.files?.length && fileInput) { fileInput.files = e.dataTransfer.files; handleFiles(fileInput.files, false); } });
    fileInput?.addEventListener("change", () => handleFiles(fileInput.files, false));
    $("previewOnlyBtn")?.addEventListener("click", () => handleFiles(fileInput?.files, false));
    $("parseAndSaveBtn")?.addEventListener("click", () => handleFiles(fileInput?.files, true));
    $("reloadFromDbBtn")?.addEventListener("click", async () => {
      log.innerHTML = ""; logMsg("Оновлення даних із Supabase...");
      try { state.data = await window.DataPortDB.loadAllData(); populateFilterControls(); navigate(state.currentPage || "dashboard"); logMsg("Дані оновлено.", "ok"); }
      catch (e) { logMsg("Помилка: " + (e?.message || e), "err"); }
    });
  }

  function tableToRows(tableId) {
    const tbl = $(tableId);
    if (!tbl) return [];
    const headers = Array.from(tbl.querySelectorAll("thead th")).map((th) => th.textContent.replace(/[↕↑↓]/g, "").trim());
    const rows = [];
    tbl.querySelectorAll("tbody tr").forEach((tr) => {
      const tds = Array.from(tr.querySelectorAll("td"));
      if (tds.length !== headers.length) return;
      const obj = {}; tds.forEach((td, i) => { obj[headers[i] || `col_${i}`] = td.textContent.trim(); }); rows.push(obj);
    });
    return rows;
  }

  function openWordBuilderModal() {
    const modalEl = $("wordBuilderModal");
    if (!modalEl || !window.bootstrap) { window.PortReportsJS?.exportExecutiveWord(computeFullContext(applyFilters())); return; }
    new window.bootstrap.Modal(modalEl).show();
  }

  async function copyMinistryBrief() {
    const ctx = computeFullContext(applyFilters());
    const yoyTxt = ctx.kpi.yoyPct == null ? "—" : `${ctx.kpi.yoyPct >= 0 ? "+" : ""}${fmtNum(ctx.kpi.yoyPct, 1)}%`;
    const topPorts = ctx.ports.slice(0, 3).map((p) => `• ${p.port_name}: ${fmtNum(p.volume, 1)} тис. т (${fmtNum(p.share, 1)}%)`).join("\n");
    const text = [
      `Зведення ДМВВТ (${ctx.sliceLabel})`,
      `• Вантажообіг: ${fmtNum(ctx.kpi.volume)} тис. т (YoY: ${yoyTxt})`,
      `• Суднозаходи: ${fmtNum(ctx.kpi.vessels, 0)} од. · Частка експорту: ${fmtNum(ctx.kpi.exportShare, 1)}%`,
      `• Контейнери: ${fmtNum(ctx.kpi.teu, 0)} TEU`,
      `• Лідер серед операторів: ${ctx.operators[0]?.operator_name || "—"} (${fmtNum(ctx.operators[0]?.share, 1)}%)`,
      "Топ порти:", topPorts
    ].join("\n");
    try { await navigator.clipboard.writeText(text); showNotice("Коротке зведення для доповіді скопійовано в буфер обміну."); setTimeout(() => showNotice(""), 4000); }
    catch (_) { alert(text); }
  }

  async function bootApp() {
    showApp(); showNotice("");
    try { state.data = await window.DataPortDB.loadAllData(); }
    catch (e) {
      showNotice(e?.message || "Помилка завантаження даних із Supabase.");
      state.data = { source: "demo", cargoView: (window.DEMO_DATA || {}).cargo || [], portVessels: [], notes: [], operators: [], corridorsCargo: [], corridorsVessels: [], corridorsAttacks: [], shipCalls: [], cargoByBerth: [] };
    }
    const latestP = getLatestPeriod(state.data.cargoView || []);
    if (latestP && !state.filters.year && !state.filters.month) {
      state.filters.year = latestP.slice(0, 4);
      state.filters.month = latestP.slice(5, 7);
    }
    populateFilterControls();
    navigate("dashboard");
  }

  function wireEvents() {
    const savedTheme = localStorage.getItem(THEME_KEY) || "theme-ministry";
    document.body.className = savedTheme;
    if ($("themeSelect")) $("themeSelect").value = savedTheme;

    $("skipSplashBtn")?.addEventListener("click", () => { if (window.DataPortDB.hasSession()) bootApp(); else showAuth(); });
    $("loginForm")?.addEventListener("submit", handleLogin);
    $("toggleLoginPwd")?.addEventListener("click", () => { const inp = $("accessPassword"); if (inp) inp.type = inp.type === "password" ? "text" : "password"; });
    $("logoutBtn")?.addEventListener("click", handleLogout);

    $$(".nav-btn").forEach((btn) => btn.addEventListener("click", () => navigate(btn.getAttribute("data-page"))));
    ["dashYear", "dashMonth", "dashPort", "dashCluster", "dashDirection", "dashCargoGroup"].forEach((id) => $(id)?.addEventListener("change", () => { readDashFilters(); refreshDashboard(); }));

    $("horizonPortQuickSelect")?.addEventListener("change", (e) => {
      state.filters.port = e.target.value || "";
      if ($("dashPort")) $("dashPort").value = state.filters.port;
      state.pages.dashOps.page = 1;
      refreshDashboard();
    });
    $$("[data-horizon-mode]").forEach((btn) => btn.addEventListener("click", () => {
      $$("[data-horizon-mode]").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      state.horizonMode = btn.getAttribute("data-horizon-mode") || "all";
      renderPortHorizonGrid(applyFilters());
    }));

    $$("[data-period-mode]").forEach((btn) => btn.addEventListener("click", () => {
      $$("[data-period-mode]").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      state.periodMode = btn.getAttribute("data-period-mode") || "single";
      if (state.periodMode !== "all" && !state.filters.year) {
        const latestY = getLatestYear(state.data?.cargoView || []);
        if (latestY && $("dashYear")) { state.filters.year = latestY; $("dashYear").value = latestY; }
      }
      refreshDashboard();
    }));

    $$("[data-chart-type]").forEach((btn) => btn.addEventListener("click", () => {
      const [group, type] = (btn.getAttribute("data-chart-type") || "").split(":");
      if (!group || !type) return;
      state.chartTypes[group] = type;
      btn.closest(".psm-chart-switcher")?.querySelectorAll(".psm-chart-switcher__btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      renderCharts(applyFilters());
    }));

    $$(".kpi-card[data-kpi-action]").forEach((card) => card.addEventListener("click", () => {
      const act = card.getAttribute("data-kpi-action");
      if (act === "berths") navigate("berths");
      else if (act === "matrix") navigate("matrix");
      else if (act === "reports") navigate("reports");
      else if (act === "export") { const next = state.filters.direction === "Експорт" ? "" : "Експорт"; state.filters.direction = next; if ($("dashDirection")) $("dashDirection").value = next; refreshDashboard(); }
      else if (act === "teu") { navigate("matrix"); if ($("matUnit")) { $("matUnit").value = "TEU"; renderMatrix(); } }
      else if (act === "reset") { state.crossFilters = { operator: "", cargo: "" }; refreshDashboard(); }
    }));

    $("globalQuickSearch")?.addEventListener("input", (e) => { state.quickSearch = String(e.target.value || "").trim(); state.pages.dashOps.page = 1; if (state.currentPage === "dashboard") refreshDashboard(); });
    ["opsSearchInput", "opsPortFilter", "opsYoyFilter"].forEach((id) => $(id)?.addEventListener(id === "opsSearchInput" ? "input" : "change", () => { state.pages.dashOps.page = 1; renderOperatorsTable(state.filteredCargo); }));

    $("dashOperatorsTable")?.querySelectorAll("th.sortable").forEach((th) => th.addEventListener("click", () => {
      const key = th.getAttribute("data-sort");
      if (state.opSort.key === key) state.opSort.dir = state.opSort.dir === "asc" ? "desc" : "asc";
      else state.opSort = { key, dir: key === "operator_name" || key === "port_name" ? "asc" : "desc" };
      renderOperatorsTable(state.filteredCargo);
    }));

    // Форми 12 і 13
    $("berthPort")?.addEventListener("change", () => {
      const p = $("berthPort").value || "";
      if ($("callsPortFilter")) $("callsPortFilter").value = p;
      if ($("berthsPortFilter")) $("berthsPortFilter").value = p;
      populateBerthsCascadingFilters();
      state.pages.berths.page = 1; state.pages.calls.page = 1;
      renderBerths();
    });
    ["berthYear", "berthMonth", "callsPortFilter", "callsCargoGroupFilter", "berthsPortFilter", "berthsBerthFilter"].forEach((id) => {
      $(id)?.addEventListener("change", () => {
        populateBerthsCascadingFilters();
        state.pages.berths.page = 1; state.pages.calls.page = 1;
        renderBerths();
      });
    });
    ["berthCargo", "callsFlagFilter", "callsCargoFilter", "callsSearchInput", "berthsOpFilter", "berthsCargoFilter", "berthsSearchInput"].forEach((id) => {
      $(id)?.addEventListener(/Search|berthCargo/.test(id) ? "input" : "change", () => {
        state.pages.berths.page = 1; state.pages.calls.page = 1;
        renderBerths();
      });
    });
    $("shipCallsTable")?.querySelectorAll("th[data-call-sort]").forEach((th) => th.addEventListener("click", () => {
      const key = th.getAttribute("data-call-sort");
      if (state.callSort.key === key) state.callSort.dir = state.callSort.dir === "asc" ? "desc" : "asc";
      else state.callSort = { key, dir: key === "dwt" || key === "tonnage" ? "desc" : "asc" };
      renderBerths();
    }));
    $("berthCargoTable")?.querySelectorAll("th[data-berth-sort]").forEach((th) => th.addEventListener("click", () => {
      const key = th.getAttribute("data-berth-sort");
      if (state.berthSort.key === key) state.berthSort.dir = state.berthSort.dir === "asc" ? "desc" : "asc";
      else state.berthSort = { key, dir: key === "volume" ? "desc" : "asc" };
      renderBerths();
    }));

    // Матриця
    ["matYear", "matMonth", "matUnit", "matRowDim", "matColDim", "matHeatmapChk"].forEach((id) => $(id)?.addEventListener("change", () => { state.pages.olap.page = 1; renderMatrix(); }));
    $("olapSearchInput")?.addEventListener("input", () => { state.pages.olap.page = 1; renderMatrix(); });
    ["matVesselsPeriodFilter", "matVesselsPortFilter", "matVesselsFlagFilter", "matVesselsSearch"].forEach((id) => $(id)?.addEventListener(id === "matVesselsSearch" ? "input" : "change", () => { state.pages.matVessels.page = 1; renderMatrixVessels(); }));
    $("matVesselsTable")?.querySelectorAll("th[data-mat-vsort]").forEach((th) => th.addEventListener("click", () => {
      const key = th.getAttribute("data-mat-vsort");
      if (state.matVSort.key === key) state.matVSort.dir = state.matVSort.dir === "asc" ? "desc" : "asc";
      else state.matVSort = { key, dir: key === "dwt" ? "desc" : "asc" };
      renderMatrixVessels();
    }));

    // Коридори та безпека
    ["corYear", "corMonth", "corCluster", "corPort", "corHideEmptyChk", "corTblYearFilter", "corTblMonthFilter", "corTblPortFilter", "attacksYearFilter", "attacksMonthFilter", "attacksDeltaFilter"].forEach((id) => {
      $(id)?.addEventListener("change", () => { state.pages.attacks.page = 1; state.pages.corCargo.page = 1; renderCorridors(); });
    });
    ["corTblSearch", "attacksSearch"].forEach((id) => $(id)?.addEventListener("input", () => { state.pages.attacks.page = 1; state.pages.corCargo.page = 1; renderCorridors(); }));

    $$("[data-cor-group]").forEach((btn) => btn.addEventListener("click", () => {
      $$("[data-cor-group]").forEach((b) => b.classList.toggle("is-active", b === btn));
      state.corridorUi.groupBy = btn.getAttribute("data-cor-group") || "month";
      renderCorridors();
    }));
    $$("[data-cor-cargo-mode]").forEach((btn) => btn.addEventListener("click", () => {
      $$("[data-cor-cargo-mode]").forEach((b) => b.classList.toggle("is-active", b === btn));
      state.corridorUi.cargoMode = btn.getAttribute("data-cor-cargo-mode") || "stacked";
      renderCorridors();
    }));
    $$("[data-cor-scale]").forEach((btn) => btn.addEventListener("click", () => {
      $$("[data-cor-scale]").forEach((b) => b.classList.toggle("is-active", b === btn));
      state.corridorUi.scale = btn.getAttribute("data-cor-scale") || "linear";
      renderCorridors();
    }));
    $$("[data-cor-atk-mode]").forEach((btn) => btn.addEventListener("click", () => {
      $$("[data-cor-atk-mode]").forEach((b) => b.classList.toggle("is-active", b === btn));
      state.corridorUi.atkMode = btn.getAttribute("data-cor-atk-mode") || "delta";
      renderCorridors();
    }));
    $("corridorCargoTable")?.querySelectorAll("th[data-cor-sort]").forEach((th) => th.addEventListener("click", () => {
      const key = th.getAttribute("data-cor-sort");
      if (state.corSort.key === key) state.corSort.dir = state.corSort.dir === "asc" ? "desc" : "asc";
      else state.corSort = { key, dir: key === "port_name" || key === "period" ? "desc" : "desc" };
      renderCorridors();
    }));
    $("attacksTable")?.querySelectorAll("th[data-atk-sort]").forEach((th) => th.addEventListener("click", () => {
      const key = th.getAttribute("data-atk-sort");
      if (state.atkSort.key === key) state.atkSort.dir = state.atkSort.dir === "asc" ? "desc" : "asc";
      else state.atkSort = { key, dir: "desc" };
      renderCorridors();
    }));

    // Концентрація ринку
    ["repYear", "repMonth", "repCluster", "repPort", "repDirection", "repType", "repTierFilter", "repSearchInput"].forEach((id) => {
      $(id)?.addEventListener(id === "repSearchInput" ? "input" : "change", () => { state.pages.report.page = 1; renderReports(); });
    });
    $$("[data-rep-chart2]").forEach((btn) => btn.addEventListener("click", () => {
      $$("[data-rep-chart2]").forEach((b) => b.classList.toggle("is-active", b === btn));
      state.repChart2Mode = btn.getAttribute("data-rep-chart2") || "doughnut";
      renderReports();
    }));

    // Довідники та планувальник
    $$(".subtab-btn[data-subtab]").forEach((btn) => btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-subtab");
      $$(".subtab-btn").forEach((b) => { const on = b === btn; b.classList.toggle("active", on); b.classList.toggle("btn-primary", on); b.classList.toggle("btn-outline-secondary", !on); });
      $$(".subtab-panel").forEach((p) => p.classList.toggle("active", p.id === target));
    }));
    ["dirSearchInput", "dirPortFilter", "dirPeriodFilter"].forEach((id) => $(id)?.addEventListener(id === "dirSearchInput" ? "input" : "change", () => { state.pages.notes.page = 1; state.pages.opsDict.page = 1; renderDirectories(); }));
    $("notesTable")?.querySelectorAll("th[data-note-sort]").forEach((th) => th.addEventListener("click", () => {
      const key = th.getAttribute("data-note-sort");
      if (state.noteSort.key === key) state.noteSort.dir = state.noteSort.dir === "asc" ? "desc" : "asc";
      else state.noteSort = { key, dir: key === "period" ? "desc" : "asc" };
      renderDirectories();
    }));
    $("operatorsDictTable")?.querySelectorAll("th[data-opdict-sort]").forEach((th) => th.addEventListener("click", () => {
      const key = th.getAttribute("data-opdict-sort");
      if (state.opDictSort.key === key) state.opDictSort.dir = state.opDictSort.dir === "asc" ? "desc" : "asc";
      else state.opDictSort = { key, dir: key === "total_vol" ? "desc" : "asc" };
      renderDirectories();
    }));

    $("calPrevBtn")?.addEventListener("click", () => { state.calMonth = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() - 1, 1); renderCalendar(); });
    $("calNextBtn")?.addEventListener("click", () => { state.calMonth = new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() + 1, 1); renderCalendar(); });
    $("calTodayBtn")?.addEventListener("click", () => { const now = new Date(); state.calMonth = new Date(now.getFullYear(), now.getMonth(), 1); state.calSelectedDate = toIsoDate(now); renderCalendar(); });
    $("calAddTaskForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const title = ($("calTaskTitle")?.value || "").trim(), kind = $("calTaskType")?.value || "plan";
      if (!title) return;
      const tasks = loadPlannerTasks(); tasks.push({ id: String(Date.now()), date: state.calSelectedDate, title, kind, system: false });
      savePlannerTasks(tasks); if ($("calTaskTitle")) $("calTaskTitle").value = ""; renderCalendar();
    });

    $("resetAllFiltersBtn")?.addEventListener("click", () => {
      state.filters = { year: "", month: "", port: "", cluster: "", direction: "", cargoGroup: "" };
      state.crossFilters = { operator: "", cargo: "" }; state.quickSearch = "";
      if ($("globalQuickSearch")) $("globalQuickSearch").value = "";
      if ($("horizonPortQuickSelect")) $("horizonPortQuickSelect").value = "";
      populateFilterControls(); refreshDashboard();
    });
    $("reloadDbBtn")?.addEventListener("click", async () => { state.data = await window.DataPortDB.loadAllData(); populateFilterControls(); navigate(state.currentPage); });
    $("autoRefreshSelect")?.addEventListener("change", (e) => {
      if (state.autoRefreshTimer) { clearInterval(state.autoRefreshTimer); state.autoRefreshTimer = null; }
      const ms = Number(e.target.value) || 0;
      if (ms > 0) state.autoRefreshTimer = setInterval(async () => { try { state.data = await window.DataPortDB.loadAllData(); populateFilterControls(); navigate(state.currentPage); } catch (_) {} }, ms);
    });
    $("themeSelect")?.addEventListener("change", (e) => {
      const th = e.target.value || "theme-ministry";
      document.body.className = th;
      try { localStorage.setItem(THEME_KEY, th); } catch (_) {}
      if (state.currentPage === "dashboard") renderCharts(applyFilters());
      else if (state.currentPage === "corridors") renderCorridors();
      else if (state.currentPage === "reports") renderReports();
    });

    // Конструктор Word-довідки
    $$("[data-word-preset]").forEach((btn) => btn.addEventListener("click", () => {
      const p = btn.getAttribute("data-word-preset");
      const secPresets = {
        brief: ["exec_summary", "kpi", "ports", "directions", "cargos"],
        full: ["exec_summary", "kpi", "ports", "directions", "cargos", "period_trend", "operators", "vessels_summary", "berths", "vessels_list", "corridors", "attacks", "notes"],
        ops: ["exec_summary", "kpi", "ports", "directions", "cargos", "period_trend", "operators"],
        vessels: ["kpi", "vessels_summary", "berths", "vessels_list", "notes"],
        corridors: ["exec_summary", "kpi", "corridors", "attacks"]
      };
      const chartPresets = {
        brief: ["chartPortsBar", "chartMonthlyTrend", "chartDirectionsPill"],
        full: ["chartPortsBar", "chartCargoMix", "chartMonthlyTrend", "chartDirectionsPill", "chartClustersYoy", "chartCorridorCargo", "chartCorridorAttacks"],
        ops: ["chartPortsBar", "chartCargoMix", "chartMonthlyTrend", "chartDirectionsPill", "chartClustersYoy"],
        vessels: [],
        corridors: ["chartCorridorCargo", "chartCorridorAttacks"]
      };
      const secSet = new Set(secPresets[p] || []);
      const chSet = new Set(chartPresets[p] || []);
      $$(".word-sec-chk").forEach((chk) => { chk.checked = secSet.has(chk.value); });
      $$(".word-chart-chk").forEach((chk) => { chk.checked = chSet.has(chk.value); });
    }));
    $("wordSelectAllBtn")?.addEventListener("click", () => {
      $$(".word-sec-chk, .word-chart-chk").forEach((c) => { c.checked = true; });
    });
    $("wordClearAllBtn")?.addEventListener("click", () => {
      $$(".word-sec-chk, .word-chart-chk").forEach((c) => { c.checked = false; });
    });
    $("generateCustomWordBtn")?.addEventListener("click", () => {
      const sections = $$(".word-sec-chk").filter((c) => c.checked).map((c) => c.value);
      const chartIds = $$(".word-chart-chk").filter((c) => c.checked).map((c) => c.value);
      if (!sections.length && !chartIds.length) { alert("Оберіть хоча б один розділ або графік для звіту."); return; }

      if ((chartIds.includes("chartCorridorCargo") || chartIds.includes("chartCorridorAttacks")) && !state.charts.chartCorridorCargo) {
        const corPage = $("page-corridors");
        if (corPage && state.currentPage !== "corridors") {
          corPage.style.display = "block";
          renderCorridors();
          corPage.style.display = "none";
        }
      }

      const opts = {
        sections,
        chartIds,
        title: ($("wordReportTitle")?.value || "").trim(),
        subtitle: ($("wordReportSubtitle")?.value || "").trim(),
        docNumber: ($("wordDocNumber")?.value || "").trim(),
        signer: ($("wordSigner")?.value || "").trim(),
        orientation: $("wordOrientation")?.value || "portrait",
        tableLimit: Number($("wordTableLimit")?.value || 25),
        analystNote: ($("wordAnalystNote")?.value || "").trim()
      };
      const modalEl = $("wordBuilderModal");
      if (modalEl && window.bootstrap) window.bootstrap.Modal.getInstance(modalEl)?.hide();
      window.PortReportsJS?.exportExecutiveWord(computeFullContext(applyFilters()), opts);
    });

    const runExecutiveExcel = () => window.PortReportsJS?.exportExecutiveExcel(computeFullContext(applyFilters()));
    $("copyBriefBtn")?.addEventListener("click", copyMinistryBrief);
    $("topExportWordBtn")?.addEventListener("click", openWordBuilderModal);
    $("topExportExcelBtn")?.addEventListener("click", runExecutiveExcel);
    $("topPrintBtn")?.addEventListener("click", () => { setText("printDateLabel", new Date().toLocaleString("uk-UA")); window.print(); });
    $("exportDashOpsWordBtn")?.addEventListener("click", openWordBuilderModal);
    $("exportDashOpsXlsxBtn")?.addEventListener("click", runExecutiveExcel);
    $("exportMatrixWordBtn")?.addEventListener("click", openWordBuilderModal);
    $("exportMatrixXlsxBtn")?.addEventListener("click", () => window.PortReportsJS?.exportRowsToXlsx(tableToRows("matrixTable"), "DataPort_Матриця.xlsx", "Матриця", "ЗВЕДЕНА МАТРИЦЯ ВАНТАЖООБІГУ"));
    $("exportMatrixPdfBtn")?.addEventListener("click", () => window.print());
    $("downloadReportWordBtn")?.addEventListener("click", openWordBuilderModal);
    $("downloadReportXlsxBtn")?.addEventListener("click", () => window.PortReportsJS?.exportRowsToXlsx(tableToRows("reportTable"), "DataPort_Концентрація.xlsx", "Концентрація", "КОНЦЕНТРАЦІЯ РИНКУ ОПЕРАТОРІВ"));
    $("downloadReportPdfBtn")?.addEventListener("click", () => window.print());
    $("exportBerthsXlsxBtn")?.addEventListener("click", () => window.PortReportsJS?.exportRowsToXlsx((state.filteredBerths.length ? state.filteredBerths : (state.data?.cargoByBerth || [])).map((r) => ({ Період: r.period, Порт: r.port_name, Причал: r.berth_name, Оператор: r.operator_name, Вантаж: r.cargo_name, "Обсяг, тис. т": r.volume })), "DataPort_Причали_Ф13.xlsx", "Причали Ф13", "ВАНТАЖООБІГ ЗА ПРИЧАЛАМИ (ФОРМА 13)"));
    $("exportCallsXlsxBtn")?.addEventListener("click", () => window.PortReportsJS?.exportRowsToXlsx((state.filteredCalls.length ? state.filteredCalls : (state.data?.shipCalls || [])).map((c) => ({ Період: c.period, Порт: c.port_name, "ІМО": c.imo || "БН", Судно: c.ship_name, Прапор: c.flag, "Дедвейт, т": c.dwt, Вантаж: c.cargo_name, "Тис. т": c.tonnage })), "DataPort_Суднозаходи_Ф12.xlsx", "Суднозаходи Ф12", "РЕЄСТР СУДНОЗАХОДІВ (ФОРМА 12)"));

    wireImport();
  }

  function extractBerthTokens(str) {
    const s = String(str || "").toLowerCase().replace(/№/g, " ").replace(/\s+/g, " ").trim();
    const tokens = new Set();
    // Діапазони "3-4", "44-45", "13, 14, 15, 16", "14/15", "2н-3н"
    const rangeRe = /(\d+)\s*[-–/]\s*(\d+)/g;
    let m;
    while ((m = rangeRe.exec(s)) !== null) {
      const a = Number(m[1]), b = Number(m[2]);
      if (b >= a && b - a <= 6) {
        for (let x = a; x <= b; x++) tokens.add(String(x));
      } else {
        tokens.add(m[1]); tokens.add(m[2]);
      }
    }
    const singleRe = /(\d+[а-яіїєґa-z]?)/g;
    while ((m = singleRe.exec(s)) !== null) tokens.add(m[1]);
    return Array.from(tokens);
  }

  function matchGtsForBerth(portName, berthName, operatorName = "") {
    const list = (state.data?.gtsStructures || []).filter((g) => g.port_name === portName && g.status !== "excluded");
    if (!list.length || !berthName) return null;
    const targetTokens = extractBerthTokens(berthName);
    if (!targetTokens.length) return null;

    const opLow = String(operatorName || "").toLowerCase();
    const berthLow = String(berthName || "").toLowerCase();
    let best = null, bestScore = 0;

    for (const g of list) {
      const gNameLow = String(g.structure_name || "").toLowerCase();
      if (!/причал|пірс|набережн/.test(gNameLow)) continue;
      if (/бункербаз|сміттє|портофлот|затон|робочих/.test(gNameLow) && !berthLow.includes("портофлот")) continue;

      const gTokens = extractBerthTokens(gNameLow);
      const hits = targetTokens.filter((t) => gTokens.includes(t));
      if (!hits.length) continue;

      let score = hits.length * 10;
      if (g.status === "active") score += 5;
      if (gTokens.length === targetTokens.length && hits.length === targetTokens.length) score += 8; // точний збіг
      const gOpLow = `${g.operator_info || ""} ${g.owner_info || ""}`.toLowerCase();

      // Пріоритет за оператором
      if (opLow) {
        if ((/рибний/.test(opLow) && /рибний/.test(gOpLow)) ||
            (/ізт|іллічівськ.*зернов/.test(opLow) && /ізт|іллічівський зерновий/.test(gOpLow)) ||
            (/тіс/.test(opLow) && /тіс/.test(gOpLow)) ||
            (/боріваж/.test(opLow) && /боріваж/.test(gOpLow)) ||
            (/карго/.test(opLow) && /карго/.test(gOpLow)) ||
            (/рисоіл/.test(opLow) && /рисоіл/.test(gOpLow)) ||
            (/сінтез/.test(opLow) && /сінтез/.test(gOpLow)) ||
            (/холодильник/.test(opLow) && /холодильник/.test(gOpLow)) ||
            (/євровнєшторг/.test(opLow) && /євровнєшторг/.test(gOpLow)) ||
            (/ісрз/.test(opLow) && /ісрз/.test(gOpLow)) ||
            (/дунайсудносервіс/.test(opLow) && /дунайсудносервіс/.test(gOpLow))) {
          score += 25;
        } else if (/адміністрація морських портів|ампу/.test(gOpLow) && !/рибний|ізт|ісрз/.test(gOpLow)) {
          score += 3;
        }
      } else if (/адміністрація морських портів|ампу/.test(gOpLow)) {
        score += 3;
      }

      if (score > bestScore) { bestScore = score; best = g; }
    }
    return best;
  }

  function buildPortGtsSummaryHtml(portName) {
    const all = (state.data?.gtsStructures || []).filter((g) => g.port_name === portName && g.status === "active");
    if (!all.length) return "";
    const cargoBerths = all.filter((g) => g.structure_type === "Вантажний причал");
    const totalLen = cargoBerths.reduce((s, g) => s + (Number(g.length_m) || 0), 0);
    const maxDepth = cargoBerths.reduce((m, g) => Math.max(m, Number(g.depth_m) || 0), 0);
    return `<div class="p-2 rounded border bg-light mb-3 small">
      <strong>Паспорт причального фронту (Реєстр ГТС):</strong>
      діючих споруд — <b>${all.length}</b> (у т.ч. вантажних причалів — <b>${cargoBerths.length}</b>),
      сумарна довжина вантажного фронту — <b>${fmtNum(totalLen, 1)} м</b>,
      макс. паспортна глибина — <b>${maxDepth > 0 ? `${fmtNum(maxDepth, 2)} м` : "—"}</b>.
    </div>`;
  }
  
  function init() {
    $$(".page").forEach((p) => { if (!p.classList.contains("active")) p.style.display = "none"; });
    wireEvents();
    if (window.DataPortDB.hasSession()) { hideSplash(); bootApp(); } else { showAuth(); }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
