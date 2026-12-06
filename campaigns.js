(() => {
  const PAGE_SIZE = 10;
  const DEFAULT_IMG = "https://placehold.co/160x160/f3f4f6/9ca3af?text=ITEM";
  const RECOMMENDED_PROMOS = [
    "오늘 픽업 한정 특가! 조기 마감될 수 있어요.",
    "매장에서 직접 준비한 신선한 구성으로 만나보세요.",
    "1인·가족 식사 모두 추천하는 인기 메뉴입니다."
  ];
  const PALETTE_COLORS = [
    "#000000", "#dc2626", "#ea580c", "#eab308", "#16a34a", "#2563eb", "#7c3aed",
    "#ffffff", "#fecaca", "#fed7aa", "#fef08a", "#bbf7d0", "#bfdbfe", "#ddd6fe",
    "#9ca3af", "#f87171", "#fb923c", "#facc15", "#4ade80", "#60a5fa", "#a78bfa",
    "#4b5563", "#991b1b", "#9a3412", "#854d0e", "#166534", "#1e40af", "#5b21b6"
  ];

  const CAMPAIGN_GAS_URL = "https://script.google.com/macros/s/AKfycby1gbK-xkntABPX__yqfG7NmMC_S3s36MtrTkTCGaNWduZ0L0YL6AnXd-oYopg7lFLlnQ/exec";

  function callCampaignApi(payload) {
    return new Promise((resolve) => {
      if (!CAMPAIGN_GAS_URL) {
        resolve(null);
        return;
      }

      fetch(CAMPAIGN_GAS_URL, {
        method: "POST",
        mode: "no-cors",
        redirect: "follow",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload)
      })
        .then(() => resolve({ ok: true, opaque: true }))
        .catch(() => resolve({ ok: false }));
    });
  }

  async function deleteCampaignFromSheet(campaignId) {
    if (!campaignId) return null;
    return await callCampaignApi({
      action: "deleteCampaign",
      campaignId: String(campaignId)
    });
  }

  async function syncCampaignToSheet(camp) {
    if (!camp) return null;
    const normalizedDate = String(camp.pickupDate || camp.dateId || fmtIso(new Date())).slice(0, 10);
    camp.pickupDate = normalizedDate;
    return await callCampaignApi({
      action: "saveCampaign",
      campaign: {
        id: camp.id,
        name: camp.name,
        pickupDate: normalizedDate,
        status: camp.status || "ACTIVE",
        exposed: camp.exposed !== false,
        manualOrder: Number(camp.manualOrder || 0),
        fulfillment: camp.fulfillment || "PICKUP",
        twoCol: Boolean(camp.twoCol),
        minOrder: Boolean(camp.minOrder),
        minOrderAmt: Number(camp.minOrderAmt || 0),
        chatOrder: Boolean(camp.chatOrder),
        showSheet: camp.showSheet !== false,
        showStock: camp.showStock !== false,
        showSold: Boolean(camp.showSold),
        notice: camp.notice || ""
      }
    });
  }

  async function syncProductToSheet(campaignId, prod) {
    if (!campaignId || !prod) return null;
    const optionDetails = Array.isArray(prod.optionDetails) ? prod.optionDetails : [];
    const options = Array.isArray(prod.options) && prod.options.length
      ? prod.options
      : optionDetails.map((o) => o.label).filter(Boolean);
    const computedSoldOut = Boolean(prod.soldOut) || (!prod.unlimitedStock && Math.max(0, Number(prod.stock || 0) - Number(prod.sold || 0)) <= 0);
    prod.soldOut = computedSoldOut;

    try {
      return await callCampaignApi({
        action: "saveCampaignProduct",
        campaignId,
        product: {
          id: prod.id,
          campaignId,
          name: prod.name,
          category: prod.category || "오늘공구",
          price: Number(prod.price || 0),
          stock: Number(prod.stock || 0),
          unlimitedStock: Boolean(prod.unlimitedStock),
          sold: Number(prod.sold || 0),
          pending: Number(prod.pending || 0),
          hidden: Boolean(prod.hidden),
          soldOut: computedSoldOut,
          image: prod.image || DEFAULT_IMG,
          options,
          optionDetails,
          quantityDiscounts: Array.isArray(prod.quantityDiscounts) ? prod.quantityDiscounts : [],
          promos: Array.isArray(prod.promos) ? prod.promos : [],
          maxOrderQty: prod.maxOrderQty ?? null,
          taxType: prod.taxType || "TAXABLE",
          pitch: prod.pitch || "",
          memo: prod.memo || "",
          detailHtml: prod.detailHtml || ""
        }
      }).catch(() => null);
    } catch (err) {
      console.warn("상품 시트 동기화 안내:", err);
      return null;
    }
  }

  async function deleteProductFromSheet(campaignId, productId) {
    if (!campaignId || !productId) return null;
    return await callCampaignApi({
      action: "deleteCampaignProduct",
      campaignId: String(campaignId),
      productId: String(productId)
    });
  }

  async function fetchCampaignsFromSheet() {
    if (!CAMPAIGN_GAS_URL) return;
    try {
      const res = await fetch(`${CAMPAIGN_GAS_URL}?action=getCampaigns&_t=${Date.now()}`, { cache: "no-store" });
      const data = await res.json();
      const rawList = Array.isArray(data)
        ? data
        : (Array.isArray(data && data.campaigns) ? data.campaigns : (Array.isArray(data && data.data) ? data.data : null));

      if (rawList) {
        campaigns = rawList.map((c, idx) => ({
          id: String(c.id || c.campaignId || `c-${idx}`),
          name: String(c.name || "공동구매 행사"),
          pickupDate: String(c.pickupDate || c.dateId || "").slice(0, 10) || fmtIso(new Date()),
          status: String(c.status || "ACTIVE"),
          exposed: c.exposed === true || String(c.exposed).toUpperCase() === "TRUE",
          manualOrder: Number(c.manualOrder ?? idx + 1),
          fulfillment: String(c.fulfillment || "PICKUP"),
          twoCol: Boolean(c.twoCol),
          minOrder: Boolean(c.minOrder),
          minOrderAmt: Number(c.minOrderAmt || 0),
          chatOrder: Boolean(c.chatOrder),
          showSheet: c.showSheet !== false,
          showStock: c.showStock !== false,
          showSold: Boolean(c.showSold),
          notice: String(c.notice || ""),
          manualOrders: [],
          products: Array.isArray(c.products) ? c.products.map((p, pIdx) => ({
            id: String(p.id || p.productId || `p-${idx}-${pIdx}`),
            campaignId: String(c.id || c.campaignId || `c-${idx}`),
            name: String(p.name || p.title || ""),
            category: String(p.category || "오늘공구"),
            price: Number(p.price || 0),
            stock: Number(p.stock || 0),
            unlimitedStock: Boolean(p.unlimitedStock),
            sold: Number(p.sold || 0),
            pending: Number(p.pending || 0),
            hidden: Boolean(p.hidden),
            soldOut: Boolean(p.soldOut) || (!Boolean(p.unlimitedStock) && Math.max(0, Number(p.stock || 0) - Number(p.sold || 0)) <= 0),
            image: String(p.image || DEFAULT_IMG),
            options: Array.isArray(p.options) ? p.options : [],
            optionDetails: Array.isArray(p.optionDetails) ? p.optionDetails : [],
            quantityDiscounts: Array.isArray(p.quantityDiscounts) ? p.quantityDiscounts : [],
            promos: Array.isArray(p.promos) ? p.promos : [],
            maxOrderQty: p.maxOrderQty ?? null,
            taxType: String(p.taxType || "TAXABLE"),
            pitch: String(p.pitch || ""),
            memo: String(p.memo || ""),
            detailHtml: String(p.detailHtml || "")
          })) : []
        }));

        const loadedProds = campaigns.flatMap((c) => c.products || []);
        if (loadedProds.length > 0) {
          const existingNames = new Set(catalogProducts.map((x) => x.name));
          loadedProds.forEach((p) => {
            if (p.name && !existingNames.has(p.name)) {
              existingNames.add(p.name);
              catalogProducts.push({
                id: "cat-" + p.id,
                name: p.name,
                category: p.category || "오늘공구",
                price: p.price || 0,
                stock: p.stock || 0,
                image: p.image || DEFAULT_IMG,
                options: p.options || [],
                pitch: p.pitch || ""
              });
            }
          });
        }
      }
    } catch (err) {
      console.warn("행사 목록 시트 조회 실패:", err);
    }
  }

  function toDateObj(str) {
    const [y, m, d] = str.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  function fmtSlash(d) {
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${mm} / ${dd} / ${d.getFullYear()}`;
  }
  function fmtIso(d) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }
  function fmtKoreanDate(isoStr) {
    const d = toDateObj(isoStr);
    const days = ["일", "월", "화", "수", "목", "금", "토"];
    return `${d.getFullYear()}년 ${String(d.getMonth() + 1).padStart(2, "0")}월 ${String(d.getDate()).padStart(2, "0")}일 (${days[d.getDay()]})`;
  }
  function getDefaultRange(baseDate = new Date()) {
    return { start: null, end: null };
  }

  function fmtIso(d) {
    if (!d) return "";
    const dt = d instanceof Date ? d : new Date(d);
    if (Number.isNaN(dt.getTime())) return "";
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const day = String(dt.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  let catalogProducts = [
    {
      id: "cat-1",
      name: "매콤크림짬뽕",
      category: "정육/밀키트",
      price: 6500,
      stock: 24,
      image: "https://placehold.co/160x160/fff3e0/9c6b21?text=짬뽕",
      options: [],
      pitch: "꾸덕하고 매콤한 중독성 강한 매콤크림짬뽕! 집에서 5분이면 완성됩니다."
    },
    {
      id: "cat-2",
      name: "신림동 백순대 2인분",
      category: "오늘공구",
      price: 12500,
      stock: 20,
      image: "https://placehold.co/160x160/f3f4f6/374151?text=백순대",
      options: ["순한맛", "매콤양념추가"],
      pitch: "고소한 들깨가루와 특제 양념장까지 그대로 담은 신림동 백순대 2인분!"
    },
    {
      id: "cat-3",
      name: "국내산 알베기 손질 꽃게 500g",
      category: "오늘공구",
      price: 13900,
      stock: 12,
      image: "https://placehold.co/160x160/fef2f2/b91c1c?text=손질꽃게",
      options: [],
      pitch: "속이 꽉 찬 국내산 알베기 손질 꽃게 500g! 해동 후 바로 탕·찜으로 즐기세요."
    },
    {
      id: "cat-4",
      name: "수제 등심 돈가스 5장 세트",
      category: "수제돈가스",
      price: 12900,
      stock: 30,
      image: "https://placehold.co/160x160/fdf6e7/754e14?text=수제돈가스",
      options: ["튀겨서 포장", "생고기(반죽+빵가루)"],
      pitch: "두툼한 국내산 생등심으로 매일 직접 두드려 만든 장날동천 대표 수제 돈가스!"
    }
  ];

  let campaigns = []

  let manualSortEnabled = true;
  let currentPage = 1;
  let editingId = null;
  let stockEditingId = null;
  let isLoadingCampaigns = true;

  let prodDetailMode = false;
  let prodSearchQuery = "";
  let selectedProdIds = new Set();
  let quickEditingProdId = null;
  let fullEditingProdId = null;
  let catalogSelectedIds = new Set();
  let uploadedImageDataUrl = "";

  // 행사상품 신규 등록 드래프트 상태
  let cprDraft = {
    image: "",
    pitch: "",
    promos: [""],
    discounts: [{ minQty: 2, unitPrice: "" }],
    options: [{ label: "", priceAdj: "-", stock: "" }]
  };

const initRange = getDefaultRange(new Date());
  let filterState = {
    startDate: initRange.start || null,
    endDate: initRange.end || null,
    name: "",
    productName: "",
    status: "ALL"
  };

  const baseCalInit = filterState.startDate || filterState.endDate || new Date();
  const safeCalInit = baseCalInit instanceof Date && !Number.isNaN(baseCalInit.getTime())
    ? baseCalInit
    : new Date();
  let calCursor = new Date(safeCalInit.getFullYear(), safeCalInit.getMonth(), 1);
  let pickStep = 0;
  let tempStart = null;

  const $ = (id) => document.getElementById(id);
  function on(id, event, handler) {
    const el = $(id);
    if (el) el[event] = handler;
  }

  function showToast(msg) {
    const t = $("camp-toast");
    if (!t) return;
    t.textContent = msg;
    t.style.display = "block";
    clearTimeout(t._timer);
    t._timer = setTimeout(() => {
      t.style.display = "none";
    }, 2200);
  }

  function copyToClipboard(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast(successMsg)).catch(() => fallbackCopy(text, successMsg));
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      showToast(successMsg);
    } catch (e) {
      showToast("복사에 실패했습니다.");
    }
    document.body.removeChild(ta);
  }

  function getEditingCampaign() {
    return campaigns.find((item) => item.id === editingId) || null;
  }

  function showView(viewKey) {
    if ($("camp-list-view")) $("camp-list-view").style.display = viewKey === "list" ? "" : "none";
    if ($("camp-reorder-view")) $("camp-reorder-view").style.display = viewKey === "reorder" ? "" : "none";
    if ($("camp-form-view")) $("camp-form-view").style.display = viewKey === "form" ? "" : "none";
    if ($("camp-stock-view")) $("camp-stock-view").style.display = viewKey === "stock" ? "" : "none";
    if ($("camp-prod-register-view")) $("camp-prod-register-view").style.display = viewKey === "prodRegister" ? "" : "none";
  }

  let isHandlingPopState = false;
  let campViewHistoryDepth = 0;

  function pushCampaignSubViewHistory(viewName) {
    if (isHandlingPopState || !window.history || !window.history.pushState) return;
    if (viewName && viewName !== "list") {
      campViewHistoryDepth += 1;
      try {
        window.history.pushState({ campSubView: viewName }, "", window.location.href);
      } catch (err) { }
    }
  }

  const _origOpenEditForm = typeof openEditForm === "function" ? openEditForm : null;
  if (_origOpenEditForm) {
    openEditForm = function (campId) {
      const res = _origOpenEditForm(campId);
      pushCampaignSubViewHistory("form");
      return res;
    };
  }

  const _origOpenCreateForm = typeof openCreateForm === "function" ? openCreateForm : null;
  if (_origOpenCreateForm) {
    openCreateForm = function () {
      const res = _origOpenCreateForm();
      pushCampaignSubViewHistory("form");
      return res;
    };
  }

  const _origOpenReorderView = typeof openReorderView === "function" ? openReorderView : null;
  if (_origOpenReorderView) {
    openReorderView = function () {
      const res = _origOpenReorderView();
      pushCampaignSubViewHistory("reorder");
      return res;
    };
  }

  const _origOpenStockView = typeof openStockView === "function" ? openStockView : null;
  if (_origOpenStockView) {
    openStockView = function (campId) {
      const res = _origOpenStockView(campId);
      pushCampaignSubViewHistory("stock");
      return res;
    };
  }

  window.addEventListener("popstate", () => {
    if (!$("campaigns-module")) return;
    const formEl = $("camp-form-view") || $("campaign-form-view");
    const reorderEl = $("camp-reorder-view") || $("campaign-reorder-view");
    const stockEl = $("camp-stock-view") || $("campaign-stock-view");
    const isSubViewVisible = [formEl, reorderEl, stockEl].some(
      (el) => el && el.style.display !== "none" && !el.classList.contains("hidden")
    );

    if (campViewHistoryDepth > 0 || isSubViewVisible) {
      isHandlingPopState = true;
      campViewHistoryDepth = Math.max(0, campViewHistoryDepth - 1);
      renderCampaignList();
      showView("list");
      setTimeout(() => {
        isHandlingPopState = false;
      }, 0);
    }
  });

  function updateDateRangeLabel() {
    if ($("date-range-text")) {
      $("date-range-text").textContent = `${fmtSlash(filterState.startDate)} - ${fmtSlash(filterState.endDate)}`;
    }
  }

  function renderCalendar() {
    const pop = $("camp-calendar-popover");
    if (!pop) return;
    const y = calCursor.getFullYear();
    const m = calCursor.getMonth();
    const firstDow = new Date(y, m, 1).getDay();
    const lastDate = new Date(y, m + 1, 0).getDate();
    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

    const sIso = fmtIso(filterState.startDate);
    const eIso = fmtIso(filterState.endDate);

    let html = `
      <div class="cal-head">
        <button type="button" id="cal-prev" class="page-btn">&lt;</button>
        <span>${monthNames[m]} ${y}</span>
        <button type="button" id="cal-next" class="page-btn">&gt;</button>
      </div>
      <div class="cal-grid">
        <div class="cal-dow">S</div><div class="cal-dow">M</div><div class="cal-dow">T</div>
        <div class="cal-dow">W</div><div class="cal-dow">T</div><div class="cal-dow">F</div><div class="cal-dow">S</div>
    `;

    for (let i = 0; i < firstDow; i++) html += `<div></div>`;

    for (let day = 1; day <= lastDate; day++) {
      const cellDate = new Date(y, m, day);
      const iso = fmtIso(cellDate);
      let cls = "cal-day";
      if (iso === sIso || iso === eIso) cls += " selected";
      else if (iso > sIso && iso < eIso) cls += " in-range";
      html += `<button type="button" class="${cls}" data-date="${iso}">${day}</button>`;
    }
    html += `</div>`;
    pop.innerHTML = html;

    $("cal-prev").onclick = () => { calCursor = new Date(y, m - 1, 1); renderCalendar(); };
    $("cal-next").onclick = () => { calCursor = new Date(y, m + 1, 1); renderCalendar(); };

    pop.querySelectorAll(".cal-day").forEach((btn) => {
      btn.onclick = () => {
        const picked = toDateObj(btn.dataset.date);
        if (pickStep === 0) {
          tempStart = picked;
          filterState.startDate = picked;
          filterState.endDate = picked;
          pickStep = 1;
        } else {
          if (picked < tempStart) {
            filterState.startDate = picked;
            filterState.endDate = tempStart;
          } else {
            filterState.startDate = tempStart;
            filterState.endDate = picked;
          }
          pickStep = 0;
          pop.style.display = "none";
        }
        updateDateRangeLabel();
        renderCalendar();
      };
    });
  }

  function getFilteredCampaigns() {
    const hasStart = Boolean(filterState.startDate);
    const hasEnd = Boolean(filterState.endDate);
    const sIso = hasStart ? fmtIso(filterState.startDate) : "";
    const eIso = hasEnd ? fmtIso(filterState.endDate) : "";
    const qName = (filterState.name || "").trim().toLowerCase();
    const qProd = (filterState.productName || "").trim().toLowerCase();
    const st = filterState.status || "ACTIVE";

    return campaigns.filter((c) => {
      const pDate = String(c.pickupDate || "").slice(0, 10);

      // 날짜가 지정된 경우에만 날짜 필터 적용 (미지정 시 날짜 제한 없음)
      let inDate = true;
      if (hasStart && hasEnd) {
        inDate = Boolean(pDate) && pDate >= sIso && pDate <= eIso;
      } else if (hasStart) {
        inDate = Boolean(pDate) && pDate >= sIso;
      } else if (hasEnd) {
        inDate = Boolean(pDate) && pDate <= eIso;
      }

      const matchName = !qName || String(c.name || "").toLowerCase().includes(qName);
      const matchProd = !qProd || (c.products || []).some((p) =>
        String(p.name || "").toLowerCase().includes(qProd)
      );

      let matchStatus = true;
      if (st === "ACTIVE") matchStatus = c.status === "ACTIVE";
      else if (st === "EXPOSED") matchStatus = c.status === "ACTIVE" && Boolean(c.exposed);
      else if (st === "ENDED") matchStatus = c.status === "ENDED";

      return inDate && matchName && matchProd && matchStatus;
    });
  }

  function renderBadges(c) {
    if (c.status === "ENDED") return `<span class="badge-ended">행사종료</span>`;
    const exposedBadge = c.exposed ? `<span class="badge-exposed">노출중</span>` : "";
    return `<span class="badge-active">행사중</span>${exposedBadge}`;
  }

  function calcStats(c) {
    const prods = c.products || [];
    const sales = prods.reduce((acc, p) => acc + (p.price || 0) * (p.sold || 0), 0);
    const orderQty = prods.reduce((acc, p) => acc + (p.sold || 0), 0);
    const orderCount = (c.manualOrders || []).length + (orderQty > 0 ? Math.max(1, Math.ceil(orderQty / 2)) : 0);
    return { productCount: prods.length, sales, deliverySales: 0, orderCount, orderQty };
  }

  function formatStamp(isoStr) {
    const d = toDateObj(isoStr);
    const days = ["일", "월", "화", "수", "목", "금", "토"];
    return {
      md: `${d.getMonth() + 1}/${d.getDate()}`,
      dow: `${days[d.getDay()]}요일`
    };
  }

  function renderSummaryStrip(list) {
    const strip = $("camp-summary-strip");
    if (!strip) return;
    const totalSales = list.reduce((s, c) => s + calcStats(c).sales, 0);
    const totalOrders = list.reduce((s, c) => s + calcStats(c).orderCount, 0);
    const activeCount = list.filter((c) => c.status === "ACTIVE").length;

    strip.innerHTML = `
      <div class="camp-sum-item">
        <div class="camp-sum-label">진행 행사</div>
        <div class="camp-sum-val">${activeCount}개</div>
      </div>
      <div class="camp-sum-item">
        <div class="camp-sum-label">조회 주문</div>
        <div class="camp-sum-val">${totalOrders}건</div>
      </div>
      <div class="camp-sum-item">
        <div class="camp-sum-label">조회 매출</div>
        <div class="camp-sum-val gold">${totalSales.toLocaleString()}원</div>
      </div>
    `;
  }

  function renderCampaignList() {
    const filtered = getFilteredCampaigns();
    const activeCount = campaigns.filter((c) => c.status === "ACTIVE").length;
    const totalOrders = filtered.reduce((sum, c) => sum + (c.manualOrders ? c.manualOrders.length : 0), 0);
    const totalSales = filtered.reduce((sum, c) => {
      const prodSales = (c.products || []).reduce((pSum, p) => pSum + (Number(p.price || 0) * Number(p.sold || 0)), 0);
      return sum + prodSales;
    }, 0);

    if ($("stat-active-count")) $("stat-active-count").textContent = `${activeCount}개`;
    if ($("stat-order-count")) $("stat-order-count").textContent = `${totalOrders}건`;
    if ($("stat-sales-sum")) $("stat-sales-sum").textContent = `${totalSales.toLocaleString()}원`;
    if ($("camp-result-count")) $("camp-result-count").textContent = `검색결과 ${filtered.length}`;

    let listEl = $("camp-list") || $("camp-list-body") || $("campaign-list");
    if (!listEl && $("camp-result-count")) {
      const headerRow = $("camp-result-count").closest("div");
      if (headerRow && headerRow.nextElementSibling) {
        listEl = headerRow.nextElementSibling;
      }
    }
    if (!listEl) return;

    listEl.style.display = "flex";
    listEl.style.flexDirection = "column";
    listEl.style.gap = "14px";
    listEl.style.marginTop = "12px";

    const emptyBoxStyle =
      "padding:36px 20px;text-align:center;color:#6b655c;background:#fffdf9;" +
      "border:1px solid #e7e1d4;border-radius:18px;font-size:14px;font-weight:500;" +
      "box-shadow:0 6px 20px rgba(20,18,16,0.04);letter-spacing:-0.01em;";

    if (isLoadingCampaigns && campaigns.length === 0) {
      listEl.innerHTML = `<div class="camp-empty-box" style="${emptyBoxStyle}">행사 목록을 불러오는 중입니다...</div>`;
      if ($("camp-pagination")) $("camp-pagination").innerHTML = "";
      return;
    }

    if (!filtered.length) {
      listEl.innerHTML = `<div class="camp-empty-box" style="${emptyBoxStyle}">등록된 행사나 상품이 없습니다.</div>`;
      if ($("camp-pagination")) $("camp-pagination").innerHTML = "";
      return;
    }

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;
    const startIdx = (currentPage - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);

    listEl.innerHTML = pageItems.map((c) => {
      const dObj = toDateObj(c.pickupDate);
      const mmdd = dObj ? `${dObj.getMonth() + 1}/${dObj.getDate()}` : c.pickupDate;
      const dayKo = dObj ? `${["일", "월", "화", "수", "목", "금", "토"][dObj.getDay()]}요일` : "";
      const prodCount = (c.products || []).length;
      const orderCount = (c.manualOrders || []).length;
      const qtySum = (c.products || []).reduce((s, p) => s + Number(p.sold || 0), 0);
      const amtSum = (c.products || []).reduce((s, p) => s + (Number(p.price || 0) * Number(p.sold || 0)), 0);
      const isExposed = c.status === "ACTIVE" && c.exposed !== false;
      const isEnded = c.status === "ENDED";

      const statusBadge = isEnded
        ? `<span style="display:inline-flex;align-items:center;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:700;background:#f3e8e8;color:#9f2a2a;border:1px solid #e6c8c8;">행사종료</span>`
        : `<span style="display:inline-flex;align-items:center;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:700;background:#fdf3dc;color:#9a6712;border:1px solid #edd398;">행사중</span>`;

      const exposeBadge = isExposed
        ? `<span style="display:inline-flex;align-items:center;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:700;background:#171513;color:#f7d58b;letter-spacing:0.02em;">노출중</span>`
        : `<span style="display:inline-flex;align-items:center;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:600;background:#efece6;color:#736c62;">미노출</span>`;

      return `
        <div class="camp-card" data-open-camp="${c.id}" style="
          display:flex;align-items:center;justify-content:space-between;gap:14px;
          padding:16px 18px;background:linear-gradient(180deg,#ffffff 0%,#fcfaf5 100%);
          border:1px solid #e6dfd1;border-radius:18px;cursor:pointer;
          box-shadow:0 8px 24px rgba(20,18,16,0.05);transition:transform 0.16s ease,box-shadow 0.16s ease,border-color 0.16s ease;
        " onmouseover="this.style.transform='translateY(-2px)';this.style.boxShadow='0 12px 28px rgba(20,18,16,0.09)';this.style.borderColor='#d7b878';" onmouseout="this.style.transform='translateY(0)';this.style.boxShadow='0 8px 24px rgba(20,18,16,0.05)';this.style.borderColor='#e6dfd1';">
          <div style="display:flex;align-items:center;gap:14px;min-width:0;flex:1;">
            <div class="camp-date-box" style="
              flex-shrink:0;width:62px;height:66px;border-radius:14px;
              background:linear-gradient(145deg,#1f1c18 0%,#12100e 100%);
              border:1px solid rgba(217,164,65,0.35);
              display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;
              box-shadow:inset 0 1px 0 rgba(255,255,255,0.08);
            ">
              <div class="camp-date-mmdd" style="font-size:15px;font-weight:800;color:#f6d388;line-height:1.15;letter-spacing:-0.02em;">${mmdd}</div>
              <div class="camp-date-day" style="font-size:11px;font-weight:500;color:#d6cfc2;line-height:1.2;">${dayKo}</div>
            </div>
            <div class="camp-card-main" style="min-width:0;flex:1;">
              <div class="camp-badges" style="display:flex;align-items:center;gap:6px;margin-bottom:6px;flex-wrap:wrap;">
                ${statusBadge}
                ${exposeBadge}
              </div>
              <div class="camp-card-title" style="font-size:15.5px;font-weight:700;color:#171513;line-height:1.35;letter-spacing:-0.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${c.name}</div>
              <div class="camp-card-sub" style="margin-top:4px;font-size:12.5px;color:#756e63;font-weight:500;">
                상품 <strong style="color:#2b2723;font-weight:700;">${prodCount}개</strong> · 주문 ${orderCount}건(${qtySum}개)
              </div>
            </div>
          </div>
          <div class="camp-card-right" style="display:flex;flex-direction:column;align-items:flex-end;gap:8px;flex-shrink:0;">
            <div class="camp-card-amt" style="font-size:16px;font-weight:800;color:#171513;letter-spacing:-0.02em;">${amtSum.toLocaleString()}원</div>
            <button type="button" class="btn-stock" data-stock-id="${c.id}" style="
              padding:6px 12px;border-radius:10px;border:1px solid #dfd6c5;
              background:#faf7f0;color:#2c2722;font-size:12px;font-weight:600;
              cursor:pointer;transition:all 0.15s ease;
            " onmouseover="this.style.background='#171513';this.style.color='#f6d388';this.style.borderColor='#171513';" onmouseout="this.style.background='#faf7f0';this.style.color='#2c2722';this.style.borderColor='#dfd6c5';">재고조정</button>
          </div>
        </div>
      `;
    }).join("");

    listEl.querySelectorAll("[data-stock-id]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        openStockView(btn.dataset.stockId);
      };
    });

    listEl.querySelectorAll("[data-open-camp]").forEach((card) => {
      card.onclick = () => openEditForm(card.dataset.openCamp);
    });

    if (typeof renderPagination === "function") renderPagination(totalPages);
  }

  function renderPagination(totalPages) {
    const pagerEl = $("camp-pagination");
    if (!pagerEl) return;
    if (totalPages <= 1) {
      pagerEl.innerHTML = "";
      return;
    }
    let html = "";
    for (let p = 1; p <= totalPages; p++) {
      const activeClass = p === currentPage ? "active" : "";
      html += `<button type="button" class="camp-page-btn ${activeClass}" data-page="${p}">${p}</button>`;
    }
    pagerEl.innerHTML = html;
    pagerEl.querySelectorAll("[data-page]").forEach((btn) => {
      btn.onclick = () => {
        currentPage = Number(btn.dataset.page) || 1;
        renderCampaignList();
      };
    });
  }

  let reorderDraft = [];
  function openReorderView() {
    $("reorder-manual-toggle").checked = manualSortEnabled;
    reorderDraft = campaigns
      .filter((c) => c.status === "ACTIVE" && c.exposed)
      .sort((a, b) => manualSortEnabled ? a.manualOrder - b.manualOrder : b.pickupDate.localeCompare(a.pickupDate))
      .map((c) => ({ ...c }));

    renderReorderItems();
    showView("reorder");
  }

  function renderReorderItems() {
    const box = $("reorder-list-container");
    if (!reorderDraft.length) {
      box.innerHTML = `<div class="subview-card" style="text-align:center;color:#6b7280;">행사중·노출중인 행사가 없습니다.</div>`;
      return;
    }
    box.innerHTML = reorderDraft.map((item, idx) => `
      <div class="subview-card" style="display:flex;justify-content:space-between;align-items:center;">
        <div>
          <div style="font-weight:700;">${item.name}</div>
          <div style="font-size:13px;color:#6b7280;">수령일 ${fmtKoreanDate(item.pickupDate)}</div>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="page-btn" data-up="${idx}" ${idx === 0 ? "disabled" : ""}>↑</button>
          <button type="button" class="page-btn" data-down="${idx}" ${idx === reorderDraft.length - 1 ? "disabled" : ""}>↓</button>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-up]").forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.up);
        if (i <= 0) return;
        [reorderDraft[i - 1], reorderDraft[i]] = [reorderDraft[i], reorderDraft[i - 1]];
        renderReorderItems();
      };
    });
    box.querySelectorAll("[data-down]").forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.down);
        if (i >= reorderDraft.length - 1) return;
        [reorderDraft[i], reorderDraft[i + 1]] = [reorderDraft[i + 1], reorderDraft[i]];
        renderReorderItems();
      };
    });
  }

  function openCreateForm() {
    editingId = null;
    selectedProdIds.clear();
    prodSearchQuery = "";
    $("camp-form-title").textContent = "행사 등록";
    $("camp-edit-actions").style.display = "none";
    $("camp-products-section").style.display = "none";
    $("camp-notice-preview").style.display = "none";
    $("f-always").checked = false;
    $("f-name").value = "";
    $("f-pickup-date").value = fmtIso(new Date());
    $("f-display-name-opt").checked = false;
    $("f-display-name").style.display = "none";
    $("f-two-col").checked = false;
    $("f-min-order").checked = false;
    $("f-min-order-amt").style.display = "none";
    $("f-chat-order").checked = false;
    $("f-show-sheet").checked = true;
    $("f-show-stock").checked = true;
    $("f-show-sold").checked = false;
    showView("form");
  }

  function renderNoticePreview(c) {
    const box = $("camp-notice-preview");
    if (!box) return;
    if (c && c.notice && c.notice.trim()) {
      box.style.display = "block";
      box.innerHTML = `<strong>📢 행사 공지</strong><p style="margin:6px 0 0;font-size:14px;white-space:pre-line;">${c.notice}</p>`;
    } else {
      box.style.display = "none";
    }
  }

  function updateDeleteSelectedBtn() {
    const btn = $("btn-prod-delete-selected");
    if (!btn) return;
    const count = selectedProdIds.size;
    if (count > 0) {
      btn.textContent = `삭제 (${count})`;
      btn.className = "btn-act-pink";
    } else {
      btn.textContent = "삭제";
      btn.className = "btn-act-gray";
    }
  }

  function renderCampaignProducts() {
    const c = getEditingCampaign();
    if (!c) return;
    const allProds = c.products || [];
    $("camp-products-count").textContent = `행사상품 ${allProds.length}개`;
    $("detail-mode-label").textContent = prodDetailMode ? "간단히" : "자세히";
    updateDeleteSelectedBtn();

    const q = prodSearchQuery.trim().toLowerCase();
    const filtered = q ? allProds.filter((p) => p.name.toLowerCase().includes(q)) : allProds;

    const container = $("camp-product-cards");
    if (!filtered.length) {
      container.innerHTML = `<div class="subview-card" style="text-align:center;color:#6b7280;margin-top:12px;">등록된 행사상품이 없습니다. 상단 '등록' 또는 '추가' 버튼으로 상품을 넣어주세요.</div>`;
      return;
    }

    container.innerHTML = filtered.map((p, idx) => {
      const isUnlimited = !!p.unlimitedStock;
      const remain = isUnlimited ? "무제한" : `${Math.max(0, (p.stock || 0) - (p.sold || 0))}개`;
      const stockText = isUnlimited ? "재고 제한 없음" : `${p.stock || 0}개`;
      const salesAmt = (p.price || 0) * (p.sold || 0);
      const isChecked = selectedProdIds.has(p.id);
      const opts = p.options || [];

      const statusBadges = [
        p.hidden ? `<span class="badge-ended">숨김</span>` : "",
        p.soldOut || (!isUnlimited && (p.stock || 0) - (p.sold || 0) <= 0) ? `<span class="badge-ended">품절</span>` : ""
      ].filter(Boolean).join(" ");

      const optionDropdown = opts.length
        ? `<select class="prod-opt-select" data-opt-prod="${p.id}">
             <option value="ALL">전체 (${opts.length}개 옵션)</option>
             ${opts.map((o) => `<option value="${o}">${o}</option>`).join("")}
           </select>`
        : "";

      const detailRows = prodDetailMode
        ? `
          <div class="camp-meta-row"><span class="camp-meta-key">판매매출</span><span class="camp-meta-val">${salesAmt.toLocaleString()}원</span></div>
          <div class="camp-meta-row"><span class="camp-meta-key">판매재고</span><span class="camp-meta-val">${stockText}</span></div>
          <div class="camp-meta-row"><span class="camp-meta-key">재고수량</span><span class="camp-meta-val">${remain}</span></div>
          <div class="camp-meta-row"><span class="camp-meta-key">판매수량</span><span class="camp-meta-val">${p.sold || 0}개</span></div>
          <div class="camp-meta-row"><span class="camp-meta-key">판매예정</span><span class="camp-meta-val">${p.pending || 0}개</span></div>
          <div class="camp-meta-row"><span class="camp-meta-key">판매완료</span><span class="camp-meta-val">${Math.max(0, (p.sold || 0) - (p.pending || 0))}개</span></div>
        `
        : `
          <div class="camp-meta-row"><span class="camp-meta-key">판매재고</span><span class="camp-meta-val">${stockText}</span></div>
          <div class="camp-meta-row"><span class="camp-meta-key">재고수량</span><span class="camp-meta-val">${remain}</span></div>
          <div class="camp-meta-row"><span class="camp-meta-key">판매수량</span><span class="camp-meta-val">${p.sold || 0}개 <span style="color:#9ca3af;font-weight:400;">(예정 ${p.pending || 0})</span></span></div>
        `;

      return `
        <div class="prod-item-card" data-prod-id="${p.id}">
          <div class="prod-card-main">
            <div class="prod-left-col">
              <div class="prod-move-row">
                <button type="button" class="prod-move-btn" data-move-up="${idx}" ${idx === 0 ? "disabled" : ""}>︿</button>
                <button type="button" class="prod-move-btn" data-move-down="${idx}" ${idx === filtered.length - 1 ? "disabled" : ""}>﹀</button>
              </div>
              <img class="prod-thumb" src="${p.image || DEFAULT_IMG}" alt="${p.name}" />
              <div class="prod-move-row">
                <button type="button" class="prod-move-btn" data-move-top="${idx}" ${idx === 0 ? "disabled" : ""}>︽</button>
                <button type="button" class="prod-move-btn" data-move-bottom="${idx}" ${idx === filtered.length - 1 ? "disabled" : ""}>︾</button>
              </div>
            </div>

            <div class="prod-right-col" data-open-prod-edit="${p.id}" style="cursor: pointer;">
              <div class="prod-title-line">
                <strong>${p.name}</strong>
                ${statusBadges}
              </div>
              <div class="prod-cat-label">${p.category || "오늘공구"}</div>
              ${optionDropdown}
              <div class="camp-meta-row" style="margin-top:8px;">
                <span class="camp-meta-key">가격</span>
                <span class="camp-meta-val">${(p.price || 0).toLocaleString()}원</span>
              </div>
              ${detailRows}
            </div>
          </div>

          <div class="prod-card-footer">
            <button type="button" class="btn-card-sub" data-prod-pickup="${p.id}">픽업리스트</button>
            <button type="button" class="btn-card-sub" data-quick-edit="${p.id}">빠른 수정</button>
            <label class="prod-select-check">
              <input type="checkbox" data-select-prod="${p.id}" ${isChecked ? "checked" : ""} />
              <span>선택</span>
            </label>
          </div>
        </div>
      `;
    }).join("");

    container.querySelectorAll("[data-open-prod-edit]").forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest("button, input, select, label, a")) return;
        const pid = el.dataset.openProdEdit;
        if (typeof openCampaignProductEdit === "function") {
          openCampaignProductEdit(c.id, pid);
        }
      };
    });

    container.querySelectorAll("[data-move-up]").forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.moveUp);
        if (i <= 0) return;
        [c.products[i - 1], c.products[i]] = [c.products[i], c.products[i - 1]];
        renderCampaignProducts();
      };
    });
    container.querySelectorAll("[data-move-down]").forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.moveDown);
        if (i >= c.products.length - 1) return;
        [c.products[i], c.products[i + 1]] = [c.products[i + 1], c.products[i]];
        renderCampaignProducts();
      };
    });
    container.querySelectorAll("[data-move-top]").forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.moveTop);
        if (i <= 0) return;
        const [item] = c.products.splice(i, 1);
        c.products.unshift(item);
        renderCampaignProducts();
      };
    });
    container.querySelectorAll("[data-move-bottom]").forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.moveBottom);
        if (i >= c.products.length - 1) return;
        const [item] = c.products.splice(i, 1);
        c.products.push(item);
        renderCampaignProducts();
      };
    });

    container.querySelectorAll("[data-select-prod]").forEach((chk) => {
      chk.onchange = () => {
        const pid = chk.dataset.selectProd;
        if (chk.checked) selectedProdIds.add(pid);
        else selectedProdIds.delete(pid);
        updateDeleteSelectedBtn();
      };
    });

    container.querySelectorAll("[data-prod-pickup]").forEach((btn) => {
      btn.onclick = () => openPickupListModal(btn.dataset.prodPickup);
    });

    container.querySelectorAll("[data-quick-edit]").forEach((btn) => {
      btn.onclick = () => openQuickEditModal(btn.dataset.quickEdit);
    });
  }

  function openEditForm(id) {
    const c = campaigns.find((item) => item.id === id);
    if (!c) return;
    editingId = c.id;
    selectedProdIds.clear();
    prodSearchQuery = "";
    if ($("prod-search-bar")) $("prod-search-bar").style.display = "none";
    if ($("prod-search-input")) $("prod-search-input").value = "";

    $("camp-form-title").textContent = "행사 수정";
    $("camp-edit-actions").style.display = "";
    $("camp-products-section").style.display = "";

    $("btn-act-publish").textContent = c.exposed ? "내리기" : "올리기";
    $("f-name").value = c.name;
    $("f-pickup-date").value = c.pickupDate;
    $("f-two-col").checked = !!c.twoCol;
    $("f-min-order").checked = !!c.minOrder;
    $("f-min-order-amt").style.display = c.minOrder ? "block" : "none";
    $("f-min-order-amt").value = c.minOrderAmt || "";
    $("f-chat-order").checked = !!c.chatOrder;
    $("f-show-sheet").checked = !!c.showSheet;
    $("f-show-stock").checked = !!c.showStock;
    $("f-show-sold").checked = !!c.showSold;

    const radio = document.querySelector(`input[name="f-fulfillment"][value="${c.fulfillment || "PICKUP"}"]`);
    if (radio) radio.checked = true;

    renderNoticePreview(c);
    renderCampaignProducts();
    showView("form");
  }

  // =========================================================================
  // 행사상품 신규 등록 화면 (#camp-prod-register-view) 기능
  // =========================================================================
  function syncStockModeUI() {
    const unlimited = !!$("cpr-unlimited-stock")?.checked;
    if ($("cpr-unlimited-help")) $("cpr-unlimited-help").style.display = unlimited ? "block" : "none";
    if ($("cpr-stock-wrap")) $("cpr-stock-wrap").style.display = unlimited ? "none" : "block";
    if ($("cpr-stock-unlimited-box")) $("cpr-stock-unlimited-box").style.display = unlimited ? "block" : "none";
  }

  function renderPromoRows() {
    const box = $("cpr-promo-list");
    if (!box) return;
    if (!cprDraft.promos.length) cprDraft.promos = [""];

    box.innerHTML = cprDraft.promos.map((text, idx) => `
      <div class="cpr-dynamic-row" data-promo-idx="${idx}">
        ${cprDraft.promos.length > 1 ? `<button type="button" class="cpr-remove-x" data-rm-promo="${idx}">✕</button>` : ""}
        <input type="text" class="camp-input cpr-promo-input" data-promo-field="${idx}" value="${text.replace(/"/g, "&quot;")}" placeholder="상품 문구 입력 또는 아래에서 추천 문구 선택" />
        <div class="cpr-inline-tools">
          <button type="button" class="btn-outline-blue" data-rec-promo="${idx}">추천 문구 ▾</button>
          <button type="button" class="btn-act-gray" data-mgr-promo="${idx}">문구 관리</button>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-promo-field]").forEach((inp) => {
      inp.oninput = () => { cprDraft.promos[Number(inp.dataset.promoField)] = inp.value; };
    });

    box.querySelectorAll("[data-rm-promo]").forEach((btn) => {
      btn.onclick = () => {
        cprDraft.promos.splice(Number(btn.dataset.rmPromo), 1);
        renderPromoRows();
      };
    });

    box.querySelectorAll("[data-rec-promo]").forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.recPromo);
        const picked = RECOMMENDED_PROMOS[i % RECOMMENDED_PROMOS.length];
        cprDraft.promos[i] = picked;
        renderPromoRows();
        showToast("추천 문구가 입력되었습니다.");
      };
    });

    box.querySelectorAll("[data-mgr-promo]").forEach((btn) => {
      btn.onclick = () => {
        showToast("추천 문구 목록에서 선택하거나 직접 입력할 수 있습니다.");
      };
    });
  }

  function updateDiscountSummary() {
    const first = cprDraft.discounts[0] || { minQty: 2, unitPrice: "" };
    const priceNum = Number(first.unitPrice) || 0;
    if ($("cpr-qty-discount-summary")) {
      $("cpr-qty-discount-summary").textContent = `(${first.minQty || 2}개 이상 ${priceNum.toLocaleString()}원)`;
    }
  }

  function renderDiscountRows() {
    const box = $("cpr-discount-list");
    if (!box) return;
    if (!cprDraft.discounts.length) cprDraft.discounts = [{ minQty: 2, unitPrice: "" }];
    updateDiscountSummary();

    box.innerHTML = cprDraft.discounts.map((row, idx) => `
      <div class="cpr-dynamic-row" data-disc-idx="${idx}">
        ${cprDraft.discounts.length > 1 ? `<button type="button" class="cpr-remove-x" data-rm-disc="${idx}">✕</button>` : ""}
        <div class="cpr-two-col" style="margin-top:0;">
          <div>
            <span class="cpr-mini-label">수량기준 *</span>
            <input type="number" class="camp-input" min="2" data-disc-qty="${idx}" value="${row.minQty}" placeholder="2" />
          </div>
          <div>
            <span class="cpr-mini-label">개당 판매가 *</span>
            <input type="number" class="camp-input" min="0" data-disc-price="${idx}" value="${row.unitPrice}" placeholder="개당 판매가 *" />
          </div>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-disc-qty]").forEach((inp) => {
      inp.oninput = () => {
        cprDraft.discounts[Number(inp.dataset.discQty)].minQty = Math.max(2, Number(inp.value) || 2);
        updateDiscountSummary();
      };
    });

    box.querySelectorAll("[data-disc-price]").forEach((inp) => {
      inp.oninput = () => {
        cprDraft.discounts[Number(inp.dataset.discPrice)].unitPrice = inp.value;
        updateDiscountSummary();
      };
    });

    box.querySelectorAll("[data-rm-disc]").forEach((btn) => {
      btn.onclick = () => {
        cprDraft.discounts.splice(Number(btn.dataset.rmDisc), 1);
        renderDiscountRows();
      };
    });
  }

  function renderOptionRows() {
    const box = $("cpr-option-list");
    if (!box) return;
    if (!cprDraft.options.length) cprDraft.options = [{ label: "", priceAdj: "-", stock: "" }];

    box.innerHTML = cprDraft.options.map((opt, idx) => `
      <div class="cpr-dynamic-row" data-opt-idx="${idx}">
        ${cprDraft.options.length > 1 ? `<button type="button" class="cpr-remove-x" data-rm-opt="${idx}">✕</button>` : ""}
        <div>
          <span class="cpr-mini-label">옵션값(15자 이내) *</span>
          <input type="text" class="camp-input" maxlength="15" data-opt-label="${idx}" value="${String(opt.label || "").replace(/"/g, "&quot;")}" placeholder="옵션값(15자 이내) *" />
        </div>
        <div class="cpr-two-col">
          <div>
            <span class="cpr-mini-label">가격조정</span>
            <input type="text" class="camp-input" data-opt-adj="${idx}" value="${opt.priceAdj ?? "-"}" placeholder="-" />
          </div>
          <div>
            <span class="cpr-mini-label">판매재고 *</span>
            <input type="number" class="camp-input" min="0" data-opt-stock="${idx}" value="${opt.stock ?? ""}" placeholder="판매재고 *" />
          </div>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-opt-label]").forEach((inp) => {
      inp.oninput = () => { cprDraft.options[Number(inp.dataset.optLabel)].label = inp.value.slice(0, 15); };
    });
    box.querySelectorAll("[data-opt-adj]").forEach((inp) => {
      inp.oninput = () => { cprDraft.options[Number(inp.dataset.optAdj)].priceAdj = inp.value; };
    });
    box.querySelectorAll("[data-opt-stock]").forEach((inp) => {
      inp.oninput = () => { cprDraft.options[Number(inp.dataset.optStock)].stock = inp.value; };
    });
    box.querySelectorAll("[data-rm-opt]").forEach((btn) => {
      btn.onclick = () => {
        cprDraft.options.splice(Number(btn.dataset.rmOpt), 1);
        renderOptionRows();
      };
    });
  }

  function renderColorPalette() {
    const pal = $("cpr-color-palette");
    if (!pal) return;
    pal.innerHTML = PALETTE_COLORS.map((hex) => `
      <button type="button" class="cpr-swatch" style="background:${hex};" data-hex="${hex}" title="${hex}"></button>
    `).join("");

    pal.querySelectorAll("[data-hex]").forEach((btn) => {
      btn.onclick = () => {
        const hex = btn.dataset.hex;
        if ($("cpr-editor-body")) {
          $("cpr-editor-body").focus();
          document.execCommand("foreColor", false, hex);
        }
        if ($("cpr-ed-color-indicator")) $("cpr-ed-color-indicator").style.borderBottomColor = hex;
        pal.style.display = "none";
      };
    });
  }

  function openNewProductRegisterPage() {
    const c = getEditingCampaign();
    if (!c) {
      showToast("먼저 행사를 선택한 뒤 상품을 등록해 주세요.");
      return;
    }

    cprDraft = {
      image: "",
      pitch: "",
      promos: [""],
      discounts: [{ minQty: 2, unitPrice: "" }],
      options: [{ label: "", priceAdj: "-", stock: "" }]
    };

    if ($("cpr-page-title")) $("cpr-page-title").textContent = `행사상품 등록 · ${c.name}`;
    if ($("cpr-preview-img")) $("cpr-preview-img").src = DEFAULT_IMG;
    if ($("cpr-image-file")) $("cpr-image-file").value = "";
    if ($("cpr-category")) $("cpr-category").value = "";
    if ($("cpr-name")) $("cpr-name").value = "";
    if ($("cpr-price")) $("cpr-price").value = "";
    if ($("cpr-unlimited-stock")) $("cpr-unlimited-stock").checked = false;
    if ($("cpr-stock")) $("cpr-stock").value = "";
    syncStockModeUI();

    if ($("cpr-tax-type")) $("cpr-tax-type").value = "TAXABLE";

    if ($("cpr-promo-enabled")) $("cpr-promo-enabled").checked = false;
    if ($("btn-cpr-promo-add")) $("btn-cpr-promo-add").style.display = "none";
    if ($("cpr-promo-body")) $("cpr-promo-body").style.display = "none";
    renderPromoRows();

    if ($("cpr-qty-discount-enabled")) $("cpr-qty-discount-enabled").checked = false;
    if ($("btn-cpr-discount-add")) $("btn-cpr-discount-add").style.display = "none";
    if ($("cpr-qty-discount-summary")) $("cpr-qty-discount-summary").style.display = "none";
    if ($("cpr-discount-body")) $("cpr-discount-body").style.display = "none";
    renderDiscountRows();

    if ($("cpr-option-enabled")) $("cpr-option-enabled").checked = false;
    if ($("btn-cpr-option-add")) $("btn-cpr-option-add").style.display = "none";
    if ($("cpr-option-body")) $("cpr-option-body").style.display = "none";
    renderOptionRows();

    if ($("cpr-max-qty-enabled")) $("cpr-max-qty-enabled").checked = false;
    if ($("cpr-max-qty-body")) $("cpr-max-qty-body").style.display = "none";
    if ($("cpr-max-qty")) $("cpr-max-qty").value = "";

    if ($("cpr-memo-enabled")) $("cpr-memo-enabled").checked = false;
    if ($("cpr-memo-body")) $("cpr-memo-body").style.display = "none";
    if ($("cpr-memo")) $("cpr-memo").value = "";

    if ($("cpr-editor-body")) {
      $("cpr-editor-body").innerHTML = `<p><br /></p>`;
      $("cpr-editor-body").style.fontSize = "12px";
    }
    if ($("cpr-ed-size")) $("cpr-ed-size").value = "12px";

    showView("prodRegister");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function submitNewProductRegister() {
    const c = getEditingCampaign();
    if (!c) return;

    const name = ($("cpr-name")?.value || "").trim();
    const price = Number($("cpr-price")?.value || 0);
    const unlimitedStock = !!$("cpr-unlimited-stock")?.checked;
    const stock = unlimitedStock ? 9999 : Math.max(0, Number($("cpr-stock")?.value || 0));

    if (!name) {
      showToast("상품명을 입력해 주세요.");
      $("cpr-name")?.focus();
      return;
    }
    if (!price || price <= 0) {
      showToast("가격을 입력해 주세요.");
      $("cpr-price")?.focus();
      return;
    }
    if (!unlimitedStock && (!$("cpr-stock")?.value || Number($("cpr-stock").value) < 0)) {
      showToast("판매재고를 입력하거나 재고 제한 없음을 선택해 주세요.");
      $("cpr-stock")?.focus();
      return;
    }

    const category = $("cpr-category")?.value || "오늘공구";
    const taxType = $("cpr-tax-type")?.value || "TAXABLE";

    const promos = $("cpr-promo-enabled")?.checked
      ? cprDraft.promos.map((s) => s.trim()).filter(Boolean)
      : [];

    const quantityDiscounts = $("cpr-qty-discount-enabled")?.checked
      ? cprDraft.discounts
        .filter((d) => Number(d.minQty) >= 2 && Number(d.unitPrice) > 0)
        .map((d) => ({ minQty: Number(d.minQty), unitPrice: Number(d.unitPrice) }))
      : [];

    const optionDetails = $("cpr-option-enabled")?.checked
      ? cprDraft.options
        .filter((o) => String(o.label || "").trim())
        .map((o) => ({
          label: String(o.label).trim(),
          priceAdj: String(o.priceAdj ?? "-").trim() || "-",
          stock: Math.max(0, Number(o.stock) || 0)
        }))
      : [];

    const maxOrderQty = $("cpr-max-qty-enabled")?.checked
      ? Math.max(1, Number($("cpr-max-qty")?.value || 0))
      : null;

    const memo = $("cpr-memo-enabled")?.checked
      ? ($("cpr-memo")?.value || "").trim()
      : "";

    const detailHtml = $("cpr-editor-body")?.innerHTML || "";

    const newProduct = {
      id: "p-" + Date.now(),
      campaignId: c.id,
      name,
      category,
      price,
      stock,
      unlimitedStock,
      sold: 0,
      pending: 0,
      hidden: false,
      soldOut: false,
      image: cprDraft.image || DEFAULT_IMG,
      options: optionDetails.map((o) => o.label),
      optionDetails,
      quantityDiscounts,
      promos,
      maxOrderQty,
      taxType,
      pitch: cprDraft.pitch || promos[0] || "",
      memo,
      detailHtml
    };

    c.products = c.products || [];
    c.products.unshift(newProduct);

    catalogProducts.unshift({
      id: "cat-" + Date.now(),
      name: newProduct.name,
      category: newProduct.category,
      price: newProduct.price,
      stock: newProduct.stock,
      image: newProduct.image,
      options: newProduct.options,
      pitch: newProduct.pitch
    });

    syncProductToSheet(c.id, newProduct);
    showToast("행사상품이 등록되었습니다.");
    renderCampaignProducts();
    showView("form");
  }

  // 기존 모달/뷰 함수들
  function openQuickEditModal(prodId) {
    const c = getEditingCampaign();
    if (!c) return;
    const p = (c.products || []).find((item) => item.id === prodId);
    if (!p) return;

    quickEditingProdId = p.id;
    $("qe-thumb").src = p.image || DEFAULT_IMG;
    $("qe-header-title").textContent = p.name;
    $("qe-header-sub").textContent = `${p.category || "오늘공구"} · ${(p.price || 0).toLocaleString()}원`;
    $("qe-price").value = p.price || 0;
    $("qe-stock").value = p.stock || 0;
    $("qe-name").value = p.name;
    $("qe-category").value = p.category || "오늘공구";

    const remain = p.unlimitedStock ? "무제한" : `${Math.max(0, (p.stock || 0) - (p.sold || 0))}개`;
    $("qe-stock-meta").textContent = `판매 ${p.sold || 0}개 · 남은 재고 ${remain}`;

    $("btn-qe-hide").classList.toggle("active-amber", !!p.hidden);
    $("btn-qe-soldout").classList.toggle("active-red", !!p.soldOut);
    $("quick-edit-modal").style.display = "flex";
  }

  function closeQuickEditModal() {
    $("quick-edit-modal").style.display = "none";
    quickEditingProdId = null;
  }

  function openProductRegisterModal(editProd = null) {
    if (!editProd) {
      openNewProductRegisterPage();
      return;
    }
    fullEditingProdId = editProd.id;
    uploadedImageDataUrl = editProd.image || "";
    $("pr-modal-title").textContent = "행사상품 전체 수정";
    $("btn-pr-submit").textContent = "수정 저장";
    $("pr-preview-img").src = uploadedImageDataUrl || DEFAULT_IMG;
    $("pr-category").value = editProd.category || "오늘공구";
    $("pr-name").value = editProd.name;
    $("pr-price").value = editProd.price;
    $("pr-unlimited").checked = !!editProd.unlimitedStock;
    $("pr-stock").value = editProd.stock;
    $("pr-options").value = editProd.options ? editProd.options.join(", ") : "";
    $("pr-pitch").value = editProd.pitch || "";
    $("pr-memo").value = editProd.memo || "";
    $("prod-register-modal").style.display = "flex";
  }

  function renderCatalogModalList() {
    const q = ($("pa-search-name").value || "").trim().toLowerCase();
    const cat = $("pa-search-cat").value;
    const list = catalogProducts.filter((item) => {
      const mName = !q || item.name.toLowerCase().includes(q);
      const mCat = cat === "ALL" || item.category === cat;
      return mName && mCat;
    });

    $("pa-result-count").textContent = `검색결과 ${list.length}`;
    $("pa-selected-count").textContent = `${catalogSelectedIds.size}개 선택됨`;

    $("pa-catalog-list").innerHTML = list.map((item) => {
      const checked = catalogSelectedIds.has(item.id);
      return `
        <label class="pa-item-card ${checked ? "selected" : ""}">
          <input type="checkbox" data-cat-chk="${item.id}" ${checked ? "checked" : ""} />
          <img class="prod-thumb" src="${item.image || DEFAULT_IMG}" alt="${item.name}" />
          <div style="flex:1;min-width:0;">
            <div class="camp-meta-row"><span class="camp-meta-key">상품명</span><span class="camp-meta-val">${item.name}</span></div>
            <div class="camp-meta-row"><span class="camp-meta-key">카테고리</span><span class="camp-meta-val">${item.category}</span></div>
            <div class="camp-meta-row"><span class="camp-meta-key">가격</span><span class="camp-meta-val">${item.price.toLocaleString()}원</span></div>
            <div class="camp-meta-row"><span class="camp-meta-key">판매재고</span><span class="camp-meta-val">${item.stock}개</span></div>
          </div>
        </label>
      `;
    }).join("");

    $("pa-catalog-list").querySelectorAll("[data-cat-chk]").forEach((chk) => {
      chk.onchange = () => {
        if (chk.checked) catalogSelectedIds.add(chk.dataset.catChk);
        else catalogSelectedIds.delete(chk.dataset.catChk);
        renderCatalogModalList();
      };
    });
  }

  function openPickupListModal(onlyProdId = null) {
    const c = getEditingCampaign();
    if (!c) return;
    const prods = onlyProdId
      ? (c.products || []).filter((p) => p.id === onlyProdId)
      : (c.products || []);

    const rowsHtml = prods.length
      ? prods.map((p) => `
          <div class="pickup-summary-row">
            <div>
              <strong>${p.name}</strong>
              <div style="font-size:12px;color:#6b7280;">재고 ${p.unlimitedStock ? "무제한" : `${p.stock}개`} · 잔여 ${p.unlimitedStock ? "무제한" : `${Math.max(0, p.stock - (p.sold || 0))}개`}</div>
            </div>
            <div style="font-weight:700;color:#0075ff;">총 ${p.sold || 0}개 픽업</div>
          </div>
        `).join("")
      : `<p style="color:#6b7280;text-align:center;">표시할 픽업 내역이 없습니다.</p>`;

    $("cd-title").textContent = `${c.name} · 픽업리스트`;
    $("cd-body").innerHTML = `
      <div style="max-height:50vh;overflow-y:auto;">${rowsHtml}</div>
      <button type="button" id="btn-pickup-print" class="btn-search" style="width:100%;margin-top:14px;">인쇄하기</button>
    `;
    $("camp-dialog-modal").style.display = "flex";
    $("btn-pickup-print").onclick = () => window.print();
  }

  function downloadCampaignCsv() {
    const c = getEditingCampaign();
    if (!c) return;
    const header = ["상품명", "카테고리", "가격", "판매재고", "판매수량", "잔여재고", "판매매출", "상태"];
    const lines = [header.join(",")];
    (c.products || []).forEach((p) => {
      const remain = p.unlimitedStock ? "무제한" : Math.max(0, (p.stock || 0) - (p.sold || 0));
      const sales = (p.price || 0) * (p.sold || 0);
      const status = p.hidden ? "숨김" : (p.soldOut || (!p.unlimitedStock && remain === 0) ? "품절" : "판매중");
      lines.push([
        `"${String(p.name).replace(/"/g, '""')}"`,
        `"${p.category || "오늘공구"}"`,
        p.price || 0,
        p.unlimitedStock ? "무제한" : (p.stock || 0),
        p.sold || 0,
        remain,
        sales,
        status
      ].join(","));
    });

    const csvBlob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(csvBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${c.name}_판매현황.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("엑셀(CSV) 파일이 다운로드되었습니다.");
  }

  let stockDraftMap = {};
  function openStockView(id) {
    const c = campaigns.find((item) => item.id === id);
    if (!c) return;
    stockEditingId = c.id;
    stockDraftMap = {};
    (c.products || []).forEach((p) => { stockDraftMap[p.id] = p.stock; });

    $("stock-campaign-header").innerHTML = `
      <div style="font-size:18px;font-weight:700;">${c.name}</div>
      <div style="font-size:13px;color:#6b7280;margin-top:4px;">행사일 ${fmtKoreanDate(c.pickupDate)}</div>
    `;

    const prods = c.products || [];
    $("stock-items-list").innerHTML = prods.length ? prods.map((p) => `
      <div class="subview-card">
        <div style="font-weight:700;margin-bottom:6px;">${p.name}</div>
        <div style="font-size:14px;color:#4b5563;">가격 ${p.price.toLocaleString()}원 · 판매재고 ${p.unlimitedStock ? "무제한" : `${p.stock}개`} · 판매수량 ${p.sold}개</div>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-top:12px;border:1px solid #e5e7eb;border-radius:10px;padding:8px 12px;">
          <button type="button" class="page-btn" data-dec="${p.id}">-</button>
          <strong id="stock-val-${p.id}">${stockDraftMap[p.id]}개</strong>
          <button type="button" class="page-btn" data-inc="${p.id}">+</button>
        </div>
      </div>
    `).join("") : `<div class="subview-card" style="color:#6b7280;">등록된 상품이 없습니다.</div>`;

    $("stock-items-list").querySelectorAll("[data-dec]").forEach((b) => {
      b.onclick = () => {
        const pid = b.dataset.dec;
        stockDraftMap[pid] = Math.max(0, (stockDraftMap[pid] || 0) - 1);
        $(`stock-val-${pid}`).textContent = `${stockDraftMap[pid]}개`;
      };
    });
    $("stock-items-list").querySelectorAll("[data-inc]").forEach((b) => {
      b.onclick = () => {
        const pid = b.dataset.inc;
        stockDraftMap[pid] = (stockDraftMap[pid] || 0) + 1;
        $(`stock-val-${pid}`).textContent = `${stockDraftMap[pid]}개`;
      };
    });

    showView("stock");
  }

  function goToProductsPage() {
    const c = getEditingCampaign();
    try {
      sessionStorage.setItem("pendingAddCampaignId", c ? c.id : "");
    } catch (e) { }

    if (typeof window.renderManageProducts === "function") window.renderManageProducts();
    if (typeof window.enforceCampaignsViewVisibility === "function") window.enforceCampaignsViewVisibility();

    if (window.location.hash !== "#products") {
      window.location.hash = "#products";
    } else {
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    }
  }

  function bindEvents() {
    renderColorPalette();

    on("btn-toggle-extra-filter", "onclick", () => {
      const extra = $("camp-extra-filters");
      const btn = $("btn-toggle-extra-filter");
      if (!extra) return;
      const isOpen = extra.style.display !== "none";
      extra.style.display = isOpen ? "none" : "flex";
      if (btn) btn.classList.toggle("active", !isOpen);
    });

    on("date-range-trigger", "onclick", () => {
      const pop = $("camp-calendar-popover");
      if (!pop) return;
      const willOpen = pop.style.display === "none";
      pop.style.display = willOpen ? "block" : "none";
      if (willOpen) {
        pickStep = 0;
        const baseCalDate = filterState.startDate || filterState.endDate || new Date();
        const dt = baseCalDate instanceof Date ? baseCalDate : new Date(baseCalDate);
        const safeDt = Number.isNaN(dt.getTime()) ? new Date() : dt;
        calCursor = new Date(safeDt.getFullYear(), safeDt.getMonth(), 1);
        renderCalendar();
      }
    });

    on("btn-date-today", "onclick", () => {
      const range = getDefaultRange(new Date());
      filterState.startDate = range.start;
      filterState.endDate = range.end;
      if ($("camp-calendar-popover")) $("camp-calendar-popover").style.display = "none";
      updateDateRangeLabel();
      currentPage = 1;
      renderCampaignList();
    });

    on("btn-filter-reset", "onclick", () => {
      const def = getDefaultRange(new Date());
      filterState = { startDate: def.start, endDate: def.end, name: "", productName: "", status: "ALL" };
      if ($("filter-name")) $("filter-name").value = "";
      if ($("filter-product")) $("filter-product").value = "";
      if ($("filter-status")) $("filter-status").value = "ALL";
      currentPage = 1;
      renderCampaignList();
    });

    on("btn-filter-search", "onclick", () => {
      filterState.name = $("filter-name") ? $("filter-name").value : "";
      filterState.productName = $("filter-product") ? $("filter-product").value : "";
      filterState.status = $("filter-status") ? $("filter-status").value : "ALL";
      if ($("camp-calendar-popover")) $("camp-calendar-popover").style.display = "none";
      currentPage = 1;
      renderCampaignList();
    });

    on("btn-open-reorder", "onclick", openReorderView);
    on("btn-open-create", "onclick", openCreateForm);

    document.querySelectorAll("[data-back='list']").forEach((btn) => {
      btn.onclick = () => {
        renderCampaignList();
        showView("list");
      };
    });

    on("btn-reorder-reset", "onclick", () => {
      manualSortEnabled = false;
      if ($("reorder-manual-toggle")) $("reorder-manual-toggle").checked = false;
      reorderDraft = campaigns
        .filter((c) => c.status === "ACTIVE" && c.exposed)
        .sort((a, b) => b.pickupDate.localeCompare(a.pickupDate))
        .map((c) => ({ ...c }));
      renderReorderItems();
    });

    on("btn-reorder-save", "onclick", () => {
      manualSortEnabled = $("reorder-manual-toggle") ? $("reorder-manual-toggle").checked : false;
      reorderDraft.forEach((item, idx) => {
        const target = campaigns.find((c) => c.id === item.id);
        if (target) target.manualOrder = idx + 1;
      });
      campaigns.sort((a, b) => manualSortEnabled ? a.manualOrder - b.manualOrder : b.pickupDate.localeCompare(a.pickupDate));
      currentPage = 1;
      renderCampaignList();
      showView("list");
      showToast("노출순서가 저장되었습니다.");
    });

    on("f-display-name-opt", "onchange", () => {
      if ($("f-display-name")) $("f-display-name").style.display = $("f-display-name-opt").checked ? "block" : "none";
    });
    on("f-min-order", "onchange", () => {
      if ($("f-min-order-amt")) $("f-min-order-amt").style.display = $("f-min-order").checked ? "block" : "none";
    });
    on("f-auto-end-time", "onchange", () => {
      if ($("f-auto-end-time-val")) $("f-auto-end-time-val").style.display = $("f-auto-end-time").checked ? "block" : "none";
    });

    on("btn-form-save", "onclick", async (e) => {
      const btn = e?.currentTarget || document.getElementById("btn-form-save");
      if (btn?.dataset.saving === "1") return;

      const name = $("f-name") ? $("f-name").value.trim() : "";
      const pickupDate = $("f-pickup-date") ? String($("f-pickup-date").value || "").slice(0, 10) : "";
      if (!name || !pickupDate) {
        showToast("행사명과 수령일을 입력해 주세요.");
        return;
      }

      const origText = btn ? btn.textContent : "";
      if (btn) {
        btn.dataset.saving = "1";
        btn.disabled = true;
        btn.textContent = "저장 중...";
      }

      try {
        const checkedFulfillment = document.querySelector('input[name="f-fulfillment"]:checked');
        const fulfillment = checkedFulfillment ? checkedFulfillment.value : "PICKUP";

        if (editingId) {
          const c = getEditingCampaign();
          if (c) {
            c.name = name;
            c.pickupDate = pickupDate;
            c.fulfillment = fulfillment;
            if ($("f-two-col")) c.twoCol = $("f-two-col").checked;
            if ($("f-min-order")) c.minOrder = $("f-min-order").checked;
            if ($("f-min-order-amt")) c.minOrderAmt = Number($("f-min-order-amt").value) || 0;
            if ($("f-chat-order")) c.chatOrder = $("f-chat-order").checked;
            if ($("f-show-sheet")) c.showSheet = $("f-show-sheet").checked;
            if ($("f-show-stock")) c.showStock = $("f-show-stock").checked;
            if ($("f-show-sold")) c.showSold = $("f-show-sold").checked;
            await syncCampaignToSheet(c);
          }
          showToast("행사 정보가 저장되었습니다.");
        } else {
          const newCamp = {
            id: "c-" + Date.now(),
            name,
            pickupDate,
            status: "ACTIVE",
            exposed: false,
            manualOrder: 0,
            fulfillment,
            twoCol: $("f-two-col") ? $("f-two-col").checked : false,
            minOrder: $("f-min-order") ? $("f-min-order").checked : false,
            minOrderAmt: $("f-min-order-amt") ? (Number($("f-min-order-amt").value) || 0) : 0,
            chatOrder: $("f-chat-order") ? $("f-chat-order").checked : false,
            showSheet: $("f-show-sheet") ? $("f-show-sheet").checked : true,
            showStock: $("f-show-stock") ? $("f-show-stock").checked : true,
            showSold: $("f-show-sold") ? $("f-show-sold").checked : false,
            notice: "",
            manualOrders: [],
            products: []
          };
          campaigns.unshift(newCamp);
          await syncCampaignToSheet(newCamp);
          showToast("새 행사가 등록되었습니다.");
        }
        renderCampaignList();
        showView("list");
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.dataset.saving = "0";
          btn.textContent = origText || "저장";
        }
      }
    });

    on("btn-act-publish", "onclick", async () => {
      const c = getEditingCampaign();
      if (!c) return;
      c.status = "ACTIVE";
      c.exposed = !c.exposed;
      if ($("btn-act-publish")) $("btn-act-publish").textContent = c.exposed ? "내리기" : "올리기";
      await syncCampaignToSheet(c);
      showToast(c.exposed ? "고객 화면에 노출되었습니다." : "노출이 내려갔습니다.");
    });

    on("btn-act-end", "onclick", async () => {
      const c = getEditingCampaign();
      if (!c) return;
      c.status = "ENDED";
      c.exposed = false;
      await syncCampaignToSheet(c);
      showToast("행사가 종료되었습니다.");
      renderCampaignList();
      showView("list");
    });

    on("btn-act-delete", "onclick", () => {
      const c = getEditingCampaign();
      if (!c || !$("camp-dialog-modal")) return;
      $("cd-title").textContent = "행사 삭제 확인";
      $("cd-body").innerHTML = `
        <p style="font-size:15px;color:#374151;margin:8px 0 16px;">'${c.name}' 행사를 정말 삭제할까요?</p>
        <div class="filter-actions">
          <button type="button" id="btn-del-cancel" class="btn-act-gray">취소</button>
          <button type="button" id="btn-del-confirm" class="btn-act-pink">삭제하기</button>
        </div>
      `;
      $("camp-dialog-modal").style.display = "flex";
      on("btn-del-cancel", "onclick", () => { $("camp-dialog-modal").style.display = "none"; });
      on("btn-del-confirm", "onclick", async () => {
        const targetId = c.id;
        campaigns = campaigns.filter((item) => item.id !== targetId);
        editingId = null;
        $("camp-dialog-modal").style.display = "none";
        await deleteCampaignFromSheet(targetId);
        showToast("행사가 삭제되었습니다.");
        renderCampaignList();
        showView("list");
      });
    });

    on("btn-act-notice", "onclick", () => {
      const c = getEditingCampaign();
      if (!c || !$("camp-dialog-modal")) return;
      $("cd-title").textContent = "행사공지 등록";
      $("cd-body").innerHTML = `
        <textarea id="cd-notice-text" class="camp-input" rows="4" placeholder="고객 주문서 상단에 노출할 공지 문구를 입력하세요.">${c.notice || ""}</textarea>
        <button type="button" id="btn-notice-save" class="btn-search" style="width:100%;margin-top:12px;">공지 저장</button>
      `;
      $("camp-dialog-modal").style.display = "flex";
      on("btn-notice-save", "onclick", async () => {
        c.notice = $("cd-notice-text").value.trim();
        $("camp-dialog-modal").style.display = "none";
        renderNoticePreview(c);
        await syncCampaignToSheet(c);
        showToast("행사공지가 등록되었습니다.");
      });
    });

    on("btn-act-clone", "onclick", async () => {
      const src = getEditingCampaign();
      if (!src) return;
      const cloned = {
        ...JSON.parse(JSON.stringify(src)),
        id: "c-" + Date.now(),
        name: src.name + " (복사)",
        exposed: false,
        status: "ACTIVE"
      };
      campaigns.unshift(cloned);
      await syncCampaignToSheet(cloned);
      for (const prod of (cloned.products || [])) {
        prod.id = "p-" + Date.now() + "-" + Math.floor(Math.random() * 10000);
        prod.campaignId = cloned.id;
        prod.sold = 0;
        prod.pending = 0;
        prod.soldOut = false;
        await syncProductToSheet(cloned.id, prod);
      }
      showToast("행사가 복제되었습니다.");
      renderCampaignList();
      showView("list");
    });

    on("btn-act-manual-order", "onclick", () => {
      const c = getEditingCampaign();
      if (!c || !$("camp-dialog-modal")) return;
      const prodOptions = (c.products || []).map((p) => `<option value="${p.id}">${p.name} (${p.price.toLocaleString()}원)</option>`).join("");
      if (!prodOptions) {
        showToast("먼저 행사상품을 1개 이상 등록해 주세요.");
        return;
      }
      $("cd-title").textContent = "수기주문 등록";
      $("cd-body").innerHTML = `
        <div class="camp-form-stack">
          <input type="text" id="mo-customer" class="camp-input" placeholder="고객 닉네임 / 식별명" />
          <select id="mo-prod" class="camp-select">${prodOptions}</select>
          <input type="number" id="mo-qty" class="camp-input" value="1" min="1" placeholder="수량" />
          <button type="button" id="btn-mo-save" class="btn-search" style="width:100%;">수기주문 접수</button>
        </div>
      `;
      $("camp-dialog-modal").style.display = "flex";
      on("btn-mo-save", "onclick", async () => {
        const cust = $("mo-customer").value.trim() || "매장수기주문";
        const pid = $("mo-prod").value;
        const qty = Math.max(1, Number($("mo-qty").value) || 1);
        const prod = (c.products || []).find((p) => p.id === pid);
        if (prod) {
          prod.sold = Number(prod.sold || 0) + qty;
          if (!prod.unlimitedStock && (Number(prod.stock || 0) - prod.sold) <= 0) {
            prod.soldOut = true;
          }
          c.manualOrders = c.manualOrders || [];
          c.manualOrders.push({ customer: cust, productName: prod.name, qty, createdAt: new Date().toISOString() });
          $("camp-dialog-modal").style.display = "none";
          await syncProductToSheet(c.id, prod);
          renderCampaignProducts();
          showToast(`${cust}님 수기주문(${prod.name} ${qty}개)이 반영되었습니다.`);
        }
      });
    });

    on("btn-copy-link", "onclick", () => {
      const c = getEditingCampaign();
      const link = `${window.location.origin}/?campaign=${c ? c.id : ""}`;
      copyToClipboard(link, "행사링크가 복사되었습니다.");
    });

    on("btn-toggle-detail-mode", "onclick", () => {
      prodDetailMode = !prodDetailMode;
      renderCampaignProducts();
    });

    on("btn-toggle-prod-search", "onclick", () => {
      const bar = $("prod-search-bar");
      if (!bar) return;
      const open = bar.style.display === "none";
      bar.style.display = open ? "flex" : "none";
      if (open && $("prod-search-input")) $("prod-search-input").focus();
    });

    on("prod-search-input", "oninput", () => {
      prodSearchQuery = $("prod-search-input").value;
      renderCampaignProducts();
    });

    on("btn-prod-search-cancel", "onclick", () => {
      prodSearchQuery = "";
      if ($("prod-search-input")) $("prod-search-input").value = "";
      if ($("prod-search-bar")) $("prod-search-bar").style.display = "none";
      renderCampaignProducts();
    });

    on("btn-prod-register", "onclick", () => openNewProductRegisterPage());
    on("btn-prod-add-existing", "onclick", () => goToProductsPage());

    on("btn-pr-back", "onclick", () => {
      renderCampaignProducts();
      showView("form");
    });

    const triggerProductImagePicker = () => {
      const fileInput =
        $("cpr-image-file") ||
        document.querySelector('#cpr-view input[type="file"], #cpr-form-view input[type="file"], input[id*="cpr"][type="file"]');
      if (fileInput) {
        fileInput.click();
      }
    };

    const imgBtn =
      $("btn-cpr-image") ||
      $("btn-cpr-image-upload") ||
      Array.from(document.querySelectorAll("button")).find((b) => b.textContent && b.textContent.trim() === "이미지 등록");
    if (imgBtn) {
      imgBtn.onclick = (e) => {
        e.preventDefault();
        triggerProductImagePicker();
      };
    }

    on("cpr-image-file", "onchange", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;

      const previewImg =
        $("cpr-preview-img") ||
        document.querySelector('#cpr-view img, #cpr-form-view img, img[id*="cpr-preview"]');

      const applyImageData = (dataUrl) => {
        if (typeof cprDraft === "object" && cprDraft) {
          cprDraft.image = dataUrl;
        }
        if (previewImg) {
          previewImg.src = dataUrl;
          previewImg.style.display = "block";
          previewImg.style.opacity = "1";
          previewImg.style.visibility = "visible";
          previewImg.style.objectFit = "cover";
        }
      };

      const reader = new FileReader();
      reader.onload = (ev) => {
        const rawUrl = ev.target && ev.target.result ? String(ev.target.result) : "";
        if (!rawUrl) return;

        const img = new Image();
        img.onload = () => {
          const maxSide = 700;
          let { width, height } = img;
          if (width > maxSide || height > maxSide) {
            if (width >= height) {
              height = Math.max(1, Math.round((height * maxSide) / width));
              width = maxSide;
            } else {
              width = Math.max(1, Math.round((width * maxSide) / height));
              height = maxSide;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL("image/jpeg", 0.8);
          applyImageData(compressed);
          showToast("상품 이미지가 등록되었습니다.");
        };
        img.onerror = () => {
          applyImageData(rawUrl);
          showToast("상품 이미지가 등록되었습니다.");
        };
        img.src = rawUrl;
      };
      reader.readAsDataURL(file);
    });

    on("cpr-unlimited-stock", "onchange", syncStockModeUI);

    on("cpr-promo-enabled", "onchange", () => {
      const onOff = !!$("cpr-promo-enabled")?.checked;
      if ($("btn-cpr-promo-add")) $("btn-cpr-promo-add").style.display = onOff ? "inline-flex" : "none";
      if ($("cpr-promo-body")) $("cpr-promo-body").style.display = onOff ? "block" : "none";
      if (onOff) renderPromoRows();
    });

    on("btn-cpr-promo-add", "onclick", () => {
      cprDraft.promos.push("");
      renderPromoRows();
    });

    on("cpr-qty-discount-enabled", "onchange", () => {
      const onOff = !!$("cpr-qty-discount-enabled")?.checked;
      if ($("btn-cpr-discount-add")) $("btn-cpr-discount-add").style.display = onOff ? "inline-flex" : "none";
      if ($("cpr-qty-discount-summary")) $("cpr-qty-discount-summary").style.display = onOff ? "inline" : "none";
      if ($("cpr-discount-body")) $("cpr-discount-body").style.display = onOff ? "block" : "none";
      if (onOff) renderDiscountRows();
    });

    on("btn-cpr-discount-add", "onclick", () => {
      const last = cprDraft.discounts[cprDraft.discounts.length - 1];
      const nextQty = last ? (Number(last.minQty) || 2) + 1 : 2;
      cprDraft.discounts.push({ minQty: nextQty, unitPrice: "" });
      renderDiscountRows();
    });

    on("cpr-option-enabled", "onchange", () => {
      const onOff = !!$("cpr-option-enabled")?.checked;
      if ($("btn-cpr-option-add")) $("btn-cpr-option-add").style.display = onOff ? "inline-flex" : "none";
      if ($("cpr-option-body")) $("cpr-option-body").style.display = onOff ? "block" : "none";
      if (onOff) renderOptionRows();
    });

    on("btn-cpr-option-add", "onclick", () => {
      cprDraft.options.push({ label: "", priceAdj: "-", stock: "" });
      renderOptionRows();
    });

    on("cpr-max-qty-enabled", "onchange", () => {
      if ($("cpr-max-qty-body")) {
        $("cpr-max-qty-body").style.display = $("cpr-max-qty-enabled")?.checked ? "block" : "none";
      }
    });

    on("cpr-memo-enabled", "onchange", () => {
      if ($("cpr-memo-body")) {
        $("cpr-memo-body").style.display = $("cpr-memo-enabled")?.checked ? "block" : "none";
      }
    });

    on("btn-cpr-submit", "onclick", submitNewProductRegister);

    on("btn-cpr-open-pitch-modal", "onclick", () => {
      if ($("cpr-pitch-text")) $("cpr-pitch-text").value = cprDraft.pitch || "";
      if ($("cpr-pitch-template")) $("cpr-pitch-template").value = "";
      if ($("btn-cpr-generate-pitch")) $("btn-cpr-generate-pitch").disabled = true;
      if ($("cpr-pitch-modal")) $("cpr-pitch-modal").style.display = "flex";
    });

    on("btn-cpr-pitch-close", "onclick", () => {
      if ($("cpr-pitch-modal")) $("cpr-pitch-modal").style.display = "none";
    });
    on("btn-cpr-pitch-cancel", "onclick", () => {
      if ($("cpr-pitch-modal")) $("cpr-pitch-modal").style.display = "none";
    });

    on("btn-cpr-pitch-copy", "onclick", () => {
      copyToClipboard($("cpr-pitch-text")?.value || "", "판매문구가 복사되었습니다.");
    });

    on("cpr-pitch-template", "onchange", () => {
      if ($("btn-cpr-generate-pitch")) {
        $("btn-cpr-generate-pitch").disabled = !$("cpr-pitch-template")?.value;
      }
    });

    on("btn-cpr-generate-pitch", "onclick", () => {
      const tpl = $("cpr-pitch-template")?.value;
      if (!tpl) return;
      const pName = ($("cpr-name")?.value || "").trim() || "오늘의 행사상품";
      const pPrice = Number($("cpr-price")?.value || 0);
      const cName = getEditingCampaign()?.name || "오늘공구";
      if ($("cpr-pitch-text")) {
        $("cpr-pitch-text").value = tpl === "PICKUP_LIMITED"
          ? `[${cName}] ${pName}\n판매가: ${pPrice.toLocaleString()}원\n수령일 픽업 한정 수량으로 준비했어요!`
          : `🔥 [${cName} 특가]\n${pName} - ${pPrice.toLocaleString()}원\n주문서에서 수량 확인 후 예약해 주세요!`;
      }
      showToast("판매문구가 생성되었습니다.");
    });

    on("btn-cpr-new-template", "onclick", () => {
      showToast("기본 서식 2종이 제공되며, 생성된 문구는 위에서 바로 수정할 수 있습니다.");
    });

    on("btn-cpr-pitch-save", "onclick", () => {
      cprDraft.pitch = ($("cpr-pitch-text")?.value || "").trim();
      if ($("cpr-pitch-modal")) $("cpr-pitch-modal").style.display = "none";
      showToast("판매문구가 저장되었습니다.");
    });

    on("cpr-ed-size", "onchange", () => {
      const size = $("cpr-ed-size")?.value || "12px";
      if ($("cpr-editor-body")) $("cpr-editor-body").style.fontSize = size;
    });

    on("btn-cpr-ed-color", "onclick", (e) => {
      e.stopPropagation();
      if ($("cpr-align-menu")) $("cpr-align-menu").style.display = "none";
      const pal = $("cpr-color-palette");
      if (pal) pal.style.display = pal.style.display === "none" ? "grid" : "none";
    });

    on("btn-cpr-ed-bold", "onclick", () => {
      if ($("cpr-editor-body")) {
        $("cpr-editor-body").focus();
        document.execCommand("bold", false, null);
      }
    });

    on("btn-cpr-ed-list", "onclick", () => {
      if ($("cpr-editor-body")) {
        $("cpr-editor-body").focus();
        document.execCommand("insertUnorderedList", false, null);
      }
    });

    on("btn-cpr-ed-align", "onclick", (e) => {
      e.stopPropagation();
      if ($("cpr-color-palette")) $("cpr-color-palette").style.display = "none";
      const menu = $("cpr-align-menu");
      if (menu) menu.style.display = menu.style.display === "none" ? "flex" : "none";
    });

    document.querySelectorAll("#cpr-align-menu [data-align]").forEach((btn) => {
      btn.onclick = () => {
        if ($("cpr-editor-body")) {
          $("cpr-editor-body").focus();
          document.execCommand(btn.dataset.align, false, null);
        }
        if ($("cpr-align-menu")) $("cpr-align-menu").style.display = "none";
      };
    });

    on("cpr-ed-img-file", "onchange", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file || !$("cpr-editor-body")) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        $("cpr-editor-body").focus();
        document.execCommand("insertImage", false, ev.target.result);
      };
      reader.readAsDataURL(file);
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest("#btn-cpr-ed-color") && !e.target.closest("#cpr-color-palette")) {
        if ($("cpr-color-palette")) $("cpr-color-palette").style.display = "none";
      }
      if (!e.target.closest("#btn-cpr-ed-align") && !e.target.closest("#cpr-align-menu")) {
        if ($("cpr-align-menu")) $("cpr-align-menu").style.display = "none";
      }
    });

    on("btn-prod-delete-selected", "onclick", async () => {
      const c = getEditingCampaign();
      if (!c || selectedProdIds.size === 0) {
        showToast("삭제할 상품을 먼저 선택해 주세요.");
        return;
      }
      const targets = Array.from(selectedProdIds);
      c.products = (c.products || []).filter((p) => !selectedProdIds.has(p.id));
      selectedProdIds.clear();
      for (const pid of targets) {
        await deleteProductFromSheet(c.id, pid);
      }
      renderCampaignProducts();
      showToast("선택한 상품이 삭제되었습니다.");
    });

    on("btn-prod-pickup-list", "onclick", () => openPickupListModal(null));
    on("btn-prod-slip-print", "onclick", () => window.print());
    on("btn-prod-excel", "onclick", downloadCampaignCsv);

    on("btn-qe-close", "onclick", closeQuickEditModal);

    on("btn-qe-hide", "onclick", async () => {
      const c = getEditingCampaign();
      const p = c && (c.products || []).find((item) => item.id === quickEditingProdId);
      if (!p) return;
      p.hidden = !p.hidden;
      if ($("btn-qe-hide")) $("btn-qe-hide").classList.toggle("active-amber", p.hidden);
      await syncProductToSheet(c.id, p);
      renderCampaignProducts();
      showToast(p.hidden ? "상품을 숨김 처리했습니다." : "상품 숨김을 해제했습니다.");
    });

    on("btn-qe-soldout", "onclick", async () => {
      const c = getEditingCampaign();
      const p = c && (c.products || []).find((item) => item.id === quickEditingProdId);
      if (!p) return;
      p.soldOut = !p.soldOut;
      if ($("btn-qe-soldout")) $("btn-qe-soldout").classList.toggle("active-red", p.soldOut);
      await syncProductToSheet(c.id, p);
      renderCampaignProducts();
      showToast(p.soldOut ? "품절 처리되었습니다." : "품절이 해제되었습니다.");
    });

    on("btn-qe-stock-minus", "onclick", () => {
      if ($("qe-stock")) $("qe-stock").value = Math.max(0, (Number($("qe-stock").value) || 0) - 1);
    });
    on("btn-qe-stock-plus", "onclick", () => {
      if ($("qe-stock")) $("qe-stock").value = (Number($("qe-stock").value) || 0) + 1;
    });

    on("btn-qe-copy-link", "onclick", () => {
      const link = `${window.location.origin}/?product=${quickEditingProdId}`;
      copyToClipboard(link, "상품링크가 복사되었습니다.");
    });

    on("btn-qe-copy-pitch", "onclick", () => {
      const c = getEditingCampaign();
      const p = c && (c.products || []).find((item) => item.id === quickEditingProdId);
      if (!p) return;
      const pitch = p.pitch || `[장날동천 공구] ${p.name} - ${(p.price || 0).toLocaleString()}원\n주문링크: ${window.location.origin}/?product=${p.id}`;
      copyToClipboard(pitch, "오픈톡 판매문구가 복사되었습니다.");
    });

    on("btn-qe-full-edit", "onclick", () => {
      const c = getEditingCampaign();
      const p = c && (c.products || []).find((item) => item.id === quickEditingProdId);
      closeQuickEditModal();
      if (p) openProductRegisterModal(p);
    });

    on("btn-qe-save", "onclick", async () => {
      const c = getEditingCampaign();
      const p = c && (c.products || []).find((item) => item.id === quickEditingProdId);
      if (!p) return;
      if ($("qe-price")) p.price = Math.max(0, Number($("qe-price").value) || 0);
      if ($("qe-stock")) p.stock = Math.max(0, Number($("qe-stock").value) || 0);
      if ($("qe-name")) p.name = $("qe-name").value.trim() || p.name;
      if ($("qe-category")) p.category = $("qe-category").value;
      if (!p.unlimitedStock) {
        p.soldOut = Math.max(0, Number(p.stock || 0) - Number(p.sold || 0)) <= 0;
      }
      closeQuickEditModal();
      await syncProductToSheet(c.id, p);
      renderCampaignProducts();
      showToast("빠른 수정 내용이 저장되었습니다.");
    });

    on("btn-pr-close", "onclick", () => {
      if ($("prod-register-modal")) $("prod-register-modal").style.display = "none";
    });

    on("pr-image-file", "onchange", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        uploadedImageDataUrl = ev.target.result;
        if ($("pr-preview-img")) $("pr-preview-img").src = uploadedImageDataUrl;
      };
      reader.readAsDataURL(file);
    });

    on("btn-pr-gen-pitch", "onclick", () => {
      const name = ($("pr-name") ? $("pr-name").value.trim() : "") || "오늘의 특가 상품";
      const price = $("pr-price") ? (Number($("pr-price").value) || 0) : 0;
      if ($("pr-pitch")) {
        $("pr-pitch").value = `🔥 [장날동천 오늘공구]\n${name}\n특가 ${price.toLocaleString()}원! 한정 수량으로 조기 품절될 수 있습니다.`;
      }
      showToast("판매문구가 자동 생성되었습니다.");
    });

    on("btn-pr-submit", "onclick", async () => {
      const c = getEditingCampaign();
      if (!c) return;
      const name = $("pr-name") ? $("pr-name").value.trim() : "";
      const price = $("pr-price") ? (Number($("pr-price").value) || 0) : 0;
      const stock = ($("pr-unlimited") && $("pr-unlimited").checked) ? 9999 : ($("pr-stock") ? (Number($("pr-stock").value) || 0) : 0);
      if (!name || price <= 0) {
        showToast("상품명과 가격을 정확히 입력해 주세요.");
        return;
      }
      const options = ($("pr-options") ? $("pr-options").value : "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      if (fullEditingProdId) {
        const target = (c.products || []).find((p) => p.id === fullEditingProdId);
        if (target) {
          if ($("pr-category")) target.category = $("pr-category").value;
          target.name = name;
          target.price = price;
          target.stock = stock;
          target.options = options;
          if ($("pr-pitch")) target.pitch = $("pr-pitch").value.trim();
          if ($("pr-memo")) target.memo = $("pr-memo").value.trim();
          if (uploadedImageDataUrl) target.image = uploadedImageDataUrl;
          target.soldOut = !target.unlimitedStock && Math.max(0, Number(target.stock || 0) - Number(target.sold || 0)) <= 0;
          await syncProductToSheet(c.id, target);
        }
        showToast("상품 정보가 수정되었습니다.");
      } else {
        const newProd = {
          id: "p-" + Date.now(),
          campaignId: c.id,
          category: $("pr-category") ? $("pr-category").value : "오늘공구",
          name,
          price,
          stock,
          unlimitedStock: Boolean($("pr-unlimited") && $("pr-unlimited").checked),
          sold: 0,
          pending: 0,
          hidden: false,
          soldOut: stock <= 0 && !($("pr-unlimited") && $("pr-unlimited").checked),
          image: uploadedImageDataUrl || DEFAULT_IMG,
          options,
          pitch: $("pr-pitch") ? $("pr-pitch").value.trim() : "",
          memo: $("pr-memo") ? $("pr-memo").value.trim() : ""
        };
        c.products = c.products || [];
        c.products.unshift(newProd);
        catalogProducts.unshift({ ...newProd });
        await syncProductToSheet(c.id, newProd);
        showToast("새 행사상품이 등록되었습니다.");
      }

      if ($("prod-register-modal")) $("prod-register-modal").style.display = "none";
      renderCampaignProducts();
    });

    on("btn-pa-close", "onclick", () => {
      if ($("prod-add-modal")) $("prod-add-modal").style.display = "none";
    });
    on("btn-pa-search", "onclick", renderCatalogModalList);
    on("btn-pa-reset", "onclick", () => {
      if ($("pa-search-name")) $("pa-search-name").value = "";
      if ($("pa-search-cat")) $("pa-search-cat").value = "ALL";
      renderCatalogModalList();
    });

    on("btn-pa-confirm", "onclick", async () => {
      const c = getEditingCampaign();
      if (!c || catalogSelectedIds.size === 0) {
        showToast("추가할 상품을 선택해 주세요.");
        return;
      }
      c.products = c.products || [];
      const addedList = [];
      catalogProducts.forEach((item) => {
        if (catalogSelectedIds.has(item.id)) {
          const added = {
            ...JSON.parse(JSON.stringify(item)),
            id: "p-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
            campaignId: c.id,
            sold: 0,
            pending: 0,
            hidden: false,
            soldOut: false
          };
          c.products.push(added);
          addedList.push(added);
        }
      });
      if ($("prod-add-modal")) $("prod-add-modal").style.display = "none";
      for (const prod of addedList) {
        await syncProductToSheet(c.id, prod);
      }
      renderCampaignProducts();
      showToast(`${addedList.length}개 상품이 행사에 추가되었습니다.`);
    });

    on("btn-cd-close", "onclick", () => {
      if ($("camp-dialog-modal")) $("camp-dialog-modal").style.display = "none";
    });

    on("btn-stock-apply", "onclick", async () => {
        if (!stockEditingId) return;
        const c = campaigns.find((item) => item.id === stockEditingId);
        if (c) {
          for (const p of (c.products || [])) {
            if (stockDraftMap[p.id] !== undefined) {
              p.stock = Math.max(0, Number(stockDraftMap[p.id]) || 0);
              if (!p.unlimitedStock) {
                p.soldOut = Math.max(0, p.stock - Number(p.sold || 0)) <= 0;
              }
              try {
                await syncProductToSheet(c.id, p);
              } catch (_) {
                // 시트 동기화 응답 읽기 오류는 무시하고 화면/로컬 반영 유지
              }
            }
          }
        }
        renderCampaignList();
      showView("list");
      showToast("재고가 조정되었습니다.");
    });

    const closeProductEditView = () => {
      const editView = document.getElementById("camp-prod-edit-view");
      if (editView) {
        editView.style.setProperty("display", "none", "important");
      }

      if (typeof showView === "function") {
        const detailView = document.getElementById("camp-detail-view");
        const formView = document.getElementById("camp-form-view");
        if (detailView && detailView.dataset.wasActive === "true") {
          detailView.style.setProperty("display", "block", "important");
        } else if (formView && formView.dataset.wasActive === "true") {
          formView.style.setProperty("display", "block", "important");
        } else {
          showView("list");
          const listView = document.getElementById("camp-list-view");
          if (listView) {
            listView.style.setProperty("display", "block", "important");
          }
        }
      } else {
        const listView = document.getElementById("camp-list-view");
        if (listView) {
          listView.style.setProperty("display", "block", "important");
        }
      }

      if (typeof renderCampaignProducts === "function") {
        renderCampaignProducts();
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    };

    const btnProdEditBack = document.getElementById("btn-prod-edit-back");
    if (btnProdEditBack) {
      btnProdEditBack.onclick = closeProductEditView;
    }

    document.addEventListener("click", (e) => {
      if (e.target && typeof e.target.closest === "function" && e.target.closest("#btn-prod-edit-back")) {
        e.preventDefault();
        closeProductEditView();
      }
    });
  }

  async function init() {
    if (!$("campaigns-module")) return;
    bindEvents();
    currentPage = 1;
    showView("list");
    isLoadingCampaigns = true;
    renderCampaignList();
    await fetchCampaignsFromSheet();
    isLoadingCampaigns = false;
    renderCampaignList();
  }

  window.CampaignsModule = {
    init,
    openCampaignById: (campId) => {
      if (!campId) return false;
      const found = campaigns.find((item) => String(item.id) === String(campId));
      if (!found) return false;
      openEditForm(found.id);
      return true;
    }
  };

  init();
})();

let editingProductContext = { campaignId: null, productId: null };

  (() => {
  const DEFAULT_PE_IMG = "https://placehold.co/160x160/f3f4f6/9ca3af?text=ITEM";
  const PE_RECOMMENDED_PROMOS = [
    "오늘 픽업 한정 특가! 조기 마감될 수 있어요.",
    "매장에서 직접 준비한 신선한 구성으로 만나보세요.",
    "1인·가족 식사 모두 추천하는 인기 메뉴입니다."
  ];
  const PE_PALETTE = [
    "#000000", "#dc2626", "#ea580c", "#eab308", "#16a34a", "#2563eb", "#7c3aed",
    "#ffffff", "#fecaca", "#fed7aa", "#fef08a", "#bbf7d0", "#bfdbfe", "#ddd6fe",
    "#9ca3af", "#f87171", "#fb923c", "#facc15", "#4ade80", "#60a5fa", "#a78bfa",
    "#4b5563", "#991b1b", "#9a3412", "#854d0e", "#166534", "#1e40af", "#5b21b6"
  ];

  const pe$ = (id) => document.getElementById(id);

  window.editingProductContext = window.editingProductContext || {
    campaignId: null,
    productId: null
  };

  let peDraft = {
    image: "",
    pitch: "",
    promos: [""],
    discounts: [{ minQty: 2, unitPrice: "" }],
    options: [{ label: "", priceAdj: "-", stock: "" }]
  };

  let isOpeningProdEdit = false;

  function peToast(msg) {
    if (typeof showToast === "function") {
      showToast(msg);
    } else if (window.UI && typeof window.UI.toast === "function") {
      window.UI.toast(msg, "success");
    } else {
      const t = pe$("camp-toast");
      if (!t) return;
      t.textContent = msg;
      t.style.display = "block";
      clearTimeout(t._peTimer);
      t._peTimer = setTimeout(() => {
        t.style.display = "none";
      }, 2200);
    }
  }

  function peCopy(text, okMsg) {
    if (!text) {
      peToast("복사할 내용이 없습니다.");
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => peToast(okMsg)).catch(() => fallbackPeCopy(text, okMsg));
    } else {
      fallbackPeCopy(text, okMsg);
    }
  }

  function fallbackPeCopy(text, okMsg) {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      peToast(okMsg);
    } catch (_) {
      peToast("복사에 실패했습니다.");
    }
    document.body.removeChild(ta);
  }

  function getCampaignsArray() {
    if (typeof campaigns !== "undefined" && Array.isArray(campaigns)) return campaigns;
    if (Array.isArray(window.campaigns)) return window.campaigns;
    return [];
  }

  function resolveCampAndProd(campaignId, productId) {
    const campList = getCampaignsArray();
    const currentEditing = typeof getEditingCampaign === "function" ? getEditingCampaign() : null;

    let camp =
      (campaignId && campList.find((c) => String(c.id ?? c.campaignId ?? "") === String(campaignId))) ||
      (currentEditing && (!campaignId || String(currentEditing.id ?? currentEditing.campaignId ?? "") === String(campaignId))
        ? currentEditing
        : null) ||
      campList.find((c) => Array.isArray(c.products) && c.products.some((p) => String(p.id ?? p.productId ?? "") === String(productId))) ||
      currentEditing ||
      null;

    const prodList = Array.isArray(camp?.products) ? camp.products : [];
    let prod = prodList.find((p) => String(p.id ?? p.productId ?? p.prodId ?? "") === String(productId)) || null;

    if (!prod && productId) {
      const cardEl =
        document.querySelector(`.prod-item-card[data-prod-id="${CSS.escape(String(productId))}"]`) ||
        document.querySelector(`[data-open-prod-edit="${CSS.escape(String(productId))}"]`)?.closest(".prod-item-card");

      if (cardEl) {
        const nameText = cardEl.querySelector(".prod-title-line strong")?.textContent?.trim() || "";
        const catText = cardEl.querySelector(".prod-cat-label")?.textContent?.trim() || "오늘공구";
        const thumbSrc = cardEl.querySelector(".prod-thumb")?.getAttribute("src") || DEFAULT_PE_IMG;
        let priceNum = 0;
        let stockNum = 0;
        let isUnlimited = false;

        cardEl.querySelectorAll(".camp-meta-row").forEach((row) => {
          const k = row.querySelector(".camp-meta-key")?.textContent?.trim() || "";
          const v = row.querySelector(".camp-meta-val")?.textContent?.trim() || "";
          if (k === "가격") priceNum = Number(v.replace(/[^0-9]/g, "")) || 0;
          else if (k === "판매재고") {
            if (v.includes("무제한") || v.includes("제한 없음")) isUnlimited = true;
            else stockNum = Number(v.replace(/[^0-9]/g, "")) || 0;
          }
        });

        prod = {
          id: String(productId),
          campaignId: String(camp?.id ?? camp?.campaignId ?? campaignId ?? ""),
          name: nameText,
          category: catText,
          price: priceNum,
          stock: stockNum,
          unlimitedStock: isUnlimited,
          sold: 0,
          pending: 0,
          hidden: false,
          soldOut: false,
          image: thumbSrc,
          options: [],
          optionDetails: [],
          quantityDiscounts: [],
          promos: [],
          maxOrderQty: null,
          taxType: "TAXABLE",
          pitch: "",
          memo: "",
          detailHtml: ""
        };

        if (camp) {
          camp.products = camp.products || [];
          camp.products.push(prod);
        }
      }
    }

    return { camp, prod };
  }

  function hideProdEditView() {
    const editView = pe$("camp-prod-edit-view");
    if (editView) {
      editView.style.setProperty("display", "none", "important");
    }
  }

  function showOnlyProdEditView() {
    const editView = pe$("camp-prod-edit-view");
    if (!editView) return;

    const candidateViews = [
      pe$("camp-list-view"),
      pe$("camp-detail-view"),
      pe$("camp-form-view"),
      pe$("camp-prod-register-view"),
      pe$("camp-stock-view"),
      pe$("camp-reorder-view")
    ];

    candidateViews.forEach((view) => {
      if (!view) return;
      const computed = window.getComputedStyle(view).display;
      if (computed !== "none") {
        view.dataset.prevProdEditActive = "true";
      }
      view.style.setProperty("display", "none", "important");
    });

    editView.style.removeProperty("display");
    editView.style.setProperty("display", "flex", "important");
    editView.style.setProperty("flex-direction", "column", "important");
  }

  function returnToCampaignEditView() {
    hideProdEditView();

    const listView = pe$("camp-list-view");
    const detailView = pe$("camp-detail-view");
    const formView = pe$("camp-form-view");

    if (listView) {
      listView.style.setProperty("display", "none", "important");
    }

    if (formView && (formView.dataset.prevProdEditActive === "true" || formView.querySelector(".prod-item-card"))) {
      if (detailView) detailView.style.setProperty("display", "none", "important");
      formView.style.removeProperty("display");
      formView.style.setProperty("display", "block", "important");
      formView.dataset.prevProdEditActive = "false";
      if (typeof renderCampaignProducts === "function") renderCampaignProducts();
      return;
    }

    if (detailView && (detailView.dataset.prevProdEditActive === "true" || detailView.querySelector(".prod-item-card"))) {
      if (formView) formView.style.setProperty("display", "none", "important");
      detailView.style.removeProperty("display");
      detailView.style.setProperty("display", "block", "important");
      detailView.dataset.prevProdEditActive = "false";
      if (typeof renderCampaignProducts === "function") renderCampaignProducts();
      return;
    }

    if (typeof window.showView === "function") {
      window.showView("list");
    }
  }

  function syncPeStockUI() {
    const unlimited = Boolean(pe$("pe-unlimited-stock")?.checked);
    if (pe$("pe-unlimited-help")) pe$("pe-unlimited-help").style.display = unlimited ? "block" : "none";
    if (pe$("pe-stock-wrap")) pe$("pe-stock-wrap").style.display = unlimited ? "none" : "block";
    if (pe$("pe-stock-unlimited-box")) pe$("pe-stock-unlimited-box").style.display = unlimited ? "block" : "none";
  }

  function updatePeDiscountSummary() {
    const first = peDraft.discounts[0] || { minQty: 2, unitPrice: "" };
    const priceNum = Number(first.unitPrice) || 0;
    if (pe$("pe-qty-discount-summary")) {
      pe$("pe-qty-discount-summary").textContent = `(${first.minQty || 2}개 이상 ${priceNum.toLocaleString()}원)`;
    }
  }

  function renderPePromoRows() {
    const box = pe$("pe-promo-list");
    if (!box) return;
    if (!peDraft.promos.length) peDraft.promos = [""];

    box.innerHTML = peDraft.promos.map((text, idx) => `
      <div class="cpr-dynamic-row" data-pe-promo-idx="${idx}">
        ${peDraft.promos.length > 1 ? `<button type="button" class="cpr-remove-x" data-pe-rm-promo="${idx}">✕</button>` : ""}
        <input type="text" class="camp-input cpr-promo-input" data-pe-promo-field="${idx}" value="${String(text || "").replace(/"/g, "&quot;")}" placeholder="상품 문구 입력 또는 아래에서 추천 문구 선택" />
        <div class="cpr-inline-tools">
          <button type="button" class="btn-outline-blue" data-pe-rec-promo="${idx}">추천 문구 ▾</button>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-pe-promo-field]").forEach((inp) => {
      inp.oninput = () => {
        peDraft.promos[Number(inp.dataset.pePromoField)] = inp.value;
      };
    });

    box.querySelectorAll("[data-pe-rm-promo]").forEach((btn) => {
      btn.onclick = () => {
        peDraft.promos.splice(Number(btn.dataset.peRmPromo), 1);
        renderPePromoRows();
      };
    });

    box.querySelectorAll("[data-pe-rec-promo]").forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.peRecPromo);
        peDraft.promos[i] = PE_RECOMMENDED_PROMOS[i % PE_RECOMMENDED_PROMOS.length];
        renderPePromoRows();
        peToast("추천 문구가 입력되었습니다.");
      };
    });
  }

  function renderPeDiscountRows() {
    const box = pe$("pe-discount-list");
    if (!box) return;
    if (!peDraft.discounts.length) peDraft.discounts = [{ minQty: 2, unitPrice: "" }];
    updatePeDiscountSummary();

    box.innerHTML = peDraft.discounts.map((row, idx) => `
      <div class="cpr-dynamic-row" data-pe-disc-idx="${idx}">
        ${peDraft.discounts.length > 1 ? `<button type="button" class="cpr-remove-x" data-pe-rm-disc="${idx}">✕</button>` : ""}
        <div class="cpr-two-col" style="margin-top:0;">
          <div>
            <span class="cpr-mini-label">수량기준 *</span>
            <input type="number" class="camp-input" min="2" data-pe-disc-qty="${idx}" value="${row.minQty ?? 2}" placeholder="2" />
          </div>
          <div>
            <span class="cpr-mini-label">개당 판매가 *</span>
            <input type="number" class="camp-input" min="0" data-pe-disc-price="${idx}" value="${row.unitPrice ?? ""}" placeholder="개당 판매가 *" />
          </div>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-pe-disc-qty]").forEach((inp) => {
      inp.oninput = () => {
        peDraft.discounts[Number(inp.dataset.peDiscQty)].minQty = Math.max(2, Number(inp.value) || 2);
        updatePeDiscountSummary();
      };
    });

    box.querySelectorAll("[data-pe-disc-price]").forEach((inp) => {
      inp.oninput = () => {
        peDraft.discounts[Number(inp.dataset.peDiscPrice)].unitPrice = inp.value;
        updatePeDiscountSummary();
      };
    });

    box.querySelectorAll("[data-pe-rm-disc]").forEach((btn) => {
      btn.onclick = () => {
        peDraft.discounts.splice(Number(btn.dataset.peRmDisc), 1);
        renderPeDiscountRows();
      };
    });
  }

  function renderPeOptionRows() {
    const box = pe$("pe-option-list");
    if (!box) return;
    if (!peDraft.options.length) peDraft.options = [{ label: "", priceAdj: "-", stock: "" }];

    box.innerHTML = peDraft.options.map((opt, idx) => `
      <div class="cpr-dynamic-row" data-pe-opt-idx="${idx}">
        ${peDraft.options.length > 1 ? `<button type="button" class="cpr-remove-x" data-pe-rm-opt="${idx}">✕</button>` : ""}
        <div>
          <span class="cpr-mini-label">옵션값(15자 이내) *</span>
          <input type="text" class="camp-input" maxlength="15" data-pe-opt-label="${idx}" value="${String(opt.label || "").replace(/"/g, "&quot;")}" placeholder="옵션값(15자 이내) *" />
        </div>
        <div class="cpr-two-col">
          <div>
            <span class="cpr-mini-label">가격조정</span>
            <input type="text" class="camp-input" data-pe-opt-adj="${idx}" value="${opt.priceAdj ?? "-"}" placeholder="-" />
          </div>
          <div>
            <span class="cpr-mini-label">판매재고 *</span>
            <input type="number" class="camp-input" min="0" data-pe-opt-stock="${idx}" value="${opt.stock ?? ""}" placeholder="판매재고 *" />
          </div>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-pe-opt-label]").forEach((inp) => {
      inp.oninput = () => {
        peDraft.options[Number(inp.dataset.peOptLabel)].label = inp.value.slice(0, 15);
      };
    });

    box.querySelectorAll("[data-pe-opt-adj]").forEach((inp) => {
      inp.oninput = () => {
        peDraft.options[Number(inp.dataset.peOptAdj)].priceAdj = inp.value;
      };
    });

    box.querySelectorAll("[data-pe-opt-stock]").forEach((inp) => {
      inp.oninput = () => {
        peDraft.options[Number(inp.dataset.peOptStock)].stock = inp.value;
      };
    });

    box.querySelectorAll("[data-pe-rm-opt]").forEach((btn) => {
      btn.onclick = () => {
        peDraft.options.splice(Number(btn.dataset.peRmOpt), 1);
        renderPeOptionRows();
      };
    });
  }

  function renderPeColorPalette() {
    const pal = pe$("pe-color-palette");
    if (!pal) return;
    pal.innerHTML = PE_PALETTE.map((hex) => `
      <button type="button" class="cpr-swatch" style="background:${hex};" data-pe-hex="${hex}" title="${hex}"></button>
    `).join("");

    pal.querySelectorAll("[data-pe-hex]").forEach((btn) => {
      btn.onclick = () => {
        const hex = btn.dataset.peHex;
        const editor = pe$("pe-detail-editor");
        if (editor) {
          editor.focus();
          document.execCommand("foreColor", false, hex);
        }
        if (pe$("pe-ed-color-indicator")) pe$("pe-ed-color-indicator").style.borderBottomColor = hex;
        pal.style.display = "none";
      };
    });
  }

  function openPeConfirmModal({ title, messageHtml, confirmText, confirmBg, confirmColor, onConfirm }) {
    const old = document.getElementById("cpe-action-confirm-modal");
    if (old) old.remove();

    const backdrop = document.createElement("div");
    backdrop.id = "cpe-action-confirm-modal";
    backdrop.style.cssText =
      "position:fixed;inset:0;z-index:999999;background:rgba(20,18,16,0.52);" +
      "display:flex;align-items:center;justify-content:center;padding:18px;";

    backdrop.innerHTML = `
      <div role="dialog" aria-modal="true" style="
        width:100%;max-width:390px;background:#fffdf9;border:1px solid #e6dfd1;
        border-radius:18px;padding:20px 20px 18px;box-shadow:0 20px 50px rgba(20,18,16,0.24);
        font-family:'Pretendard','Noto Sans KR',sans-serif;
      ">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:18px;">
          <strong style="font-size:17px;font-weight:800;color:#171513;letter-spacing:-0.02em;">${title}</strong>
          <button type="button" id="cpe-m-close-x" aria-label="닫기" style="
            border:none;background:transparent;font-size:20px;line-height:1;
            color:#8f887d;cursor:pointer;padding:2px 6px;
          ">✕</button>
        </div>
        <p style="margin:6px 0 24px;text-align:center;font-size:15px;font-weight:500;color:#2c2722;line-height:1.55;">
          ${messageHtml}
        </p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <button type="button" id="cpe-m-cancel" style="
            height:46px;border-radius:12px;border:1px solid #dfd6c5;
            background:#f5f2eb;color:#4a443c;font-size:14.5px;font-weight:700;cursor:pointer;
          ">취소</button>
          <button type="button" id="cpe-m-confirm" style="
            height:46px;border-radius:12px;border:none;
            background:${confirmBg};color:${confirmColor};font-size:14.5px;font-weight:800;cursor:pointer;
          ">${confirmText}</button>
        </div>
      </div>
    `;

    const closeModal = () => backdrop.remove();
    backdrop.addEventListener("click", (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    backdrop.querySelector("#cpe-m-close-x").onclick = closeModal;
    backdrop.querySelector("#cpe-m-cancel").onclick = closeModal;
    backdrop.querySelector("#cpe-m-confirm").onclick = async () => {
      closeModal();
      if (typeof onConfirm === "function") await onConfirm();
    };

    document.body.appendChild(backdrop);
  }

  function enhanceProductEditToolbar(camp, prod) {
    const toolbarHost = pe$("pe-enhanced-toolbar");
    if (!toolbarHost || !prod) return;

    const isHidden = Boolean(prod.hidden);
    const isSoldOut = Boolean(prod.soldOut);
    const campList = getCampaignsArray();
    const targetCampId = String((camp && (camp.id || camp.campaignId)) || window.editingProductContext.campaignId || "");
    const targetProdId = String((prod && (prod.id || prod.productId)) || window.editingProductContext.productId || "");
    const shareUrl = `${window.location.origin}/?campaign=${encodeURIComponent(targetCampId)}&product=${encodeURIComponent(targetProdId)}`;

    toolbarHost.innerHTML = `
      <div class="pe-top-header">
        <div>
          <span class="pe-top-kicker">CAMPAIGN PRODUCT STUDIO</span>
          <h2 class="pe-top-title">행사상품 수정</h2>
        </div>
        <button type="button" id="pe-top-back-btn" class="pe-back-btn">목록으로</button>
      </div>

      <div class="pe-utility-bar">
        <button type="button" id="pe-act-share" class="pe-util-btn">공유</button>
        <button type="button" id="pe-act-copy-link" class="pe-util-btn">링크 복사</button>
        <button type="button" id="pe-act-change-camp" class="pe-util-btn">행사 변경</button>
      </div>

      <div class="pe-state-bar">
        <button type="button" id="pe-act-delete-prod" class="pe-delete-btn">삭제</button>
        <button type="button" id="pe-act-toggle-soldout" class="pe-state-btn ${isSoldOut ? "is-active-dark" : ""}">
          ${isSoldOut ? "품절 해제" : "품절"}
        </button>
        <button type="button" id="pe-act-toggle-hide" class="pe-state-btn ${isHidden ? "is-active-amber" : ""}">
          ${isHidden ? "노출하기" : "숨김/노출"}
        </button>
      </div>
    `;

    const backBtn = toolbarHost.querySelector("#pe-top-back-btn");
    if (backBtn) {
      backBtn.onclick = () => {
        returnToCampaignEditView();
        window.scrollTo({ top: 0, behavior: "smooth" });
      };
    }

    const shareBtn = toolbarHost.querySelector("#pe-act-share");
    if (shareBtn) {
      shareBtn.onclick = async () => {
        if (navigator.share) {
          try {
            await navigator.share({
              title: prod.name || "행사상품",
              text: `${prod.name || "행사상품"} (${Number(prod.price || 0).toLocaleString()}원)`,
              url: shareUrl
            });
            return;
          } catch (_) {}
        }
        peCopy(`${prod.name || "행사상품"}\n${shareUrl}`, "상품 공유 정보가 복사되었습니다.");
      };
    }

    const copyBtn = toolbarHost.querySelector("#pe-act-copy-link");
    if (copyBtn) {
      copyBtn.onclick = () => peCopy(shareUrl, "상품 링크가 복사되었습니다.");
    }

    const changeCampBtn = toolbarHost.querySelector("#pe-act-change-camp");
    if (changeCampBtn) {
      changeCampBtn.onclick = async () => {
        if (!campList.length) {
          peToast("변경할 다른 행사가 없습니다.");
          return;
        }
        const choices = campList.map((c, i) => `${i + 1}. ${c.name} (${c.pickupDate || ""})`).join("\n");
        const picked = window.prompt(`이동할 행사 번호를 입력하세요:\n${choices}`, "1");
        const idx = Number(picked) - 1;
        const nextCamp = campList[idx];
        if (!nextCamp) return;

        const nextCampId = String(nextCamp.id || nextCamp.campaignId);
        if (nextCampId === targetCampId) {
          peToast("이미 해당 행사에 포함된 상품입니다.");
          return;
        }

        if (camp && Array.isArray(camp.products)) {
          camp.products = camp.products.filter((p) => String(p.id || p.productId) !== targetProdId);
        }
        const movedProd = { ...prod, campaignId: nextCampId };
        nextCamp.products = nextCamp.products || [];
        nextCamp.products.unshift(movedProd);
        window.editingProductContext.campaignId = nextCampId;

        if (typeof syncProductToSheet === "function") {
          await syncProductToSheet(nextCampId, movedProd);
        }
        peToast(`'${nextCamp.name}' 행사로 상품을 이동했습니다.`);
        if (typeof renderCampaignProducts === "function") renderCampaignProducts();
        returnToCampaignEditView();
      };
    }

    const hideBtn = toolbarHost.querySelector("#pe-act-toggle-hide");
    if (hideBtn) {
      hideBtn.onclick = async () => {
        prod.hidden = !Boolean(prod.hidden);
        if (typeof syncProductToSheet === "function") {
          await syncProductToSheet(targetCampId, prod);
        }
        peToast(prod.hidden ? "고객 화면에서 숨김 처리했습니다." : "고객 화면에 다시 노출합니다.");
        enhanceProductEditToolbar(camp, prod);
        if (typeof renderCampaignProducts === "function") renderCampaignProducts();
      };
    }

    const soldOutBtn = toolbarHost.querySelector("#pe-act-toggle-soldout");
    if (soldOutBtn) {
      soldOutBtn.onclick = async () => {
        prod.soldOut = !Boolean(prod.soldOut);
        if (pe$("pe-stock-status-hint")) {
          pe$("pe-stock-status-hint").textContent = prod.soldOut
            ? `현재 품절 상태입니다. (판매 ${prod.sold || 0}개)`
            : `입력한 판매 가능 수량 내에서 주문을 받습니다. (판매 ${prod.sold || 0}개 · 잔여 ${Math.max(0, Number(prod.stock || 0) - Number(prod.sold || 0))}개)`;
        }
        if (typeof syncProductToSheet === "function") {
          await syncProductToSheet(targetCampId, prod);
        }
        peToast(prod.soldOut ? "품절 처리되었습니다." : "품절이 해제되었습니다.");
        enhanceProductEditToolbar(camp, prod);
        if (typeof renderCampaignProducts === "function") renderCampaignProducts();
      };
    }

    const delBtn = toolbarHost.querySelector("#pe-act-delete-prod");
    if (delBtn) {
      delBtn.onclick = () => {
        openPeConfirmModal({
          title: "상품 삭제",
          messageHtml: "정말 삭제하시겠습니까?",
          confirmText: "삭제",
          confirmBg: "#ff0055",
          confirmColor: "#ffffff",
          onConfirm: async () => {
            if (camp && Array.isArray(camp.products)) {
              camp.products = camp.products.filter((p) => String(p.id || p.productId) !== targetProdId);
            }
            if (typeof deleteProductFromSheet === "function") {
              await deleteProductFromSheet(targetCampId, targetProdId);
            }
            peToast("상품이 삭제되었습니다.");
            returnToCampaignEditView();
          }
        });
      };
    }
  }

  function populatePeForm(camp, prod) {
    const campName = String(camp?.name || "").trim();
    if (pe$("pe-page-title")) {
      pe$("pe-page-title").textContent = prod.name ? `행사상품 수정 · ${prod.name}` : "행사상품 수정";
    }
    if (pe$("pe-campaign-sub")) {
      pe$("pe-campaign-sub").textContent = campName ? `행사: ${campName}` : "";
    }

    peDraft = {
      image: prod.image || DEFAULT_PE_IMG,
      pitch: prod.pitch || "",
      promos: Array.isArray(prod.promos) && prod.promos.length ? [...prod.promos] : [""],
      discounts: Array.isArray(prod.quantityDiscounts) && prod.quantityDiscounts.length
        ? prod.quantityDiscounts.map((d) => ({ minQty: d.minQty ?? 2, unitPrice: d.unitPrice ?? "" }))
        : [{ minQty: 2, unitPrice: "" }],
      options: Array.isArray(prod.optionDetails) && prod.optionDetails.length
        ? prod.optionDetails.map((o) => ({
            label: o.label ?? o.name ?? "",
            priceAdj: o.priceAdj ?? "-",
            stock: o.stock ?? ""
          }))
        : (Array.isArray(prod.options) && prod.options.length
            ? prod.options.map((lbl) => ({ label: String(lbl), priceAdj: "-", stock: prod.stock ?? "" }))
            : [{ label: "", priceAdj: "-", stock: "" }])
    };

    if (pe$("pe-image-preview")) {
      pe$("pe-image-preview").src = peDraft.image || DEFAULT_PE_IMG;
      pe$("pe-image-preview").style.display = "block";
    }
    if (pe$("pe-image-file")) pe$("pe-image-file").value = "";

    const catSelect = pe$("pe-category");
    if (catSelect) {
      const catVal = prod.category || "오늘공구";
      if (!Array.from(catSelect.options).some((opt) => opt.value === catVal)) {
        const optEl = document.createElement("option");
        optEl.value = catVal;
        optEl.textContent = catVal;
        catSelect.appendChild(optEl);
      }
      catSelect.value = catVal;
    }

    if (pe$("pe-name")) pe$("pe-name").value = prod.name || "";
    if (pe$("pe-price")) pe$("pe-price").value = Number(prod.price || 0);
    if (pe$("pe-unlimited-stock")) pe$("pe-unlimited-stock").checked = Boolean(prod.unlimitedStock);
    if (pe$("pe-stock")) pe$("pe-stock").value = Number(prod.stock || 0);
    if (pe$("pe-stock-status-hint")) {
      const remain = Math.max(0, Number(prod.stock || 0) - Number(prod.sold || 0));
      pe$("pe-stock-status-hint").textContent =
        `입력한 판매 가능 수량 내에서 주문을 받습니다. (판매 ${Number(prod.sold || 0)}개 · 잔여 ${remain}개${prod.soldOut ? " · 품절" : ""})`;
    }
    syncPeStockUI();

    if (pe$("pe-tax-type")) pe$("pe-tax-type").value = prod.taxType || "TAXABLE";

    const hasPromos = Array.isArray(prod.promos) && prod.promos.filter(Boolean).length > 0;
    if (pe$("pe-promo-enabled")) pe$("pe-promo-enabled").checked = hasPromos;
    if (pe$("btn-pe-promo-add")) pe$("btn-pe-promo-add").style.display = hasPromos ? "inline-flex" : "none";
    if (pe$("pe-promo-body")) pe$("pe-promo-body").style.display = hasPromos ? "block" : "none";
    renderPePromoRows();

    const hasDiscounts = Array.isArray(prod.quantityDiscounts) && prod.quantityDiscounts.length > 0;
    if (pe$("pe-qty-discount-enabled")) pe$("pe-qty-discount-enabled").checked = hasDiscounts;
    if (pe$("btn-pe-discount-add")) pe$("btn-pe-discount-add").style.display = hasDiscounts ? "inline-flex" : "none";
    if (pe$("pe-qty-discount-summary")) pe$("pe-qty-discount-summary").style.display = hasDiscounts ? "inline" : "none";
    if (pe$("pe-discount-body")) pe$("pe-discount-body").style.display = hasDiscounts ? "block" : "none";
    renderPeDiscountRows();

    const hasOptions = (Array.isArray(prod.optionDetails) && prod.optionDetails.length > 0) ||
      (Array.isArray(prod.options) && prod.options.length > 0);
    if (pe$("pe-option-enabled")) pe$("pe-option-enabled").checked = hasOptions;
    if (pe$("btn-pe-option-add")) pe$("btn-pe-option-add").style.display = hasOptions ? "inline-flex" : "none";
    if (pe$("pe-option-body")) pe$("pe-option-body").style.display = hasOptions ? "block" : "none";
    renderPeOptionRows();

    const hasMaxQty = prod.maxOrderQty !== null && prod.maxOrderQty !== undefined && prod.maxOrderQty !== "";
    if (pe$("pe-max-qty-enabled")) pe$("pe-max-qty-enabled").checked = hasMaxQty;
    if (pe$("pe-max-qty-body")) pe$("pe-max-qty-body").style.display = hasMaxQty ? "block" : "none";
    if (pe$("pe-max-qty")) pe$("pe-max-qty").value = hasMaxQty ? Number(prod.maxOrderQty) : "";

    const hasMemo = Boolean(String(prod.memo || "").trim());
    if (pe$("pe-memo-enabled")) pe$("pe-memo-enabled").checked = hasMemo;
    if (pe$("pe-memo-body")) pe$("pe-memo-body").style.display = hasMemo ? "block" : "none";
    if (pe$("pe-memo")) pe$("pe-memo").value = prod.memo || "";

    if (pe$("pe-detail-editor")) {
      pe$("pe-detail-editor").innerHTML = prod.detailHtml || "<p><br /></p>";
      pe$("pe-detail-editor").style.fontSize = pe$("pe-ed-size")?.value || "12px";
    }
  }

  async function savePeChanges() {
    const { campaignId, productId } = window.editingProductContext || {};
    const { camp, prod } = resolveCampAndProd(campaignId, productId);
    if (!prod) {
      peToast("수정할 상품 정보를 찾지 못했습니다.");
      return;
    }

    const name = (pe$("pe-name")?.value || "").trim();
    const price = Number(pe$("pe-price")?.value || 0);
    const unlimitedStock = Boolean(pe$("pe-unlimited-stock")?.checked);
    const rawStock = Math.max(0, Number(pe$("pe-stock")?.value || 0));

    if (!name) {
      peToast("상품명을 입력해 주세요.");
      pe$("pe-name")?.focus();
      return;
    }
    if (!price || price <= 0) {
      peToast("가격을 입력해 주세요.");
      pe$("pe-price")?.focus();
      return;
    }
    if (!unlimitedStock && pe$("pe-stock")?.value === "") {
      peToast("판매재고를 입력하거나 재고 제한 없음을 선택해 주세요.");
      pe$("pe-stock")?.focus();
      return;
    }

    const saveBtn = pe$("btn-pe-save");
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "저장 중...";
    }

    try {
      const stock = unlimitedStock ? 9999 : rawStock;
      const promos = pe$("pe-promo-enabled")?.checked
        ? peDraft.promos.map((s) => String(s || "").trim()).filter(Boolean)
        : [];
      const quantityDiscounts = pe$("pe-qty-discount-enabled")?.checked
        ? peDraft.discounts
            .filter((d) => Number(d.minQty) >= 2 && Number(d.unitPrice) > 0)
            .map((d) => ({ minQty: Number(d.minQty), unitPrice: Number(d.unitPrice) }))
        : [];
      const optionDetails = pe$("pe-option-enabled")?.checked
        ? peDraft.options
            .filter((o) => String(o.label || "").trim())
            .map((o) => ({
              label: String(o.label).trim(),
              priceAdj: String(o.priceAdj ?? "-").trim() || "-",
              stock: Math.max(0, Number(o.stock) || 0)
            }))
        : [];

      const maxOrderQty = pe$("pe-max-qty-enabled")?.checked
        ? Math.max(1, Number(pe$("pe-max-qty")?.value || 0))
        : null;
      const memo = pe$("pe-memo-enabled")?.checked
        ? (pe$("pe-memo")?.value || "").trim()
        : "";
      const detailHtml = pe$("pe-detail-editor")?.innerHTML || "";
      const soldCount = Number(prod.sold || 0);
      const nextSoldOut = Boolean(prod.soldOut) || (!unlimitedStock && Math.max(0, stock - soldCount) <= 0);

      prod.name = name;
      prod.category = pe$("pe-category")?.value || "오늘공구";
      prod.price = price;
      prod.unlimitedStock = unlimitedStock;
      prod.stock = stock;
      prod.soldOut = nextSoldOut;
      prod.taxType = pe$("pe-tax-type")?.value || "TAXABLE";
      prod.image = peDraft.image || prod.image || DEFAULT_PE_IMG;
      prod.options = optionDetails.map((o) => o.label);
      prod.optionDetails = optionDetails;
      prod.quantityDiscounts = quantityDiscounts;
      prod.promos = promos;
      prod.maxOrderQty = maxOrderQty;
      prod.memo = memo;
      prod.pitch = peDraft.pitch || promos[0] || prod.pitch || "";
      prod.detailHtml = detailHtml;

      const targetCampId = String((camp && (camp.id || camp.campaignId)) || campaignId || prod.campaignId || "");
      if (typeof syncProductToSheet === "function" && targetCampId) {
        await syncProductToSheet(targetCampId, prod);
      }

      peToast("행사상품이 수정되었습니다.");
      returnToCampaignEditView();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = "수정 저장";
      }
    }
  }

  window.openCampaignProductEdit = function (campaignId, productId) {
    const { camp, prod } = resolveCampAndProd(campaignId, productId);
    if (!prod) {
      console.warn("상품 정보를 찾지 못했습니다:", { campaignId, productId });
      return;
    }

    isOpeningProdEdit = true;
    window.editingProductContext = {
      campaignId: String((camp && (camp.id || camp.campaignId)) || campaignId || prod.campaignId || ""),
      productId: String(prod.id ?? prod.productId ?? prod.prodId ?? productId)
    };

    showOnlyProdEditView();
    populatePeForm(camp, prod);
    enhanceProductEditToolbar(camp, prod);
    window.scrollTo({ top: 0, behavior: "smooth" });

    setTimeout(() => {
      isOpeningProdEdit = false;
    }, 60);
  };

  window.closeCampaignProductEditView = function () {
    returnToCampaignEditView();
  };

  function bindPeEvents() {
    renderPeColorPalette();

    pe$("pe-unlimited-stock")?.addEventListener("change", syncPeStockUI);

    pe$("pe-image-file")?.addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const rawUrl = ev.target && ev.target.result ? String(ev.target.result) : "";
        if (!rawUrl) return;
        const img = new Image();
        img.onload = () => {
          const maxSide = 700;
          let { width, height } = img;
          if (width > maxSide || height > maxSide) {
            if (width >= height) {
              height = Math.max(1, Math.round((height * maxSide) / width));
              width = maxSide;
            } else {
              width = Math.max(1, Math.round((width * maxSide) / height));
              height = maxSide;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          canvas.getContext("2d").drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL("image/jpeg", 0.8);
          peDraft.image = compressed;
          if (pe$("pe-image-preview")) pe$("pe-image-preview").src = compressed;
          peToast("상품 이미지가 변경되었습니다.");
        };
        img.onerror = () => {
          peDraft.image = rawUrl;
          if (pe$("pe-image-preview")) pe$("pe-image-preview").src = rawUrl;
          peToast("상품 이미지가 변경되었습니다.");
        };
        img.src = rawUrl;
      };
      reader.readAsDataURL(file);
    });

    pe$("btn-pe-open-pitch-modal")?.addEventListener("click", () => {
      if (pe$("cpr-pitch-text")) pe$("cpr-pitch-text").value = peDraft.pitch || "";
      if (pe$("cpr-pitch-select")) pe$("cpr-pitch-select").value = "";
      if (pe$("btn-cpr-pitch-generate")) pe$("btn-cpr-pitch-generate").disabled = true;
      if (pe$("cpr-pitch-modal")) pe$("cpr-pitch-modal").style.display = "flex";
    });

    pe$("btn-pe-download-img")?.addEventListener("click", () => {
      const src = peDraft.image || pe$("pe-image-preview")?.getAttribute("src") || "";
      if (!src || src.startsWith("https://placehold.co")) {
        peToast("다운로드할 상품 이미지가 없습니다.");
        return;
      }
      const safeName = (pe$("pe-name")?.value || "product-image")
        .trim()
        .replace(/[\\/:*?"<>|]+/g, "_");
      const link = document.createElement("a");
      link.href = src;
      link.download = `${safeName}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      peToast("이미지를 다운로드합니다.");
    });

    pe$("btn-cpr-pitch-save")?.addEventListener("click", () => {
      const editView = pe$("camp-prod-edit-view");
      if (editView && window.getComputedStyle(editView).display !== "none") {
        peDraft.pitch = (pe$("cpr-pitch-text")?.value || "").trim();
      }
    }, true);

    pe$("pe-promo-enabled")?.addEventListener("change", () => {
      const onOff = Boolean(pe$("pe-promo-enabled")?.checked);
      if (pe$("btn-pe-promo-add")) pe$("btn-pe-promo-add").style.display = onOff ? "inline-flex" : "none";
      if (pe$("pe-promo-body")) pe$("pe-promo-body").style.display = onOff ? "block" : "none";
      if (onOff) renderPePromoRows();
    });

    pe$("btn-pe-promo-add")?.addEventListener("click", () => {
      peDraft.promos.push("");
      renderPePromoRows();
    });

    pe$("pe-qty-discount-enabled")?.addEventListener("change", () => {
      const onOff = Boolean(pe$("pe-qty-discount-enabled")?.checked);
      if (pe$("btn-pe-discount-add")) pe$("btn-pe-discount-add").style.display = onOff ? "inline-flex" : "none";
      if (pe$("pe-qty-discount-summary")) pe$("pe-qty-discount-summary").style.display = onOff ? "inline" : "none";
      if (pe$("pe-discount-body")) pe$("pe-discount-body").style.display = onOff ? "block" : "none";
      if (onOff) renderPeDiscountRows();
    });

    pe$("btn-pe-discount-add")?.addEventListener("click", () => {
      const last = peDraft.discounts[peDraft.discounts.length - 1];
      const nextQty = last ? (Number(last.minQty) || 2) + 1 : 2;
      peDraft.discounts.push({ minQty: nextQty, unitPrice: "" });
      renderPeDiscountRows();
    });

    pe$("pe-option-enabled")?.addEventListener("change", () => {
      const onOff = Boolean(pe$("pe-option-enabled")?.checked);
      if (pe$("btn-pe-option-add")) pe$("btn-pe-option-add").style.display = onOff ? "inline-flex" : "none";
      if (pe$("pe-option-body")) pe$("pe-option-body").style.display = onOff ? "block" : "none";
      if (onOff) renderPeOptionRows();
    });

    pe$("btn-pe-option-add")?.addEventListener("click", () => {
      peDraft.options.push({ label: "", priceAdj: "-", stock: "" });
      renderPeOptionRows();
    });

    pe$("pe-max-qty-enabled")?.addEventListener("change", () => {
      if (pe$("pe-max-qty-body")) {
        pe$("pe-max-qty-body").style.display = pe$("pe-max-qty-enabled")?.checked ? "block" : "none";
      }
    });

    pe$("pe-memo-enabled")?.addEventListener("change", () => {
      if (pe$("pe-memo-body")) {
        pe$("pe-memo-body").style.display = pe$("pe-memo-enabled")?.checked ? "block" : "none";
      }
    });

    pe$("pe-ed-size")?.addEventListener("change", () => {
      if (pe$("pe-detail-editor")) {
        pe$("pe-detail-editor").style.fontSize = pe$("pe-ed-size")?.value || "12px";
      }
    });

    pe$("btn-pe-ed-color")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pe$("pe-align-menu")) pe$("pe-align-menu").style.display = "none";
      const pal = pe$("pe-color-palette");
      if (pal) pal.style.display = pal.style.display === "none" ? "grid" : "none";
    });

    pe$("btn-pe-ed-bold")?.addEventListener("click", () => {
      const editor = pe$("pe-detail-editor");
      if (editor) {
        editor.focus();
        document.execCommand("bold", false, null);
      }
    });

    pe$("btn-pe-ed-list")?.addEventListener("click", () => {
      const editor = pe$("pe-detail-editor");
      if (editor) {
        editor.focus();
        document.execCommand("insertUnorderedList", false, null);
      }
    });

    pe$("btn-pe-ed-align")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pe$("pe-color-palette")) pe$("pe-color-palette").style.display = "none";
      const menu = pe$("pe-align-menu");
      if (menu) menu.style.display = menu.style.display === "none" ? "flex" : "none";
    });

    document.querySelectorAll("#pe-align-menu [data-align]").forEach((btn) => {
      btn.onclick = () => {
        const editor = pe$("pe-detail-editor");
        if (editor) {
          editor.focus();
          document.execCommand(btn.dataset.align, false, null);
        }
        if (pe$("pe-align-menu")) pe$("pe-align-menu").style.display = "none";
      };
    });

    pe$("pe-ed-img-file")?.addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      const editor = pe$("pe-detail-editor");
      if (!file || !editor) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        editor.focus();
        document.execCommand("insertImage", false, ev.target.result);
      };
      reader.readAsDataURL(file);
    });

    pe$("btn-pe-save")?.addEventListener("click", savePeChanges);

    document.addEventListener("click", (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== "function") return;

      if (!target.closest("#btn-pe-ed-color") && !target.closest("#pe-color-palette")) {
        if (pe$("pe-color-palette")) pe$("pe-color-palette").style.display = "none";
      }
      if (!target.closest("#btn-pe-ed-align") && !target.closest("#pe-align-menu")) {
        if (pe$("pe-align-menu")) pe$("pe-align-menu").style.display = "none";
      }

      if (target.closest("#btn-prod-edit-back, [data-back-to-prod-list]")) {
        e.preventDefault();
        e.stopPropagation();
        returnToCampaignEditView();
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      const prodCardTrigger = target.closest("[data-open-prod-edit], .prod-item-card");
      if (
        prodCardTrigger &&
        !target.closest("#camp-prod-edit-view") &&
        !target.closest("button, input, select, label, a")
      ) {
        const prodId =
          prodCardTrigger.getAttribute("data-open-prod-edit") ||
          prodCardTrigger.getAttribute("data-prod-id") ||
          prodCardTrigger.querySelector("[data-open-prod-edit]")?.getAttribute("data-open-prod-edit");

        if (prodId && typeof window.openCampaignProductEdit === "function") {
          e.preventDefault();
          e.stopPropagation();
          const campId =
            prodCardTrigger.getAttribute("data-camp-id") ||
            (typeof getEditingCampaign === "function" ? getEditingCampaign()?.id : null) ||
            window.editingProductContext?.campaignId ||
            null;
          window.openCampaignProductEdit(campId, prodId);
        }
        return;
      }

      const isInsideModalOrPopup =
        target.closest("#cpe-action-confirm-modal") ||
        target.closest("#cpr-pitch-modal") ||
        target.closest("#camp-dialog-modal") ||
        target.closest("#quick-edit-modal") ||
        target.closest("#prod-register-modal") ||
        target.closest("#prod-add-modal") ||
        target.closest(".camp-modal-backdrop");

      if (!isOpeningProdEdit && !isInsideModalOrPopup && !target.closest("#camp-prod-edit-view")) {
        setTimeout(() => {
          if (!isOpeningProdEdit) {
            hideProdEditView();
          }
        }, 0);
      }
    }, true);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      bindPeEvents();
      hideProdEditView();
    });
  } else {
    bindPeEvents();
    hideProdEditView();
  }
})();

function enhanceProductEditToolbar(camp, prod) {
    const editView = document.getElementById("camp-prod-edit-view");
    if (!editView || !prod) return;

    let toolbarHost = document.getElementById("pe-enhanced-toolbar");
    if (!toolbarHost) {
      toolbarHost = document.createElement("div");
      toolbarHost.id = "pe-enhanced-toolbar";
      editView.prepend(toolbarHost);
    }

    const isHidden = Boolean(prod.hidden);
    const isSoldOut = Boolean(prod.soldOut);
    const campList =
      (typeof campaigns !== "undefined" && Array.isArray(campaigns) && campaigns) ||
      (Array.isArray(window.campaigns) && window.campaigns) ||
      [];

    toolbarHost.innerHTML = `
      <div class="pe-top-header">
        <div>
          <span class="pe-top-kicker">STORE PRODUCT STUDIO</span>
          <h2 class="pe-top-title">행사상품 수정</h2>
        </div>
        <button type="button" id="pe-top-back-btn" class="pe-back-btn">목록으로</button>
      </div>

      <div class="pe-utility-bar">
        <button type="button" id="pe-act-share" class="pe-util-btn">공유</button>
        <button type="button" id="pe-act-copy-link" class="pe-util-btn">링크 복사</button>
        <button type="button" id="pe-act-change-camp" class="pe-util-btn">행사 변경</button>
      </div>

      <div class="pe-state-bar">
        <button type="button" id="pe-act-toggle-hide" class="pe-state-btn ${isHidden ? "is-active-amber" : ""}">
          ${isHidden ? "숨김 중 · 노출하기" : "노출 중 · 숨기기"}
        </button>
        <button type="button" id="pe-act-toggle-soldout" class="pe-state-btn ${isSoldOut ? "is-active-dark" : ""}">
          ${isSoldOut ? "품절 중 · 판매재개" : "판매 중 · 품절처리"}
        </button>
        <button type="button" id="pe-act-delete-prod" class="pe-delete-btn">삭제</button>
      </div>
    `;

    const toast = (msg) => {
      if (typeof showToast === "function") {
        showToast(msg);
      } else if (window.UI && typeof UI.toast === "function") {
        UI.toast(msg, "success");
      }
    };

    const copyText = (txt, okMsg) => {
      if (typeof copyToClipboard === "function") {
        copyToClipboard(txt, okMsg);
      } else if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(() => toast(okMsg));
      }
    };

    const openDeleteConfirmModal = (onConfirm) => {
      const existing = document.getElementById("pe-delete-confirm-modal");
      if (existing) existing.remove();

      const backdrop = document.createElement("div");
      backdrop.id = "pe-delete-confirm-modal";
      backdrop.style.cssText =
        "position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,0.48);" +
        "display:flex;align-items:center;justify-content:center;padding:18px;";

      backdrop.innerHTML = `
        <div role="dialog" aria-modal="true" style="
          width:100%;max-width:390px;background:#ffffff;border-radius:18px;
          padding:20px 20px 18px;box-shadow:0 20px 50px rgba(15,23,42,0.22);
          font-family:'Pretendard','Noto Sans KR',sans-serif;
        ">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:18px;">
            <strong style="font-size:17px;font-weight:800;color:#111827;letter-spacing:-0.02em;">상품 삭제</strong>
            <button type="button" id="pe-del-x" aria-label="닫기" style="
              border:none;background:transparent;font-size:20px;line-height:1;
              color:#9ca3af;cursor:pointer;padding:2px 6px;
            ">✕</button>
          </div>

          <p style="
            margin:6px 0 24px;text-align:center;font-size:15px;font-weight:500;
            color:#374151;line-height:1.5;
          ">정말 삭제하시겠습니까?</p>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <button type="button" id="pe-del-cancel" style="
              height:46px;border-radius:12px;border:1px solid #e5e7eb;
              background:#f3f4f6;color:#4b5563;font-size:14.5px;font-weight:700;
              cursor:pointer;
            ">취소</button>
            <button type="button" id="pe-del-confirm" style="
              height:46px;border-radius:12px;border:none;
              background:#ff0055;color:#ffffff;font-size:14.5px;font-weight:700;
              cursor:pointer;
            ">삭제</button>
          </div>
        </div>
      `;

      const closeModal = () => backdrop.remove();

      backdrop.addEventListener("click", (ev) => {
        if (ev.target === backdrop) closeModal();
      });
      backdrop.querySelector("#pe-del-x").onclick = closeModal;
      backdrop.querySelector("#pe-del-cancel").onclick = closeModal;
      backdrop.querySelector("#pe-del-confirm").onclick = async () => {
        closeModal();
        if (typeof onConfirm === "function") await onConfirm();
      };

      document.body.appendChild(backdrop);
    };

    const targetCampId = String((camp && (camp.id || camp.campaignId)) || editingProductContext.campaignId || "");
    const targetProdId = String((prod && (prod.id || prod.productId)) || editingProductContext.productId || "");
    const shareUrl = `${window.location.origin}/?campaign=${encodeURIComponent(targetCampId)}&product=${encodeURIComponent(targetProdId)}`;

    const backBtn = toolbarHost.querySelector("#pe-top-back-btn");
    if (backBtn) {
      backBtn.onclick = () => {
        const origBack = document.getElementById("btn-prod-edit-back");
        if (origBack) origBack.click();
      };
    }

    const shareBtn = toolbarHost.querySelector("#pe-act-share");
    if (shareBtn) {
      shareBtn.onclick = async () => {
        if (navigator.share) {
          try {
            await navigator.share({
              title: prod.name || "행사상품",
              text: `${prod.name || "행사상품"} (${Number(prod.price || 0).toLocaleString()}원)`,
              url: shareUrl
            });
            return;
          } catch (_) {}
        }
        copyText(`${prod.name || "행사상품"}\n${shareUrl}`, "상품 공유 정보가 복사되었습니다.");
      };
    }

    const copyBtn = toolbarHost.querySelector("#pe-act-copy-link");
    if (copyBtn) {
      copyBtn.onclick = () => copyText(shareUrl, "상품 링크가 복사되었습니다.");
    }

    const changeCampBtn = toolbarHost.querySelector("#pe-act-change-camp");
    if (changeCampBtn) {
      changeCampBtn.onclick = async () => {
        if (!campList.length) {
          toast("변경할 다른 행사가 없습니다.");
          return;
        }
        const choices = campList
          .map((c, i) => `${i + 1}. ${c.name} (${c.pickupDate || ""})`)
          .join("\n");
        const picked = window.prompt(`이동할 행사 번호를 입력하세요:\n${choices}`, "1");
        const idx = Number(picked) - 1;
        const nextCamp = campList[idx];
        if (!nextCamp) return;

        const nextCampId = String(nextCamp.id || nextCamp.campaignId);
        if (nextCampId === targetCampId) {
          toast("이미 해당 행사에 포함된 상품입니다.");
          return;
        }

        if (camp && Array.isArray(camp.products)) {
          camp.products = camp.products.filter((p) => String(p.id || p.productId) !== targetProdId);
        }
        const movedProd = { ...prod, campaignId: nextCampId };
        nextCamp.products = nextCamp.products || [];
        nextCamp.products.unshift(movedProd);
        editingProductContext.campaignId = nextCampId;

        if (typeof syncProductToSheet === "function") {
          await syncProductToSheet(nextCampId, movedProd);
        }
        toast(`'${nextCamp.name}' 행사로 상품을 이동했습니다.`);
        if (typeof renderCampaignProducts === "function") renderCampaignProducts();
      };
    }

    const hideBtn = toolbarHost.querySelector("#pe-act-toggle-hide");
    if (hideBtn) {
      hideBtn.onclick = async () => {
        prod.hidden = !Boolean(prod.hidden);
        if (typeof syncProductToSheet === "function") {
          await syncProductToSheet(targetCampId, prod);
        }
        toast(prod.hidden ? "고객 화면에서 숨김 처리했습니다." : "고객 화면에 다시 노출합니다.");
        enhanceProductEditToolbar(camp, prod);
        if (typeof renderCampaignProducts === "function") renderCampaignProducts();
      };
    }

    const soldOutBtn = toolbarHost.querySelector("#pe-act-toggle-soldout");
    if (soldOutBtn) {
      soldOutBtn.onclick = async () => {
        prod.soldOut = !Boolean(prod.soldOut);
        if (typeof syncProductToSheet === "function") {
          await syncProductToSheet(targetCampId, prod);
        }
        toast(prod.soldOut ? "품절 처리되었습니다." : "품절이 해제되었습니다.");
        enhanceProductEditToolbar(camp, prod);
        if (typeof renderCampaignProducts === "function") renderCampaignProducts();
      };
    }

    const delBtn = toolbarHost.querySelector("#pe-act-delete-prod");
    if (delBtn) {
      delBtn.onclick = () => {
        openDeleteConfirmModal(async () => {
          if (camp && Array.isArray(camp.products)) {
            camp.products = camp.products.filter((p) => String(p.id || p.productId) !== targetProdId);
          }
          if (typeof deleteProductFromSheet === "function") {
            await deleteProductFromSheet(targetCampId, targetProdId);
          }
          toast("상품이 삭제되었습니다.");
          const origBack = document.getElementById("btn-prod-edit-back");
          if (origBack) origBack.click();
          if (typeof renderCampaignProducts === "function") renderCampaignProducts();
        });
      };
    }
  }

(() => {
  if (typeof window.openCampaignProductEdit === "function") {
    const _baseOpenPe = window.openCampaignProductEdit;
    window.openCampaignProductEdit = function (campaignId, productId) {
      const res = _baseOpenPe.apply(this, arguments);
      const allCamps =
        (typeof campaigns !== "undefined" && Array.isArray(campaigns) && campaigns) ||
        (Array.isArray(window.campaigns) && window.campaigns) ||
        [];
      const c = allCamps.find((x) => String(x.id || x.campaignId) === String(campaignId)) || null;
      const p = (c?.products || []).find((x) => String(x.id || x.productId) === String(productId)) || null;
      enhanceProductEditToolbar(c, p);
      return res;
    };
  }
})();

// =========================================================================
// 행사상품 등록 화면 '판매문구' 팝업 동작
// =========================================================================
(() => {
  const pitchTemplates = {
    BASIC: ({ campaignName, productName, priceText }) =>
      `🔥 [${campaignName}] ${productName}\n가격: ${priceText}\n예약 수량 마감 전에 꼭 확인해 주세요!`,
    PICKUP: ({ campaignName, productName, priceText }) =>
      `📦 [${campaignName}] ${productName}\n특가: ${priceText}\n픽업 당일 수령 가능 수량으로 준비했어요!`
  };

  let savedPitch = "";

  const getPitchEl = (id) => document.getElementById(id);

  function showPitchToast(msg) {
    const toast = getPitchEl("camp-toast");
    if (toast) {
      toast.textContent = msg;
      toast.style.display = "block";
      clearTimeout(toast._pitchTimer);
      toast._pitchTimer = setTimeout(() => {
        toast.style.display = "none";
      }, 2000);
    }
  }

  function copyPitchText(text) {
    if (!text) {
      showPitchToast("복사할 판매문구가 없습니다.");
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => showPitchToast("판매문구가 복사되었습니다."))
        .catch(() => fallbackPitchCopy(text));
    } else {
      fallbackPitchCopy(text);
    }
  }

  function fallbackPitchCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      showPitchToast("판매문구가 복사되었습니다.");
    } catch (e) {
      showPitchToast("복사에 실패했습니다.");
    }
    document.body.removeChild(ta);
  }

  function openPitchModal() {
    const modal = getPitchEl("cpr-pitch-modal");
    if (!modal) return;
    if (getPitchEl("cpr-pitch-text")) getPitchEl("cpr-pitch-text").value = savedPitch;
    if (getPitchEl("cpr-pitch-select")) getPitchEl("cpr-pitch-select").value = "";
    if (getPitchEl("btn-cpr-pitch-generate")) getPitchEl("btn-cpr-pitch-generate").disabled = true;
    modal.style.display = "flex";
  }

  function closePitchModal() {
    const modal = getPitchEl("cpr-pitch-modal");
    if (modal) modal.style.display = "none";
  }

  document.addEventListener("change", (e) => {
    if (e.target && e.target.id === "cpr-pitch-select") {
      const genBtn = getPitchEl("btn-cpr-pitch-generate");
      if (genBtn) genBtn.disabled = !e.target.value;
    }
  });

  document.addEventListener("click", (e) => {
    const target = e.target;
    if (!target) return;

    if (target.closest("#btn-cpr-open-pitch-modal")) {
      e.preventDefault();
      openPitchModal();
      return;
    }

    if (
      target.closest("#btn-cpr-pitch-close") ||
      target.closest("#btn-cpr-pitch-cancel") ||
      target.id === "cpr-pitch-modal"
    ) {
      closePitchModal();
      return;
    }

    if (target.closest("#btn-cpr-pitch-copy")) {
      copyPitchText(getPitchEl("cpr-pitch-text")?.value || "");
      return;
    }

    if (target.closest("#btn-cpr-new-template")) {
      const select = getPitchEl("cpr-pitch-select");
      if (!select) return;
      const idx = Object.keys(pitchTemplates).length + 1;
      const key = "CUSTOM_" + idx;
      const label = "내 서식 " + idx;
      pitchTemplates[key] = ({ campaignName, productName, priceText }) =>
        `✨ [${campaignName}] ${productName} (${priceText})\n주문서에서 수량 확인 후 예약해 주세요!`;

      const opt = document.createElement("option");
      opt.value = key;
      opt.textContent = label;
      select.appendChild(opt);
      select.value = key;

      const genBtn = getPitchEl("btn-cpr-pitch-generate");
      if (genBtn) genBtn.disabled = false;
      showPitchToast(`'${label}' 서식이 추가되었습니다.`);
      return;
    }

    if (target.closest("#btn-cpr-pitch-generate")) {
      const select = getPitchEl("cpr-pitch-select");
      const textarea = getPitchEl("cpr-pitch-text");
      const tplKey = select?.value;
      if (!tplKey || !pitchTemplates[tplKey] || !textarea) return;

      const productName = (getPitchEl("cpr-name")?.value || "").trim() || "오늘의 행사상품";
      const rawPrice = Number(getPitchEl("cpr-price")?.value || 0);
      const priceText = rawPrice > 0 ? `${rawPrice.toLocaleString()}원` : "행사특가";
      const campaignName = (getPitchEl("cpr-campaign-sub")?.textContent || "").trim() || "행사공구";

      textarea.value = pitchTemplates[tplKey]({ campaignName, productName, priceText });
      showPitchToast("판매문구가 생성되었습니다.");
      return;
    }

    if (target.closest("#btn-cpr-pitch-save")) {
      savedPitch = (getPitchEl("cpr-pitch-text")?.value || "").trim();
      closePitchModal();
      showPitchToast("판매문구가 저장되었습니다.");
    }
  });
})();

(function () {
  let isOpeningProdEdit = false;

  function hideProdEditView() {
    const editView = document.getElementById("camp-prod-edit-view");
    if (editView) {
      editView.style.setProperty("display", "none", "important");
    }
  }

  function showOnlyProdEditView() {
    const editView = document.getElementById("camp-prod-edit-view");
    if (!editView) return;

    const candidateViews = [
      document.getElementById("camp-list-view"),
      document.getElementById("camp-detail-view"),
      document.getElementById("camp-form-view")
    ];

    candidateViews.forEach((view) => {
      if (!view) return;
      const computed = window.getComputedStyle(view).display;
      if (computed !== "none") {
        view.dataset.prevProdEditActive = "true";
      }
      view.style.setProperty("display", "none", "important");
    });

    editView.style.removeProperty("display");
    editView.style.setProperty("display", "flex", "important");
    editView.style.setProperty("flex-direction", "column", "important");
  }

  function returnToCampaignEditView() {
    hideProdEditView();

    const listView = document.getElementById("camp-list-view");
    const detailView = document.getElementById("camp-detail-view");
    const formView = document.getElementById("camp-form-view");

    if (listView) {
      listView.style.setProperty("display", "none", "important");
    }

    // 행사 수정 화면(camp-form-view 또는 camp-detail-view) 중 직전에 열려 있던 쪽 복구
    if (formView && (formView.dataset.prevProdEditActive === "true" || formView.querySelector(".prod-item-card"))) {
      if (detailView) detailView.style.setProperty("display", "none", "important");
      formView.style.removeProperty("display");
      formView.style.setProperty("display", "block", "important");
      formView.dataset.prevProdEditActive = "false";
      return;
    }

    if (detailView && (detailView.dataset.prevProdEditActive === "true" || detailView.querySelector(".prod-item-card"))) {
      if (formView) formView.style.setProperty("display", "none", "important");
      detailView.style.removeProperty("display");
      detailView.style.setProperty("display", "block", "important");
      detailView.dataset.prevProdEditActive = "false";
      return;
    }

    if (typeof window.showView === "function") {
      window.showView("list");
    }
  }

  if (typeof window.openCampaignProductEdit === "function") {
    const origOpenProdEdit = window.openCampaignProductEdit;
    window.openCampaignProductEdit = function (...args) {
      isOpeningProdEdit = true;
      const res = origOpenProdEdit.apply(this, args);
      showOnlyProdEditView();
      setTimeout(() => {
        isOpeningProdEdit = false;
      }, 50);
      return res;
    };
  }

  document.addEventListener("click", function (e) {
    const target = e.target;
    if (!target || typeof target.closest !== "function") return;

    // 1) 행사상품 수정 화면에서 '목록으로' 클릭 시 -> 이전 행사 수정 화면으로 복귀
    const backBtn = target.closest("#btn-prod-edit-back, [data-back-to-prod-list]");
    if (backBtn) {
      e.preventDefault();
      e.stopPropagation();
      returnToCampaignEditView();
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    // 2) 상품 카드 클릭 시 행사 수정 폼으로 넘어가는 동작을 막고 행사상품 수정 화면만 열기
    const prodCardTrigger = target.closest("[data-open-prod-edit], .prod-item-card");
    if (prodCardTrigger && !target.closest("#camp-prod-edit-view")) {
      const prodId =
        prodCardTrigger.getAttribute("data-open-prod-edit") ||
        prodCardTrigger.getAttribute("data-prod-id") ||
        prodCardTrigger.querySelector("[data-open-prod-edit]")?.getAttribute("data-open-prod-edit");

      if (prodId && typeof window.openCampaignProductEdit === "function") {
        e.preventDefault();
        e.stopPropagation();
        const campId =
          prodCardTrigger.getAttribute("data-camp-id") ||
          window.editingProductContext?.campaignId ||
          null;
        window.openCampaignProductEdit(campId, prodId);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      return;
    }

// 3) 모달/팝업 클릭이 아닌 실제 다른 영역 이동일 때만 행사상품 수정 화면 숨김
    const isInsideModalOrPopup =
      target.closest("#cpe-action-confirm-modal") ||
      target.closest("#cpr-pitch-modal") ||
      target.closest("#camp-dialog-modal") ||
      target.closest("#quick-edit-modal") ||
      target.closest("#prod-register-modal") ||
      target.closest("#prod-add-modal") ||
      target.closest(".camp-modal-backdrop");

    if (!isOpeningProdEdit && !isInsideModalOrPopup && !target.closest("#camp-prod-edit-view")) {
      setTimeout(() => {
        if (!isOpeningProdEdit) {
          hideProdEditView();
        }
      }, 0);
    }
  }, true);
})();

(() => {
  function hideProdEditCleanly() {
    const editView = document.getElementById("camp-prod-edit-view");
    if (!editView) return;
    editView.style.setProperty("display", "none", "important");
  }

  // 초기 진입 및 다른 화면/메뉴 이동 시 행사상품 수정 화면이 남지 않게 숨김
  document.addEventListener("DOMContentLoaded", hideProdEditCleanly);
  window.addEventListener("load", hideProdEditCleanly);
  window.addEventListener("popstate", () => {
    setTimeout(hideProdEditCleanly, 0);
  });

  // 필요 시 다른 곳에서 행사상품 수정 화면을 닫을 때 호출할 수 있는 함수
  window.closeCampaignProductEditView = function () {
    hideProdEditCleanly();

    const listView = document.getElementById("camp-list-view");
    const detailView = document.getElementById("camp-detail-view");
    const formView = document.getElementById("camp-form-view");

    if (formView && formView.dataset.prevProdEditActive === "true") {
      if (detailView) detailView.style.setProperty("display", "none", "important");
      if (listView) listView.style.setProperty("display", "none", "important");
      formView.style.setProperty("display", "block", "important");
      formView.dataset.prevProdEditActive = "false";
      return;
    }

    if (detailView && detailView.dataset.prevProdEditActive === "true") {
      if (formView) formView.style.setProperty("display", "none", "important");
      if (listView) formView.style.setProperty("display", "none", "important");
      detailView.style.setProperty("display", "block", "important");
      detailView.dataset.prevProdEditActive = "false";
      return;
    }

    if (typeof window.showView === "function") {
      window.showView("list");
    } else if (listView) {
      listView.style.setProperty("display", "block", "important");
    }
  };
})();

(() => {
  function getCpeToast() {
    if (typeof showToast === "function") return showToast;
    if (window.UI && typeof window.UI.toast === "function") {
      return (msg) => window.UI.toast(msg, "success");
    }
    return (msg) => {
      const t = document.getElementById("camp-toast");
      if (!t) return;
      t.textContent = msg;
      t.style.display = "block";
      clearTimeout(t._cpeTimer);
      t._cpeTimer = setTimeout(() => {
        t.style.display = "none";
      }, 2200);
    };
  }

  function showCpeConfirmModal({ title, messageHtml, confirmText, confirmBg, confirmColor, onConfirm }) {
    const old = document.getElementById("cpe-action-confirm-modal");
    if (old) old.remove();

    const backdrop = document.createElement("div");
    backdrop.id = "cpe-action-confirm-modal";
    backdrop.style.cssText =
      "position:fixed;inset:0;z-index:999999;background:rgba(20,18,16,0.52);" +
      "display:flex;align-items:center;justify-content:center;padding:18px;";

    backdrop.innerHTML = `
      <div role="dialog" aria-modal="true" style="
        width:100%;max-width:390px;background:#fffdf9;border:1px solid #e6dfd1;
        border-radius:18px;padding:20px 20px 18px;box-shadow:0 20px 50px rgba(20,18,16,0.24);
        font-family:'Pretendard','Noto Sans KR',sans-serif;
      ">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:18px;">
          <strong style="font-size:17px;font-weight:800;color:#171513;letter-spacing:-0.02em;">${title}</strong>
          <button type="button" id="cpe-m-close-x" aria-label="닫기" style="
            border:none;background:transparent;font-size:20px;line-height:1;
            color:#8f887d;cursor:pointer;padding:2px 6px;
          ">✕</button>
        </div>

        <p style="
          margin:6px 0 24px;text-align:center;font-size:15px;font-weight:500;
          color:#2c2722;line-height:1.55;
        ">${messageHtml}</p>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <button type="button" id="cpe-m-cancel" style="
            height:46px;border-radius:12px;border:1px solid #dfd6c5;
            background:#f5f2eb;color:#4a443c;font-size:14.5px;font-weight:700;
            cursor:pointer;
          ">취소</button>
          <button type="button" id="cpe-m-confirm" style="
            height:46px;border-radius:12px;border:none;
            background:${confirmBg};color:${confirmColor};font-size:14.5px;font-weight:800;
            cursor:pointer;
          ">${confirmText}</button>
        </div>
      </div>
    `;

    const closeModal = () => backdrop.remove();
    backdrop.addEventListener("click", (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    backdrop.querySelector("#cpe-m-close-x").onclick = closeModal;
    backdrop.querySelector("#cpe-m-cancel").onclick = closeModal;
    backdrop.querySelector("#cpe-m-confirm").onclick = async () => {
      closeModal();
      if (typeof onConfirm === "function") await onConfirm();
    };

    document.body.appendChild(backdrop);
  }

  function resolveCurrentCampAndProd() {
    const ctx = window.editingProductContext || {};
    const campList =
      (typeof campaigns !== "undefined" && Array.isArray(campaigns) && campaigns) ||
      (Array.isArray(window.campaigns) && window.campaigns) ||
      [];

    let camp =
      campList.find((c) => String(c.id ?? c.campaignId ?? "") === String(ctx.campaignId ?? "")) ||
      (typeof getEditingCampaign === "function" ? getEditingCampaign() : null) ||
      campList[0] ||
      null;

    const prodList = camp?.products || camp?.items || [];
    let prod =
      prodList.find((p) => String(p.id ?? p.productId ?? p.prodId ?? "") === String(ctx.productId ?? "")) ||
      null;

    if (!prod) {
      const nameVal = (document.getElementById("pe-name")?.value || "").trim();
      if (nameVal) {
        prod = prodList.find((p) => String(p.name || "").trim() === nameVal) || null;
      }
    }

    if (!prod && (ctx.productId || (document.getElementById("pe-name")?.value || "").trim())) {
      const nameVal = (document.getElementById("pe-name")?.value || "").trim() || "행사상품";
      const priceVal = Number(document.getElementById("pe-price")?.value || 0);
      const stockVal = Number(document.getElementById("pe-stock")?.value || 0);
      const unlimVal = Boolean(document.getElementById("pe-unlimited-stock")?.checked);
      const catVal = document.getElementById("pe-category")?.value || "오늘공구";
      const imgVal = document.getElementById("pe-image-preview")?.getAttribute("src") || "";

      prod = {
        id: String(ctx.productId || ("p-" + Date.now())),
        campaignId: String(camp?.id ?? camp?.campaignId ?? ctx.campaignId ?? ""),
        name: nameVal,
        category: catVal,
        price: priceVal,
        stock: stockVal,
        unlimitedStock: unlimVal,
        sold: 0,
        pending: 0,
        hidden: false,
        soldOut: false,
        image: imgVal
      };
      if (camp) {
        camp.products = camp.products || [];
        camp.products.unshift(prod);
      }
    }

    const campId = String(camp?.id ?? camp?.campaignId ?? ctx.campaignId ?? "");
    const prodId = String(prod?.id ?? prod?.productId ?? prod?.prodId ?? ctx.productId ?? "");
    return { camp, prod, campId, prodId };
  }

  function refreshProdListAndCards(prodId, patch = {}) {
    if (prodId) {
      const card = document.querySelector(`.prod-item-card[data-prod-id="${CSS.escape(String(prodId))}"]`);
      if (card) {
        if (patch.deleted) {
          card.remove();
        } else if (patch.soldOut) {
          const titleLine = card.querySelector(".prod-title-line");
          if (titleLine && !titleLine.textContent.includes("품절")) {
            const badge = document.createElement("span");
            badge.className = "badge-ended";
            badge.textContent = "품절";
            titleLine.appendChild(badge);
          }
          card.querySelectorAll(".camp-meta-row").forEach((row) => {
            const k = row.querySelector(".camp-meta-key")?.textContent?.trim();
            const vEl = row.querySelector(".camp-meta-val");
            if (!vEl) return;
            if (k === "판매재고" && typeof patch.stock === "number") {
              vEl.textContent = `${patch.stock}개`;
            } else if (k === "재고수량") {
              vEl.textContent = "0개";
            }
          });
        }
      }
    }
    if (typeof renderCampaignProducts === "function") {
      renderCampaignProducts();
    }
  }

  document.addEventListener(
    "click",
    (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== "function") return;

      const delBtn = target.closest("#btn-prod-delete");
      if (delBtn && target.closest("#camp-prod-edit-view")) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const toast = getCpeToast();
        const { camp, prod, campId, prodId } = resolveCurrentCampAndProd();
        const currentPeName = (document.getElementById("pe-name")?.value || prod?.name || "").trim();

        showCpeConfirmModal({
          title: "상품 삭제",
          messageHtml: "정말 삭제하시겠습니까?",
          confirmText: "삭제",
          confirmBg: "#ff0055",
          confirmColor: "#ffffff",
          onConfirm: async () => {
            const campList =
              (typeof campaigns !== "undefined" && Array.isArray(campaigns) && campaigns) ||
              (Array.isArray(window.campaigns) && window.campaigns) ||
              [];

            campList.forEach((c) => {
              if (!Array.isArray(c.products)) return;
              c.products = c.products.filter((p) => {
                const pid = String(p.id ?? p.productId ?? p.prodId ?? "");
                const pname = String(p.name || "").trim();
                if (prodId && pid === prodId) return false;
                if (!prodId && currentPeName && pname === currentPeName) return false;
                return true;
              });
            });

            if (camp && Array.isArray(camp.products)) {
              camp.products = camp.products.filter((p) => {
                const pid = String(p.id ?? p.productId ?? p.prodId ?? "");
                const pname = String(p.name || "").trim();
                if (prodId && pid === prodId) return false;
                if (!prodId && currentPeName && pname === currentPeName) return false;
                return true;
              });
            }

            if (typeof deleteProductFromSheet === "function" && (prodId || prod?.id)) {
              await deleteProductFromSheet(campId || prod?.campaignId || "", prodId || String(prod.id));
            }

            // 화면 카드 DOM에서도 확실히 제거
            const cardContainer = document.getElementById("camp-product-cards");
            if (cardContainer) {
              cardContainer.querySelectorAll(".prod-item-card").forEach((card) => {
                const cid = String(card.getAttribute("data-prod-id") || "");
                const cname = (card.querySelector(".prod-title-line strong")?.textContent || "").trim();
                if ((prodId && cid === prodId) || (currentPeName && cname === currentPeName)) {
                  card.remove();
                }
              });

              const leftCards = cardContainer.querySelectorAll(".prod-item-card").length;
              const countEl = document.getElementById("camp-products-count");
              if (countEl) {
                countEl.textContent = `행사상품 ${leftCards}개`;
              }
              if (leftCards === 0) {
                cardContainer.innerHTML = `<div class="subview-card" style="text-align:center;color:#6b7280;margin-top:12px;">등록된 행사상품이 없습니다. 상단 '등록' 또는 '추가' 버튼으로 상품을 넣어주세요.</div>`;
              }
            }

            refreshProdListAndCards(prodId, { deleted: true });
            toast("상품이 삭제되었습니다.");

            const backBtn =
              document.getElementById("btn-prod-edit-back") ||
              document.getElementById("pe-top-back-btn") ||
              document.querySelector("#camp-prod-edit-view [data-back-to-prod-list]");
            if (backBtn) {
              backBtn.click();
            } else if (typeof window.closeCampaignProductEditView === "function") {
              window.closeCampaignProductEditView();
            }
          }
        });
        return;
      }

      const soldOutBtn = target.closest("#btn-prod-soldout");
      if (soldOutBtn && target.closest("#camp-prod-edit-view")) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const toast = getCpeToast();
        const { camp, prod, campId, prodId } = resolveCurrentCampAndProd();

        showCpeConfirmModal({
          title: "품절 처리",
          messageHtml: "품절 처리하시겠습니까?<br />판매재고가 현재 판매수량으로 설정됩니다.",
          confirmText: "품절 처리",
          confirmBg: "#f59e0b",
          confirmColor: "#ffffff",
          onConfirm: async () => {
            const currentSold = Math.max(0, Number(prod?.sold || 0));
            if (prod) {
              prod.unlimitedStock = false;
              prod.stock = currentSold;
              prod.soldOut = true;
            }
            const stockInput = document.getElementById("pe-stock");
            if (stockInput) stockInput.value = String(currentSold);
            const unlimChk = document.getElementById("pe-unlimited-stock");
            if (unlimChk) unlimChk.checked = false;

            soldOutBtn.classList.add("is-active");
            soldOutBtn.textContent = "품절됨";

            if (typeof syncProductToSheet === "function" && prod) {
              await syncProductToSheet(campId || prod.campaignId || "", prod);
            }
            refreshProdListAndCards(prodId, { soldOut: true, stock: currentSold });
            toast(`품절 처리되었습니다. (판매재고 ${currentSold}개)`);
          }
        });
      }
    },
    true
  );
})();

(() => {
  const $ = (id) => document.getElementById(id);

  function toast(msg) {
    if (typeof showToast === "function") return showToast(msg);
    if (window.UI?.toast) return window.UI.toast(msg, "success");
    console.log(msg);
  }

  function ensureScheduleBox(anchorEl) {
    let box = $("pe-schedule-box");
    if (box) return box;

    box = document.createElement("div");
    box.id = "pe-schedule-box";
    box.style.cssText = "display:none;margin-top:10px;padding:12px;border:1px solid #e5e7eb;border-radius:12px;background:#f9fafb;";
    box.innerHTML = `
      <p style="margin:0 0 8px;font-size:12px;color:#6b7280;">지정한 시각에 자동으로 노출/숨김됩니다. (1회성, 매분 단위)</p>
      <div style="margin-bottom:8px;">
        <label style="display:block;font-size:12px;color:#374151;margin-bottom:4px;">예약 동작</label>
        <select id="pe-schedule-action" class="cpr-select-box" style="width:100%;">
          <option value="SHOW">노출 예약 (지금 숨김 → 지정 시각 노출)</option>
          <option value="HIDE">숨김 예약 (지금 노출 → 지정 시각 숨김)</option>
        </select>
      </div>
      <div style="margin-bottom:10px;">
        <label style="display:block;font-size:12px;color:#374151;margin-bottom:4px;">예약 시각</label>
        <input type="datetime-local" id="pe-schedule-at" class="cpr-input-box" style="width:100%;" />
      </div>
      <button type="button" id="btn-pe-schedule-save" style="width:100%;height:42px;border:none;border-radius:10px;background:#1d4ed8;color:#fff;font-weight:700;cursor:pointer;">예약</button>
    `;

    anchorEl.parentElement.appendChild(box);

    box.querySelector("#btn-pe-schedule-save").onclick = () => {
      const at = $("pe-schedule-at")?.value || "";
      const act = $("pe-schedule-action")?.value || "SHOW";
      if (!at) return toast("예약 시각을 선택해 주세요.");
      toast(`${act === "SHOW" ? "노출" : "숨김"} 예약이 설정되었습니다. (${at.replace("T", " ")})`);
    };

    return box;
  }

  function attachScheduleCheckbox() {
    if ($("pe-schedule-enabled")) return;
    const promoCb = $("pe-promo-enabled");
    const promoSection = promoCb?.closest(".cpr-check-section");
    if (!promoSection) return;

    const wrap = document.createElement("div");
    wrap.className = "cpr-check-section";
    wrap.innerHTML = `
      <label class="cpr-check-row">
        <input type="checkbox" id="pe-schedule-enabled" />
        <span>행사상품 오픈 시간 예약</span>
      </label>
    `;
    promoSection.parentElement.insertBefore(wrap, promoSection);

    const cb = $("pe-schedule-enabled");
    const box = ensureScheduleBox(wrap);
    cb.addEventListener("change", () => {
      box.style.display = cb.checked ? "block" : "none";
    });
  }

  function upgradePromoRowButtons() {
    const list = $("pe-promo-list");
    if (!list) return;
    list.querySelectorAll(".cpr-inline-tools").forEach((tools) => {
      if (tools.querySelector("[data-pe-manage-promo]")) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-outline-blue";
      btn.setAttribute("data-pe-manage-promo", "1");
      btn.style.cssText = "border-color:#d1d5db;color:#4b5563;";
      btn.textContent = "문구 관리";
      btn.onclick = () => {
        const input = tools.closest(".cpr-dynamic-row")?.querySelector("[data-pe-promo-field]");
        const val = (input?.value || "").trim();
        if (!val) return toast("관리할 문구를 먼저 입력해 주세요.");
        toast("문구 목록에 반영되었습니다.");
      };
      tools.appendChild(btn);
    });
  }

  function upgradeOptionAddButton() {
    const addBtn = $("btn-pe-option-add");
    const body = $("pe-option-body");
    if (!addBtn || !body || $("btn-pe-option-plus")) return;

    const plusBtn = document.createElement("button");
    plusBtn.type = "button";
    plusBtn.id = "btn-pe-option-plus";
    plusBtn.textContent = "+ 옵션 추가";
    plusBtn.style.cssText =
      "width:100%;height:42px;margin-top:8px;border:1px solid #d1d5db;border-radius:10px;" +
      "background:#fff;color:#111827;font-weight:700;cursor:pointer;";
    plusBtn.onclick = () => addBtn.click();
    body.appendChild(plusBtn);
  }

  function syncAllEditCheckboxes() {
    attachScheduleCheckbox();
    upgradePromoRowButtons();
    upgradeOptionAddButton();

    const pairs = [
      ["pe-promo-enabled", ["pe-promo-body", "btn-pe-promo-add"]],
      ["pe-qty-discount-enabled", ["pe-discount-body", "btn-pe-discount-add", "pe-qty-discount-summary"]],
      ["pe-option-enabled", ["pe-option-body", "btn-pe-option-add"]],
      ["pe-max-qty-enabled", ["pe-max-qty-body"]],
      ["pe-memo-enabled", ["pe-memo-body"]]
    ];

    pairs.forEach(([cbId, targetIds]) => {
      const cb = $(cbId);
      if (!cb) return;
      const checked = Boolean(cb.checked);
      targetIds.forEach((tid) => {
        const el = $(tid);
        if (!el) return;
        if (tid.startsWith("btn-")) {
          el.style.display = checked ? "inline-flex" : "none";
        } else if (tid === "pe-qty-discount-summary") {
          el.style.display = checked ? "inline" : "none";
        } else {
          el.style.display = checked ? "block" : "none";
        }
      });
    });

    const unlimCb = $("pe-unlimited-stock");
    if (unlimCb) {
      const u = Boolean(unlimCb.checked);
      if ($("pe-unlimited-help")) $("pe-unlimited-help").style.display = u ? "block" : "none";
      if ($("pe-stock-wrap")) $("pe-stock-wrap").style.display = u ? "none" : "block";
      if ($("pe-stock-unlimited-box")) $("pe-stock-unlimited-box").style.display = u ? "block" : "none";
    }
  }

  document.addEventListener("change", (e) => {
    const t = e.target;
    if (!t || !t.closest?.("#camp-prod-edit-view")) return;
    if (t.type === "checkbox") {
      setTimeout(syncAllEditCheckboxes, 0);
    }
  });

  document.addEventListener("click", (e) => {
    const t = e.target;
    if (!t || !t.closest?.("#camp-prod-edit-view")) return;
    if (t.closest("label, input[type='checkbox'], button")) {
      setTimeout(syncAllEditCheckboxes, 0);
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncAllEditCheckboxes);
  } else {
    syncAllEditCheckboxes();
  }
})();