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

// =========================================================================
// 행사상품 수정 화면(#camp-prod-edit-view) 전체 신규 구현
// =========================================================================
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

  let peDraft = {
    image: "",
    pitch: "",
    promos: [""],
    discounts: [{ minQty: 2, unitPrice: "" }],
    options: [{ label: "", priceAdj: "-", stock: "" }],
    scheduleEnabled: false,
    scheduleAction: "SHOW",
    scheduleAt: ""
  };

  let peCustomTemplates = {};
  let isOpeningProdEdit = false;

  function peToast(msg) {
    if (typeof showToast === "function") {
      showToast(msg);
      return;
    }
    const t = pe$("camp-toast");
    if (!t) return;
    t.textContent = msg;
    t.style.display = "block";
    clearTimeout(t._peTimer);
    t._peTimer = setTimeout(() => {
      t.style.display = "none";
    }, 2200);
  }

  function peCopy(text, okMsg) {
    if (!text) {
      peToast("복사할 내용이 없습니다.");
      return;
    }
    if (typeof copyToClipboard === "function") {
      copyToClipboard(text, okMsg);
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => peToast(okMsg)).catch(() => fallbackCopy(text, okMsg));
    } else {
      fallbackCopy(text, okMsg);
    }
  }

  function fallbackCopy(text, okMsg) {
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

  function getCampaignsList() {
    if (typeof campaigns !== "undefined" && Array.isArray(campaigns)) return campaigns;
    if (Array.isArray(window.campaigns)) return window.campaigns;
    return [];
  }

  function resolveCampAndProd(campaignId, productId) {
    const list = typeof getCampaignsList === "function" ? getCampaignsList() : [];
    const current = typeof getEditingCampaign === "function" ? getEditingCampaign() : null;

    let camp =
      (campaignId && list.find((c) => String(c.id ?? c.campaignId ?? c.campId ?? "") === String(campaignId))) ||
      (current && (!campaignId || String(current.id ?? current.campaignId ?? current.campId ?? "") === String(campaignId))
        ? current
        : null) ||
      list.find(
        (c) =>
          Array.isArray(c.products) &&
          c.products.some((p) => String(p.id ?? p.productId ?? p.prodId ?? "") === String(productId))
      ) ||
      current ||
      null;

    const prodList = Array.isArray(camp?.products) ? camp.products : [];
    let prod =
      prodList.find((p) => String(p.id ?? p.productId ?? p.prodId ?? "") === String(productId)) || null;

    if (!prod && productId) {
      const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(String(productId)) : String(productId);
      const trigger =
        document.querySelector(`[data-open-prod-edit="${escaped}"]`) ||
        document.querySelector(`[data-prod-id="${escaped}"]`);
      const card = trigger?.closest(".prod-item-card, .camp-prod-card, [data-prod-id]") || trigger || null;

      let name = "";
      let category = "오늘공구";
      let price = 0;
      let stock = 0;
      let unlimitedStock = false;
      let image = typeof DEFAULT_PE_IMG !== "undefined" ? DEFAULT_PE_IMG : "https://placehold.co/160x160/f3f4f6/9ca3af?text=ITEM";

      if (card) {
        name =
          card.querySelector(".prod-title-line strong, .prod-name, strong, h4")?.textContent?.trim() || "";
        category =
          card.querySelector(".prod-cat-label, .prod-category")?.textContent?.trim() || "오늘공구";
        const imgEl = card.querySelector("img");
        if (imgEl && imgEl.getAttribute("src")) image = imgEl.getAttribute("src");

        card.querySelectorAll(".camp-meta-row, tr, .meta-item").forEach((row) => {
          const txt = row.textContent || "";
          const nums = Number(txt.replace(/[^0-9]/g, "")) || 0;
          if (txt.includes("가격")) price = nums;
          else if (txt.includes("판매재고")) {
            if (txt.includes("무제한") || txt.includes("제한 없음")) unlimitedStock = true;
            else stock = nums;
          }
        });
      }

      prod = {
        id: String(productId),
        campaignId: String((camp && (camp.id ?? camp.campaignId)) || campaignId || ""),
        name: name || `상품 (${productId})`,
        category,
        price,
        stock,
        unlimitedStock,
        sold: 0,
        pending: 0,
        hidden: false,
        soldOut: false,
        image,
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

    [
      pe$("camp-list-view"),
      pe$("camp-reorder-view"),
      pe$("camp-form-view"),
      pe$("camp-stock-view"),
      pe$("camp-prod-register-view")
    ].forEach((view) => {
      if (!view) return;
      if (window.getComputedStyle(view).display !== "none") {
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
    const formView = pe$("camp-form-view");
    if (formView && (formView.dataset.prevProdEditActive === "true" || (typeof getEditingCampaign === "function" && getEditingCampaign()))) {
      formView.style.removeProperty("display");
      formView.style.setProperty("display", "block", "important");
      formView.dataset.prevProdEditActive = "false";
      if (typeof renderCampaignProducts === "function") renderCampaignProducts();
      return;
    }
    if (typeof showView === "function") {
      if (typeof renderCampaignList === "function") renderCampaignList();
      showView("list");
    }
  }

  function openPeConfirmModal({ title, messageHtml, confirmText, confirmBg, confirmColor, onConfirm }) {
    document.getElementById("cpe-action-confirm-modal")?.remove();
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
          <strong style="font-size:17px;font-weight:800;color:#171513;">${title}</strong>
          <button type="button" id="cpe-m-close-x" style="border:none;background:transparent;font-size:20px;color:#8f887d;cursor:pointer;">✕</button>
        </div>
        <p style="margin:6px 0 24px;text-align:center;font-size:15px;color:#2c2722;line-height:1.55;">${messageHtml}</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <button type="button" id="cpe-m-cancel" style="height:46px;border-radius:12px;border:1px solid #dfd6c5;background:#f5f2eb;color:#4a443c;font-size:14.5px;font-weight:700;cursor:pointer;">취소</button>
          <button type="button" id="cpe-m-confirm" style="height:46px;border-radius:12px;border:none;background:${confirmBg};color:${confirmColor};font-size:14.5px;font-weight:800;cursor:pointer;">${confirmText}</button>
        </div>
      </div>
    `;

    const closeModal = () => backdrop.remove();
    backdrop.addEventListener("click", (ev) => { if (ev.target === backdrop) closeModal(); });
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
    const campList = getCampaignsList();
    const targetCampId = String((camp && camp.id) || editingProductContext.campaignId || "");
    const targetProdId = String((prod && prod.id) || editingProductContext.productId || "");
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

    toolbarHost.querySelector("#pe-top-back-btn").onclick = () => {
      returnToCampaignEditView();
      window.scrollTo({ top: 0, behavior: "smooth" });
    };

    toolbarHost.querySelector("#pe-act-share").onclick = async () => {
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

    toolbarHost.querySelector("#pe-act-copy-link").onclick = () => {
      peCopy(shareUrl, "상품 링크가 복사되었습니다.");
    };

    toolbarHost.querySelector("#pe-act-change-camp").onclick = async () => {
      if (!campList.length) return peToast("변경할 다른 행사가 없습니다.");
      const choices = campList.map((c, i) => `${i + 1}. ${c.name} (${c.pickupDate || ""})`).join("\n");
      const picked = window.prompt(`이동할 행사 번호를 입력하세요:\n${choices}`, "1");
      if (picked === null) return;
      const idx = Number(picked) - 1;
      const nextCamp = campList[idx];
      if (!nextCamp) return peToast("올바른 행사 번호를 입력해 주세요.");

      const nextCampId = String(nextCamp.id);
      if (nextCampId === targetCampId) return peToast("이미 해당 행사에 포함된 상품입니다.");

      if (camp && Array.isArray(camp.products)) {
        camp.products = camp.products.filter((p) => String(p.id) !== targetProdId);
      }
      const movedProd = { ...prod, campaignId: nextCampId };
      nextCamp.products = nextCamp.products || [];
      nextCamp.products.unshift(movedProd);
      editingProductContext.campaignId = nextCampId;

      if (typeof deleteProductFromSheet === "function" && targetCampId) {
        await deleteProductFromSheet(targetCampId, targetProdId);
      }
      if (typeof syncProductToSheet === "function") {
        await syncProductToSheet(nextCampId, movedProd);
      }

      peToast(`'${nextCamp.name}' 행사로 상품을 이동했습니다.`);
      if (typeof renderCampaignProducts === "function") renderCampaignProducts();
      returnToCampaignEditView();
    };

    toolbarHost.querySelector("#pe-act-toggle-hide").onclick = async () => {
      prod.hidden = !Boolean(prod.hidden);
      if (typeof syncProductToSheet === "function" && targetCampId) {
        await syncProductToSheet(targetCampId, prod);
      }
      peToast(prod.hidden ? "고객 화면에서 숨김 처리했습니다." : "고객 화면에 다시 노출합니다.");
      enhanceProductEditToolbar(camp, prod);
      if (typeof renderCampaignProducts === "function") renderCampaignProducts();
    };

    toolbarHost.querySelector("#pe-act-toggle-soldout").onclick = async () => {
      prod.soldOut = !Boolean(prod.soldOut);
      if (pe$("pe-stock-status-hint")) {
        const remain = Math.max(0, Number(prod.stock || 0) - Number(prod.sold || 0));
        pe$("pe-stock-status-hint").textContent = prod.soldOut
          ? `현재 품절 상태입니다. (판매 ${Number(prod.sold || 0)}개)`
          : `입력한 판매 가능 수량 내에서 주문을 받습니다. (판매 ${Number(prod.sold || 0)}개 · 잔여 ${remain}개)`;
      }
      if (typeof syncProductToSheet === "function" && targetCampId) {
        await syncProductToSheet(targetCampId, prod);
      }
      peToast(prod.soldOut ? "품절 처리되었습니다." : "품절이 해제되었습니다.");
      enhanceProductEditToolbar(camp, prod);
      if (typeof renderCampaignProducts === "function") renderCampaignProducts();
    };

    toolbarHost.querySelector("#pe-act-delete-prod").onclick = () => {
      openPeConfirmModal({
        title: "상품 삭제",
        messageHtml: "정말 삭제하시겠습니까?",
        confirmText: "삭제",
        confirmBg: "#ff0055",
        confirmColor: "#ffffff",
        onConfirm: async () => {
          if (camp && Array.isArray(camp.products)) {
            camp.products = camp.products.filter((p) => String(p.id) !== targetProdId);
          }
          if (typeof deleteProductFromSheet === "function" && targetCampId) {
            await deleteProductFromSheet(targetCampId, targetProdId);
          }
          peToast("상품이 삭제되었습니다.");
          returnToCampaignEditView();
        }
      });
    };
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
          <button type="button" class="btn-outline-blue" data-pe-mgr-promo="${idx}" style="border-color:#d1d5db;color:#4b5563;">문구 관리</button>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-pe-promo-field]").forEach((inp) => {
      inp.oninput = () => { peDraft.promos[Number(inp.dataset.pePromoField)] = inp.value; };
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

    box.querySelectorAll("[data-pe-mgr-promo]").forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.peMgrPromo);
        const val = (peDraft.promos[i] || "").trim();
        if (!val) return peToast("관리할 문구를 먼저 입력해 주세요.");
        peToast("문구 목록에 반영되었습니다.");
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
      inp.oninput = () => { peDraft.options[Number(inp.dataset.peOptLabel)].label = inp.value.slice(0, 15); };
    });

    box.querySelectorAll("[data-pe-opt-adj]").forEach((inp) => {
      inp.oninput = () => { peDraft.options[Number(inp.dataset.peOptAdj)].priceAdj = inp.value; };
    });

    box.querySelectorAll("[data-pe-opt-stock]").forEach((inp) => {
      inp.oninput = () => { peDraft.options[Number(inp.dataset.peOptStock)].stock = inp.value; };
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

  function populatePeForm(camp, prod) {
    const campName = String(camp?.name || "").trim();
    if (pe$("pe-page-title")) pe$("pe-page-title").textContent = prod.name ? `행사상품 수정 · ${prod.name}` : "행사상품 수정";
    if (pe$("pe-campaign-sub")) pe$("pe-campaign-sub").textContent = campName ? `행사: ${campName}` : "";

    peDraft = {
      image: prod.image || DEFAULT_PE_IMG,
      pitch: prod.pitch || "",
      promos: Array.isArray(prod.promos) && prod.promos.length ? [...prod.promos] : [""],
      discounts: Array.isArray(prod.quantityDiscounts) && prod.quantityDiscounts.length
        ? prod.quantityDiscounts.map((d) => ({ minQty: d.minQty ?? 2, unitPrice: d.unitPrice ?? "" }))
        : [{ minQty: 2, unitPrice: "" }],
      options: Array.isArray(prod.optionDetails) && prod.optionDetails.length
        ? prod.optionDetails.map((o) => ({ label: o.label ?? o.name ?? "", priceAdj: o.priceAdj ?? "-", stock: o.stock ?? "" }))
        : (Array.isArray(prod.options) && prod.options.length
            ? prod.options.map((lbl) => ({ label: String(lbl), priceAdj: "-", stock: prod.stock ?? "" }))
            : [{ label: "", priceAdj: "-", stock: "" }]),
      scheduleEnabled: Boolean(prod.scheduleAt),
      scheduleAction: prod.scheduleAction || "SHOW",
      scheduleAt: prod.scheduleAt || ""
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

    if (pe$("pe-schedule-enabled")) pe$("pe-schedule-enabled").checked = peDraft.scheduleEnabled;
    if (pe$("pe-schedule-body")) pe$("pe-schedule-body").style.display = peDraft.scheduleEnabled ? "block" : "none";
    if (pe$("pe-schedule-action")) pe$("pe-schedule-action").value = peDraft.scheduleAction;
    if (pe$("pe-schedule-at")) pe$("pe-schedule-at").value = peDraft.scheduleAt;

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

    const hasOptions =
      (Array.isArray(prod.optionDetails) && prod.optionDetails.length > 0) ||
      (Array.isArray(prod.options) && prod.options.length > 0);
    if (pe$("pe-option-enabled")) pe$("pe-option-enabled").checked = hasOptions;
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
    const { campaignId, productId } = editingProductContext || {};
    const { camp, prod } = resolveCampAndProd(campaignId, productId);
    if (!prod) return peToast("수정할 상품 정보를 찾지 못했습니다.");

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

    const saveBtns = [pe$("btn-pe-save"), pe$("pe-save-top")].filter(Boolean);
    saveBtns.forEach((b) => { b.disabled = true; b.textContent = "저장 중..."; });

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
      const scheduleAt = pe$("pe-schedule-enabled")?.checked
        ? (pe$("pe-schedule-at")?.value || "")
        : "";
      const scheduleAction = pe$("pe-schedule-enabled")?.checked
        ? (pe$("pe-schedule-action")?.value || "SHOW")
        : "";
      const detailHtml = pe$("pe-detail-editor")?.innerHTML || "";
      const nextSoldOut = Boolean(prod.soldOut) || (!unlimitedStock && Math.max(0, stock - Number(prod.sold || 0)) <= 0);

      Object.assign(prod, {
        name,
        category: pe$("pe-category")?.value || "오늘공구",
        price,
        unlimitedStock,
        stock,
        soldOut: nextSoldOut,
        taxType: pe$("pe-tax-type")?.value || "TAXABLE",
        image: peDraft.image || prod.image || DEFAULT_PE_IMG,
        options: optionDetails.map((o) => o.label),
        optionDetails,
        quantityDiscounts,
        promos,
        maxOrderQty,
        memo,
        scheduleAt,
        scheduleAction,
        pitch: peDraft.pitch || promos[0] || prod.pitch || "",
        detailHtml
      });

      const targetCampId = String((camp && camp.id) || campaignId || prod.campaignId || "");
      if (typeof syncProductToSheet === "function" && targetCampId) {
        await syncProductToSheet(targetCampId, prod);
      }

      peToast("행사상품이 수정되었습니다.");
      returnToCampaignEditView();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      saveBtns.forEach((b) => { b.disabled = false; });
      if (pe$("btn-pe-save")) pe$("btn-pe-save").textContent = "수정 저장";
      if (pe$("pe-save-top")) pe$("pe-save-top").textContent = "저장";
    }
  }

  window.openCampaignProductEdit = function (campaignId, productId) {
    const { camp, prod } = resolveCampAndProd(campaignId, productId);
    if (!prod) {
      if (typeof peToast === "function") peToast("상품 정보를 불러올 수 없습니다.");
      return;
    }

    isOpeningProdEdit = true;
    editingProductContext = {
      campaignId: String((camp && (camp.id ?? camp.campaignId)) || campaignId || prod.campaignId || ""),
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
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const rawUrl = String(ev.target?.result || "");
        if (!rawUrl) return;
        const img = new Image();
        img.onload = () => {
          const maxSide = 700;
          let { width, height } = img;
          if (width > maxSide || height > maxSide) {
            if (width >= height) { height = Math.max(1, Math.round((height * maxSide) / width)); width = maxSide; }
            else { width = Math.max(1, Math.round((width * maxSide) / height)); height = maxSide; }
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

    pe$("btn-pe-download-img")?.addEventListener("click", () => {
      const src = peDraft.image || pe$("pe-image-preview")?.getAttribute("src") || "";
      if (!src || src.startsWith("https://placehold.co")) return peToast("다운로드할 상품 이미지가 없습니다.");
      const safeName = (pe$("pe-name")?.value || "product-image").trim().replace(/[\\/:*?"<>|]+/g, "_");
      const link = document.createElement("a");
      link.href = src;
      link.download = `${safeName}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      peToast("이미지를 다운로드합니다.");
    });

    pe$("btn-pe-open-pitch-modal")?.addEventListener("click", () => {
      if (pe$("cpr-pitch-text")) pe$("cpr-pitch-text").value = peDraft.pitch || "";
      if (pe$("cpr-pitch-select")) {
        const sel = pe$("cpr-pitch-select");
        Array.from(sel.options).forEach((opt) => {
          if (opt.value && peCustomTemplates[opt.value]) opt.remove();
        });
        Object.keys(peCustomTemplates).forEach((k) => {
          const opt = document.createElement("option");
          opt.value = k;
          opt.textContent = peCustomTemplates[k].label;
          sel.appendChild(opt);
        });
        sel.value = "";
      }
      if (pe$("btn-cpr-pitch-generate")) pe$("btn-cpr-pitch-generate").disabled = true;
      if (pe$("cpr-pitch-modal")) pe$("cpr-pitch-modal").style.display = "flex";
    });

    pe$("cpr-pitch-select")?.addEventListener("change", (e) => {
      if (pe$("btn-cpr-pitch-generate")) {
        pe$("btn-cpr-pitch-generate").disabled = !e.target.value;
      }
    });

    pe$("btn-cpr-new-template")?.addEventListener("click", () => {
      const sel = pe$("cpr-pitch-select");
      if (!sel) return;
      const idx = Object.keys(peCustomTemplates).length + 1;
      const key = "PE_CUSTOM_" + idx;
      const label = "내 서식 " + idx;
      peCustomTemplates[key] = {
        label,
        build: ({ campaignName, productName, priceText }) =>
          `✨ [${campaignName}] ${productName} (${priceText})\n주문서에서 수량 확인 후 예약해 주세요!`
      };
      const opt = document.createElement("option");
      opt.value = key;
      opt.textContent = label;
      sel.appendChild(opt);
      sel.value = key;
      if (pe$("btn-cpr-pitch-generate")) pe$("btn-cpr-pitch-generate").disabled = false;
      peToast(`'${label}' 서식이 추가되었습니다.`);
    });

    pe$("btn-cpr-pitch-generate")?.addEventListener("click", () => {
      const key = pe$("cpr-pitch-select")?.value;
      const textarea = pe$("cpr-pitch-text");
      if (!key || !textarea) return;
      const productName = (pe$("pe-name")?.value || "").trim() || "오늘의 행사상품";
      const rawPrice = Number(pe$("pe-price")?.value || 0);
      const priceText = rawPrice > 0 ? `${rawPrice.toLocaleString()}원` : "행사특가";
      const campaignName = (pe$("pe-campaign-sub")?.textContent || "").replace(/^행사:\s*/, "").trim() || "행사공구";

      if (peCustomTemplates[key]) {
        textarea.value = peCustomTemplates[key].build({ campaignName, productName, priceText });
      } else if (key === "PICKUP_LIMITED" || key === "PICKUP") {
        textarea.value = `📦 [${campaignName}] ${productName}\n특가: ${priceText}\n픽업 당일 수령 가능 수량으로 준비했어요!`;
      } else {
        textarea.value = `🔥 [${campaignName}] ${productName}\n가격: ${priceText}\n예약 수량 마감 전에 꼭 확인해 주세요!`;
      }
      peToast("판매문구가 생성되었습니다.");
    });

    pe$("btn-cpr-pitch-copy")?.addEventListener("click", () => {
      peCopy(pe$("cpr-pitch-text")?.value || "", "판매문구가 복사되었습니다.");
    });

    pe$("btn-cpr-pitch-save")?.addEventListener("click", () => {
      const editView = pe$("camp-prod-edit-view");
      if (editView && window.getComputedStyle(editView).display !== "none") {
        peDraft.pitch = (pe$("cpr-pitch-text")?.value || "").trim();
        if (pe$("cpr-pitch-modal")) pe$("cpr-pitch-modal").style.display = "none";
        peToast("판매문구가 저장되었습니다.");
      }
    });

    ["btn-cpr-pitch-close", "btn-cpr-pitch-cancel"].forEach((id) => {
      pe$(id)?.addEventListener("click", () => {
        if (pe$("cpr-pitch-modal")) pe$("cpr-pitch-modal").style.display = "none";
      });
    });

    pe$("pe-schedule-enabled")?.addEventListener("change", () => {
      const checked = Boolean(pe$("pe-schedule-enabled")?.checked);
      peDraft.scheduleEnabled = checked;
      if (pe$("pe-schedule-body")) pe$("pe-schedule-body").style.display = checked ? "block" : "none";
    });

    pe$("btn-pe-schedule-save")?.addEventListener("click", () => {
      const at = pe$("pe-schedule-at")?.value || "";
      const act = pe$("pe-schedule-action")?.value || "SHOW";
      if (!at) return peToast("예약 시각을 선택해 주세요.");
      peDraft.scheduleEnabled = true;
      peDraft.scheduleAt = at;
      peDraft.scheduleAction = act;
      peToast(`${act === "SHOW" ? "노출" : "숨김"} 예약이 설정되었습니다. (${at.replace("T", " ")})`);
    });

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
      peDraft.discounts.push({ minQty: (Number(last?.minQty) || 2) + 1, unitPrice: "" });
      renderPeDiscountRows();
    });

    pe$("pe-option-enabled")?.addEventListener("change", () => {
      const onOff = Boolean(pe$("pe-option-enabled")?.checked);
      if (pe$("pe-option-body")) pe$("pe-option-body").style.display = onOff ? "block" : "none";
      if (onOff) renderPeOptionRows();
    });

    pe$("btn-pe-option-add")?.addEventListener("click", () => {
      peDraft.options.push({ label: "", priceAdj: "-", stock: "" });
      renderPeOptionRows();
    });

    pe$("pe-max-qty-enabled")?.addEventListener("change", () => {
      if (pe$("pe-max-qty-body")) pe$("pe-max-qty-body").style.display = pe$("pe-max-qty-enabled")?.checked ? "block" : "none";
    });

    pe$("pe-memo-enabled")?.addEventListener("change", () => {
      if (pe$("pe-memo-body")) pe$("pe-memo-body").style.display = pe$("pe-memo-enabled")?.checked ? "block" : "none";
    });

    pe$("pe-ed-size")?.addEventListener("change", () => {
      if (pe$("pe-detail-editor")) pe$("pe-detail-editor").style.fontSize = pe$("pe-ed-size")?.value || "12px";
    });

    pe$("btn-pe-ed-color")?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pe$("pe-align-menu")) pe$("pe-align-menu").style.display = "none";
      const pal = pe$("pe-color-palette");
      if (pal) pal.style.display = pal.style.display === "none" ? "grid" : "none";
    });

    pe$("btn-pe-ed-bold")?.addEventListener("click", () => {
      const editor = pe$("pe-detail-editor");
      if (editor) { editor.focus(); document.execCommand("bold", false, null); }
    });

    pe$("btn-pe-ed-list")?.addEventListener("click", () => {
      const editor = pe$("pe-detail-editor");
      if (editor) { editor.focus(); document.execCommand("insertUnorderedList", false, null); }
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
        if (editor) { editor.focus(); document.execCommand(btn.dataset.align, false, null); }
        if (pe$("pe-align-menu")) pe$("pe-align-menu").style.display = "none";
      };
    });

    pe$("pe-ed-img-file")?.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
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
    pe$("pe-save-top")?.addEventListener("click", savePeChanges);

    document.addEventListener("click", (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== "function") return;

      if (!target.closest("#btn-pe-ed-color") && !target.closest("#pe-color-palette")) {
        if (pe$("pe-color-palette")) pe$("pe-color-palette").style.display = "none";
      }
      if (!target.closest("#btn-pe-ed-align") && !target.closest("#pe-align-menu")) {
        if (pe$("pe-align-menu")) pe$("pe-align-menu").style.display = "none";
      }

      if (target.closest("#btn-prod-edit-back")) {
        e.preventDefault();
        e.stopPropagation();
        returnToCampaignEditView();
        window.scrollTo({ top: 0, behavior: "smooth" });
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
        setTimeout(() => { if (!isOpeningProdEdit) hideProdEditView(); }, 0);
      }
    }, true);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => { bindPeEvents(); hideProdEditView(); });
  } else {
    bindPeEvents();
    hideProdEditView();
  }
})();

(() => {
  const $ = (id) => document.getElementById(id);
  const RECS = [
    "오늘 픽업 한정 특가! 조기 마감될 수 있어요.",
    "매장에서 직접 준비한 신선한 구성으로 만나보세요.",
    "1인·가족 식사 모두 추천하는 인기 메뉴입니다."
  ];

  function peNotify(msg) {
    if (typeof showToast === "function") return showToast(msg);
    if (window.UI?.toast) return window.UI.toast(msg, "success");
  }

  function getFeatureCard() {
    return (
      document.querySelector(".cpe-card.cpe-feature-card") ||
      document.querySelector(".cpe-feature-card") ||
      document.getElementById("pe-use-options")?.closest(".cpe-card") ||
      null
    );
  }

  function findCheckboxByTextOrId(id, textIncludes) {
    const byId = $(id);
    if (byId) return byId;
    const card = getFeatureCard();
    if (!card) return null;
    const lbl = [...card.querySelectorAll("label")].find((l) =>
      (l.textContent || "").includes(textIncludes)
    );
    return lbl?.querySelector('input[type="checkbox"]') || null;
  }

  function promoRowHtml(val = "") {
    return `
      <div class="pe-ref-promo-row" style="display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid #e5e7eb;border-radius:12px;background:#fff;width:100%;box-sizing:border-box;">
        <div style="display:flex;align-items:center;gap:8px;">
          <input type="text" class="camp-input pe-promo-txt" value="${String(val).replace(/"/g, "&quot;")}" placeholder="상품 문구 입력 또는 아래에서 추천 문구 선택" style="flex:1;min-width:0;" />
          <button type="button" class="pe-row-del" style="border:none;background:transparent;color:#ef4444;font-size:16px;font-weight:700;cursor:pointer;padding:4px 8px;">✕</button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <button type="button" class="btn-outline-blue pe-rec-btn">추천 문구 ▾</button>
          <button type="button" class="btn-outline-blue pe-mgr-btn" style="border-color:#d1d5db;color:#4b5563;">문구 관리</button>
        </div>
      </div>
    `;
  }

  function discountRowHtml(minQty = 2, unitPrice = "") {
    return `
      <div class="pe-ref-disc-row" style="display:flex;align-items:center;gap:8px;padding:10px;border:1px solid #e5e7eb;border-radius:12px;background:#fff;width:100%;box-sizing:border-box;">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;flex:1;min-width:0;">
          <input type="number" class="camp-input pe-disc-qty" min="2" value="${minQty}" placeholder="수량기준 *" />
          <input type="number" class="camp-input pe-disc-price" min="0" value="${unitPrice}" placeholder="개당 판매가 *" />
        </div>
        <button type="button" class="pe-row-del" style="border:none;background:transparent;color:#ef4444;font-size:16px;font-weight:700;cursor:pointer;padding:4px 8px;">✕</button>
      </div>
    `;
  }

  function optionRowHtml(idx = 1) {
    return `
      <div class="pe-ref-opt-row" style="display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid #e5e7eb;border-radius:12px;background:#fff;width:100%;box-sizing:border-box;">
        <div style="display:flex;align-items:center;gap:8px;">
          <input type="text" class="camp-input pe-opt-label" maxlength="15" placeholder="옵션값${idx}* 15자 이내" style="flex:1;min-width:0;" />
          <button type="button" class="pe-row-del" style="border:none;background:transparent;color:#ef4444;font-size:16px;font-weight:700;cursor:pointer;padding:4px 8px;">✕</button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <input type="text" class="camp-input pe-opt-adj" value="-" placeholder="옵션가 -" />
          <input type="number" class="camp-input pe-opt-stock" min="0" placeholder="판매재고*" />
        </div>
      </div>
    `;
  }

  function mountPanelAfterCheckbox(cb, panelId, buildHtml) {
    if (!cb) return null;
    const anchor = cb.closest("label") || cb.parentElement;
    if (!anchor || !anchor.parentElement) return null;

    let panel = $(panelId);
    if (!panel) {
      panel = document.createElement("div");
      panel.id = panelId;
      panel.style.cssText =
        "width:100%;flex-basis:100%;grid-column:1/-1;box-sizing:border-box;" +
        "margin:8px 0 12px;display:flex;flex-direction:column;gap:10px;";
      panel.innerHTML = buildHtml();
      anchor.insertAdjacentElement("afterend", panel);
    }

    panel.style.setProperty("display", cb.checked ? "flex" : "none", "important");
    return panel;
  }

  function syncRefPanels() {
    const cbSchedule = findCheckboxByTextOrId("pe-use-schedule", "오픈 시간 예약");
    const cbPromo = findCheckboxByTextOrId("pe-use-promo", "홍보 문구");
    const cbDiscount = findCheckboxByTextOrId("pe-use-discount", "수량 할인");
    const cbOptions = findCheckboxByTextOrId("pe-use-options", "상품 옵션");
    const cbMaxQty = findCheckboxByTextOrId("pe-use-max-qty", "최대 주문가능");
    const cbMemo = findCheckboxByTextOrId("pe-use-memo", "상품 메모");

    mountPanelAfterCheckbox(cbSchedule, "pe-ref-schedule-panel", () => `
      <p style="margin:0;font-size:12px;color:#6b7280;">지정한 시각에 자동으로 노출/숨김됩니다. (1회성, 매분 단위)</p>
      <div>
        <label style="display:block;font-size:12px;color:#374151;margin-bottom:4px;">예약 동작</label>
        <select id="pe-ref-sched-act" class="camp-select" style="width:100%;">
          <option value="SHOW">노출 예약 (지금 숨김 → 지정 시각 노출)</option>
          <option value="HIDE">숨김 예약 (지금 노출 → 지정 시각 숨김)</option>
        </select>
      </div>
      <div>
        <label style="display:block;font-size:12px;color:#374151;margin-bottom:4px;">예약 시각</label>
        <input type="datetime-local" id="pe-ref-sched-at" class="camp-input" style="width:100%;" />
      </div>
      <button type="button" id="pe-ref-sched-save" style="width:100%;height:42px;border:none;border-radius:10px;background:#0284c7;color:#fff;font-weight:700;cursor:pointer;">예약</button>
    `);

    const pPromo = mountPanelAfterCheckbox(cbPromo, "pe-ref-promo-panel", () => `
      <div id="pe-ref-promo-items" style="display:flex;flex-direction:column;gap:8px;width:100%;">${promoRowHtml("")}</div>
      <button type="button" id="pe-ref-promo-add" class="btn-outline-blue" style="align-self:flex-start;">+ 추가</button>
    `);
    if (pPromo && !$("pe-ref-promo-items")?.children.length) {
      $("pe-ref-promo-items").innerHTML = promoRowHtml("");
    }

    const pDisc = mountPanelAfterCheckbox(cbDiscount, "pe-ref-disc-panel", () => `
      <div id="pe-ref-disc-items" style="display:flex;flex-direction:column;gap:8px;width:100%;">${discountRowHtml(2, "")}</div>
      <button type="button" id="pe-ref-disc-add" class="btn-outline-blue" style="align-self:flex-start;">+ 추가</button>
    `);
    if (pDisc && !$("pe-ref-disc-items")?.children.length) {
      $("pe-ref-disc-items").innerHTML = discountRowHtml(2, "");
    }

    const pOpt = mountPanelAfterCheckbox(cbOptions, "pe-ref-opt-panel", () => `
      <div id="pe-ref-opt-items" style="display:flex;flex-direction:column;gap:8px;width:100%;">${optionRowHtml(1)}</div>
      <button type="button" id="pe-ref-opt-plus" style="width:100%;height:42px;border:1px solid #d1d5db;border-radius:10px;background:#fff;color:#111827;font-weight:700;cursor:pointer;">+ 옵션 추가</button>
    `);
    if (pOpt && !$("pe-ref-opt-items")?.children.length) {
      $("pe-ref-opt-items").innerHTML = optionRowHtml(1);
    }

    mountPanelAfterCheckbox(cbMaxQty, "pe-ref-maxqty-panel", () => `
      <input type="number" id="pe-ref-maxqty-val" class="camp-input" min="1" placeholder="최대 주문가능 수량 *" style="width:100%;box-sizing:border-box;" />
    `);

    mountPanelAfterCheckbox(cbMemo, "pe-ref-memo-panel", () => `
      <textarea id="pe-ref-memo-val" class="camp-input" rows="3" placeholder="상품관리를 위한 메모를 입력해주세요. (발주, 단가 등)" style="width:100%;box-sizing:border-box;"></textarea>
    `);
  }

  document.addEventListener("change", (e) => {
    if (e.target?.type === "checkbox") {
      syncRefPanels();
    }
  });

  document.addEventListener("click", (e) => {
    const t = e.target;
    if (!t || typeof t.closest !== "function") return;

    if (t.closest(".pe-row-del")) {
      t.closest(".pe-ref-promo-row, .pe-ref-disc-row, .pe-ref-opt-row")?.remove();
      return;
    }
    if (t.closest(".pe-rec-btn")) {
      const row = t.closest(".pe-ref-promo-row");
      const inp = row?.querySelector(".pe-promo-txt");
      if (inp) {
        const idx = [...(row.parentElement?.children || [])].indexOf(row);
        inp.value = RECS[(idx < 0 ? 0 : idx) % RECS.length];
        peNotify("추천 문구가 입력되었습니다.");
      }
      return;
    }
    if (t.closest(".pe-mgr-btn")) {
      const row = t.closest(".pe-ref-promo-row");
      const val = (row?.querySelector(".pe-promo-txt")?.value || "").trim();
      if (!val) return peNotify("관리할 문구를 먼저 입력해 주세요.");
      peNotify("문구 목록에 반영되었습니다.");
      return;
    }
    if (t.id === "pe-ref-sched-save") {
      const at = $("pe-ref-sched-at")?.value || "";
      const act = $("pe-ref-sched-act")?.value || "SHOW";
      if (!at) return peNotify("예약 시각을 선택해 주세요.");
      peNotify(`${act === "SHOW" ? "노출" : "숨김"} 예약이 설정되었습니다. (${at.replace("T", " ")})`);
      return;
    }
    if (t.id === "pe-ref-promo-add") {
      const wrap = document.createElement("div");
      wrap.innerHTML = promoRowHtml("");
      $("pe-ref-promo-items")?.appendChild(wrap.firstElementChild);
      return;
    }
    if (t.id === "pe-ref-disc-add") {
      const wrap = document.createElement("div");
      wrap.innerHTML = discountRowHtml(2, "");
      $("pe-ref-disc-items")?.appendChild(wrap.firstElementChild);
      return;
    }
    if (t.id === "pe-ref-opt-plus") {
      const items = $("pe-ref-opt-items");
      const nextIdx = (items?.children.length || 0) + 1;
      const wrap = document.createElement("div");
      wrap.innerHTML = optionRowHtml(nextIdx);
      items?.appendChild(wrap.firstElementChild);
    }
  });

  syncRefPanels();
})();

(() => {
  const STORAGE_KEY = "jangbogi_promo_templates_v1";
  const MAX_CUSTOM = 5;

  const DEFAULT_PROMOS = [
    "🔥 인기상품! 지금 바로 주문하세요",
    "⏰ 마감 임박! 한정 수량",
    "🆕 신상품! 첫 선보임",
    "💰 3개 이상 구매 시 추가 할인",
    "✨ 오늘 입고! 신선 보장",
    "🚚 오늘 주문! 빠른 수령 가능",
    "🎁 이번 행사 한정 특별 구성",
    "👍 재구매 많은 만족 상품",
    "🥇 많이 찾는 베스트 상품이에요",
    "🛒 같이 담으면 더 좋은 상품이에요"
  ];

  let memoryPromos = null;
  let activeDropdown = null;
  let activeTargetInput = null;
  let returnToEditAfterPromo = false;

  function notify(msg) {
    if (typeof showToast === "function") return showToast(msg);
    if (window.UI?.toast) return window.UI.toast(msg, "success");
  }

  function readCustomPromos() {
    if (Array.isArray(memoryPromos)) return memoryPromos.slice(0, MAX_CUSTOM);
    try {
      const raw = window.localStorage?.getItem(STORAGE_KEY);
      const arr = JSON.parse(raw || "[]");
      memoryPromos = Array.isArray(arr)
        ? arr.map((v) => String(v || "").trim()).filter(Boolean).slice(0, MAX_CUSTOM)
        : [];
    } catch (_) {
      memoryPromos = [];
    }
    return memoryPromos.slice(0, MAX_CUSTOM);
  }

  function writeCustomPromos(list) {
    const clean = (Array.isArray(list) ? list : [])
      .map((v) => String(v || "").trim())
      .filter(Boolean)
      .slice(0, MAX_CUSTOM);
    memoryPromos = clean;
    try {
      window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch (_) {}
  }

  function getCombinedPromos() {
    return [...readCustomPromos(), ...DEFAULT_PROMOS];
  }

  function closeDropdown() {
    if (activeDropdown) {
      activeDropdown.remove();
      activeDropdown = null;
    }
  }

  function ensureTemplatePage() {
    let page = document.getElementById("pe-template-studio");
    if (page) return page;

    page = document.createElement("section");
    page.id = "pe-template-studio";
    page.style.cssText =
      "display:none;position:fixed;inset:0;z-index:2147483000;overflow-y:auto;" +
      "background:linear-gradient(180deg,#faf7f2 0%,#f3eee6 100%);" +
      "color:#1f1a17;padding:20px 16px 64px;box-sizing:border-box;" +
      "font-family:'Pretendard','Noto Sans KR',sans-serif;";

    page.innerHTML = `
      <div style="max-width:560px;margin:0 auto;">
        <div style="
          display:flex;align-items:center;justify-content:space-between;gap:12px;
          background:#231b15;color:#f9f5ef;padding:14px 18px;border-radius:16px;
          box-shadow:0 10px 26px rgba(35,27,21,0.16);margin-bottom:16px;
        ">
          <div>
            <div style="font-size:10px;letter-spacing:0.14em;text-transform:uppercase;color:#d6b37c;font-weight:700;">
              TEMPLATE STUDIO
            </div>
            <div id="pe-ts-heading" style="font-size:17px;font-weight:800;margin-top:2px;">
              나의 문구 서식
            </div>
          </div>
          <button type="button" id="pe-ts-close" style="
            border:1px solid rgba(249,245,239,0.22);background:rgba(255,255,255,0.08);
            color:#f9f5ef;border-radius:10px;padding:8px 14px;font-size:13px;
            font-weight:700;cursor:pointer;
          ">닫기</button>
        </div>

        <div id="pe-ts-hub-view">
          <div style="display:flex;flex-direction:column;gap:12px;">
            <button type="button" data-ts-open="sales" style="
              text-align:left;width:100%;padding:18px;border-radius:16px;
              background:#fffdf9;border:1px solid #e6ddd0;cursor:pointer;
              box-shadow:0 4px 14px rgba(35,27,21,0.05);
            ">
              <div style="font-size:15px;font-weight:800;color:#1f1a17;">판매문구 서식</div>
              <div style="font-size:12.5px;color:#6b5e53;margin-top:4px;">판매문구 발송에 쓰는 서식을 관리합니다.</div>
            </button>

            <button type="button" data-ts-open="notice" style="
              text-align:left;width:100%;padding:18px;border-radius:16px;
              background:#fffdf9;border:1px solid #e6ddd0;cursor:pointer;
              box-shadow:0 4px 14px rgba(35,27,21,0.05);
            ">
              <div style="font-size:15px;font-weight:800;color:#1f1a17;">행사공지 서식</div>
              <div style="font-size:12.5px;color:#6b5e53;margin-top:4px;">자주 쓰는 행사공지를 저장하고 작성 화면에서 불러옵니다. (최대 15개)</div>
            </button>

            <button type="button" data-ts-open="promo" style="
              text-align:left;width:100%;padding:18px;border-radius:16px;
              background:#fffdf9;border:1.5px solid #c89d54;cursor:pointer;
              box-shadow:0 6px 18px rgba(35,27,21,0.08);
            ">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <span style="font-size:15px;font-weight:800;color:#1f1a17;">상품 홍보 문구 서식</span>
                <span style="font-size:11px;font-weight:700;color:#8c6223;background:#fbf2e2;padding:3px 9px;border-radius:999px;">추천 문구 연동</span>
              </div>
              <div style="font-size:12.5px;color:#6b5e53;margin-top:4px;">직접 만든 상품 홍보 문구를 저장하고 상품 수정 화면에서 불러옵니다. (기본 문구 포함 최대 15개)</div>
            </button>
          </div>
        </div>

        <div id="pe-ts-promo-view" style="display:none;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
            <strong style="font-size:18px;font-weight:800;color:#1f1a17;">상품 홍보 문구 서식</strong>
            <button type="button" id="pe-ts-back-hub" style="
              border:none;background:transparent;color:#6b5e53;font-size:13px;
              font-weight:700;text-decoration:underline;cursor:pointer;padding:4px;
            ">나의 문구 서식</button>
          </div>

          <div style="
            background:#fffdf9;border:1px solid #e6ddd0;border-radius:16px;
            padding:16px;box-shadow:0 6px 18px rgba(35,27,21,0.05);margin-bottom:16px;
          ">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
              <span style="font-size:13.5px;font-weight:800;color:#1f1a17;">문구 등록</span>
              <span id="pe-ts-count" style="font-size:12px;color:#7a6c5e;">(0/5 · 기본 문구 10개 별도)</span>
            </div>
            <input type="text" id="pe-ts-new-input" placeholder="예시) 🔥 인기상품! 지금 바로 주문하세요" style="
              width:100%;box-sizing:border-box;height:44px;padding:0 13px;
              border:1px solid #d8cec0;border-radius:12px;background:#f9f6f0;
              font-size:14px;color:#1f1a17;margin-bottom:10px;outline:none;
            " />
            <button type="button" id="pe-ts-register-btn" style="
              width:100%;height:44px;border:none;border-radius:12px;
              background:#1f4d3a;color:#fffdf9;font-size:14px;font-weight:800;
              cursor:pointer;letter-spacing:0.02em;
            ">등록</button>
          </div>

          <div style="
            background:#fffdf9;border:1px solid #e6ddd0;border-radius:16px;
            padding:16px;box-shadow:0 6px 18px rgba(35,27,21,0.05);margin-bottom:16px;
          ">
            <div style="font-size:13.5px;font-weight:800;color:#1f1a17;margin-bottom:10px;">내 등록 문구</div>
            <div id="pe-ts-custom-list" style="display:flex;flex-direction:column;gap:8px;"></div>
          </div>

          <div style="
            background:#fffdf9;border:1px solid #e6ddd0;border-radius:16px;
            padding:16px;box-shadow:0 6px 18px rgba(35,27,21,0.05);
          ">
            <div style="font-size:13.5px;font-weight:800;color:#1f1a17;margin-bottom:10px;">기본 문구 (고정)</div>
            <div id="pe-ts-default-list" style="display:flex;flex-direction:column;gap:8px;"></div>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(page);

    page.querySelector("#pe-ts-close").onclick = () => closeTemplatePage();
    page.querySelector("#pe-ts-back-hub").onclick = () => showTemplateHub(returnToEditAfterPromo);

    page.querySelectorAll("[data-ts-open]").forEach((btn) => {
      btn.onclick = () => {
        const mode = btn.getAttribute("data-ts-open");
        if (mode === "promo") {
          showPromoTemplateView(returnToEditAfterPromo, activeTargetInput);
        } else {
          notify("해당 서식 기능은 추후 순차 반영될 예정입니다.");
        }
      };
    });

    page.querySelector("#pe-ts-register-btn").onclick = () => {
      const inp = page.querySelector("#pe-ts-new-input");
      const val = (inp?.value || "").trim();
      if (!val) {
        notify("등록할 홍보 문구를 입력해 주세요.");
        inp?.focus();
        return;
      }
      const current = readCustomPromos();
      if (current.length >= MAX_CUSTOM) {
        notify(`내 문구는 최대 ${MAX_CUSTOM}개까지 등록할 수 있어요.`);
        return;
      }
      writeCustomPromos([val, ...current]);
      if (inp) inp.value = "";
      renderPromoTemplateLists();
      notify("홍보 문구가 등록되었습니다.");
    };

    page.querySelector("#pe-ts-new-input").addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        page.querySelector("#pe-ts-register-btn")?.click();
      }
    });

    return page;
  }

  function renderPromoTemplateLists() {
    const page = ensureTemplatePage();
    const customList = readCustomPromos();

    const countEl = page.querySelector("#pe-ts-count");
    if (countEl) {
      countEl.textContent = `(${customList.length}/${MAX_CUSTOM} · 기본 문구 10개 별도)`;
    }

    const customWrap = page.querySelector("#pe-ts-custom-list");
    if (customWrap) {
      if (!customList.length) {
        customWrap.innerHTML = `<div style="font-size:13px;color:#8c7f73;padding:4px 2px;">등록된 문구가 없습니다.</div>`;
      } else {
        customWrap.innerHTML = customList
          .map(
            (txt, idx) => `
            <div style="
              display:flex;align-items:center;justify-content:space-between;gap:10px;
              padding:11px 14px;border:1px solid #e6ddd0;border-radius:12px;background:#faf7f2;
            ">
              <button type="button" class="pe-ts-select-item" data-val="${txt.replace(/"/g, "&quot;")}" style="
                flex:1;text-align:left;border:none;background:transparent;padding:0;
                font-size:13.5px;font-weight:600;color:#1f1a17;cursor:pointer;
              ">${txt.replace(/</g, "&lt;")}</button>
              <button type="button" class="pe-ts-del-item" data-idx="${idx}" title="삭제" style="
                border:none;background:transparent;color:#c93b3b;font-size:15px;
                font-weight:800;cursor:pointer;padding:2px 6px;
              ">✕</button>
            </div>
          `
          )
          .join("");

        customWrap.querySelectorAll(".pe-ts-del-item").forEach((delBtn) => {
          delBtn.onclick = () => {
            const idx = Number(delBtn.getAttribute("data-idx"));
            writeCustomPromos(readCustomPromos().filter((_, i) => i !== idx));
            renderPromoTemplateLists();
            notify("문구가 삭제되었습니다.");
          };
        });
      }
    }

    const defaultWrap = page.querySelector("#pe-ts-default-list");
    if (defaultWrap) {
      defaultWrap.innerHTML = DEFAULT_PROMOS.map(
        (txt) => `
          <button type="button" class="pe-ts-select-item" data-val="${txt.replace(/"/g, "&quot;")}" style="
            width:100%;text-align:left;padding:11px 14px;border:1px solid #e6ddd0;
            border-radius:12px;background:#faf7f2;font-size:13.5px;font-weight:500;
            color:#1f1a17;cursor:pointer;
          ">${txt.replace(/</g, "&lt;")}</button>
        `
      ).join("");
    }

    page.querySelectorAll(".pe-ts-select-item").forEach((pickBtn) => {
      pickBtn.onclick = () => {
        const chosen = pickBtn.getAttribute("data-val") || "";
        if (activeTargetInput) {
          activeTargetInput.value = chosen;
          activeTargetInput.dispatchEvent(new Event("input", { bubbles: true }));
          activeTargetInput.dispatchEvent(new Event("change", { bubbles: true }));
          notify("선택한 문구가 반영되었습니다.");
          closeTemplatePage();
        }
      };
    });
  }

  function showTemplateHub(fromEdit = false) {
    closeDropdown();
    returnToEditAfterPromo = Boolean(fromEdit);
    const page = ensureTemplatePage();
    const heading = page.querySelector("#pe-ts-heading");
    const hubView = page.querySelector("#pe-ts-hub-view");
    const promoView = page.querySelector("#pe-ts-promo-view");
    if (heading) heading.textContent = "나의 문구 서식";
    if (hubView) hubView.style.setProperty("display", "block", "important");
    if (promoView) promoView.style.setProperty("display", "none", "important");
    page.style.setProperty("display", "block", "important");
  }

  function showPromoTemplateView(fromEdit = false, targetInput = null) {
    closeDropdown();
    if (fromEdit) returnToEditAfterPromo = true;
    if (targetInput) activeTargetInput = targetInput;

    const page = ensureTemplatePage();
    const heading = page.querySelector("#pe-ts-heading");
    const hubView = page.querySelector("#pe-ts-hub-view");
    const promoView = page.querySelector("#pe-ts-promo-view");
    if (heading) heading.textContent = "상품 홍보 문구 서식";
    if (hubView) hubView.style.setProperty("display", "none", "important");
    if (promoView) promoView.style.setProperty("display", "block", "important");
    renderPromoTemplateLists();
    page.style.setProperty("display", "block", "important");
  }

  function closeTemplatePage() {
    const page = document.getElementById("pe-template-studio");
    if (page) page.style.setProperty("display", "none", "important");
    if (location.hash === "#templates") {
      try {
        history.replaceState(null, "", location.pathname + location.search);
      } catch (_) {}
    }
    if (returnToEditAfterPromo && activeTargetInput) {
      activeTargetInput.focus();
    }
    returnToEditAfterPromo = false;
  }

  function findRowPromoInput(triggerEl) {
    const row =
      triggerEl.closest(".pe-ref-promo-row, .cpe-promo-row, .promo-row, [class*='promo']") ||
      triggerEl.parentElement?.parentElement;
    if (!row) return null;
    return (
      row.querySelector("input.pe-promo-txt") ||
      row.querySelector('input[type="text"]') ||
      null
    );
  }

  function openPromoListDropdown(btn) {
    const sameBtn = activeDropdown && activeDropdown._ownerBtn === btn;
    closeDropdown();
    if (sameBtn) return;

    const inputEl = findRowPromoInput(btn);
    const items = getCombinedPromos();

    const menu = document.createElement("div");
    menu._ownerBtn = btn;
    menu.style.cssText =
      "position:fixed;z-index:2147483010;min-width:250px;max-width:340px;max-height:290px;" +
      "overflow-y:auto;background:#fffdf9;border:1px solid #dfd4c3;border-radius:14px;" +
      "padding:6px;box-shadow:0 14px 32px rgba(35,27,21,0.18);" +
      "font-family:'Pretendard','Noto Sans KR',sans-serif;";

    menu.innerHTML = items
      .map(
        (txt) => `
        <button type="button" class="pe-dd-option" style="
          display:block;width:100%;text-align:left;padding:10px 12px;border:none;
          border-radius:9px;background:transparent;color:#1f1a17;font-size:13.5px;
          font-weight:500;cursor:pointer;line-height:1.4;
        ">${txt.replace(/</g, "&lt;")}</button>
      `
      )
      .join("");

    menu.querySelectorAll(".pe-dd-option").forEach((optBtn, idx) => {
      optBtn.onmouseenter = () => { optBtn.style.background = "#f4ece0"; };
      optBtn.onmouseleave = () => { optBtn.style.background = "transparent"; };
      optBtn.onclick = (ev) => {
        ev.stopPropagation();
        if (inputEl) {
          inputEl.value = items[idx];
          inputEl.dispatchEvent(new Event("input", { bubbles: true }));
          inputEl.dispatchEvent(new Event("change", { bubbles: true }));
        }
        closeDropdown();
      };
    });

    document.body.appendChild(menu);
    activeDropdown = menu;

    const rect = btn.getBoundingClientRect();
    const width = Math.min(340, Math.max(250, rect.width));
    menu.style.width = `${width}px`;
    const left = Math.min(window.innerWidth - width - 12, Math.max(12, rect.left));
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow >= 210
        ? rect.bottom + 6
        : Math.max(12, rect.top - Math.min(290, menu.scrollHeight) - 6);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  function syncByHash() {
    if (location.hash === "#templates") {
      const page = document.getElementById("pe-template-studio");
      if (!page || page.style.display === "none") {
        showTemplateHub(false);
      }
    }
  }

  document.addEventListener("click", (e) => {
    const target = e.target;
    if (!target || typeof target.closest !== "function") return;

    const btn = target.closest("button, a, [role='button']");
    const label = (btn?.textContent || "").trim();

    if (btn && (btn.classList.contains("pe-rec-btn") || label.startsWith("추천 문구"))) {
      e.preventDefault();
      e.stopPropagation();
      openPromoListDropdown(btn);
      return;
    }

    if (btn && (btn.classList.contains("pe-mgr-btn") || label === "문구 관리")) {
      e.preventDefault();
      e.stopPropagation();
      showPromoTemplateView(true, findRowPromoInput(btn));
      return;
    }

    if (btn && label === "나의 문구 서식" && !btn.closest("#pe-template-studio")) {
      e.preventDefault();
      e.stopPropagation();
      returnToEditAfterPromo = false;
      activeTargetInput = null;
      showTemplateHub(false);
      return;
    }

    if (activeDropdown && !activeDropdown.contains(target)) {
      closeDropdown();
    }
  }, true);

  window.addEventListener("hashchange", syncByHash);
  setInterval(syncByHash, 300);
  syncByHash();

  window.PePromoTemplates = {
    openHub: showTemplateHub,
    openPromoEditor: showPromoTemplateView,
    getAll: getCombinedPromos
  };
})();