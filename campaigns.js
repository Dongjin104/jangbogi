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

  const CAMPAIGNS_COLLECTION = "campaigns";
  const CAMPAIGN_PRODUCTS_COLLECTION = "campaign_products";

  let _fsSdkCache = null;
  async function getFirestoreSdk() {
    if (_fsSdkCache) return _fsSdkCache;
    const mod = await import("https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js");
    _fsSdkCache = mod;
    return mod;
  }

  function getDbInstance() {
    if (window.db) return window.db;
    if (window.FirestoreStore && window.FirestoreStore.db) return window.FirestoreStore.db;
    if (window.CampaignsStore && window.CampaignsStore.db) return window.CampaignsStore.db;
    return null;
  }

  function getStore() {
    return window.CampaignsStore || window.FirestoreStore || null;
  }

  function normalizeProductItem(p, campId = "", pIdx = 0) {
    const unlimitedStock = Boolean(p && p.unlimitedStock);
    const stock = Number((p && p.stock) || 0);
    const sold = Number((p && p.sold) || 0);
    const prodId = String((p && (p.productId || p.id)) || `p-${campId}-${pIdx}`).trim();

    return {
      ...p,
      id: prodId,
      productId: prodId,
      campaignId: String(campId || (p && p.campaignId) || "").trim(),
      name: String((p && (p.name || p.title)) || ""),
      category: String((p && p.category) || "오늘공구"),
      price: Number((p && p.price) || 0),
      stock,
      unlimitedStock,
      sold,
      pending: Number((p && p.pending) || 0),
      hidden: Boolean(p && p.hidden),
      soldOut: Boolean(p && p.soldOut) || (!unlimitedStock && Math.max(0, stock - sold) <= 0),
      image: String((p && p.image) || DEFAULT_IMG),
      options: Array.isArray(p && p.options) ? p.options : [],
      optionDetails: Array.isArray(p && p.optionDetails) ? p.optionDetails : [],
      quantityDiscounts: Array.isArray(p && p.quantityDiscounts) ? p.quantityDiscounts : [],
      promos: Array.isArray(p && p.promos) ? p.promos : [],
      maxOrderQty: (p && p.maxOrderQty) ?? null,
      taxType: String((p && p.taxType) || "TAXABLE"),
      pitch: String((p && p.pitch) || ""),
      memo: String((p && p.memo) || ""),
      detailHtml: String((p && p.detailHtml) || ""),
      scheduleAt: String((p && p.scheduleAt) || ""),
      scheduleAction: String((p && p.scheduleAction) || "SHOW"),
      sortOrder: Number((p && p.sortOrder) ?? pIdx)
    };
  }

  function normalizeCampaignItem(c, idx = 0) {
    const campId = String((c && (c.campaignId || c.id)) || `c-${idx}`).trim();
    const rawProds = Array.isArray(c && c.products) ? c.products : [];
    return {
      ...c,
      id: campId,
      campaignId: campId,
      name: String((c && c.name) || "공동구매 행사"),
      pickupDate: String((c && (c.pickupDate || c.dateId)) || "").slice(0, 10) || fmtIso(new Date()),
      status: String((c && c.status) || "ACTIVE"),
      exposed: c && (c.exposed === true || String(c.exposed).toUpperCase() === "TRUE"),
      manualOrder: Number((c && c.manualOrder) ?? idx + 1),
      fulfillment: String((c && c.fulfillment) || "PICKUP"),
      twoCol: Boolean(c && c.twoCol),
      minOrder: Boolean(c && c.minOrder),
      minOrderAmt: Number((c && c.minOrderAmt) || 0),
      chatOrder: Boolean(c && c.chatOrder),
      showSheet: c ? c.showSheet !== false : true,
      showStock: c ? c.showStock !== false : true,
      showSold: Boolean(c && c.showSold),
      notice: String((c && c.notice) || ""),
      manualOrders: Array.isArray(c && c.manualOrders) ? c.manualOrders : [],
      products: rawProds.map((p, pIdx) => normalizeProductItem(p, campId, pIdx))
    };
  }

  function buildPayloadCampaign(camp, idx = 0) {
    const normalizedDate = String((camp && (camp.pickupDate || camp.dateId)) || fmtIso(new Date())).slice(0, 10);
    const campId = String((camp && (camp.campaignId || camp.id)) || `c-${Date.now()}`).trim();
    const prods = Array.isArray(camp && camp.products)
      ? camp.products.map((p, pIdx) => normalizeProductItem(p, campId, pIdx))
      : [];

    return {
      ...camp,
      id: campId,
      campaignId: campId,
      name: String((camp && camp.name) || "공동구매 행사"),
      pickupDate: normalizedDate,
      status: String((camp && camp.status) || "ACTIVE"),
      exposed: camp ? camp.exposed !== false : true,
      manualOrder: Number((camp && camp.manualOrder) ?? idx + 1),
      fulfillment: String((camp && camp.fulfillment) || "PICKUP"),
      twoCol: Boolean(camp && camp.twoCol),
      minOrder: Boolean(camp && camp.minOrder),
      minOrderAmt: Number((camp && camp.minOrderAmt) || 0),
      chatOrder: Boolean(camp && camp.chatOrder),
      showSheet: camp ? camp.showSheet !== false : true,
      showStock: camp ? camp.showStock !== false : true,
      showSold: Boolean(camp && camp.showSold),
      notice: String((camp && camp.notice) || ""),
      manualOrders: Array.isArray(camp && camp.manualOrders) ? camp.manualOrders : [],
      products: prods,
      updatedAt: new Date().toISOString()
    };
  }

  function buildPayloadProduct(campaignId, prod, pIdx = 0) {
    const norm = normalizeProductItem(prod, campaignId, pIdx);
    const optionDetails = Array.isArray(norm.optionDetails) ? norm.optionDetails : [];
    const options = Array.isArray(norm.options) && norm.options.length
      ? norm.options
      : optionDetails.map((o) => o.label).filter(Boolean);
    const computedSoldOut = Boolean(norm.soldOut) || (
      !norm.unlimitedStock && Math.max(0, Number(norm.stock || 0) - Number(norm.sold || 0)) <= 0
    );

    return {
      ...norm,
      id: String(norm.productId),
      productId: String(norm.productId),
      campaignId: String(campaignId),
      options,
      optionDetails,
      soldOut: computedSoldOut,
      sortOrder: Number(norm.sortOrder ?? pIdx),
      updatedAt: new Date().toISOString()
    };
  }

  function mergeLoadedProductsIntoCatalog(loadedCampaigns) {
    const loadedProds = (loadedCampaigns || []).flatMap((c) => c.products || []);
    if (!loadedProds.length) return;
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

  async function deleteCampaignFromFirestore(campaignId) {
    if (!campaignId) return null;
    const cid = String(campaignId).trim();
    const store = getStore();
    if (store && typeof store.deleteCampaign === "function") {
      return await store.deleteCampaign(cid);
    }

    const db = getDbInstance();
    if (!db) return null;
    const { collection, doc, getDocs, writeBatch, query, where } = await getFirestoreSdk();
    const prodSnap = await getDocs(query(collection(db, CAMPAIGN_PRODUCTS_COLLECTION), where("campaignId", "==", cid)));
    const batch = writeBatch(db);
    prodSnap.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, CAMPAIGNS_COLLECTION, cid));
    await batch.commit();
    return { ok: true };
  }

  async function syncCampaignToFirestore(camp) {
    if (!camp) return null;
    const normalizedDate = String(camp.pickupDate || camp.dateId || fmtIso(new Date())).slice(0, 10);
    camp.pickupDate = normalizedDate;
    const payloadCamp = buildPayloadCampaign(camp);

    const store = getStore();
    if (store && typeof store.saveCampaign === "function") {
      return await store.saveCampaign(payloadCamp);
    }

    const db = getDbInstance();
    if (!db) return payloadCamp;
    const { doc, setDoc } = await getFirestoreSdk();
    await setDoc(doc(db, CAMPAIGNS_COLLECTION, payloadCamp.campaignId), payloadCamp, { merge: true });
    return payloadCamp;
  }

  async function syncProductToFirestore(campaignId, prod) {
    if (!campaignId || !prod) return null;
    const cid = String(campaignId).trim();
    const payloadProd = buildPayloadProduct(cid, prod);
    prod.soldOut = payloadProd.soldOut;

    const store = getStore();
    if (store && typeof store.saveCampaignProduct === "function") {
      return await store.saveCampaignProduct(cid, payloadProd);
    }

    const db = getDbInstance();
    if (!db) return payloadProd;
    const { doc, setDoc } = await getFirestoreSdk();
    await setDoc(
      doc(db, CAMPAIGN_PRODUCTS_COLLECTION, payloadProd.productId),
      payloadProd,
      { merge: true }
    );
    return payloadProd;
  }

  async function deleteProductFromFirestore(campaignId, productId) {
    if (!campaignId || !productId) return null;
    const cid = String(campaignId).trim();
    const pid = String(productId).trim();

    const store = getStore();
    if (store && typeof store.deleteCampaignProduct === "function") {
      return await store.deleteCampaignProduct(cid, pid);
    }

    const db = getDbInstance();
    if (!db) return null;
    const { doc, deleteDoc } = await getFirestoreSdk();
    await deleteDoc(doc(db, CAMPAIGN_PRODUCTS_COLLECTION, pid));
    return { ok: true };
  }

  async function fetchCampaignsFromFirestore() {
    const store = getStore();
    if (store && typeof store.fetchCampaignsWithProducts === "function") {
      try {
        const res = await store.fetchCampaignsWithProducts();
        if (res && Array.isArray(res.campaigns)) {
          campaigns = res.campaigns.map((c, idx) => normalizeCampaignItem(c, idx));
          window.campaigns = campaigns;
          mergeLoadedProductsIntoCatalog(campaigns);
          return;
        }
      } catch (err) {
        console.warn("스토어 행사 목록 조회 실패, Firestore 직접 조회 시도:", err);
      }
    }

    try {
      const db = getDbInstance();
      if (!db) return;
      const { collection, getDocs } = await getFirestoreSdk();
      const [campSnap, prodSnap] = await Promise.all([
        getDocs(collection(db, CAMPAIGNS_COLLECTION)),
        getDocs(collection(db, CAMPAIGN_PRODUCTS_COLLECTION))
      ]);

      const prodsByCamp = {};
      prodSnap.forEach((sd) => {
        const normP = normalizeProductItem({ productId: sd.id, ...(sd.data() || {}) });
        if (!normP.campaignId) return;
        if (!prodsByCamp[normP.campaignId]) prodsByCamp[normP.campaignId] = [];
        prodsByCamp[normP.campaignId].push(normP);
      });

      const loaded = campSnap.docs.map((d, idx) => {
        const rawCamp = { campaignId: d.id, ...(d.data() || {}) };
        const normCamp = normalizeCampaignItem(rawCamp, idx);
        const mergedMap = new Map();
        (normCamp.products || []).forEach((p) => mergedMap.set(String(p.id), p));
        (prodsByCamp[normCamp.id] || []).forEach((p) => {
          mergedMap.set(String(p.id), { ...(mergedMap.get(String(p.id)) || {}), ...p });
        });
        normCamp.products = Array.from(mergedMap.values()).sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
        return normCamp;
      });

      loaded.sort((a, b) =>
        manualSortEnabled
          ? Number(a.manualOrder || 0) - Number(b.manualOrder || 0)
          : String(b.pickupDate || "").localeCompare(String(a.pickupDate || ""))
      );

      campaigns = loaded;
      window.campaigns = campaigns;
      mergeLoadedProductsIntoCatalog(campaigns);
    } catch (err) {
      console.warn("행사 목록 Firestore 조회 실패:", err);
    }
  }

  function toDateObj(str) {
    const [y, m, d] = String(str || "").split("-").map(Number);
    return new Date(y || 2026, (m || 1) - 1, d || 1);
  }
  function fmtSlash(d) {
    if (!d) return "";
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${mm} / ${dd} / ${d.getFullYear()}`;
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
  function fmtKoreanDate(isoStr) {
    const d = toDateObj(isoStr);
    const days = ["일", "월", "화", "수", "목", "금", "토"];
    return `${d.getFullYear()}년 ${String(d.getMonth() + 1).padStart(2, "0")}월 ${String(d.getDate()).padStart(2, "0")}일 (${days[d.getDay()]})`;
  }
  function getDefaultRange() {
    return { start: null, end: null };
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

  let campaigns = [];
  window.campaigns = campaigns;

  let manualSortEnabled = true;
  let currentPage = 1;
  let editingId = null;
  let stockEditingId = null;
  let isLoadingCampaigns = true;
  let isInitialized = false;

  let prodDetailMode = false;
  let prodSearchQuery = "";
  let selectedProdIds = new Set();
  let quickEditingProdId = null;
  let fullEditingProdId = null;
  let catalogSelectedIds = new Set();
  let uploadedImageDataUrl = "";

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
    const views = [
      ["list", "camp-list-view"],
      ["reorder", "camp-reorder-view"],
      ["form", "camp-form-view"],
      ["stock", "camp-stock-view"],
      ["prodRegister", "camp-prod-register-view"]
    ];

    const host = document.getElementById("view-campaigns");
    if (host) {
      host.classList.remove("hidden");
      host.style.setProperty("display", "block", "important");
      host.style.setProperty("visibility", "visible", "important");
    }

    views.forEach(([key, id]) => {
      const el = $(id) || document.getElementById(id);
      if (!el) return;
      const isMatch = viewKey === key;
      el.classList.toggle("hidden", !isMatch);
      el.style.setProperty("display", isMatch ? "block" : "none", "important");
    });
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
    const st = filterState.status || "ALL";

    return campaigns.filter((c) => {
      const pDate = String(c.pickupDate || "").slice(0, 10);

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

    let listEl = $("camp-list") || $("camp-list-body") || $("campaign-list") || $("camp-card-list");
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
        pushCampaignSubViewHistory("stock");
      };
    });

    listEl.querySelectorAll("[data-open-camp]").forEach((card) => {
      card.onclick = () => {
        openEditForm(card.dataset.openCamp);
        pushCampaignSubViewHistory("form");
      };
    });

    renderPagination(totalPages);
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
    if ($("reorder-manual-toggle")) $("reorder-manual-toggle").checked = manualSortEnabled;
    reorderDraft = campaigns
      .filter((c) => c.status === "ACTIVE" && c.exposed)
      .sort((a, b) => manualSortEnabled ? a.manualOrder - b.manualOrder : b.pickupDate.localeCompare(a.pickupDate))
      .map((c) => ({ ...c }));

    renderReorderItems();
    showView("reorder");
    pushCampaignSubViewHistory("reorder");
  }

  function renderReorderItems() {
    const box = $("reorder-list-container");
    if (!box) return;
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
    if ($("camp-form-title")) $("camp-form-title").textContent = "행사 등록";
    if ($("camp-edit-actions")) $("camp-edit-actions").style.display = "none";
    if ($("camp-products-section")) $("camp-products-section").style.display = "none";
    if ($("camp-notice-preview")) $("camp-notice-preview").style.display = "none";
    if ($("f-always")) $("f-always").checked = false;
    if ($("f-name")) $("f-name").value = "";
    if ($("f-pickup-date")) $("f-pickup-date").value = fmtIso(new Date());
    if ($("f-display-name-opt")) $("f-display-name-opt").checked = false;
    if ($("f-display-name")) $("f-display-name").style.display = "none";
    if ($("f-two-col")) $("f-two-col").checked = false;
    if ($("f-min-order")) $("f-min-order").checked = false;
    if ($("f-min-order-amt")) $("f-min-order-amt").style.display = "none";
    if ($("f-chat-order")) $("f-chat-order").checked = false;
    if ($("f-show-sheet")) $("f-show-sheet").checked = true;
    if ($("f-show-stock")) $("f-show-stock").checked = true;
    if ($("f-show-sold")) $("f-show-sold").checked = false;
    showView("form");
    pushCampaignSubViewHistory("form");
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

  function renderProductFeatureSummary(p) {
    const chips = [];
    if (Array.isArray(p.quantityDiscounts) && p.quantityDiscounts.length > 0) {
      const d = p.quantityDiscounts[0];
      chips.push(`수량할인 ${d.minQty}개↑ ${Number(d.unitPrice || 0).toLocaleString()}원`);
    }
    if (p.maxOrderQty !== null && p.maxOrderQty !== undefined && Number(p.maxOrderQty) > 0) {
      chips.push(`최대 ${Number(p.maxOrderQty)}개`);
    }
    if (p.scheduleAt) {
      chips.push(`오픈예약 ${String(p.scheduleAt).replace("T", " ")}`);
    }
    if (Array.isArray(p.promos) && p.promos.filter(Boolean).length > 0) {
      chips.push(`홍보문구 ${p.promos.filter(Boolean).length}건`);
    }
    if (p.memo && String(p.memo).trim()) {
      chips.push(`메모 있음`);
    }
    if (!chips.length) return "";
    return `
      <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;">
        ${chips.map((txt) => `<span style="display:inline-block;padding:2px 7px;border-radius:6px;background:#f4f1ea;color:#4b443b;font-size:11px;font-weight:600;">${txt}</span>`).join("")}
      </div>
    `;
  }

  function renderCampaignProducts() {
    const c = getEditingCampaign();
    if (!c) return;
    const allProds = c.products || [];
    if ($("camp-products-count")) $("camp-products-count").textContent = `행사상품 ${allProds.length}개`;
    if ($("detail-mode-label")) $("detail-mode-label").textContent = prodDetailMode ? "간단히" : "자세히";
    updateDeleteSelectedBtn();

    const q = prodSearchQuery.trim().toLowerCase();
    const filtered = q ? allProds.filter((p) => p.name.toLowerCase().includes(q)) : allProds;

    const container = $("camp-product-cards");
    if (!container) return;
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
              ${renderProductFeatureSummary(p)}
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
        if (typeof window.openCampaignProductEdit === "function") {
          window.openCampaignProductEdit(c.id, pid);
        }
      };
    });

    container.querySelectorAll("[data-move-up]").forEach((b) => {
      b.onclick = async () => {
        const i = Number(b.dataset.moveUp);
        if (i <= 0) return;
        [c.products[i - 1], c.products[i]] = [c.products[i], c.products[i - 1]];
        renderCampaignProducts();
        await syncCampaignToFirestore(c);
      };
    });
    container.querySelectorAll("[data-move-down]").forEach((b) => {
      b.onclick = async () => {
        const i = Number(b.dataset.moveDown);
        if (i >= c.products.length - 1) return;
        [c.products[i], c.products[i + 1]] = [c.products[i + 1], c.products[i]];
        renderCampaignProducts();
        await syncCampaignToFirestore(c);
      };
    });
    container.querySelectorAll("[data-move-top]").forEach((b) => {
      b.onclick = async () => {
        const i = Number(b.dataset.moveTop);
        if (i <= 0) return;
        const [item] = c.products.splice(i, 1);
        c.products.unshift(item);
        renderCampaignProducts();
        await syncCampaignToFirestore(c);
      };
    });
    container.querySelectorAll("[data-move-bottom]").forEach((b) => {
      b.onclick = async () => {
        const i = Number(b.dataset.moveBottom);
        if (i >= c.products.length - 1) return;
        const [item] = c.products.splice(i, 1);
        c.products.push(item);
        renderCampaignProducts();
        await syncCampaignToFirestore(c);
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

    if ($("camp-form-title")) $("camp-form-title").textContent = "행사 수정";
    if ($("camp-edit-actions")) $("camp-edit-actions").style.display = "";
    if ($("camp-products-section")) $("camp-products-section").style.display = "";

    if ($("btn-act-publish")) $("btn-act-publish").textContent = c.exposed ? "내리기" : "올리기";
    if ($("f-name")) $("f-name").value = c.name;
    if ($("f-pickup-date")) $("f-pickup-date").value = c.pickupDate;
    if ($("f-two-col")) $("f-two-col").checked = !!c.twoCol;
    if ($("f-min-order")) $("f-min-order").checked = !!c.minOrder;
    if ($("f-min-order-amt")) {
      $("f-min-order-amt").style.display = c.minOrder ? "block" : "none";
      $("f-min-order-amt").value = c.minOrderAmt || "";
    }
    if ($("f-chat-order")) $("f-chat-order").checked = !!c.chatOrder;
    if ($("f-show-sheet")) $("f-show-sheet").checked = !!c.showSheet;
    if ($("f-show-stock")) $("f-show-stock").checked = !!c.showStock;
    if ($("f-show-sold")) $("f-show-sold").checked = !!c.showSold;

    const radio = document.querySelector(`input[name="f-fulfillment"][value="${c.fulfillment || "PICKUP"}"]`);
    if (radio) radio.checked = true;

    renderNoticePreview(c);
    renderCampaignProducts();
    showView("form");
  }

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

    if ($("cpr-schedule-enabled")) $("cpr-schedule-enabled").checked = false;
    if ($("cpr-schedule-body")) $("cpr-schedule-body").style.display = "none";
    if ($("cpr-schedule-at")) $("cpr-schedule-at").value = "";
    if ($("cpr-schedule-action")) $("cpr-schedule-action").value = "SHOW";

    if ($("cpr-editor-body")) {
      $("cpr-editor-body").innerHTML = `<p><br /></p>`;
      $("cpr-editor-body").style.fontSize = "12px";
    }
    if ($("cpr-ed-size")) $("cpr-ed-size").value = "12px";

    showView("prodRegister");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function submitNewProductRegister() {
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

    const scheduleAt = $("cpr-schedule-enabled")?.checked
      ? ($("cpr-schedule-at")?.value || "").trim()
      : "";
    const scheduleAction = $("cpr-schedule-action")?.value || "SHOW";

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
      scheduleAt,
      scheduleAction,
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

    await syncProductToFirestore(c.id, newProduct);
    showToast("행사상품이 등록되었습니다.");
    renderCampaignProducts();
    showView("form");
  }

  function openQuickEditModal(prodId) {
    const c = getEditingCampaign();
    if (!c) return;
    const p = (c.products || []).find((item) => item.id === prodId);
    if (!p) return;

    quickEditingProdId = p.id;
    if ($("qe-thumb")) $("qe-thumb").src = p.image || DEFAULT_IMG;
    if ($("qe-header-title")) $("qe-header-title").textContent = p.name;
    if ($("qe-header-sub")) $("qe-header-sub").textContent = `${p.category || "오늘공구"} · ${(p.price || 0).toLocaleString()}원`;
    if ($("qe-price")) $("qe-price").value = p.price || 0;
    if ($("qe-stock")) $("qe-stock").value = p.stock || 0;
    if ($("qe-name")) $("qe-name").value = p.name;
    if ($("qe-category")) $("qe-category").value = p.category || "오늘공구";

    const remain = p.unlimitedStock ? "무제한" : `${Math.max(0, (p.stock || 0) - (p.sold || 0))}개`;
    if ($("qe-stock-meta")) $("qe-stock-meta").textContent = `판매 ${p.sold || 0}개 · 남은 재고 ${remain}`;

    if ($("btn-qe-hide")) $("btn-qe-hide").classList.toggle("active-amber", !!p.hidden);
    if ($("btn-qe-soldout")) $("btn-qe-soldout").classList.toggle("active-red", !!p.soldOut);
    if ($("quick-edit-modal")) $("quick-edit-modal").style.display = "flex";
  }

  function closeQuickEditModal() {
    if ($("quick-edit-modal")) $("quick-edit-modal").style.display = "none";
    quickEditingProdId = null;
  }

  function openProductRegisterModal(editProd = null) {
    if (!editProd) {
      openNewProductRegisterPage();
      return;
    }
    fullEditingProdId = editProd.id;
    uploadedImageDataUrl = editProd.image || "";
    if ($("pr-modal-title")) $("pr-modal-title").textContent = "행사상품 전체 수정";
    if ($("btn-pr-submit")) $("btn-pr-submit").textContent = "수정 저장";
    if ($("pr-preview-img")) $("pr-preview-img").src = uploadedImageDataUrl || DEFAULT_IMG;
    if ($("pr-category")) $("pr-category").value = editProd.category || "오늘공구";
    if ($("pr-name")) $("pr-name").value = editProd.name;
    if ($("pr-price")) $("pr-price").value = editProd.price;
    if ($("pr-unlimited")) $("pr-unlimited").checked = !!editProd.unlimitedStock;
    if ($("pr-stock")) $("pr-stock").value = editProd.stock;
    if ($("pr-options")) $("pr-options").value = editProd.options ? editProd.options.join(", ") : "";
    if ($("pr-pitch")) $("pr-pitch").value = editProd.pitch || "";
    if ($("pr-memo")) $("pr-memo").value = editProd.memo || "";
    if ($("prod-register-modal")) $("prod-register-modal").style.display = "flex";
  }

  function renderCatalogModalList() {
    const q = ($("pa-search-name")?.value || "").trim().toLowerCase();
    const cat = $("pa-search-cat")?.value || "ALL";
    const list = catalogProducts.filter((item) => {
      const mName = !q || item.name.toLowerCase().includes(q);
      const mCat = cat === "ALL" || item.category === cat;
      return mName && mCat;
    });

    if ($("pa-result-count")) $("pa-result-count").textContent = `검색결과 ${list.length}`;
    if ($("pa-selected-count")) $("pa-selected-count").textContent = `${catalogSelectedIds.size}개 선택됨`;

    if ($("pa-catalog-list")) {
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
  }

  function openPickupListModal(onlyProdId = null) {
    const c = getEditingCampaign();
    if (!c || !$("camp-dialog-modal")) return;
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

    if ($("cd-title")) $("cd-title").textContent = `${c.name} · 픽업리스트`;
    if ($("cd-body")) {
      $("cd-body").innerHTML = `
        <div style="max-height:50vh;overflow-y:auto;">${rowsHtml}</div>
        <button type="button" id="btn-pickup-print" class="btn-search" style="width:100%;margin-top:14px;">인쇄하기</button>
      `;
    }
    $("camp-dialog-modal").style.display = "flex";
    if ($("btn-pickup-print")) $("btn-pickup-print").onclick = () => window.print();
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

    if ($("stock-campaign-header")) {
      $("stock-campaign-header").innerHTML = `
        <div style="font-size:18px;font-weight:700;">${c.name}</div>
        <div style="font-size:13px;color:#6b7280;margin-top:4px;">행사일 ${fmtKoreanDate(c.pickupDate)}</div>
      `;
    }

    const prods = c.products || [];
    if ($("stock-items-list")) {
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
          if ($(`stock-val-${pid}`)) $(`stock-val-${pid}`).textContent = `${stockDraftMap[pid]}개`;
        };
      });
      $("stock-items-list").querySelectorAll("[data-inc]").forEach((b) => {
        b.onclick = () => {
          const pid = b.dataset.inc;
          stockDraftMap[pid] = (stockDraftMap[pid] || 0) + 1;
          if ($(`stock-val-${pid}`)) $(`stock-val-${pid}`).textContent = `${stockDraftMap[pid]}개`;
        };
      });
    }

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

    on("btn-reorder-save", "onclick", async () => {
      manualSortEnabled = $("reorder-manual-toggle") ? $("reorder-manual-toggle").checked : false;
      reorderDraft.forEach((item, idx) => {
        const target = campaigns.find((c) => c.id === item.id);
        if (target) {
          target.manualOrder = idx + 1;
          target.manualSortEnabled = manualSortEnabled;
        }
      });
      campaigns.forEach((c) => {
        c.manualSortEnabled = manualSortEnabled;
      });
      campaigns.sort((a, b) =>
        manualSortEnabled
          ? Number(a.manualOrder || 999999) - Number(b.manualOrder || 999999)
          : String(a.pickupDate || "").localeCompare(String(b.pickupDate || ""))
      );
      for (const camp of campaigns) {
        if (camp.status === "ACTIVE" && camp.exposed) {
          await syncCampaignToFirestore(camp);
        }
      }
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
            await syncCampaignToFirestore(c);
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
          await syncCampaignToFirestore(newCamp);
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
      await syncCampaignToFirestore(c);
      showToast(c.exposed ? "고객 화면에 노출되었습니다." : "노출이 내려갔습니다.");
    });

    on("btn-act-end", "onclick", async () => {
      const c = getEditingCampaign();
      if (!c) return;
      c.status = "ENDED";
      c.exposed = false;
      await syncCampaignToFirestore(c);
      showToast("행사가 종료되었습니다.");
      renderCampaignList();
      showView("list");
    });

    on("btn-act-delete", "onclick", () => {
      const c = getEditingCampaign();
      if (!c || !$("camp-dialog-modal")) return;
      if ($("cd-title")) $("cd-title").textContent = "행사 삭제 확인";
      if ($("cd-body")) {
        $("cd-body").innerHTML = `
          <p style="font-size:15px;color:#374151;margin:8px 0 16px;">'${c.name}' 행사를 정말 삭제할까요?</p>
          <div class="filter-actions">
            <button type="button" id="btn-del-cancel" class="btn-act-gray">취소</button>
            <button type="button" id="btn-del-confirm" class="btn-act-pink">삭제하기</button>
          </div>
        `;
      }
      $("camp-dialog-modal").style.display = "flex";
      on("btn-del-cancel", "onclick", () => { $("camp-dialog-modal").style.display = "none"; });
      on("btn-del-confirm", "onclick", async () => {
        const targetId = c.id;
        campaigns = campaigns.filter((item) => item.id !== targetId);
        window.campaigns = campaigns;
        editingId = null;
        $("camp-dialog-modal").style.display = "none";
        await deleteCampaignFromFirestore(targetId);
        showToast("행사가 삭제되었습니다.");
        renderCampaignList();
        showView("list");
      });
    });

    on("btn-act-notice", "onclick", () => {
      const c = getEditingCampaign();
      if (!c || !$("camp-dialog-modal")) return;
      if ($("cd-title")) $("cd-title").textContent = "행사공지 등록";
      if ($("cd-body")) {
        $("cd-body").innerHTML = `
          <textarea id="cd-notice-text" class="camp-input" rows="4" placeholder="고객 주문서 상단에 노출할 공지 문구를 입력하세요.">${c.notice || ""}</textarea>
          <button type="button" id="btn-notice-save" class="btn-search" style="width:100%;margin-top:12px;">공지 저장</button>
        `;
      }
      $("camp-dialog-modal").style.display = "flex";
      on("btn-notice-save", "onclick", async () => {
        c.notice = $("cd-notice-text").value.trim();
        $("camp-dialog-modal").style.display = "none";
        renderNoticePreview(c);
        await syncCampaignToFirestore(c);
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
      for (const prod of (cloned.products || [])) {
        prod.id = "p-" + Date.now() + "-" + Math.floor(Math.random() * 10000);
        prod.productId = prod.id;
        prod.campaignId = cloned.id;
        prod.sold = 0;
        prod.pending = 0;
        prod.soldOut = false;
      }
      campaigns.unshift(cloned);
      await syncCampaignToFirestore(cloned);
      for (const prod of (cloned.products || [])) {
        await syncProductToFirestore(cloned.id, prod);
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
      if ($("cd-title")) $("cd-title").textContent = "수기주문 등록";
      if ($("cd-body")) {
        $("cd-body").innerHTML = `
          <div class="camp-form-stack">
            <input type="text" id="mo-customer" class="camp-input" placeholder="고객 닉네임 / 식별명" />
            <select id="mo-prod" class="camp-select">${prodOptions}</select>
            <input type="number" id="mo-qty" class="camp-input" value="1" min="1" placeholder="수량" />
            <button type="button" id="btn-mo-save" class="btn-search" style="width:100%;">수기주문 접수</button>
          </div>
        `;
      }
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
          await syncProductToFirestore(c.id, prod);
          await syncCampaignToFirestore(c);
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

    on("cpr-schedule-enabled", "onchange", () => {
      if ($("cpr-schedule-body")) {
        $("cpr-schedule-body").style.display = $("cpr-schedule-enabled")?.checked ? "block" : "none";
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
        await deleteProductFromFirestore(c.id, pid);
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
      await syncProductToFirestore(c.id, p);
      renderCampaignProducts();
      showToast(p.hidden ? "상품을 숨김 처리했습니다." : "상품 숨김을 해제했습니다.");
    });

    on("btn-qe-soldout", "onclick", async () => {
      const c = getEditingCampaign();
      const p = c && (c.products || []).find((item) => item.id === quickEditingProdId);
      if (!p) return;
      p.soldOut = !p.soldOut;
      if ($("btn-qe-soldout")) $("btn-qe-soldout").classList.toggle("active-red", p.soldOut);
      await syncProductToFirestore(c.id, p);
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
      await syncProductToFirestore(c.id, p);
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
          await syncProductToFirestore(c.id, target);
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
        await syncProductToFirestore(c.id, newProd);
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
        await syncProductToFirestore(c.id, prod);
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
            await syncProductToFirestore(c.id, p);
          }
        }
      }
      renderCampaignList();
      showView("list");
      showToast("재고가 조정되었습니다.");
    });
  }

  async function init() {
    if (!$("campaigns-module")) return;

    if (typeof openCreateForm === "function") {
      window.openCreateForm = openCreateForm;
    }

    if (!window.__campDelegationBound) {
      window.__campDelegationBound = true;
      document.addEventListener("click", (e) => {
        const target = e.target instanceof Element ? e.target : e.target?.parentElement;
        if (!target) return;

        const createBtn = target.closest("#btn-open-create");
        if (createBtn && createBtn.closest("#campaigns-module")) {
          e.preventDefault();
          e.stopPropagation();

          if (typeof openCreateForm === "function") {
            openCreateForm();
          } else if (window.CampaignsModule && typeof window.CampaignsModule.openCreateForm === "function") {
            window.CampaignsModule.openCreateForm();
          }

          const host = document.getElementById("view-campaigns");
          if (host) {
            host.classList.remove("hidden");
            host.style.setProperty("display", "block", "important");
            host.style.setProperty("visibility", "visible", "important");
            host.style.setProperty("opacity", "1", "important");
          }

          ["camp-list-view", "camp-reorder-view", "camp-stock-view", "camp-prod-register-view"].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.style.setProperty("display", "none", "important");
          });

          const formView = document.getElementById("camp-form-view");
          if (formView) {
            formView.classList.remove("hidden");
            formView.style.setProperty("display", "block", "important");
            formView.style.setProperty("visibility", "visible", "important");
            formView.style.setProperty("opacity", "1", "important");
          }
        }
      }, true);
    }

    if (!isInitialized) {
      bindEvents();
      isInitialized = true;
    }
    currentPage = 1;
    showView("list");
    isLoadingCampaigns = true;
    renderCampaignList();
    await fetchCampaignsFromFirestore();
    window.campaigns = campaigns;
    isLoadingCampaigns = false;
    renderCampaignList();
  }

  window.CampaignsModule = {
    init,
    openCreateForm,
    openCampaignById: (campId) => {
      if (!campId) return false;
      const found = campaigns.find((item) => String(item.id) === String(campId));
      if (!found) return false;
      openEditForm(found.id);
      return true;
    },
    openEditForm: typeof openEditForm === "function" ? openEditForm : undefined,
    openReorderView: typeof openReorderView === "function" ? openReorderView : undefined,
    showView: typeof showView === "function" ? showView : undefined,
    renderCampaignList: typeof renderCampaignList === "function" ? renderCampaignList : undefined
  };

  init();
})();

// =========================================================================
// [행사상품 상세 수정(#camp-prod-edit-view) 통합 영역 - 커스텀 모달 & Firestore]
// =========================================================================
(() => {
  const PE_DEFAULT_IMG = "https://placehold.co/160x160/f3f4f6/9ca3af?text=ITEM";
  const PE_PROMO_RECS = [
    "오늘 픽업 한정 특가! 조기 마감될 수 있어요.",
    "매장에서 직접 준비한 신선한 구성으로 만나보세요.",
    "1인·가족 식사 모두 추천하는 인기 메뉴입니다."
  ];
  const PE_COLORS = [
    "#000000", "#dc2626", "#ea580c", "#eab308", "#16a34a", "#2563eb", "#7c3aed",
    "#ffffff", "#fecaca", "#fed7aa", "#fef08a", "#bbf7d0", "#bfdbfe", "#ddd6fe",
    "#9ca3af", "#f87171", "#fb923c", "#facc15", "#4ade80", "#60a5fa", "#a78bfa",
    "#4b5563", "#991b1b", "#9a3412", "#854d0e", "#166534", "#1e40af", "#5b21b6"
  ];

  let peCtx = {
    campId: null,
    prodId: null,
    returnView: "form",
    draft: {
      image: "",
      pitch: "",
      promos: [""],
      discounts: [{ minQty: 2, unitPrice: "" }],
      options: [{ label: "", priceAdj: "-", stock: "" }]
    }
  };

  let _peSdk = null;
  async function peGetSdk() {
    if (_peSdk) return _peSdk;
    _peSdk = await import("https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js");
    return _peSdk;
  }

  function peGetDb() {
    return window.db || (window.FirestoreStore && window.FirestoreStore.db) || (window.CampaignsStore && window.CampaignsStore.db) || null;
  }

  function peGetStore() {
    return window.CampaignsStore || window.FirestoreStore || null;
  }

  async function peSaveProd(campId, prod) {
    if (!campId || !prod) return;
    const cid = String(campId).trim();
    const pid = String(prod.productId || prod.id || "").trim();
    const payload = {
      ...prod,
      id: pid,
      productId: pid,
      campaignId: cid,
      updatedAt: new Date().toISOString()
    };
    const store = peGetStore();
    if (store && typeof store.saveCampaignProduct === "function") {
      return await store.saveCampaignProduct(cid, payload);
    }
    const db = peGetDb();
    if (!db) return payload;
    const { doc, setDoc } = await peGetSdk();
    await setDoc(doc(db, "campaign_products", pid), payload, { merge: true });
    return payload;
  }

  async function peDeleteProd(campId, prodId) {
    if (!campId || !prodId) return;
    const cid = String(campId).trim();
    const pid = String(prodId).trim();
    const store = peGetStore();
    if (store && typeof store.deleteCampaignProduct === "function") {
      return await store.deleteCampaignProduct(cid, pid);
    }
    const db = peGetDb();
    if (!db) return;
    const { doc, deleteDoc } = await peGetSdk();
    await deleteDoc(doc(db, "campaign_products", pid));
  }

  const peEl = (id) => document.getElementById(id);
  function peBind(id, ev, fn) {
    const node = peEl(id);
    if (node) node[ev] = fn;
  }

  function peToast(msg) {
    const t = peEl("camp-toast");
    if (t) {
      t.textContent = msg;
      t.style.display = "block";
      clearTimeout(t._peTimer);
      t._peTimer = setTimeout(() => {
        t.style.display = "none";
      }, 2200);
      return;
    }
    if (window.UI && typeof window.UI.toast === "function") {
      window.UI.toast(msg, "info");
    }
  }

  function peCopy(text, okMsg) {
    if (!text) {
      peToast("복사할 내용이 없습니다.");
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => peToast(okMsg)).catch(() => peFallbackCopy(text, okMsg));
    } else {
      peFallbackCopy(text, okMsg);
    }
  }

  function peFallbackCopy(text, okMsg) {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      peToast(okMsg);
    } catch (e) {
      peToast("복사에 실패했습니다.");
    }
    document.body.removeChild(ta);
  }

  function peEnsureModalStyles() {
    if (document.getElementById("pe-custom-modal-style")) return;
    const style = document.createElement("style");
    style.id = "pe-custom-modal-style";
    style.textContent = `
      .pe-modal-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(15, 23, 42, 0.56);
        backdrop-filter: blur(2px);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 16px;
        z-index: 9999;
      }
      .pe-modal-backdrop.open {
        display: flex;
      }
      .pe-modal-card {
        width: 100%;
        max-width: 440px;
        background: #ffffff;
        border-radius: 20px;
        box-shadow: 0 24px 60px rgba(15, 23, 42, 0.24);
        border: 1px solid #eef0f4;
        overflow: hidden;
        animation: peModalIn 0.16s ease-out;
      }
      @keyframes peModalIn {
        from { opacity: 0; transform: translateY(8px) scale(0.985); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .pe-modal-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        padding: 20px 20px 12px;
      }
      .pe-modal-kicker {
        font-size: 12px;
        font-weight: 600;
        color: #6b7280;
        margin-bottom: 4px;
      }
      .pe-modal-title {
        margin: 0;
        font-size: 19px;
        font-weight: 800;
        color: #111827;
        letter-spacing: -0.02em;
        line-height: 1.3;
      }
      .pe-modal-sub {
        margin: 4px 0 0;
        font-size: 14px;
        font-weight: 600;
        color: #374151;
      }
      .pe-modal-x {
        width: 34px;
        height: 34px;
        border-radius: 999px;
        border: 1.5px solid #3b82f6;
        background: #ffffff;
        color: #2563eb;
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .pe-modal-body {
        padding: 8px 20px 20px;
      }
      .pe-modal-msg {
        text-align: center;
        font-size: 15px;
        font-weight: 600;
        color: #1f2937;
        line-height: 1.55;
        margin: 12px 0 20px;
        white-space: pre-line;
      }
      .pe-modal-actions {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 10px;
        margin-top: 16px;
      }
      .pe-modal-actions.single {
        grid-template-columns: 1fr;
      }
      .pe-btn-cancel {
        height: 46px;
        border-radius: 12px;
        border: 1px solid #e5e7eb;
        background: #f3f4f6;
        color: #4b5563;
        font-size: 15px;
        font-weight: 700;
        cursor: pointer;
      }
      .pe-btn-amber {
        height: 46px;
        border-radius: 12px;
        border: none;
        background: #f59e0b;
        color: #ffffff;
        font-size: 15px;
        font-weight: 700;
        cursor: pointer;
      }
      .pe-btn-danger {
        height: 46px;
        border-radius: 12px;
        border: none;
        background: #f41f5a;
        color: #ffffff;
        font-size: 15px;
        font-weight: 700;
        cursor: pointer;
      }
      .pe-btn-primary {
        height: 46px;
        border-radius: 12px;
        border: none;
        background: #0d6efd;
        color: #ffffff;
        font-size: 15px;
        font-weight: 700;
        cursor: pointer;
      }
      .pe-btn-primary:disabled {
        background: #93c5fd;
        cursor: not-allowed;
      }
      .pe-pitch-row-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin: 8px 0 8px;
      }
      .pe-pitch-label {
        font-size: 14px;
        font-weight: 700;
        color: #1f2937;
      }
      .pe-pitch-copy-btn {
        padding: 5px 14px;
        border-radius: 8px;
        border: 1px solid #d1d5db;
        background: #ffffff;
        color: #6b7280;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
      }
      .pe-pitch-textarea {
        width: 100%;
        min-height: 150px;
        border-radius: 14px;
        border: 1px solid #e5e7eb;
        background: #f9fafb;
        padding: 14px;
        font-size: 14px;
        line-height: 1.55;
        color: #111827;
        resize: vertical;
        box-sizing: border-box;
      }
      .pe-pitch-tpl-box {
        margin-top: 14px;
        padding: 14px;
        border-radius: 14px;
        background: #f8fafc;
        border: 1px solid #eef2f6;
      }
      .pe-pitch-tpl-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 8px;
        font-size: 13px;
        font-weight: 600;
        color: #4b5563;
      }
      .pe-link-btn {
        border: none;
        background: none;
        color: #2563eb;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        padding: 0;
      }
      .pe-select-box {
        width: 100%;
        height: 44px;
        border-radius: 12px;
        border: 1px solid #e5e7eb;
        background: #f9fafb;
        padding: 0 12px;
        font-size: 14px;
        color: #111827;
        box-sizing: border-box;
      }
    `;
    document.head.appendChild(style);
  }

  function peEnsureModals() {
    peEnsureModalStyles();
    if (peEl("pe-confirm-modal")) return;

    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <div id="pe-confirm-modal" class="pe-modal-backdrop" role="dialog" aria-modal="true">
        <div class="pe-modal-card">
          <div class="pe-modal-head">
            <h3 id="pe-confirm-title" class="pe-modal-title">확인</h3>
            <button type="button" id="pe-confirm-x" class="pe-modal-x" aria-label="닫기">✕</button>
          </div>
          <div class="pe-modal-body">
            <p id="pe-confirm-msg" class="pe-modal-msg"></p>
            <div class="pe-modal-actions">
              <button type="button" id="pe-confirm-cancel" class="pe-btn-cancel">취소</button>
              <button type="button" id="pe-confirm-ok" class="pe-btn-amber">확인</button>
            </div>
          </div>
        </div>
      </div>

      <div id="pe-pitch-modal" class="pe-modal-backdrop" role="dialog" aria-modal="true">
        <div class="pe-modal-card">
          <div class="pe-modal-head">
            <div>
              <div class="pe-modal-kicker">판매문구</div>
              <h3 id="pe-pitch-prod-name" class="pe-modal-title">상품명</h3>
            </div>
            <button type="button" id="pe-pitch-x" class="pe-modal-x" aria-label="닫기">✕</button>
          </div>
          <div class="pe-modal-body">
            <div class="pe-pitch-row-top">
              <span class="pe-pitch-label">등록된 판매문구</span>
              <button type="button" id="pe-pitch-copy" class="pe-pitch-copy-btn">복사</button>
            </div>
            <textarea id="pe-pitch-textarea" class="pe-pitch-textarea" placeholder="상품의 판매문구를 입력해주세요."></textarea>

            <div class="pe-pitch-tpl-box">
              <div class="pe-pitch-tpl-head">
                <span>판매문구 생성 서식</span>
                <button type="button" id="pe-pitch-new-tpl" class="pe-link-btn">+ 새 서식 만들기</button>
              </div>
              <select id="pe-pitch-tpl-select" class="pe-select-box" style="background:#ffffff;margin-bottom:10px;">
                <option value="BASIC">기본 판매문구 서식</option>
                <option value="PICKUP_LIMITED">수령일 픽업 한정 특가 서식</option>
                <option value="KAKAO_SHORT">오픈톡 간편 요약 서식</option>
              </select>
              <button type="button" id="pe-pitch-generate" class="pe-btn-primary" style="width:100%;">판매문구 생성하기</button>
            </div>

            <div class="pe-modal-actions">
              <button type="button" id="pe-pitch-close" class="pe-btn-cancel">닫기</button>
              <button type="button" id="pe-pitch-save" class="pe-btn-primary">저장</button>
            </div>
          </div>
        </div>
      </div>

      <div id="pe-camp-change-modal" class="pe-modal-backdrop" role="dialog" aria-modal="true">
        <div class="pe-modal-card">
          <div class="pe-modal-head">
            <h3 class="pe-modal-title">행사 변경</h3>
            <button type="button" id="pe-camp-change-x" class="pe-modal-x" aria-label="닫기">✕</button>
          </div>
          <div class="pe-modal-body">
            <div class="pe-pitch-tpl-box" style="margin-top:4px;">
              <div class="pe-pitch-label" style="margin-bottom:8px;">행사명</div>
              <select id="pe-camp-change-select" class="pe-select-box" style="background:#ffffff;"></select>
            </div>
            <div class="pe-modal-actions">
              <button type="button" id="pe-camp-change-cancel" class="pe-btn-cancel">취소</button>
              <button type="button" id="pe-camp-change-ok" class="pe-btn-primary">변경 이동</button>
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
  }

  function peOpenConfirmModal({ title, message, okText = "확인", okStyle = "amber", onConfirm }) {
    peEnsureModals();
    const modal = peEl("pe-confirm-modal");
    if (!modal) return;
    peEl("pe-confirm-title").textContent = title;
    peEl("pe-confirm-msg").textContent = message;
    const okBtn = peEl("pe-confirm-ok");
    okBtn.textContent = okText;
    okBtn.className = okStyle === "danger" ? "pe-btn-danger" : okStyle === "primary" ? "pe-btn-primary" : "pe-btn-amber";

    const close = () => { modal.classList.remove("open"); };
    peEl("pe-confirm-x").onclick = close;
    peEl("pe-confirm-cancel").onclick = close;
    modal.onclick = (e) => { if (e.target === modal) close(); };
    okBtn.onclick = async () => {
      close();
      if (typeof onConfirm === "function") await onConfirm();
    };
    modal.classList.add("open");
  }

  function peOpenPitchModal() {
    peEnsureModals();
    const { camp, prod } = peGetTarget();
    const pName = (peEl("pe-name")?.value || prod?.name || "행사상품").trim();
    const pPrice = Number(peEl("pe-price")?.value || prod?.price || 0);
    const cName = camp?.name || "공동구매 행사";
    const currentPitch =
      (peCtx && peCtx.draft && (peCtx.draft.pitch || (Array.isArray(peCtx.draft.promos) && peCtx.draft.promos[0]))) ||
      prod?.pitch ||
      "";

    const modal = peEl("pe-pitch-modal");
    if (!modal) {
      peToast("판매문구 창을 찾을 수 없습니다.");
      return;
    }

    if (peEl("pe-pitch-prod-name")) peEl("pe-pitch-prod-name").textContent = pName;
    if (peEl("pe-pitch-textarea")) peEl("pe-pitch-textarea").value = currentPitch;
    if (peEl("pe-pitch-tpl-select")) peEl("pe-pitch-tpl-select").value = "BASIC";

    const openModal = () => {
      modal.classList.add("open");
      modal.style.display = "flex";
      modal.style.zIndex = "9999";
    };

    const close = () => {
      modal.classList.remove("open");
      modal.style.display = "none";
    };

    if (peEl("pe-pitch-x")) peEl("pe-pitch-x").onclick = close;
    if (peEl("pe-pitch-close")) peEl("pe-pitch-close").onclick = close;
    modal.onclick = (e) => {
      if (e.target === modal) close();
    };

    if (peEl("pe-pitch-copy")) {
      peEl("pe-pitch-copy").onclick = () => {
        const txt = (peEl("pe-pitch-textarea")?.value || "").trim();
        peCopy(txt, "판매문구가 복사되었습니다.");
      };
    }

    if (peEl("pe-pitch-new-tpl")) {
      peEl("pe-pitch-new-tpl").onclick = () => {
        const customTpl = `[${cName}] ${pName} (${pPrice.toLocaleString()}원)\n• 구성: \n• 수령안내: `;
        if (peEl("pe-pitch-textarea")) peEl("pe-pitch-textarea").value = customTpl;
        peToast("새 서식 초안이 입력되었습니다. 편하게 수정해 보세요.");
      };
    }

    if (peEl("pe-pitch-generate")) {
      peEl("pe-pitch-generate").onclick = () => {
        const tpl = peEl("pe-pitch-tpl-select")?.value || "BASIC";
        const nextText =
          tpl === "PICKUP_LIMITED"
            ? `🔥 [${cName}] 수령일 픽업 한정!\n${pName}\n판매가: ${pPrice.toLocaleString()}원\n준비된 수량 소진 시 조기 마감됩니다. 서둘러 예약해 주세요!`
            : tpl === "KAKAO_SHORT"
              ? `[${cName}] ${pName} · ${pPrice.toLocaleString()}원\n주문서에서 수량 확인 후 신청해 주세요!`
              : `✨ [${cName}] ${pName}\n가격: ${pPrice.toLocaleString()}원\n정성껏 준비한 상품으로 만나보세요. 주문 및 픽업 안내는 행사 안내를 확인해 주세요!`;
        if (peEl("pe-pitch-textarea")) peEl("pe-pitch-textarea").value = nextText;
        peToast("판매문구가 생성되었습니다.");
      };
    }

    if (peEl("pe-pitch-save")) {
      peEl("pe-pitch-save").onclick = async () => {
        const text = (peEl("pe-pitch-textarea")?.value || "").trim();
        if (peCtx && peCtx.draft) peCtx.draft.pitch = text;
        if (prod) {
          prod.pitch = text;
          if (Array.isArray(prod.promos) && prod.promos.length > 0) {
            prod.promos[0] = text;
          }
          if (camp && camp.id) {
            await peSaveProd(camp.id, prod);
          }
        }
        close();
        peToast("판매문구가 저장되었습니다.");
      };
    }

    openModal();
  }

  function peShowCustomPopup(title, message) {
    let pop = peEl("pe-custom-notice-modal");
    if (!pop) {
      pop = document.createElement("div");
      pop.id = "pe-custom-notice-modal";
      pop.className = "pe-modal-backdrop";
      pop.innerHTML = `
        <div class="pe-modal-box" style="max-width:360px; text-align:center;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
            <strong id="pe-notice-title" style="font-size:16px; color:#0f172a;">안내</strong>
            <button type="button" id="pe-notice-x" style="border:none; background:transparent; font-size:18px; color:#64748b; cursor:pointer;">✕</button>
          </div>
          <div id="pe-notice-msg" style="font-size:14px; color:#334155; line-height:1.5; margin-bottom:18px;"></div>
          <button type="button" id="pe-notice-ok" style="width:100%; padding:10px; border:none; border-radius:10px; background:#0f766e; color:#ffffff; font-size:14px; font-weight:600; cursor:pointer;">확인</button>
        </div>
      `;
      document.body.appendChild(pop);
    }

    const titleEl = peEl("pe-notice-title");
    const msgEl = peEl("pe-notice-msg");
    if (titleEl) titleEl.textContent = title || "안내";
    if (msgEl) msgEl.textContent = message || "";

    const close = () => {
      pop.classList.remove("open");
      pop.style.display = "none";
    };

    if (peEl("pe-notice-x")) peEl("pe-notice-x").onclick = close;
    if (peEl("pe-notice-ok")) peEl("pe-notice-ok").onclick = close;
    pop.onclick = (e) => {
      if (e.target === pop) close();
    };

    pop.classList.add("open");
    pop.style.display = "flex";
    pop.style.zIndex = "100001";
  }

  function peOpenCampChangeModal() {
    if (typeof peEnsureModals === "function") {
      try { peEnsureModals(); } catch (_) { }
    }

    const target = typeof peGetTarget === "function" ? peGetTarget() : {};
    let camp = target.camp;
    let prod = target.prod;
    const list = Array.isArray(window.campaigns)
      ? window.campaigns
      : (Array.isArray(window.state?.campaigns) ? window.state.campaigns : []);

    if (!camp && list.length && peCtx?.campId) {
      camp = list.find((c) => String(c.id) === String(peCtx.campId)) || list[0];
    }
    if (!prod && camp && Array.isArray(camp.products) && peCtx?.prodId) {
      prod = camp.products.find((p) => String(p.id) === String(peCtx.prodId)) || camp.products[0];
    }

    if (!camp || !prod) {
      peShowCustomPopup("행사 변경", "상품 정보를 찾지 못했습니다. 상품을 다시 선택한 뒤 눌러주세요.");
      return;
    }

    const others = list.filter((c) => String(c.id) !== String(camp.id));
    if (!others.length) {
      peShowCustomPopup("행사 변경", "이동할 수 있는 다른 행사가 없습니다.");
      return;
    }

    let modal = peEl("pe-camp-change-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "pe-camp-change-modal";
      modal.className = "pe-modal-backdrop";
      modal.innerHTML = `
        <div class="pe-modal-box" style="max-width:400px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
            <strong style="font-size:16px; color:#0f172a;">행사 변경</strong>
            <button type="button" id="pe-camp-change-x" style="border:none; background:transparent; font-size:20px; cursor:pointer; color:#64748b;">✕</button>
          </div>
          <label style="display:block; font-size:12px; font-weight:600; color:#475569; margin-bottom:6px;">행사명</label>
          <select id="pe-camp-change-select" style="width:100%; padding:10px 12px; margin-bottom:16px;"></select>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <button type="button" id="pe-camp-change-cancel" style="padding:10px; border:1px solid #cbd5e1; background:#f8fafc; color:#334155; cursor:pointer;">닫기</button>
            <button type="button" id="pe-camp-change-ok" style="padding:10px; border:none; background:#2563eb; color:#ffffff; cursor:pointer;">변경하기</button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
    }

    const sel = peEl("pe-camp-change-select");
    if (sel) {
      sel.innerHTML = others.map((c) => {
        const dateStr = c.pickupDate ? `(${String(c.pickupDate).slice(2)}) ` : "";
        return `<option value="${c.id}">${dateStr}${c.name}</option>`;
      }).join("");
    }

    const close = () => {
      modal.classList.remove("open");
      modal.style.display = "none";
    };

    if (peEl("pe-camp-change-x")) peEl("pe-camp-change-x").onclick = close;
    if (peEl("pe-camp-change-cancel")) peEl("pe-camp-change-cancel").onclick = close;
    modal.onclick = (e) => {
      if (e.target === modal) close();
    };

    if (peEl("pe-camp-change-ok")) {
      peEl("pe-camp-change-ok").onclick = async () => {
        const targetCampId = sel?.value;
        const nextCamp = list.find((c) => String(c.id) === String(targetCampId));
        if (!nextCamp) return;

        camp.products = (camp.products || []).filter((p) => String(p.id) !== String(prod.id));
        prod.campaignId = nextCamp.id;
        nextCamp.products = nextCamp.products || [];
        nextCamp.products.unshift(prod);

        if (typeof peSaveProd === "function") {
          await peSaveProd(nextCamp.id, prod);
        }
        if (peCtx) peCtx.campId = nextCamp.id;
        if (typeof peFillForm === "function") peFillForm(nextCamp, prod);
        close();
        peShowCustomPopup("행사 변경 완료", `'${nextCamp.name}' 행사로 이동되었습니다.`);
      };
    }

    modal.classList.add("open");
    modal.style.display = "flex";
    modal.style.zIndex = "99999";
  }

  function peGetTarget() {
    const list = Array.isArray(window.campaigns) ? window.campaigns : [];
    const camp = list.find((c) => String(c.id) === String(peCtx.campId));
    if (!camp) return { camp: null, prod: null };
    const prod = (camp.products || []).find((p) => String(p.id) === String(peCtx.prodId)) || null;
    return { camp, prod };
  }

  function peShowView() {
    const host = document.getElementById("view-campaigns");
    if (host) {
      host.classList.remove("hidden");
      host.style.setProperty("display", "block", "important");
      host.style.setProperty("visibility", "visible", "important");
      host.style.setProperty("opacity", "1", "important");
    }

    ["camp-list-view", "camp-reorder-view", "camp-form-view", "camp-stock-view", "camp-prod-register-view"].forEach((id) => {
      const el = peEl(id);
      if (el) {
        el.classList.add("hidden");
        el.style.setProperty("display", "none", "important");
      }
    });

    const editView = peEl("camp-prod-edit-view");
    if (editView) {
      editView.classList.remove("hidden");
      editView.style.setProperty("display", "flex", "important");
      editView.style.setProperty("visibility", "visible", "important");
      editView.style.setProperty("opacity", "1", "important");
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function peHideView(backTo = "form") {
    const editView = peEl("camp-prod-edit-view");
    if (editView) {
      editView.classList.add("hidden");
      editView.style.setProperty("display", "none", "important");
    }

    if (backTo === "products" && typeof window.renderManageProducts === "function") {
      window.renderManageProducts();
      if (typeof window.enforceCampaignsViewVisibility === "function") {
        window.enforceCampaignsViewVisibility();
      }
      return;
    }

    if (window.CampaignsModule) {
      if (peCtx.campId && typeof window.CampaignsModule.openCampaignById === "function") {
        window.CampaignsModule.openCampaignById(peCtx.campId);
        return;
      }
      if (typeof window.CampaignsModule.init === "function") {
        window.CampaignsModule.init();
        return;
      }
    }

    const listView = peEl("camp-list-view");
    if (listView) {
      listView.classList.remove("hidden");
      listView.style.setProperty("display", "block", "important");
    }
  }

  function peSyncStockUI() {
    const unlimited = !!peEl("pe-unlimited-stock")?.checked;
    if (peEl("pe-unlimited-help")) peEl("pe-unlimited-help").style.display = unlimited ? "block" : "none";
    if (peEl("pe-stock-wrap")) peEl("pe-stock-wrap").style.display = unlimited ? "none" : "block";
    if (peEl("pe-stock-unlimited-box")) peEl("pe-stock-unlimited-box").style.display = unlimited ? "block" : "none";

    const { prod } = peGetTarget();
    if (prod && peEl("pe-stock-status-hint")) {
      const sold = Number(prod.sold || 0);
      const stock = Number(peEl("pe-stock")?.value ?? prod.stock ?? 0);
      const remain = Math.max(0, stock - sold);
      peEl("pe-stock-status-hint").textContent = unlimited
        ? `현재 판매수량 ${sold}개 · 재고 제한 없음`
        : `현재 판매수량 ${sold}개 · 예상 잔여재고 ${remain}개`;
    }
  }

  function peRenderPromos() {
    const box = peEl("pe-promo-list");
    if (!box) return;
    if (!peCtx.draft.promos.length) peCtx.draft.promos = [""];

    box.innerHTML = peCtx.draft.promos.map((text, idx) => `
      <div class="cpr-dynamic-row" data-pe-promo-idx="${idx}">
        ${peCtx.draft.promos.length > 1 ? `<button type="button" class="cpr-remove-x" data-pe-rm-promo="${idx}">✕</button>` : ""}
        <input type="text" class="camp-input" data-pe-promo-field="${idx}" value="${String(text || "").replace(/"/g, "&quot;")}" placeholder="상품 문구 입력 또는 아래에서 추천 문구 선택" />
        <div class="cpr-inline-tools">
          <button type="button" class="btn-outline-blue" data-pe-rec-promo="${idx}">추천 문구 ▾</button>
          <button type="button" class="btn-act-gray" data-pe-mgr-promo="${idx}">문구 관리</button>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-pe-promo-field]").forEach((inp) => {
      inp.oninput = () => { peCtx.draft.promos[Number(inp.dataset.pePromoField)] = inp.value; };
    });
    box.querySelectorAll("[data-pe-rm-promo]").forEach((btn) => {
      btn.onclick = () => {
        peCtx.draft.promos.splice(Number(btn.dataset.peRmPromo), 1);
        peRenderPromos();
      };
    });
    box.querySelectorAll("[data-pe-rec-promo]").forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.peRecPromo);
        peCtx.draft.promos[i] = PE_PROMO_RECS[i % PE_PROMO_RECS.length];
        peRenderPromos();
        peToast("추천 문구가 입력되었습니다.");
      };
    });
    box.querySelectorAll("[data-pe-mgr-promo]").forEach((btn) => {
      btn.onclick = () => peOpenPitchModal();
    });
  }

  function peUpdateDiscountSummary() {
    const first = peCtx.draft.discounts[0] || { minQty: 2, unitPrice: "" };
    const priceNum = Number(first.unitPrice) || 0;
    if (peEl("pe-qty-discount-summary")) {
      peEl("pe-qty-discount-summary").textContent = `(${first.minQty || 2}개 이상 ${priceNum.toLocaleString()}원)`;
    }
  }

  function peRenderDiscounts() {
    const box = peEl("pe-discount-list");
    if (!box) return;
    if (!peCtx.draft.discounts.length) peCtx.draft.discounts = [{ minQty: 2, unitPrice: "" }];
    peUpdateDiscountSummary();

    box.innerHTML = peCtx.draft.discounts.map((row, idx) => `
      <div class="cpr-dynamic-row" data-pe-disc-idx="${idx}">
        ${peCtx.draft.discounts.length > 1 ? `<button type="button" class="cpr-remove-x" data-pe-rm-disc="${idx}">✕</button>` : ""}
        <div class="cpr-two-col" style="margin-top:0;">
          <div>
            <span class="cpr-mini-label">수량기준 *</span>
            <input type="number" class="camp-input" min="2" data-pe-disc-qty="${idx}" value="${row.minQty}" placeholder="2" />
          </div>
          <div>
            <span class="cpr-mini-label">개당 판매가 *</span>
            <input type="number" class="camp-input" min="0" data-pe-disc-price="${idx}" value="${row.unitPrice}" placeholder="개당 판매가 *" />
          </div>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-pe-disc-qty]").forEach((inp) => {
      inp.oninput = () => {
        peCtx.draft.discounts[Number(inp.dataset.peDiscQty)].minQty = Math.max(2, Number(inp.value) || 2);
        peUpdateDiscountSummary();
      };
    });
    box.querySelectorAll("[data-pe-disc-price]").forEach((inp) => {
      inp.oninput = () => {
        peCtx.draft.discounts[Number(inp.dataset.peDiscPrice)].unitPrice = inp.value;
        peUpdateDiscountSummary();
      };
    });
    box.querySelectorAll("[data-pe-rm-disc]").forEach((btn) => {
      btn.onclick = () => {
        peCtx.draft.discounts.splice(Number(btn.dataset.peRmDisc), 1);
        peRenderDiscounts();
      };
    });
  }

  function peRenderOptions() {
    const box = peEl("pe-option-list");
    if (!box) return;
    if (!peCtx.draft.options.length) peCtx.draft.options = [{ label: "", priceAdj: "-", stock: "" }];

    box.innerHTML = peCtx.draft.options.map((opt, idx) => `
      <div class="cpr-dynamic-row" data-pe-opt-idx="${idx}">
        ${peCtx.draft.options.length > 1 ? `<button type="button" class="cpr-remove-x" data-pe-rm-opt="${idx}">✕</button>` : ""}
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
      inp.oninput = () => { peCtx.draft.options[Number(inp.dataset.peOptLabel)].label = inp.value.slice(0, 15); };
    });
    box.querySelectorAll("[data-pe-opt-adj]").forEach((inp) => {
      inp.oninput = () => { peCtx.draft.options[Number(inp.dataset.peOptAdj)].priceAdj = inp.value; };
    });
    box.querySelectorAll("[data-pe-opt-stock]").forEach((inp) => {
      inp.oninput = () => { peCtx.draft.options[Number(inp.dataset.peOptStock)].stock = inp.value; };
    });
    box.querySelectorAll("[data-pe-rm-opt]").forEach((btn) => {
      btn.onclick = () => {
        peCtx.draft.options.splice(Number(btn.dataset.peRmOpt), 1);
        peRenderOptions();
      };
    });
  }

  function peApplyEditorCommand(cmd, val = null) {
    const editor = peEl("pe-detail-editor");
    if (!editor) return;
    editor.focus();

    const sel = window.getSelection();
    let hasRangeInEditor = false;
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if (editor.contains(range.commonAncestorContainer)) {
        hasRangeInEditor = true;
      }
    }

    if (!hasRangeInEditor) {
      if (!editor.innerHTML.trim() || editor.innerHTML === "<p><br></p>" || editor.innerHTML === "<p><br /></p>") {
        editor.innerHTML = "<p><br></p>";
      }
      const range = document.createRange();
      const targetNode = editor.lastChild || editor;
      if (targetNode.nodeType === Node.TEXT_NODE) {
        range.setStart(targetNode, targetNode.textContent.length);
      } else {
        range.selectNodeContents(targetNode);
        range.collapse(false);
      }
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }

    if (cmd === "fontSizePx") {
      const px = String(val || "12px");
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        const range = sel.getRangeAt(0);
        const span = document.createElement("span");
        span.style.fontSize = px;
        try {
          range.surroundContents(span);
          return;
        } catch (_) {
          const frag = range.extractContents();
          span.appendChild(frag);
          range.insertNode(span);
          return;
        }
      }
      const block = sel && sel.rangeCount > 0
        ? sel.getRangeAt(0).startContainer.parentElement?.closest("p, div, li, blockquote")
        : null;
      if (block && block !== editor) {
        block.style.fontSize = px;
      } else {
        editor.style.fontSize = px;
      }
      return;
    }

    if (cmd === "insertImage" && val) {
      const inserted = document.execCommand("insertImage", false, val);
      if (!inserted) {
        const img = document.createElement("img");
        img.src = val;
        img.style.maxWidth = "100%";
        img.style.height = "auto";
        img.style.display = "block";
        img.style.margin = "8px auto";
        if (sel && sel.rangeCount > 0) {
          const r = sel.getRangeAt(0);
          r.deleteContents();
          r.insertNode(img);
        } else {
          editor.appendChild(img);
        }
      }
      editor.querySelectorAll("img").forEach((img) => {
        if (!img.style.maxWidth) img.style.maxWidth = "100%";
        if (!img.style.height) img.style.height = "auto";
      });
      return;
    }

    if (["justifyLeft", "justifyCenter", "justifyRight", "justifyFull"].includes(cmd)) {
      const done = document.execCommand(cmd, false, null);
      if (!done && sel && sel.rangeCount > 0) {
        const alignMap = {
          justifyLeft: "left",
          justifyCenter: "center",
          justifyRight: "right",
          justifyFull: "justify"
        };
        const targetEl = sel.getRangeAt(0).startContainer.parentElement?.closest("p, div, img, ul, ol") || editor;
        targetEl.style.textAlign = alignMap[cmd];
      }
      return;
    }

    document.execCommand(cmd, false, val);
  }

  function peRenderPalette() {
    const pal = peEl("pe-color-palette");
    if (!pal) return;
    pal.innerHTML = PE_COLORS.map((hex) => `
      <button type="button" class="cpr-swatch" style="background:${hex};" data-pe-hex="${hex}" title="${hex}"></button>
    `).join("");

    pal.querySelectorAll("[data-pe-hex]").forEach((btn) => {
      btn.onclick = () => {
        const hex = btn.dataset.peHex;
        if (peEl("pe-detail-editor")) {
          peEl("pe-detail-editor").focus();
          document.execCommand("foreColor", false, hex);
        }
        if (peEl("pe-ed-color-indicator")) peEl("pe-ed-color-indicator").style.borderBottomColor = hex;
        pal.style.display = "none";
      };
    });
  }

  function peFillForm(camp, prod) {
    const promos = Array.isArray(prod.promos) && prod.promos.length
      ? [...prod.promos]
      : (prod.pitch ? [prod.pitch] : [""]);
    const discounts = Array.isArray(prod.quantityDiscounts) && prod.quantityDiscounts.length
      ? prod.quantityDiscounts.map((d) => ({ minQty: d.minQty || 2, unitPrice: d.unitPrice ?? "" }))
      : [{ minQty: 2, unitPrice: "" }];
    const options = Array.isArray(prod.optionDetails) && prod.optionDetails.length
      ? prod.optionDetails.map((o) => ({ label: o.label || "", priceAdj: o.priceAdj ?? "-", stock: o.stock ?? "" }))
      : (Array.isArray(prod.options) && prod.options.length
        ? prod.options.map((lbl) => ({ label: String(lbl), priceAdj: "-", stock: prod.stock ?? 0 }))
        : [{ label: "", priceAdj: "-", stock: "" }]);

    peCtx.draft = {
      image: prod.image || PE_DEFAULT_IMG,
      pitch: prod.pitch || promos[0] || "",
      promos,
      discounts,
      options
    };

    if (peEl("pe-page-title")) peEl("pe-page-title").textContent = "행사상품 수정";
    if (peEl("pe-campaign-sub")) {
      peEl("pe-campaign-sub").textContent = `${camp.name || "행사"} · ${prod.name || "상품"}`;
    }
    if (peEl("pe-image-preview")) peEl("pe-image-preview").src = prod.image || PE_DEFAULT_IMG;
    if (peEl("pe-image-file")) peEl("pe-image-file").value = "";
    if (peEl("pe-category")) peEl("pe-category").value = prod.category || "오늘공구";
    if (peEl("pe-name")) peEl("pe-name").value = prod.name || "";
    if (peEl("pe-price")) peEl("pe-price").value = prod.price ?? "";

    const isUnlimited = !!prod.unlimitedStock;
    if (peEl("pe-unlimited-stock")) peEl("pe-unlimited-stock").checked = isUnlimited;
    if (peEl("pe-stock")) peEl("pe-stock").value = isUnlimited ? "" : (prod.stock ?? 0);
    peSyncStockUI();

    if (peEl("pe-tax-type")) peEl("pe-tax-type").value = prod.taxType || "TAXABLE";

    const hasPromo = Array.isArray(prod.promos) && prod.promos.filter(Boolean).length > 0;
    if (peEl("pe-promo-enabled")) peEl("pe-promo-enabled").checked = hasPromo;
    if (peEl("btn-pe-promo-add")) peEl("btn-pe-promo-add").style.display = hasPromo ? "inline-flex" : "none";
    if (peEl("pe-promo-body")) peEl("pe-promo-body").style.display = hasPromo ? "block" : "none";
    peRenderPromos();

    const hasDisc = Array.isArray(prod.quantityDiscounts) && prod.quantityDiscounts.length > 0;
    if (peEl("pe-qty-discount-enabled")) peEl("pe-qty-discount-enabled").checked = hasDisc;
    if (peEl("btn-pe-discount-add")) peEl("btn-pe-discount-add").style.display = hasDisc ? "inline-flex" : "none";
    if (peEl("pe-qty-discount-summary")) peEl("pe-qty-discount-summary").style.display = hasDisc ? "inline" : "none";
    if (peEl("pe-discount-body")) peEl("pe-discount-body").style.display = hasDisc ? "block" : "none";
    peRenderDiscounts();

    const hasOpt = (Array.isArray(prod.optionDetails) && prod.optionDetails.length > 0) ||
      (Array.isArray(prod.options) && prod.options.length > 0);
    if (peEl("pe-option-enabled")) peEl("pe-option-enabled").checked = hasOpt;
    if (peEl("btn-pe-option-add")) peEl("btn-pe-option-add").style.display = hasOpt ? "inline-flex" : "none";
    if (peEl("pe-option-body")) peEl("pe-option-body").style.display = hasOpt ? "block" : "none";
    peRenderOptions();

    const hasMaxQty = prod.maxOrderQty !== null && prod.maxOrderQty !== undefined && Number(prod.maxOrderQty) > 0;
    if (peEl("pe-max-qty-enabled")) peEl("pe-max-qty-enabled").checked = hasMaxQty;
    if (peEl("pe-max-qty-body")) peEl("pe-max-qty-body").style.display = hasMaxQty ? "block" : "none";
    if (peEl("pe-max-qty")) peEl("pe-max-qty").value = hasMaxQty ? prod.maxOrderQty : "";

    const hasMemo = Boolean(prod.memo && String(prod.memo).trim());
    if (peEl("pe-memo-enabled")) peEl("pe-memo-enabled").checked = hasMemo;
    if (peEl("pe-memo-body")) peEl("pe-memo-body").style.display = hasMemo ? "block" : "none";
    if (peEl("pe-memo")) peEl("pe-memo").value = prod.memo || "";

    const hasSched = Boolean(prod.scheduleAt && String(prod.scheduleAt).trim());
    if (peEl("pe-schedule-enabled")) peEl("pe-schedule-enabled").checked = hasSched;
    if (peEl("pe-schedule-body")) peEl("pe-schedule-body").style.display = hasSched ? "block" : "none";
    if (peEl("pe-schedule-at")) peEl("pe-schedule-at").value = prod.scheduleAt || "";
    if (peEl("pe-schedule-action")) peEl("pe-schedule-action").value = prod.scheduleAction || "SHOW";

    if (peEl("pe-detail-editor")) {
      peEl("pe-detail-editor").innerHTML = prod.detailHtml || `<p><br /></p>`;
      peEl("pe-detail-editor").style.fontSize = "12px";
    }
    if (peEl("pe-ed-size")) peEl("pe-ed-size").value = "12px";
  }

  async function peSaveEdit() {
    const { camp, prod } = peGetTarget();
    if (!camp || !prod) {
      peToast("수정할 상품 정보를 찾을 수 없습니다.");
      return;
    }

    const name = (peEl("pe-name")?.value || "").trim();
    const price = Number(peEl("pe-price")?.value || 0);
    const unlimitedStock = !!peEl("pe-unlimited-stock")?.checked;
    const stock = unlimitedStock ? 9999 : Math.max(0, Number(peEl("pe-stock")?.value || 0));

    if (!name) {
      peToast("상품명을 입력해 주세요.");
      peEl("pe-name")?.focus();
      return;
    }
    if (!price || price <= 0) {
      peToast("가격을 입력해 주세요.");
      peEl("pe-price")?.focus();
      return;
    }
    if (!unlimitedStock && (peEl("pe-stock")?.value === "" || Number(peEl("pe-stock").value) < 0)) {
      peToast("판매재고를 입력하거나 재고 제한 없음을 선택해 주세요.");
      peEl("pe-stock")?.focus();
      return;
    }

    const category = peEl("pe-category")?.value || "오늘공구";
    const taxType = peEl("pe-tax-type")?.value || "TAXABLE";

    const promos = peEl("pe-promo-enabled")?.checked
      ? peCtx.draft.promos.map((s) => String(s || "").trim()).filter(Boolean)
      : [];

    const quantityDiscounts = peEl("pe-qty-discount-enabled")?.checked
      ? peCtx.draft.discounts
        .filter((d) => Number(d.minQty) >= 2 && Number(d.unitPrice) > 0)
        .map((d) => ({ minQty: Number(d.minQty), unitPrice: Number(d.unitPrice) }))
      : [];

    const optionDetails = peEl("pe-option-enabled")?.checked
      ? peCtx.draft.options
        .filter((o) => String(o.label || "").trim())
        .map((o) => ({
          label: String(o.label).trim(),
          priceAdj: String(o.priceAdj ?? "-").trim() || "-",
          stock: Math.max(0, Number(o.stock) || 0)
        }))
      : [];

    const maxOrderQty = peEl("pe-max-qty-enabled")?.checked
      ? Math.max(1, Number(peEl("pe-max-qty")?.value || 0))
      : null;

    const memo = peEl("pe-memo-enabled")?.checked
      ? (peEl("pe-memo")?.value || "").trim()
      : "";

    const scheduleAt = peEl("pe-schedule-enabled")?.checked
      ? (peEl("pe-schedule-at")?.value || "").trim()
      : "";
    const scheduleAction = peEl("pe-schedule-action")?.value || "SHOW";
    const detailHtml = peEl("pe-detail-editor")?.innerHTML || "";

    prod.name = name;
    prod.category = category;
    prod.price = price;
    prod.stock = stock;
    prod.unlimitedStock = unlimitedStock;
    prod.taxType = taxType;
    prod.image = peCtx.draft.image || prod.image || PE_DEFAULT_IMG;
    prod.promos = promos;
    prod.quantityDiscounts = quantityDiscounts;
    prod.optionDetails = optionDetails;
    prod.options = optionDetails.map((o) => o.label);
    prod.maxOrderQty = maxOrderQty;
    prod.memo = memo;
    prod.scheduleAt = scheduleAt;
    prod.scheduleAction = scheduleAction;
    prod.pitch = peCtx.draft.pitch || promos[0] || prod.pitch || "";
    prod.detailHtml = detailHtml;
    prod.soldOut = !unlimitedStock && Math.max(0, Number(stock || 0) - Number(prod.sold || 0)) <= 0;

    await peSaveProd(camp.id, prod);
    peToast("행사상품이 수정되었습니다.");
    peHideView(peCtx.returnView);
  }

  function peDownloadImage() {
    const { prod } = peGetTarget();
    const imgSrc = peCtx.draft.image || peEl("pe-image-preview")?.src || prod?.image || "";
    if (!imgSrc) {
      peToast("다운로드할 이미지가 없습니다.");
      return;
    }
    const link = document.createElement("a");
    link.href = imgSrc;
    link.download = `${(peEl("pe-name")?.value || prod?.name || "상품이미지").trim()}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    peToast("이미지를 다운로드합니다.");
  }

  function peBindToolbarActions() {
    const editView = peEl("camp-prod-edit-view");
    if (!editView || editView.dataset.peToolbarBound === "1") return;
    editView.dataset.peToolbarBound = "1";

    editView.addEventListener("click", async (e) => {
      const btn = e.target.closest("button, a");
      if (!btn) return;
      const compactLabel = (btn.textContent || "").replace(/\s+/g, "").trim();
      if (!compactLabel) return;

      if (compactLabel === "목록으로") {
        e.preventDefault();
        peHideView(peCtx.returnView);
        return;
      }

      const { camp, prod } = peGetTarget();
      if (!camp || !prod) {
        if (compactLabel === "행사변경") {
          e.preventDefault();
          peToast("행사 정보를 불러오는 중입니다. 잠시 후 다시 눌러주세요.");
        }
        return;
      }

      if (compactLabel === "링크복사") {
        e.preventDefault();
        peCopy(`${window.location.origin}/?campaign=${camp.id}&product=${prod.id}`, "상품 링크가 복사되었습니다.");
      } else if (compactLabel === "공유") {
        e.preventDefault();
        const shareUrl = `${window.location.origin}/?campaign=${camp.id}&product=${prod.id}`;
        if (navigator.share) {
          try {
            await navigator.share({ title: prod.name, text: `${camp.name} - ${prod.name}`, url: shareUrl });
            return;
          } catch (_) { }
        }
        peCopy(shareUrl, "공유 링크가 복사되었습니다.");
      } else if (compactLabel === "품절") {
        e.preventDefault();
        const willSoldOut = !prod.soldOut;
        peOpenConfirmModal({
          title: willSoldOut ? "품절 처리" : "품절 해제",
          message: willSoldOut
            ? "품절 처리하시겠습니까?\n판매재고가 현재 판매수량으로 설정됩니다."
            : "품절을 해제하시겠습니까?",
          okText: willSoldOut ? "품절 처리" : "품절 해제",
          okStyle: "amber",
          onConfirm: async () => {
            prod.soldOut = willSoldOut;
            if (willSoldOut && !prod.unlimitedStock) {
              const soldNow = Math.max(0, Number(prod.sold || 0));
              prod.stock = soldNow;
              if (peEl("pe-stock")) peEl("pe-stock").value = String(soldNow);
              peSyncStockUI();
            }
            await peSaveProd(camp.id, prod);
            peToast(willSoldOut ? "품절 처리되었습니다." : "품절이 해제되었습니다.");
          }
        });
      } else if (compactLabel === "숨김/노출" || compactLabel === "숨기기" || compactLabel === "노출하기") {
        e.preventDefault();
        const willHide = !prod.hidden;
        peOpenConfirmModal({
          title: willHide ? "상품 숨기기" : "상품 노출하기",
          message: willHide ? "숨기시겠습니까?" : "고객 화면에 노출하시겠습니까?",
          okText: willHide ? "숨기기" : "노출하기",
          okStyle: "amber",
          onConfirm: async () => {
            prod.hidden = willHide;
            await peSaveProd(camp.id, prod);
            peToast(willHide ? "상품이 숨김 처리되었습니다." : "상품이 노출 처리되었습니다.");
          }
        });
      } else if (compactLabel === "삭제") {
        e.preventDefault();
        peOpenConfirmModal({
          title: "상품 삭제",
          message: "정말 삭제하시겠습니까?",
          okText: "삭제",
          okStyle: "danger",
          onConfirm: async () => {
            const targetId = prod.id;
            camp.products = (camp.products || []).filter((p) => String(p.id) !== String(targetId));
            await peDeleteProd(camp.id, targetId);
            peToast("상품이 삭제되었습니다.");
            peHideView(peCtx.returnView);
          }
        });
      } else if (compactLabel === "행사변경") {
        e.preventDefault();
        peOpenCampChangeModal();
      }
    });
  }

  function peEnsureFeaturePanels() {
    const editView = peEl("camp-prod-edit-view");
    if (!editView) return;

    if (!peCtx.draft) peCtx.draft = {};
    if (!Array.isArray(peCtx.draft.promos)) peCtx.draft.promos = [""];
    if (!Array.isArray(peCtx.draft.discounts)) peCtx.draft.discounts = [{ minQty: 2, unitPrice: "" }];
    if (!Array.isArray(peCtx.draft.options)) peCtx.draft.options = [{ label: "", priceAdj: "-", stock: "" }];

    const mountAfterLabel = (chkId, panelId, buildHtml) => {
      const chk = peEl(chkId);
      if (!chk) return null;
      let panel = peEl(panelId);
      if (!panel) {
        panel = document.createElement("div");
        panel.id = panelId;
        panel.className = "pe-feature-panel";
        panel.style.display = "none";
        panel.innerHTML = buildHtml();
        const anchor = chk.closest("label") || chk.parentElement;
        if (anchor && anchor.parentNode) {
          anchor.insertAdjacentElement("afterend", panel);
        }
      }
      return panel;
    };

    // 1. 재고 제한 없이 주문받기 안내 문구
    mountAfterLabel("pe-unlimited-stock", "pe-panel-unlimited-note", () => `
      <div class="pe-helper-note" style="margin:4px 0 6px 28px;">
        재고 수량을 입력하지 않고 주문을 받습니다. 주문을 중단하려면 '품절'로 변경해 주세요.
      </div>
    `);

    // 2. 행사상품 오픈 시간 예약
    mountAfterLabel("pe-open-schedule", "pe-panel-schedule", () => `
      <div style="display:flex; flex-direction:column; gap:10px;">
        <div style="font-size:12px; color:#64748b; line-height:1.45;">
          지정한 시각에 자동으로 노출/숨김됩니다. (1회성, 매분 단위)
        </div>
        <div>
          <label style="display:block; font-size:12px; font-weight:600; color:#334155; margin-bottom:4px;">예약 동작</label>
          <select id="pe-schedule-action" style="width:100%; padding:9px 12px;">
            <option value="SHOW">노출 예약 (지금 숨김 → 지정 시각 노출)</option>
            <option value="HIDE">숨김 예약 (지정 시각에 상품 숨김)</option>
          </select>
        </div>
        <div>
          <label style="display:block; font-size:12px; font-weight:600; color:#334155; margin-bottom:4px;">예약 시각</label>
          <input type="datetime-local" id="pe-schedule-at" style="width:100%; padding:9px 12px;" />
        </div>
        <button type="button" id="btn-pe-schedule-save" style="width:100%; padding:10px 14px; border:none; background:#2563eb; color:#ffffff; font-size:13px; cursor:pointer;">예약</button>
      </div>
    `);

    // 3. 상품 홍보 문구 노출 (다중 추가 지원)
    mountAfterLabel("pe-use-pitch", "pe-panel-pitch", () => `
      <div style="display:flex; flex-direction:column; gap:10px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span style="font-size:12px; font-weight:600; color:#334155;">홍보 문구 설정</span>
          <button type="button" id="btn-pe-promo-add" style="padding:6px 12px; border:1px solid #2563eb; background:#eff6ff; color:#2563eb; font-size:12px; cursor:pointer;">추가</button>
        </div>
        <div id="pe-promo-body" style="display:flex; flex-direction:column; gap:10px;"></div>
      </div>
    `);

    // 4. 수량 할인 적용 (다중 추가 지원)
    mountAfterLabel("pe-use-qty-discount", "pe-panel-discount", () => `
      <div style="display:flex; flex-direction:column; gap:10px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span id="pe-qty-discount-summary" style="font-size:12px; font-weight:600; color:#64748b;">(2개 이상 0원)</span>
          <button type="button" id="btn-pe-discount-add" style="padding:6px 12px; border:1px solid #2563eb; background:#eff6ff; color:#2563eb; font-size:12px; cursor:pointer;">추가</button>
        </div>
        <div id="pe-discount-body" style="display:flex; flex-direction:column; gap:10px;"></div>
      </div>
    `);

    // 5. 상품 옵션 사용 (다중 추가 지원)
    mountAfterLabel("pe-use-options", "pe-panel-options", () => `
      <div style="display:flex; flex-direction:column; gap:10px;">
        <div id="pe-option-body" style="display:flex; flex-direction:column; gap:10px;"></div>
        <button type="button" id="btn-pe-option-add" style="width:100%; padding:9px 12px; border:1px solid #cbd5e1; background:#ffffff; color:#0f172a; font-size:13px; cursor:pointer;">+ 옵션 추가</button>
      </div>
    `);

    // 6. 최대 주문가능 수량 적용
    mountAfterLabel("pe-use-max-qty", "pe-panel-max-qty", () => `
      <div style="display:flex; flex-direction:column; gap:6px;">
        <label for="pe-max-qty" style="font-size:12px; font-weight:600; color:#334155;">최대 주문가능 수량</label>
        <input type="number" id="pe-max-qty" min="1" placeholder="최대 주문가능 수량" style="width:100%; padding:9px 12px;" />
      </div>
    `);

    // 7. 상품 메모(내부용)
    mountAfterLabel("pe-use-memo", "pe-panel-memo", () => `
      <div style="display:flex; flex-direction:column; gap:6px;">
        <textarea id="pe-memo" rows="2" placeholder="상품관리를 위한 메모를 입력해주세요. (발주, 단가 등)" style="width:100%; padding:9px 12px; resize:vertical;"></textarea>
      </div>
    `);
  }

  function peRenderMultiPromos() {
    const body = peEl("pe-promo-body");
    if (!body) return;
    if (!Array.isArray(peCtx.draft.promos) || peCtx.draft.promos.length === 0) {
      peCtx.draft.promos = [""];
    }

    const suggestions = [
      "🔥 오늘 수령 픽업 한정! 조기 마감될 수 있어요.",
      "✨ 매장에서 직접 준비한 신선한 상품입니다.",
      "💛 넉넉한 양과 합리적인 가격으로 만나보세요."
    ];

    body.innerHTML = peCtx.draft.promos.map((txt, idx) => `
      <div style="display:flex; flex-direction:column; gap:8px; padding:10px; border:1px solid #e2e8f0; border-radius:10px; background:#f8fafc;">
        <div style="display:flex; gap:8px; align-items:center;">
          <input type="text" data-promo-idx="${idx}" value="${String(txt || "").replace(/"/g, "&quot;")}" placeholder="상품 문구 입력 또는 아래에서 추천 문구 선택" style="flex:1; padding:9px 12px;" />
          ${peCtx.draft.promos.length > 1 ? `<button type="button" data-promo-del="${idx}" style="padding:6px 10px; border:none; background:transparent; color:#ef4444; font-size:14px; cursor:pointer;">✕</button>` : ""}
        </div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
          <button type="button" data-promo-suggest="${idx}" style="padding:8px 10px; border:1px solid #2563eb; background:#ffffff; color:#2563eb; font-size:12px; cursor:pointer;">추천 문구 ▾</button>
          <button type="button" data-promo-manage="${idx}" style="padding:8px 10px; border:1px solid #cbd5e1; background:#ffffff; color:#475569; font-size:12px; cursor:pointer;">문구 관리</button>
        </div>
      </div>
    `).join("");

    body.querySelectorAll("input[data-promo-idx]").forEach((inp) => {
      inp.oninput = (e) => {
        const i = Number(e.target.dataset.promoIdx);
        peCtx.draft.promos[i] = e.target.value;
      };
    });

    body.querySelectorAll("button[data-promo-del]").forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.promoDel);
        peCtx.draft.promos.splice(i, 1);
        if (!peCtx.draft.promos.length) peCtx.draft.promos = [""];
        peRenderMultiPromos();
      };
    });

    body.querySelectorAll("button[data-promo-suggest]").forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.promoSuggest);
        const cur = peCtx.draft.promos[i] || "";
        const nextIdx = (suggestions.indexOf(cur) + 1) % suggestions.length;
        peCtx.draft.promos[i] = suggestions[nextIdx];
        peRenderMultiPromos();
        peToast("추천 문구가 적용되었습니다.");
      };
    });

    body.querySelectorAll("button[data-promo-manage]").forEach((btn) => {
      btn.onclick = () => {
        if (typeof peOpenPitchModal === "function") {
          peOpenPitchModal();
        } else {
          peToast("판매문구 창에서 문구를 관리할 수 있습니다.");
        }
      };
    });
  }

  function peRenderMultiDiscounts() {
    const body = peEl("pe-discount-body");
    const summary = peEl("pe-qty-discount-summary");
    if (!body) return;
    if (!Array.isArray(peCtx.draft.discounts) || peCtx.draft.discounts.length === 0) {
      peCtx.draft.discounts = [{ minQty: 2, unitPrice: "" }];
    }

    const first = peCtx.draft.discounts[0] || { minQty: 2, unitPrice: 0 };
    if (summary) {
      summary.textContent = `(${Number(first.minQty || 2)}개 이상 ${Number(first.unitPrice || 0).toLocaleString()}원)`;
    }

    body.innerHTML = peCtx.draft.discounts.map((row, idx) => `
      <div style="display:flex; gap:8px; align-items:flex-end; padding:10px; border:1px solid #e2e8f0; border-radius:10px; background:#f8fafc;">
        <div style="flex:1;">
          <label style="display:block; font-size:11px; color:#64748b; margin-bottom:3px;">수량기준 <span style="color:#ef4444;">*</span></label>
          <input type="number" min="2" data-disc-qty="${idx}" value="${row.minQty ?? 2}" style="width:100%; padding:9px 12px;" />
        </div>
        <div style="flex:1;">
          <label style="display:block; font-size:11px; color:#64748b; margin-bottom:3px;">개당 판매가 <span style="color:#ef4444;">*</span></label>
          <input type="number" min="0" data-disc-price="${idx}" value="${row.unitPrice ?? ""}" placeholder="개당 판매가" style="width:100%; padding:9px 12px;" />
        </div>
        ${peCtx.draft.discounts.length > 1 ? `<button type="button" data-disc-del="${idx}" style="padding:8px 10px; border:none; background:transparent; color:#ef4444; font-size:14px; cursor:pointer;">✕</button>` : ""}
      </div>
    `).join("");

    body.querySelectorAll("input[data-disc-qty]").forEach((inp) => {
      inp.oninput = (e) => {
        const i = Number(e.target.dataset.discQty);
        peCtx.draft.discounts[i].minQty = Number(e.target.value || 2);
        const f = peCtx.draft.discounts[0];
        if (summary && f) {
          summary.textContent = `(${Number(f.minQty || 2)}개 이상 ${Number(f.unitPrice || 0).toLocaleString()}원)`;
        }
      };
    });

    body.querySelectorAll("input[data-disc-price]").forEach((inp) => {
      inp.oninput = (e) => {
        const i = Number(e.target.dataset.discPrice);
        peCtx.draft.discounts[i].unitPrice = e.target.value === "" ? "" : Number(e.target.value);
        const f = peCtx.draft.discounts[0];
        if (summary && f) {
          summary.textContent = `(${Number(f.minQty || 2)}개 이상 ${Number(f.unitPrice || 0).toLocaleString()}원)`;
        }
      };
    });

    body.querySelectorAll("button[data-disc-del]").forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.discDel);
        peCtx.draft.discounts.splice(i, 1);
        if (!peCtx.draft.discounts.length) peCtx.draft.discounts = [{ minQty: 2, unitPrice: "" }];
        peRenderMultiDiscounts();
      };
    });
  }

  function peRenderMultiOptions() {
    const body = peEl("pe-option-body");
    if (!body) return;
    if (!Array.isArray(peCtx.draft.options) || peCtx.draft.options.length === 0) {
      peCtx.draft.options = [{ label: "", priceAdj: "-", stock: "" }];
    }

    const openOptionDeleteConfirm = (idx, onConfirmed) => {
      const optItem = peCtx.draft.options[idx] || {};
      const optName = String(optItem.label || "").trim() || `옵션값${idx + 1}`;

      let confirmModal = peEl("pe-opt-delete-modal");
      if (!confirmModal) {
        confirmModal = document.createElement("div");
        confirmModal.id = "pe-opt-delete-modal";
        confirmModal.className = "pe-modal-backdrop";
        confirmModal.innerHTML = `
          <div class="pe-modal-box" style="max-width:360px; text-align:center;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
              <strong style="font-size:16px; color:#0f172a;">옵션을 삭제할까요?</strong>
              <button type="button" id="pe-opt-del-x" style="border:none; background:transparent; font-size:18px; color:#2563eb; cursor:pointer;">✕</button>
            </div>
            <div id="pe-opt-del-desc" style="font-size:14px; color:#334155; margin-bottom:6px;"></div>
            <div style="font-size:12px; color:#e11d48; margin-bottom:18px;">저장하면 삭제가 반영되고 되돌릴 수 없어요.</div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
              <button type="button" id="pe-opt-del-cancel" style="padding:10px; border:none; border-radius:10px; background:#f1f5f9; color:#334155; font-size:14px; font-weight:600; cursor:pointer;">취소</button>
              <button type="button" id="pe-opt-del-ok" style="padding:10px; border:none; border-radius:10px; background:#f43f5e; color:#ffffff; font-size:14px; font-weight:600; cursor:pointer;">삭제</button>
            </div>
          </div>
        `;
        document.body.appendChild(confirmModal);
      }

      const descEl = peEl("pe-opt-del-desc");
      if (descEl) descEl.textContent = `'${optName}' 옵션을 삭제합니다.`;

      const closeModal = () => {
        confirmModal.classList.remove("open");
        confirmModal.style.display = "none";
      };

      const xBtn = peEl("pe-opt-del-x");
      const cancelBtn = peEl("pe-opt-del-cancel");
      const okBtn = peEl("pe-opt-del-ok");

      if (xBtn) xBtn.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); closeModal(); };
      if (cancelBtn) cancelBtn.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); closeModal(); };
      confirmModal.onclick = (ev) => {
        if (ev.target === confirmModal) {
          ev.preventDefault();
          ev.stopPropagation();
          closeModal();
        }
      };

      if (okBtn) {
        okBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          closeModal();
          onConfirmed();
        };
      }

      confirmModal.classList.add("open");
      confirmModal.style.display = "flex";
      confirmModal.style.zIndex = "100000";
    };

    body.innerHTML = peCtx.draft.options.map((opt, idx) => `
      <div style="display:flex; flex-direction:column; gap:8px; padding:10px; border:1px solid #e2e8f0; border-radius:10px; background:#f8fafc;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <label style="font-size:11px; color:#64748b;">옵션값${idx + 1} <span style="color:#ef4444;">*</span></label>
          ${peCtx.draft.options.length > 1 ? `<button type="button" data-opt-del="${idx}" style="padding:2px 6px; border:none; background:transparent; color:#f43f5e; font-size:12px; font-weight:600; cursor:pointer;">삭제</button>` : ""}
        </div>
        <input type="text" maxlength="15" data-opt-label="${idx}" value="${String(opt.label || "").replace(/"/g, "&quot;")}" placeholder="15자 이내" style="width:100%; padding:9px 12px;" />
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
          <div>
            <label style="display:block; font-size:11px; color:#64748b; margin-bottom:3px;">옵션가</label>
            <input type="text" data-opt-price="${idx}" value="${String(opt.priceAdj ?? "-")}" placeholder="-" style="width:100%; padding:9px 12px;" />
          </div>
          <div>
            <label style="display:block; font-size:11px; color:#64748b; margin-bottom:3px;">판매재고 <span style="color:#ef4444;">*</span></label>
            <input type="text" data-opt-stock="${idx}" value="${String(opt.stock ?? "")}" placeholder="∞" style="width:100%; padding:9px 12px;" />
          </div>
        </div>
      </div>
    `).join("");

    body.querySelectorAll("input[data-opt-label]").forEach((inp) => {
      inp.oninput = (e) => {
        const i = Number(e.target.dataset.optLabel);
        peCtx.draft.options[i].label = e.target.value;
      };
    });

    body.querySelectorAll("input[data-opt-price]").forEach((inp) => {
      inp.oninput = (e) => {
        const i = Number(e.target.dataset.optPrice);
        peCtx.draft.options[i].priceAdj = e.target.value;
      };
    });

    body.querySelectorAll("input[data-opt-stock]").forEach((inp) => {
      inp.oninput = (e) => {
        const i = Number(e.target.dataset.optStock);
        peCtx.draft.options[i].stock = e.target.value;
      };
    });

    body.querySelectorAll("button[data-opt-del]").forEach((btn) => {
      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const i = Number(btn.dataset.optDel);
        openOptionDeleteConfirm(i, () => {
          peCtx.draft.options.splice(i, 1);
          if (!peCtx.draft.options.length) peCtx.draft.options = [{ label: "", priceAdj: "-", stock: "" }];
          peRenderMultiOptions();
        });
      };
    });
  }

  function peSyncUnlimitedStockUI() {
    peEnsureFeaturePanels();
    const chk = peEl("pe-unlimited-stock");
    const notePanel = peEl("pe-panel-unlimited-note");
    const stockInput = peEl("pe-stock");
    const isUnlimited = !!chk?.checked;

    if (notePanel) notePanel.style.display = isUnlimited ? "block" : "none";
    if (stockInput) {
      stockInput.disabled = isUnlimited;
      if (isUnlimited) {
        if (!stockInput.dataset.prevStock && stockInput.value !== "") {
          stockInput.dataset.prevStock = stockInput.value;
        }
        stockInput.value = "";
        stockInput.placeholder = "재고 제한 없음";
      } else {
        if (stockInput.dataset.prevStock !== undefined && stockInput.value === "") {
          stockInput.value = stockInput.dataset.prevStock;
        }
        stockInput.placeholder = "판매재고";
      }
    }
    if (peCtx && peCtx.draft) {
      peCtx.draft.unlimitedStock = isUnlimited;
    }
    if (typeof peSyncStockUI === "function") {
      try { peSyncStockUI(); } catch (_) { }
    }
  }

  function peSyncFeaturePanels() {
    peEnsureFeaturePanels();
    peSyncUnlimitedStockUI();

    const map = [
      ["pe-open-schedule", "pe-panel-schedule", null],
      ["pe-use-pitch", "pe-panel-pitch", peRenderMultiPromos],
      ["pe-use-qty-discount", "pe-panel-discount", peRenderMultiDiscounts],
      ["pe-use-options", "pe-panel-options", peRenderMultiOptions],
      ["pe-use-max-qty", "pe-panel-max-qty", null],
      ["pe-use-memo", "pe-panel-memo", null]
    ];

    map.forEach(([chkId, panelId, renderFn]) => {
      const chk = peEl(chkId);
      const panel = peEl(panelId);
      if (!chk || !panel) return;
      const on = !!chk.checked;
      panel.style.display = on ? "block" : "none";
      if (on && typeof renderFn === "function") {
        renderFn();
      }
    });

    const promoAdd = peEl("btn-pe-promo-add");
    if (promoAdd) {
      promoAdd.onclick = () => {
        if (!Array.isArray(peCtx.draft.promos)) peCtx.draft.promos = [];
        peCtx.draft.promos.push("");
        peRenderMultiPromos();
      };
    }

    const discAdd = peEl("btn-pe-discount-add");
    if (discAdd) {
      discAdd.onclick = () => {
        if (!Array.isArray(peCtx.draft.discounts)) peCtx.draft.discounts = [];
        const last = peCtx.draft.discounts[peCtx.draft.discounts.length - 1];
        const nextQty = last ? (Number(last.minQty) || 2) + 1 : 2;
        peCtx.draft.discounts.push({ minQty: nextQty, unitPrice: "" });
        peRenderMultiDiscounts();
      };
    }

    const optAdd = peEl("btn-pe-option-add");
    if (optAdd) {
      optAdd.onclick = () => {
        if (!Array.isArray(peCtx.draft.options)) peCtx.draft.options = [];
        peCtx.draft.options.push({ label: "", priceAdj: "-", stock: "" });
        peRenderMultiOptions();
      };
    }
  }

  function peBindEvents() {
    peEnsureModals();
    peRenderPalette();
    peEnsureFeaturePanels();
    peBindToolbarActions();

    const getChk = (...ids) => {
      for (const id of ids) {
        const el = peEl(id);
        if (el) return el;
      }
      return null;
    };

    const bindCheckToggle = (chkEl, bodyIds, addBtnId, summaryId, renderFn) => {
      if (!chkEl) return;
      const apply = () => {
        const on = !!chkEl.checked;
        bodyIds.forEach((bId) => {
          const bEl = peEl(bId);
          if (bEl) bEl.style.display = on ? "block" : "none";
        });
        if (addBtnId && peEl(addBtnId)) {
          peEl(addBtnId).style.display = on ? "inline-flex" : "none";
        }
        if (summaryId && peEl(summaryId)) {
          peEl(summaryId).style.display = on ? "inline" : "none";
        }
        peSyncFeaturePanels();
        if (on && typeof renderFn === "function") {
          renderFn();
        }
      };
      chkEl.onchange = apply;
      apply();
    };

    peBind("btn-prod-edit-back", "onclick", () => peHideView(peCtx.returnView));
    peBind("btn-pe-save", "onclick", peSaveEdit);
    peBind("pe-save-top", "onclick", peSaveEdit);
    peBind("btn-pe-download-img", "onclick", peDownloadImage);
    peBind("btn-pe-open-pitch-modal", "onclick", peOpenPitchModal);
    peBind("btn-prod-change-camp", "onclick", (e) => {
      e.preventDefault();
      peOpenCampChangeModal();
    });

    peBind("btn-pe-schedule-save", "onclick", async () => {
      const { camp, prod } = peGetTarget();
      if (!camp || !prod) return;
      const schedChk = getChk("pe-open-schedule", "pe-schedule-enabled");
      const enabled = !!schedChk?.checked;
      const scheduleAt = (peEl("pe-schedule-at")?.value || "").trim();
      const scheduleAction = peEl("pe-schedule-action")?.value || "SHOW";
      if (enabled && !scheduleAt) {
        peToast("예약 시각을 선택해 주세요.");
        return;
      }
      prod.scheduleAt = enabled ? scheduleAt : "";
      prod.scheduleAction = scheduleAction;
      await peSaveProd(camp.id, prod);
      peToast("오픈 시간 예약이 저장되었습니다.");
    });

    peBind("pe-image-file", "onchange", (e) => {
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
          peCtx.draft.image = compressed;
          if (peEl("pe-image-preview")) peEl("pe-image-preview").src = compressed;
          peToast("상품 이미지가 변경되었습니다.");
        };
        img.onerror = () => {
          peCtx.draft.image = rawUrl;
          if (peEl("pe-image-preview")) peEl("pe-image-preview").src = rawUrl;
          peToast("상품 이미지가 변경되었습니다.");
        };
        img.src = rawUrl;
      };
      reader.readAsDataURL(file);
    });

    peBind("pe-unlimited-stock", "onchange", peSyncStockUI);
    peBind("pe-stock", "oninput", peSyncStockUI);

    bindCheckToggle(
      getChk("pe-use-pitch", "pe-promo-enabled"),
      ["pe-promo-body", "pe-pitch-body"],
      "btn-pe-promo-add",
      null,
      typeof peRenderPromos === "function" ? peRenderPromos : null
    );
    peBind("btn-pe-promo-add", "onclick", () => {
      if (!peCtx.draft.promos) peCtx.draft.promos = [];
      peCtx.draft.promos.push("");
      if (typeof peRenderPromos === "function") peRenderPromos();
    });

    bindCheckToggle(
      getChk("pe-use-qty-discount", "pe-qty-discount-enabled"),
      ["pe-discount-body", "pe-qty-discount-body"],
      "btn-pe-discount-add",
      "pe-qty-discount-summary",
      typeof peRenderDiscounts === "function" ? peRenderDiscounts : null
    );
    peBind("btn-pe-discount-add", "onclick", () => {
      if (!peCtx.draft.discounts) peCtx.draft.discounts = [];
      const last = peCtx.draft.discounts[peCtx.draft.discounts.length - 1];
      const nextQty = last ? (Number(last.minQty) || 2) + 1 : 2;
      peCtx.draft.discounts.push({ minQty: nextQty, unitPrice: "" });
      if (typeof peRenderDiscounts === "function") peRenderDiscounts();
    });

    bindCheckToggle(
      getChk("pe-use-options", "pe-option-enabled"),
      ["pe-option-body", "pe-options-body"],
      "btn-pe-option-add",
      null,
      typeof peRenderOptions === "function" ? peRenderOptions : null
    );
    peBind("btn-pe-option-add", "onclick", () => {
      if (!peCtx.draft.options) peCtx.draft.options = [];
      peCtx.draft.options.push({ label: "", priceAdj: "-", stock: "" });
      if (typeof peRenderOptions === "function") peRenderOptions();
    });

    bindCheckToggle(
      getChk("pe-use-max-qty", "pe-max-qty-enabled"),
      ["pe-max-qty-body"],
      null,
      null,
      null
    );

    bindCheckToggle(
      getChk("pe-use-memo", "pe-memo-enabled"),
      ["pe-memo-body"],
      null,
      null,
      null
    );

    bindCheckToggle(
      getChk("pe-open-schedule", "pe-schedule-enabled"),
      ["pe-schedule-body", "pe-open-schedule-body"],
      null,
      null,
      null
    );

    peBind("pe-ed-size", "onchange", () => {
      const px = peEl("pe-ed-size")?.value || "12px";
      peApplyEditorCommand("fontSizePx", px);
    });
    peBind("btn-pe-ed-color", "onclick", (e) => {
      e.stopPropagation();
      if (peEl("pe-align-menu")) peEl("pe-align-menu").style.display = "none";
      const pal = peEl("pe-color-palette");
      if (pal) pal.style.display = pal.style.display === "none" ? "grid" : "none";
    });
    peBind("btn-pe-ed-bold", "onclick", () => {
      peApplyEditorCommand("bold", null);
    });
    peBind("btn-pe-ed-list", "onclick", () => {
      peApplyEditorCommand("insertUnorderedList", null);
    });
    peBind("btn-pe-ed-align", "onclick", (e) => {
      e.stopPropagation();
      if (peEl("pe-color-palette")) peEl("pe-color-palette").style.display = "none";
      const menu = peEl("pe-align-menu");
      if (menu) menu.style.display = menu.style.display === "none" ? "flex" : "none";
    });
    document.querySelectorAll("#pe-align-menu [data-align]").forEach((btn) => {
      btn.onclick = () => {
        peApplyEditorCommand(btn.dataset.align, null);
        if (peEl("pe-align-menu")) peEl("pe-align-menu").style.display = "none";
      };
    });
    peBind("pe-ed-img-file", "onchange", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file || !peEl("pe-detail-editor")) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        peApplyEditorCommand("insertImage", ev.target.result);
        e.target.value = "";
      };
      reader.readAsDataURL(file);
    });

    if (!document.body.dataset.peEditorOutsideBound) {
      document.body.dataset.peEditorOutsideBound = "1";
      document.addEventListener("click", (e) => {
        if (!e.target.closest("#btn-pe-ed-color") && !e.target.closest("#pe-color-palette")) {
          if (peEl("pe-color-palette")) peEl("pe-color-palette").style.display = "none";
        }
        if (!e.target.closest("#btn-pe-ed-align") && !e.target.closest("#pe-align-menu")) {
          if (peEl("pe-align-menu")) peEl("pe-align-menu").style.display = "none";
        }
      });
    }
  }

  peBindEvents();

  window.openCampaignProductEdit = function openCampaignProductEdit(campId, prodId, options = {}) {
    const list = Array.isArray(window.campaigns) ? window.campaigns : [];
    const camp = list.find((c) => String(c.id) === String(campId));
    const prod = camp && (camp.products || []).find((p) => String(p.id) === String(prodId));
    if (!camp || !prod) {
      peToast("상품 정보를 찾을 수 없습니다.");
      return;
    }

    const editView = document.getElementById("camp-prod-edit-view");
    if (editView) {
      editView.classList.remove("hidden");
      editView.style.removeProperty("display");
      editView.style.removeProperty("visibility");
    }

    peCtx.campId = camp.id;
    peCtx.prodId = prod.id;
    peCtx.returnView = options.returnView || "form";

    try {
      const nextState = {
        ...(window.history.state || {}),
        peProdEditOpen: true,
        campId: camp.id,
        prodId: prod.id,
        returnView: peCtx.returnView
      };
      window.history.pushState(nextState, "", window.location.href);
    } catch (_) { }

    peFillForm(camp, prod);
    if (typeof peSyncFeaturePanels === "function") peSyncFeaturePanels();
    peShowView();
  };

  function peSortCampaignsNewestFirst() {
    const list = Array.isArray(window.campaigns)
      ? window.campaigns
      : (Array.isArray(window.state?.campaigns) ? window.state.campaigns : []);
    if (!Array.isArray(list) || list.length < 2) return;

    const getCreatedTime = (c) => {
      const raw = c.createdAt || c.created_at || c.registeredAt || c.regDate || c.timestamp;
      if (typeof raw === "number" && !Number.isNaN(raw)) return raw;
      if (raw) {
        const parsed = Date.parse(raw);
        if (!Number.isNaN(parsed)) return parsed;
      }
      const idStr = String(c.id || "");
      const tsMatch = idStr.match(/1[6789]\d{11}/);
      if (tsMatch) return Number(tsMatch[0]);
      return null;
    };

    const indexed = list.map((item, idx) => {
      const created = getCreatedTime(item);
      if (!item._peCreatedSeq) {
        item._peCreatedSeq = created !== null ? created : Date.now() - (list.length - idx) * 1000;
      }
      return { item, idx, seq: item._peCreatedSeq };
    });

    indexed.sort((a, b) => {
      if (b.seq !== a.seq) return b.seq - a.seq;
      return b.idx - a.idx;
    });

    list.splice(0, list.length, ...indexed.map((x) => x.item));
  }

  function peGetActiveCampaignForToolbar(el) {
    const list = Array.isArray(window.campaigns)
      ? window.campaigns
      : (Array.isArray(window.state?.campaigns) ? window.state.campaigns : []);
    const wrap = el?.closest("[data-camp-id], [data-campaign-id]");
    const campId = wrap?.dataset?.campId || wrap?.dataset?.campaignId || peCtx?.campId || window.currentCampaignId || window.editingCampaignId;
    if (campId) {
      const found = list.find((c) => String(c.id) === String(campId));
      if (found) return found;
    }
    return list[0] || { id: "default", name: "행사", pickupDate: new Date().toISOString().slice(0, 10), products: [] };
  }

  function peCollectCampaignOrderData(camp) {
    const rawOrders = Array.isArray(window.orders)
      ? window.orders
      : (Array.isArray(window.state?.orders)
        ? window.state.orders
        : (Array.isArray(camp?.orders) ? camp.orders : []));

    const campOrders = rawOrders.filter((ord) => {
      if (!ord) return false;
      if (camp?.id && ord.campaignId && String(ord.campaignId) !== String(camp.id)) return false;
      return true;
    });

    const products = Array.isArray(camp?.products) ? camp.products : [];
    const byProduct = new Map();
    products.forEach((p) => {
      byProduct.set(String(p.id || p.name), {
        prod: p,
        name: p.name || "상품",
        soldQty: Number(p.soldCount || p.sold || 0),
        customers: []
      });
    });

    const customerMap = new Map();

    campOrders.forEach((ord) => {
      const phoneDigits = String(ord.phone || ord.customerPhone || ord.tel || "").replace(/\D/g, "");
      const last4 = ord.phoneLast4 || ord.last4 || (phoneDigits.length >= 4 ? phoneDigits.slice(-4) : "-");
      const custName = ord.customerName || ord.name || ord.buyerName || ord.nickname || "고객";
      const custKey = `${custName}__${last4}`;

      if (!customerMap.has(custKey)) {
        customerMap.set(custKey, {
          customerName: custName,
          last4,
          items: [],
          totalQty: 0
        });
      }
      const custEntry = customerMap.get(custKey);

      const items = Array.isArray(ord.items) ? ord.items : (Array.isArray(ord.products) ? ord.products : []);
      if (items.length) {
        items.forEach((it) => {
          const qty = Number(it.qty || it.quantity || it.count || 1);
          const itemName = String(it.name || it.productName || "상품").trim();
          custEntry.items.push({ name: itemName, qty });
          custEntry.totalQty += qty;

          const matchedEntry = Array.from(byProduct.values()).find(
            (entry) =>
              (it.productId && entry.prod?.id && String(it.productId) === String(entry.prod.id)) ||
              String(entry.name).trim() === itemName
          );
          if (matchedEntry) {
            matchedEntry.customers.push({ customerName: custName, last4, qty });
            if (!items.some((x) => x._countedSold)) {
              matchedEntry.soldQty += qty;
            }
          }
        });
      } else {
        const qty = Number(ord.qty || ord.quantity || 1);
        const summaryName = String(ord.summary || ord.itemSummary || ord.productName || "주문 상품").trim();
        custEntry.items.push({ name: summaryName, qty });
        custEntry.totalQty += qty;
      }
    });

    return {
      byProduct: Array.from(byProduct.values()),
      customers: Array.from(customerMap.values())
    };
  }

  function pePrintStyledHtml(title, bodyHtml) {
    const printWin = window.open("", "_blank", "width=820,height=940");
    if (!printWin) {
      peToast("팝업 차단을 해제한 뒤 다시 눌러주세요.");
      return;
    }
    printWin.document.write(`
      <!DOCTYPE html>
      <html lang="ko">
      <head>
        <meta charset="UTF-8" />
        <title>${title}</title>
        <style>
          * { box-sizing: border-box; }
          body {
            font-family: 'Pretendard', 'Malgun Gothic', Arial, sans-serif;
            margin: 0;
            padding: 28px 32px;
            color: #0f172a;
            background: #ffffff;
          }
          .doc-topbar {
            display: flex;
            justify-content: space-between;
            font-size: 11px;
            color: #64748b;
            margin-bottom: 18px;
          }
          .doc-header {
            border-bottom: 2px solid #0f172a;
            padding-bottom: 14px;
            margin-bottom: 18px;
          }
          .doc-badge {
            display: inline-block;
            font-size: 10px;
            font-weight: 800;
            letter-spacing: 0.12em;
            color: #0f766e;
            background: #f0fdfa;
            border: 1px solid #99f6e4;
            padding: 3px 8px;
            border-radius: 6px;
            margin-bottom: 6px;
          }
          .doc-title {
            font-size: 22px;
            font-weight: 800;
            margin: 0 0 10px;
            color: #0f172a;
          }
          .meta-grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 8px;
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 10px;
            padding: 10px 14px;
            font-size: 12px;
          }
          .meta-label { color: #64748b; font-weight: 600; }
          .meta-val { color: #0f172a; font-weight: 700; margin-left: 4px; }
          .section-card {
            border: 1px solid #cbd5e1;
            border-radius: 12px;
            overflow: hidden;
            margin-bottom: 16px;
            break-inside: avoid;
          }
          .section-head {
            background: #0f172a;
            color: #ffffff;
            padding: 9px 14px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            font-size: 13px;
            font-weight: 700;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            font-size: 12.5px;
          }
          th {
            background: #f8fafc;
            color: #334155;
            font-weight: 700;
            padding: 9px 10px;
            border-bottom: 1px solid #cbd5e1;
            text-align: center;
          }
          td {
            padding: 8px 10px;
            border-bottom: 1px solid #e2e8f0;
            color: #0f172a;
            text-align: center;
            vertical-align: middle;
          }
          td.left, th.left { text-align: left; }
          tr.total-row td {
            background: #f0fdfa;
            font-weight: 800;
            color: #0f766e;
            border-top: 1.5px solid #0f766e;
          }
          .grid-3col {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 10px;
          }
          .mini-card {
            border: 1px solid #cbd5e1;
            border-radius: 10px;
            padding: 10px 12px;
            background: #ffffff;
            break-inside: avoid;
          }
          .mini-head {
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 1px dashed #cbd5e1;
            padding-bottom: 6px;
            margin-bottom: 6px;
            font-size: 12.5px;
            font-weight: 800;
          }
          .mini-item {
            font-size: 11.5px;
            color: #334155;
            padding: 3px 0;
            display: flex;
            justify-content: space-between;
            gap: 6px;
          }
          .check-box {
            display: inline-block;
            width: 14px;
            height: 14px;
            border: 1.5px solid #475569;
            border-radius: 3px;
          }
          @media print {
            body { padding: 10px 14px; }
          }
        </style>
      </head>
      <body>
        <div class="doc-topbar">
          <span>${new Date().toLocaleString("ko-KR")}</span>
          <span>${title}</span>
        </div>
        ${bodyHtml}
        <script>window.onload = () => { window.print(); };<\/script>
      </body>
      </html>
    `);
    printWin.document.close();
  }

  function peRunPickupFormat(camp, formatType) {
    const data = peCollectCampaignOrderData(camp);
    const campName = camp?.name || "행사";
    const pickupDate = camp?.pickupDate || camp?.date || "-";
    const headerHtml = `
      <div class="doc-header">
        <div class="doc-badge">JANGBOGI DONGCHEON · PICKUP SHEET</div>
        <h1 class="doc-title">${campName}</h1>
        <div class="meta-grid">
          <div><span class="meta-label">업체명</span><span class="meta-val">장보기좋은날 동천점</span></div>
          <div><span class="meta-label">수령일</span><span class="meta-val">${pickupDate}</span></div>
          <div><span class="meta-label">양식</span><span class="meta-val">${formatType}</span></div>
        </div>
      </div>
    `;

    if (formatType === "상품별 픽업리스트") {
      const blocks = data.byProduct.length
        ? data.byProduct
          .map((pEntry) => {
            const rowsHtml = pEntry.customers.length
              ? pEntry.customers
                .map(
                  (c) => `
                    <tr>
                      <td>${c.customerName}</td>
                      <td>${c.last4}</td>
                      <td><strong>${c.qty}</strong></td>
                      <td><span class="check-box"></span></td>
                    </tr>
                  `
                )
                .join("")
              : `<tr><td colspan="4" style="color:#64748b; padding:14px;">주문 고객 내역이 없습니다.</td></tr>`;

            return `
                <div class="section-card">
                  <div class="section-head">
                    <span>${pEntry.name}</span>
                    <span>판매 ${pEntry.soldQty}개 · 고객 ${pEntry.customers.length}명</span>
                  </div>
                  <table>
                    <thead>
                      <tr>
                        <th>고객명</th>
                        <th>뒷번호</th>
                        <th>주문수량</th>
                        <th>확인</th>
                      </tr>
                    </thead>
                    <tbody>${rowsHtml}</tbody>
                  </table>
                </div>
              `;
          })
          .join("")
        : `<div style="padding:24px; text-align:center; color:#64748b;">등록된 상품이 없습니다.</div>`;

      pePrintStyledHtml(`${campName} - 상품별 픽업리스트`, headerHtml + blocks);
      return;
    }

    if (formatType === "고객별 픽업리스트(3열)") {
      const cardsHtml = data.customers.length
        ? data.customers
          .map((cust) => {
            const lines = cust.items
              .map((it) => `<div class="mini-item"><span>${it.name}</span><strong>${it.qty}개</strong></div>`)
              .join("");
            return `
                <div class="mini-card">
                  <div class="mini-head">
                    <span>${cust.customerName} <small style="color:#64748b;">(${cust.last4})</small></span>
                    <span class="check-box"></span>
                  </div>
                  ${lines}
                </div>
              `;
          })
          .join("")
        : `<div style="padding:24px; text-align:center; color:#64748b;">고객 주문 내역이 없습니다.</div>`;

      pePrintStyledHtml(`${campName} - 고객별 픽업리스트(3열)`, headerHtml + `<div class="grid-3col">${cardsHtml}</div>`);
      return;
    }

    // 기본: 고객별 픽업리스트
    const custRowsHtml = data.customers.length
      ? data.customers
        .map((cust) => {
          const summary = cust.items.map((it) => `${it.name} (${it.qty}개)`).join(", ");
          return `
              <tr>
                <td><strong>${cust.customerName}</strong></td>
                <td>${cust.last4}</td>
                <td class="left">${summary}</td>
                <td><strong>${cust.totalQty}</strong></td>
                <td><span class="check-box"></span></td>
              </tr>
            `;
        })
        .join("")
      : `<tr><td colspan="5" style="color:#64748b; padding:18px;">고객 주문 내역이 없습니다.</td></tr>`;

    pePrintStyledHtml(
      `${campName} - 고객별 픽업리스트`,
      headerHtml +
      `
        <div class="section-card">
          <table>
            <thead>
              <tr>
                <th>고객명</th>
                <th>뒷번호</th>
                <th class="left">주문내역</th>
                <th>총수량</th>
                <th>확인</th>
              </tr>
            </thead>
            <tbody>${custRowsHtml}</tbody>
          </table>
        </div>
      `
    );
  }

  function peOpenPickupFormatModal(camp) {
    let modal = peEl("pe-pickup-format-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "pe-pickup-format-modal";
      modal.className = "pe-modal-backdrop";
      modal.style.alignItems = "flex-end";
      modal.innerHTML = `
        <div class="pe-modal-box" style="max-width:440px; border-radius:22px 22px 0 0; padding:22px 20px 26px;">
          <div style="width:42px; height:4px; border-radius:999px; background:#cbd5e1; margin:0 auto 14px;"></div>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
            <strong style="font-size:17px; font-weight:800; color:#0f172a;">픽업리스트 양식 선택</strong>
            <button type="button" id="pe-pf-close-x" style="border:none; background:#f1f5f9; width:32px; height:32px; border-radius:999px; font-size:16px; color:#334155; cursor:pointer;">✕</button>
          </div>
          <div id="pe-pf-camp-sub" style="font-size:12px; color:#64748b; margin-bottom:16px;"></div>
          <div style="display:flex; flex-direction:column; gap:10px;">
            <button type="button" data-pf-type="상품별 픽업리스트" style="width:100%; padding:13px 16px; border:1.5px solid #cbd5e1; border-radius:14px; background:#ffffff; color:#0f172a; font-size:14px; font-weight:700; cursor:pointer; transition:all 0.15s ease;">
              상품별 픽업리스트
            </button>
            <button type="button" data-pf-type="고객별 픽업리스트" style="width:100%; padding:13px 16px; border:1.5px solid #cbd5e1; border-radius:14px; background:#ffffff; color:#0f172a; font-size:14px; font-weight:700; cursor:pointer; transition:all 0.15s ease;">
              고객별 픽업리스트
            </button>
            <button type="button" data-pf-type="고객별 픽업리스트(3열)" style="width:100%; padding:13px 16px; border:1.5px solid #0f766e; border-radius:14px; background:#f0fdfa; color:#0f766e; font-size:14px; font-weight:800; cursor:pointer; transition:all 0.15s ease;">
              고객별 픽업리스트(3열)
            </button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
    }

    const subEl = peEl("pe-pf-camp-sub");
    if (subEl) {
      subEl.textContent = `${camp?.name || "행사"} · 장보기좋은날 동천점`;
    }

    const closeModal = () => {
      modal.classList.remove("open");
      modal.style.display = "none";
    };

    if (peEl("pe-pf-close-x")) peEl("pe-pf-close-x").onclick = closeModal;
    modal.onclick = (e) => {
      if (e.target === modal) closeModal();
    };

    modal.querySelectorAll("button[data-pf-type]").forEach((btn) => {
      btn.onclick = () => {
        const typeName = btn.dataset.pfType;
        closeModal();
        peRunPickupFormat(camp, typeName);
      };
    });

    modal.classList.add("open");
    modal.style.display = "flex";
    modal.style.zIndex = "100000";
  }

  function pePrintSalesSlip(camp) {
    const data = peCollectCampaignOrderData(camp);
    const campName = camp?.name || "행사";
    const pickupDate = camp?.pickupDate || camp?.date || "-";
    const totalSold = data.byProduct.reduce((sum, item) => sum + Number(item.soldQty || 0), 0);

    const rowsHtml = data.byProduct.length
      ? data.byProduct
        .map(
          (item) => `
          <tr>
            <td class="left">${item.name}</td>
            <td style="text-align:right; font-weight:700;">${Number(item.soldQty || 0)}</td>
          </tr>
        `
        )
        .join("")
      : `<tr><td colspan="2" style="color:#64748b; padding:16px;">등록된 메뉴가 없습니다.</td></tr>`;

    const slipHtml = `
      <div style="max-width:620px; margin:0 auto;">
        <div class="doc-header" style="text-align:center; border-bottom:2px solid #0f172a;">
          <div class="doc-badge">SALES SLIP · 판매전표</div>
          <h1 class="doc-title" style="margin-bottom:4px;">장보기좋은날 동천점 판매전표</h1>
          <div style="font-size:12px; color:#64748b;">행사 정산 및 현장 준비 확인용 전표</div>
        </div>

        <div style="background:#f8fafc; border:1px solid #cbd5e1; border-radius:12px; padding:14px 16px; margin-bottom:18px; font-size:13px; line-height:1.7;">
          <div><strong style="color:#475569; display:inline-block; width:72px;">업체명:</strong> <strong>장보기좋은날 동천점</strong></div>
          <div><strong style="color:#475569; display:inline-block; width:72px;">행사명:</strong> <strong>${campName}</strong></div>
          <div><strong style="color:#475569; display:inline-block; width:72px;">수령일:</strong> <strong>${pickupDate}</strong></div>
        </div>

        <div class="section-card">
          <table>
            <thead>
              <tr>
                <th class="left">메뉴명</th>
                <th style="text-align:right; width:110px;">판매수량</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
              <tr class="total-row">
                <td class="left">합계</td>
                <td style="text-align:right; font-size:14px;">${totalSold}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `;

    pePrintStyledHtml(`${campName} - 판매전표`, slipHtml);
  }

  function peFindProductContextFromElement(el) {
    const list = Array.isArray(window.campaigns)
      ? window.campaigns
      : (Array.isArray(window.state?.campaigns) ? window.state.campaigns : []);

    const card = el.closest(
      "[data-prod-id], [data-product-id], .camp-prod-card, .prod-item, .product-card, .campaign-product-item, li, .card, tr"
    );

    let prodId =
      el.dataset.prodId ||
      el.dataset.productId ||
      el.dataset.id ||
      card?.dataset?.prodId ||
      card?.dataset?.productId ||
      card?.dataset?.id ||
      peCtx?.prodId;

    let campId =
      el.dataset.campId ||
      el.dataset.campaignId ||
      card?.dataset?.campId ||
      card?.dataset?.campaignId ||
      peCtx?.campId;

    let foundCamp = null;
    let foundProd = null;

    if (campId) {
      foundCamp = list.find((c) => String(c.id) === String(campId)) || null;
    }
    if (foundCamp && prodId) {
      foundProd = (foundCamp.products || []).find((p) => String(p.id) === String(prodId)) || null;
    }

    if (!foundProd && prodId) {
      for (const c of list) {
        const p = (c.products || []).find((item) => String(item.id) === String(prodId));
        if (p) {
          foundCamp = c;
          foundProd = p;
          break;
        }
      }
    }

    if (!foundProd && card) {
      const cardText = card.textContent || "";
      for (const c of list) {
        for (const p of c.products || []) {
          const pName = String(p.name || "").trim();
          if (pName && cardText.includes(pName)) {
            foundCamp = c;
            foundProd = p;
            break;
          }
        }
        if (foundProd) break;
      }
    }

    if (!foundCamp && list.length) {
      foundCamp = list[0];
    }
    if (!foundProd && foundCamp && Array.isArray(foundCamp.products) && foundCamp.products.length) {
      foundProd = foundCamp.products[0];
    }

    return { camp: foundCamp, prod: foundProd };
  }

  function peExtractProductOrders(camp, prod) {
    const rawOrders = Array.isArray(window.orders)
      ? window.orders
      : (Array.isArray(window.state?.orders)
        ? window.state.orders
        : (Array.isArray(camp?.orders) ? camp.orders : []));

    const rows = [];
    rawOrders.forEach((ord) => {
      if (!ord) return;
      if (camp?.id && ord.campaignId && String(ord.campaignId) !== String(camp.id)) return;
      const items = Array.isArray(ord.items) ? ord.items : (Array.isArray(ord.products) ? ord.products : []);
      const matched = items.filter(
        (it) =>
          (prod?.id && String(it.productId || it.prodId || it.id) === String(prod.id)) ||
          (prod?.name && String(it.name || it.productName || "").trim() === String(prod.name).trim())
      );

      if (matched.length) {
        const qty = matched.reduce((sum, it) => sum + Number(it.qty || it.quantity || it.count || 1), 0);
        const phoneDigits = String(ord.phone || ord.customerPhone || ord.tel || "").replace(/\D/g, "");
        const last4 = ord.phoneLast4 || ord.last4 || (phoneDigits.length >= 4 ? phoneDigits.slice(-4) : "-");
        rows.push({
          customerName: ord.customerName || ord.name || ord.buyerName || ord.nickname || "고객",
          last4,
          qty
        });
      } else if (
        prod?.name &&
        String(ord.summary || ord.itemSummary || ord.productName || "").includes(String(prod.name).trim())
      ) {
        const phoneDigits = String(ord.phone || ord.customerPhone || "").replace(/\D/g, "");
        const last4 = ord.phoneLast4 || (phoneDigits.length >= 4 ? phoneDigits.slice(-4) : "-");
        rows.push({
          customerName: ord.customerName || ord.name || ord.buyerName || "고객",
          last4,
          qty: Number(ord.qty || ord.quantity || 1)
        });
      }
    });
    return rows;
  }

  function peOpenProductPickupModal(camp, prod) {
    if (!prod) {
      peToast("상품 정보를 찾지 못했습니다.");
      return;
    }

    const rows = peExtractProductOrders(camp, prod);
    const totalQty = rows.reduce((sum, r) => sum + Number(r.qty || 0), 0);
    const campDate = camp?.pickupDate || camp?.date || new Date().toISOString().slice(0, 10);
    const titleText = `${camp?.name ? `${camp.name} · ` : ""}${prod.name || "상품"}`;

    let modal = peEl("pe-prod-pickup-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "pe-prod-pickup-modal";
      modal.className = "pe-modal-backdrop";
      modal.innerHTML = `
        <div class="pe-modal-box" style="max-width:540px; max-height:86vh; display:flex; flex-direction:column; gap:14px; padding:20px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; border-bottom:1px solid #e2e8f0; padding-bottom:12px;">
            <div>
              <div style="font-size:11px; font-weight:700; letter-spacing:0.06em; color:#0f766e;">PICKUP CUSTOMER LIST</div>
              <div id="pe-pickup-modal-title" style="font-size:17px; font-weight:800; color:#0f172a; margin-top:2px;"></div>
              <div id="pe-pickup-modal-meta" style="font-size:12px; color:#64748b; margin-top:4px;"></div>
            </div>
            <button type="button" id="pe-pickup-modal-x" style="border:none; background:#f1f5f9; width:34px; height:34px; border-radius:999px; font-size:16px; color:#334155; cursor:pointer;">✕</button>
          </div>
          <div id="pe-pickup-table-wrap" style="overflow-y:auto; border:1px solid #e2e8f0; border-radius:12px; background:#ffffff;"></div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; padding-top:4px;">
            <button type="button" id="pe-pickup-modal-close" style="padding:11px; border:1px solid #cbd5e1; border-radius:12px; background:#f8fafc; color:#334155; font-size:13px; font-weight:700; cursor:pointer;">닫기</button>
            <button type="button" id="pe-pickup-modal-print" style="padding:11px; border:none; border-radius:12px; background:linear-gradient(135deg,#0f766e 0%,#0d9488 100%); color:#ffffff; font-size:13px; font-weight:700; cursor:pointer; box-shadow:0 4px 12px rgba(13,148,136,0.22);">픽업리스트 인쇄</button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
    }

    const titleEl = peEl("pe-pickup-modal-title");
    const metaEl = peEl("pe-pickup-modal-meta");
    const wrapEl = peEl("pe-pickup-table-wrap");

    if (titleEl) titleEl.textContent = titleText;
    if (metaEl) metaEl.textContent = `장보기좋은날 동천점 · 행사일 ${campDate} · 총 ${rows.length}명 / ${totalQty}개`;

    if (wrapEl) {
      if (!rows.length) {
        wrapEl.innerHTML = `
          <div style="padding:36px 16px; text-align:center; color:#64748b; font-size:13px;">
            해당 상품을 주문한 고객 내역이 아직 없습니다.
          </div>
        `;
      } else {
        wrapEl.innerHTML = `
          <table style="width:100%; border-collapse:collapse; font-size:13px; text-align:center;">
            <thead>
              <tr style="background:#f8fafc; color:#334155; border-bottom:1px solid #e2e8f0;">
                <th style="padding:10px 8px; font-weight:700;">고객명</th>
                <th style="padding:10px 8px; font-weight:700;">뒷번호</th>
                <th style="padding:10px 8px; font-weight:700;">주문수량</th>
                <th style="padding:10px 8px; font-weight:700;">확인</th>
              </tr>
            </thead>
            <tbody>
              ${rows
            .map(
              (r) => `
                <tr style="border-bottom:1px solid #f1f5f9;">
                  <td style="padding:10px 8px; font-weight:600; color:#0f172a;">${String(r.customerName)}</td>
                  <td style="padding:10px 8px; color:#475569; font-variant-numeric:tabular-nums;">${String(r.last4)}</td>
                  <td style="padding:10px 8px; font-weight:700; color:#0f766e;">${Number(r.qty)}</td>
                  <td style="padding:10px 8px;"><input type="checkbox" style="width:16px; height:16px; accent-color:#0f766e; cursor:pointer;" /></td>
                </tr>
              `
            )
            .join("")}
            </tbody>
          </table>
        `;
      }
    }

    const close = () => {
      modal.classList.remove("open");
      modal.style.display = "none";
    };

    if (peEl("pe-pickup-modal-x")) peEl("pe-pickup-modal-x").onclick = close;
    if (peEl("pe-pickup-modal-close")) peEl("pe-pickup-modal-close").onclick = close;
    modal.onclick = (e) => {
      if (e.target === modal) close();
    };

    if (peEl("pe-pickup-modal-print")) {
      peEl("pe-pickup-modal-print").onclick = () => {
        const tableRowsHtml = rows.length
          ? rows
            .map(
              (r) => `
              <tr>
                <td>${String(r.customerName)}</td>
                <td>${String(r.last4)}</td>
                <td>${Number(r.qty)}</td>
                <td><span class="check-box"></span></td>
              </tr>
            `
            )
            .join("")
          : `<tr><td colspan="4" style="padding:24px; color:#64748b;">주문 내역이 없습니다.</td></tr>`;

        pePrintStyledHtml(
          `픽업 리스트 - ${prod.name || "상품"}`,
          `
            <div class="doc-header">
              <div class="doc-badge">PICKUP LIST</div>
              <h1 class="doc-title">${prod.name || "상품"}</h1>
              <div class="meta-grid">
                <div><span class="meta-label">업체명</span><span class="meta-val">장보기좋은날 동천점</span></div>
                <div><span class="meta-label">행사일</span><span class="meta-val">${campDate}</span></div>
                <div><span class="meta-label">현황</span><span class="meta-val">${rows.length}명 / ${totalQty}개</span></div>
              </div>
            </div>
            <div class="section-card">
              <table>
                <thead>
                  <tr>
                    <th>고객명</th>
                    <th>뒷번호</th>
                    <th>주문수량</th>
                    <th>확인</th>
                  </tr>
                </thead>
                <tbody>${tableRowsHtml}</tbody>
              </table>
            </div>
          `
        );
      };
    }

    modal.classList.add("open");
    modal.style.display = "flex";
    modal.style.zIndex = "100000";
  }

  function peGetRealCategories(prod) {
    const names = [];
    const pushName = (val) => {
      const s = String(val || "").trim();
      if (s && !names.includes(s)) names.push(s);
    };

    const catSources = [
      window.categories,
      window.state?.categories,
      window.appState?.categories,
      window.storeCategories
    ];
    catSources.forEach((src) => {
      if (Array.isArray(src)) {
        src.forEach((item) => {
          if (typeof item === "string") pushName(item);
          else if (item && typeof item === "object") {
            pushName(item.name || item.title || item.label || item.category);
          }
        });
      }
    });

    const editCatSelect = document.querySelector(
      "#camp-prod-edit-view select[id*='cat'], #camp-prod-edit-view select[name*='cat'], #pe-category"
    );
    if (editCatSelect && editCatSelect.options) {
      Array.from(editCatSelect.options).forEach((opt) => {
        pushName(opt.value || opt.textContent);
      });
    }

    pushName(prod?.category);
    if (!names.length) pushName("오늘공구");
    return names;
  }

  function peOpenQuickEditSheet(camp, prod) {
    if (!camp || !prod) {
      peToast("상품 정보를 찾지 못했습니다.");
      return;
    }

    let sheet = peEl("pe-quick-edit-backdrop");
    if (!sheet) {
      sheet = document.createElement("div");
      sheet.id = "pe-quick-edit-backdrop";
      sheet.className = "pe-modal-backdrop";
      sheet.style.alignItems = "flex-end";
      sheet.innerHTML = `
        <div class="pe-modal-box" style="max-width:480px; border-radius:20px 20px 0 0; padding:18px 20px 24px; max-height:90vh; overflow-y:auto;">
          <div style="width:42px; height:4px; border-radius:999px; background:#cbd5e1; margin:0 auto 14px;"></div>
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:14px;">
            <div style="display:flex; gap:12px; align-items:center; min-width:0;">
              <img id="pe-qe-thumb" src="" alt="" style="width:52px; height:52px; border-radius:12px; object-fit:cover; border:1px solid #e2e8f0; background:#f8fafc; flex-shrink:0;" />
              <div style="min-width:0;">
                <div id="pe-qe-title" style="font-size:15px; font-weight:800; color:#0f172a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;"></div>
                <div id="pe-qe-sub" style="font-size:12px; color:#64748b; margin-top:2px;"></div>
              </div>
            </div>
            <button type="button" id="pe-qe-close-x" style="border:none; background:#f1f5f9; width:32px; height:32px; border-radius:999px; font-size:16px; color:#334155; cursor:pointer; flex-shrink:0;">✕</button>
          </div>

          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:14px;">
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button type="button" id="pe-qe-copy-link" style="padding:7px 12px; border:none; border-radius:9px; background:#facc15; color:#1e293b; font-size:12px; font-weight:700; cursor:pointer;">상품링크 복사</button>
              <button type="button" id="pe-qe-copy-pitch" style="padding:7px 12px; border:none; border-radius:9px; background:#2563eb; color:#ffffff; font-size:12px; font-weight:700; cursor:pointer;">판매문구 복사</button>
            </div>
            <button type="button" id="pe-qe-full-edit" style="border:none; background:transparent; color:#2563eb; font-size:12px; font-weight:700; cursor:pointer; padding:4px 2px;">전체 수정 &gt;</button>
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:14px;">
            <button type="button" id="pe-qe-btn-hide" style="padding:11px 10px; border:1.5px solid #e2e8f0; border-radius:12px; background:#ffffff; cursor:pointer; text-align:center;">
              <div id="pe-qe-hide-label" style="font-size:13px; font-weight:800; color:#d97706;">숨기기</div>
              <div style="font-size:11px; color:#64748b; margin-top:2px;">고객에게 안 보이게</div>
            </button>
            <button type="button" id="pe-qe-btn-soldout" style="padding:11px 10px; border:1.5px solid #e2e8f0; border-radius:12px; background:#ffffff; cursor:pointer; text-align:center;">
              <div id="pe-qe-soldout-label" style="font-size:13px; font-weight:800; color:#e11d48;">품절 중</div>
              <div style="font-size:11px; color:#64748b; margin-top:2px;">재고를 늘리면 판매 재개</div>
            </button>
          </div>

          <div style="display:flex; flex-direction:column; gap:11px; margin-bottom:16px;">
            <div>
              <label style="display:block; font-size:12px; font-weight:700; color:#334155; margin-bottom:4px;">가격</label>
              <input type="number" id="pe-qe-price" style="width:100%; padding:10px 12px; border:1px solid #cbd5e1; border-radius:10px; background:#f8fafc; font-size:14px; font-weight:700;" />
            </div>

            <div>
              <label style="display:block; font-size:12px; font-weight:700; color:#334155; margin-bottom:4px;">판매재고</label>
              <div style="display:grid; grid-template-columns:46px 1fr 46px; gap:8px; align-items:center;">
                <button type="button" id="pe-qe-stock-minus" style="height:42px; border:1px solid #cbd5e1; border-radius:10px; background:#ffffff; font-size:18px; font-weight:700; color:#334155; cursor:pointer;">-</button>
                <input type="number" id="pe-qe-stock" style="width:100%; height:42px; text-align:center; border:1px solid #cbd5e1; border-radius:10px; background:#f8fafc; font-size:15px; font-weight:800;" />
                <button type="button" id="pe-qe-stock-plus" style="height:42px; border:1px solid #cbd5e1; border-radius:10px; background:#ffffff; font-size:18px; font-weight:700; color:#334155; cursor:pointer;">+</button>
              </div>
              <div id="pe-qe-stock-meta" style="font-size:11px; color:#64748b; margin-top:4px;"></div>
            </div>

            <div>
              <label style="display:block; font-size:12px; font-weight:700; color:#334155; margin-bottom:4px;">상품명</label>
              <input type="text" id="pe-qe-name" style="width:100%; padding:10px 12px; border:1px solid #cbd5e1; border-radius:10px; background:#f8fafc; font-size:14px; font-weight:600;" />
            </div>

            <div>
              <label style="display:block; font-size:12px; font-weight:700; color:#334155; margin-bottom:4px;">카테고리</label>
              <select id="pe-qe-category" style="width:100%; padding:10px 12px; border:1px solid #cbd5e1; border-radius:10px; background:#f8fafc; font-size:14px; font-weight:600;"></select>
            </div>
          </div>

          <button type="button" id="pe-qe-save-btn" style="width:100%; padding:12px; border:none; border-radius:12px; background:linear-gradient(135deg,#0f766e 0%,#0d9488 100%); color:#ffffff; font-size:14px; font-weight:800; cursor:pointer; box-shadow:0 6px 16px rgba(13,148,136,0.24);">저장</button>
          <div style="text-align:center; font-size:11px; color:#94a3b8; margin-top:8px;">숨기기·품절처리는 누르면 바로 반영돼요</div>
        </div>
      `;
      document.body.appendChild(sheet);
    }

    const stateDraft = {
      hidden: !!prod.hidden,
      soldOut: !!prod.soldOut
    };

    const categories = peGetRealCategories(prod);
    const thumbEl = peEl("pe-qe-thumb");
    const titleEl = peEl("pe-qe-title");
    const subEl = peEl("pe-qe-sub");
    const priceEl = peEl("pe-qe-price");
    const stockEl = peEl("pe-qe-stock");
    const stockMetaEl = peEl("pe-qe-stock-meta");
    const nameEl = peEl("pe-qe-name");
    const catEl = peEl("pe-qe-category");
    const hideBtn = peEl("pe-qe-btn-hide");
    const hideLabel = peEl("pe-qe-hide-label");
    const soldoutBtn = peEl("pe-qe-btn-soldout");
    const soldoutLabel = peEl("pe-qe-soldout-label");

    if (thumbEl) {
      thumbEl.src = prod.image || prod.img || "";
      thumbEl.style.display = thumbEl.src ? "block" : "none";
    }
    if (titleEl) titleEl.textContent = prod.name || "상품명 없음";
    if (subEl) subEl.textContent = `${prod.category || categories[0]} · ${Number(prod.price || 0).toLocaleString()}원`;
    if (priceEl) priceEl.value = prod.price ?? 0;
    if (stockEl) stockEl.value = prod.stock ?? 0;
    if (nameEl) nameEl.value = prod.name || "";

    if (catEl) {
      catEl.innerHTML = categories
        .map((c) => `<option value="${String(c).replace(/"/g, "&quot;")}">${String(c)}</option>`)
        .join("");
      catEl.value = prod.category && categories.includes(prod.category) ? prod.category : categories[0];
    }

    const syncStatusButtonsAndStock = () => {
      const soldCnt = Number(prod.soldCount || prod.sold || 0);
      const curStock = Number(stockEl?.value || 0);
      if (stockMetaEl) {
        stockMetaEl.textContent = `판매 ${soldCnt}개 · 남은 재고 ${Math.max(0, curStock)}개`;
      }
      if (hideBtn && hideLabel) {
        hideLabel.textContent = stateDraft.hidden ? "노출 중 (숨김해제)" : "숨기기";
        hideBtn.style.borderColor = stateDraft.hidden ? "#d97706" : "#e2e8f0";
        hideBtn.style.background = stateDraft.hidden ? "#fef3c7" : "#ffffff";
      }
      if (soldoutBtn && soldoutLabel) {
        soldoutLabel.textContent = stateDraft.soldOut ? "품절 중 (재개하기)" : "품절 중";
        soldoutBtn.style.borderColor = stateDraft.soldOut ? "#e11d48" : "#e2e8f0";
        soldoutBtn.style.background = stateDraft.soldOut ? "#ffe4e6" : "#ffffff";
      }
    };

    syncStatusButtonsAndStock();

    const closeSheet = () => {
      sheet.classList.remove("open");
      sheet.style.display = "none";
    };

    if (peEl("pe-qe-close-x")) peEl("pe-qe-close-x").onclick = closeSheet;
    sheet.onclick = (e) => {
      if (e.target === sheet) closeSheet();
    };

    if (peEl("pe-qe-stock-minus")) {
      peEl("pe-qe-stock-minus").onclick = () => {
        const next = Math.max(0, Number(stockEl?.value || 0) - 1);
        if (stockEl) stockEl.value = String(next);
        syncStatusButtonsAndStock();
      };
    }

    if (peEl("pe-qe-stock-plus")) {
      peEl("pe-qe-stock-plus").onclick = () => {
        const next = Number(stockEl?.value || 0) + 1;
        if (stockEl) stockEl.value = String(next);
        if (next > 0 && stateDraft.soldOut) {
          stateDraft.soldOut = false;
        }
        syncStatusButtonsAndStock();
      };
    }

    if (stockEl) {
      stockEl.oninput = syncStatusButtonsAndStock;
    }

    if (hideBtn) {
      hideBtn.onclick = async () => {
        stateDraft.hidden = !stateDraft.hidden;
        prod.hidden = stateDraft.hidden;
        syncStatusButtonsAndStock();
        if (typeof peSaveProd === "function") {
          try { await peSaveProd(camp.id, prod); } catch (_) { }
        }
        peToast(stateDraft.hidden ? "상품이 숨김 처리되었습니다." : "상품이 노출 상태로 변경되었습니다.");
      };
    }

    if (soldoutBtn) {
      soldoutBtn.onclick = async () => {
        stateDraft.soldOut = !stateDraft.soldOut;
        prod.soldOut = stateDraft.soldOut;
        syncStatusButtonsAndStock();
        if (typeof peSaveProd === "function") {
          try { await peSaveProd(camp.id, prod); } catch (_) { }
        }
        peToast(stateDraft.soldOut ? "품절 상태로 변경되었습니다." : "판매가 재개되었습니다.");
      };
    }

    if (peEl("pe-qe-copy-link")) {
      peEl("pe-qe-copy-link").onclick = async () => {
        const linkText = `${window.location.origin}/?camp=${encodeURIComponent(camp.id)}&prod=${encodeURIComponent(prod.id)}`;
        try { await navigator.clipboard.writeText(linkText); } catch (_) { }
        peToast("상품링크가 복사되었습니다.");
      };
    }

    if (peEl("pe-qe-copy-pitch")) {
      peEl("pe-qe-copy-pitch").onclick = async () => {
        const pitchText = `[${prod.name}] ${Number(priceEl?.value ?? prod.price ?? 0).toLocaleString()}원`;
        try { await navigator.clipboard.writeText(pitchText); } catch (_) { }
        peToast("판매문구가 복사되었습니다.");
      };
    }

    if (peEl("pe-qe-full-edit")) {
      peEl("pe-qe-full-edit").onclick = () => {
        if (catEl && catEl.value) {
          prod.category = catEl.value;
        }
        closeSheet();
        window.openCampaignProductEdit(camp.id, prod.id, { returnView: "form" });
      };
    }

    if (peEl("pe-qe-save-btn")) {
      peEl("pe-qe-save-btn").onclick = async () => {
        prod.price = Number(priceEl?.value ?? prod.price ?? 0);
        prod.stock = Number(stockEl?.value ?? prod.stock ?? 0);
        prod.name = String(nameEl?.value ?? prod.name ?? "").trim() || prod.name;
        prod.category = String(catEl?.value ?? prod.category ?? categories[0]);
        prod.hidden = stateDraft.hidden;
        prod.soldOut = stateDraft.soldOut;

        if (typeof peSaveProd === "function") {
          try { await peSaveProd(camp.id, prod); } catch (_) { }
        }
        [window.renderCampaigns, window.renderCampaignList, window.campRenderList].forEach((fn) => {
          if (typeof fn === "function") {
            try { fn(); } catch (_) { }
          }
        });
        closeSheet();
        peToast("상품 정보가 저장되었습니다.");
      };
    }

    sheet.classList.add("open");
    sheet.style.display = "flex";
    sheet.style.zIndex = "100000";
  }

  if (!document.body.dataset.peSafetyDelegationBound) {
    document.body.dataset.peSafetyDelegationBound = "1";

    const hideProdEditView = () => {
      const editView = document.getElementById("camp-prod-edit-view");
      if (!editView) return;
      editView.classList.add("hidden");
      editView.classList.remove("is-active", "active", "open");
      editView.style.setProperty("display", "none", "important");
      editView.style.setProperty("visibility", "hidden", "important");
    };

    const handleBackToCampaignForm = () => {
      const editView = document.getElementById("camp-prod-edit-view");
      const isEditVisible =
        !!editView &&
        editView.style.display !== "none" &&
        !editView.classList.contains("hidden");

      const hadProdEditState = !!(
        isEditVisible ||
        window.history.state?.peProdEditOpen ||
        (typeof peCtx !== "undefined" && peCtx?.prodId)
      );

      hideProdEditView();

      if (!hadProdEditState) return;

      const targetView = (typeof peCtx !== "undefined" && peCtx?.returnView) || "form";
      const targetCampId = typeof peCtx !== "undefined" ? peCtx?.campId : null;

      if (typeof peCtx !== "undefined") {
        peCtx.prodId = null;
      }

      const restoreFns = [
        () => typeof window.openCampaignForm === "function" && targetCampId && window.openCampaignForm(targetCampId),
        () => typeof window.editCampaign === "function" && targetCampId && window.editCampaign(targetCampId),
        () => typeof window.openCampaignDetail === "function" && targetCampId && window.openCampaignDetail(targetCampId),
        () => typeof window.switchAdminView === "function" && window.switchAdminView(targetView),
        () => typeof window.showView === "function" && window.showView(targetView)
      ];

      for (const fn of restoreFns) {
        try {
          if (fn()) break;
        } catch (_) { }
      }
    };

    const refreshCampaignListIfVisible = () => {
      peSortCampaignsNewestFirst();
      const renderFns = [
        window.renderCampaigns,
        window.renderCampaignList,
        window.campRenderList,
        typeof renderCampaigns === "function" ? renderCampaigns : null
      ].filter((fn) => typeof fn === "function");
      renderFns.forEach((fn) => {
        try { fn(); } catch (_) { }
      });
    };

    document.addEventListener("click", (e) => {
      const campBtn = e.target.closest("#btn-prod-change-camp");
      if (campBtn) {
        e.preventDefault();
        peOpenCampChangeModal();
        return;
      }

      const actionBtn = e.target.closest("button, a, [role='button']");
      if (actionBtn) {
        const label = (actionBtn.textContent || "").replace(/\s+/g, "").trim();
        const isInsideProdCard = !!actionBtn.closest(
          "[data-prod-id], [data-product-id], .camp-prod-card, .prod-item, .product-card, .campaign-product-item, .card"
        );

        if (label === "판매전표출력") {
          e.preventDefault();
          e.stopPropagation();
          const camp = peGetActiveCampaignForToolbar(actionBtn);
          pePrintSalesSlip(camp);
          return;
        }

        if (label === "픽업리스트" && !isInsideProdCard) {
          e.preventDefault();
          e.stopPropagation();
          const camp = peGetActiveCampaignForToolbar(actionBtn);
          peOpenPickupFormatModal(camp);
          return;
        }

        if (label === "픽업리스트" && isInsideProdCard) {
          e.preventDefault();
          e.stopPropagation();
          const { camp, prod } = peFindProductContextFromElement(actionBtn);
          peOpenProductPickupModal(camp, prod);
          return;
        }

        if (label === "빠른수정" && isInsideProdCard) {
          e.preventDefault();
          e.stopPropagation();
          const { camp, prod } = peFindProductContextFromElement(actionBtn);
          peOpenQuickEditSheet(camp, prod);
          return;
        }
      }

      const isInsideProdEdit = e.target.closest("#camp-prod-edit-view");
      const isProdEditTrigger = e.target.closest(
        "[id*='prod-edit'], [data-action*='prod-edit'], .btn-edit-prod, .btn-prod-edit"
      );

      const isHeaderBrand = e.target.closest(
        "header .brand, header .logo, .admin-topbar .brand, .admin-topbar .logo, .header-title, .brand-title, [data-go='dashboard'], [data-view='dashboard']"
      ) || (
          e.target.closest("header, .admin-topbar") &&
          !e.target.closest("#btn-open-chat, .open-chat-btn, button.drawer-toggle, #btn-drawer") &&
          (e.target.textContent || "").includes("장보기좋은날")
        );

      const isNavOrOtherView = e.target.closest(
        "button, a, [role='button'], .nav-item, .menu-item, .drawer-item, [data-view], #btn-new-campaign, .btn-edit-campaign, #btn-prod-edit-back"
      );

      if (!isInsideProdEdit && !isProdEditTrigger && (isHeaderBrand || isNavOrOtherView)) {
        hideProdEditView();
      }

      const saveOrNavBtn = e.target.closest("button, a");
      if (saveOrNavBtn) {
        const txt = (saveOrNavBtn.textContent || "").trim();
        if (txt.includes("저장") || txt.includes("등록") || txt.includes("행사") || saveOrNavBtn.id === "btn-new-campaign") {
          setTimeout(refreshCampaignListIfVisible, 150);
        }
      }
    }, true);

    document.addEventListener("change", (e) => {
      if (e.target && e.target.id === "pe-unlimited-stock") {
        peSyncUnlimitedStockUI();
      }
    });

    window.addEventListener("popstate", handleBackToCampaignForm);
    window.addEventListener("hashchange", hideProdEditView);
    window.addEventListener("pageshow", hideProdEditView);

    setTimeout(refreshCampaignListIfVisible, 250);
  }
})();

/* ============================================================================
 * [PATCH] 행사상품 프리셋 추가 + 중복 안내 + 선택 삭제 + 커스텀 팝업 (v3)
 * ============================================================================ */
(function () {
  const SELECTED_PRESET_IDS = new Set();
  const SELECTED_CAMP_PROD_KEYS = new Set();
  let ACTIVE_CAMPAIGN_ID = "";
  let TRIGGER_ADD_BTN = null;
  let ADDED_CAMP_PRODUCTS = [];

  // --------------------------------------------------------------------------
  // 1. 고급 커스텀 알림/확인 팝업 (시스템 alert / confirm 미사용)
  // --------------------------------------------------------------------------
  function ensureCustomDialogStyles() {
    if (document.getElementById("customLuxuryDialogStyle")) return;
    const style = document.createElement("style");
    style.id = "customLuxuryDialogStyle";
    style.textContent = `
      .cld-backdrop {
        position: fixed; inset: 0; z-index: 99999;
        background: rgba(15, 23, 42, 0.52);
        backdrop-filter: blur(4px);
        display: none; align-items: center; justify-content: center;
        padding: 16px;
        font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif;
      }
      .cld-backdrop.open { display: flex; }
      .cld-box {
        width: 100%; max-width: 360px;
        background: #ffffff; border: 1px solid #e2e8f0;
        border-radius: 20px; padding: 22px 20px 18px;
        box-shadow: 0 24px 60px rgba(15, 23, 42, 0.25);
        animation: cldPop 0.16s ease-out;
      }
      @keyframes cldPop {
        from { opacity: 0; transform: translateY(8px) scale(0.98); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .cld-title { font-size: 16px; font-weight: 800; color: #0f172a; margin: 0 0 6px; }
      .cld-desc { font-size: 13px; line-height: 1.5; color: #475569; margin: 0 0 18px; white-space: pre-line; }
      .cld-actions { display: flex; gap: 8px; justify-content: flex-end; }
      .cld-btn {
        height: 40px; padding: 0 16px; border-radius: 12px;
        font-size: 13px; font-weight: 700; cursor: pointer; border: none;
        transition: transform 0.12s ease, opacity 0.15s ease;
      }
      .cld-btn:active { transform: scale(0.97); }
      .cld-btn-cancel { background: #f1f5f9; color: #334155; }
      .cld-btn-confirm { background: #0f172a; color: #ffffff; }
      .cld-btn-danger { background: #dc2626; color: #ffffff; }
    `;
    document.head.appendChild(style);
  }

  function showCustomAlert(title, message) {
    ensureCustomDialogStyles();
    return new Promise((resolve) => {
      const el = document.createElement("div");
      el.className = "cld-backdrop open";
      el.innerHTML = `
        <div class="cld-box" role="dialog" aria-modal="true">
          <h4 class="cld-title">${title}</h4>
          <p class="cld-desc">${message}</p>
          <div class="cld-actions">
            <button type="button" class="cld-btn cld-btn-confirm" id="cldOk">확인</button>
          </div>
        </div>
      `;
      document.body.appendChild(el);
      const done = () => {
        el.remove();
        resolve();
      };
      el.querySelector("#cldOk").addEventListener("click", done);
      el.addEventListener("click", (e) => {
        if (e.target === el) done();
      });
    });
  }

  function showCustomConfirm(title, message, confirmText = "삭제", isDanger = true) {
    ensureCustomDialogStyles();
    return new Promise((resolve) => {
      const el = document.createElement("div");
      el.className = "cld-backdrop open";
      el.innerHTML = `
        <div class="cld-box" role="dialog" aria-modal="true">
          <h4 class="cld-title">${title}</h4>
          <p class="cld-desc">${message}</p>
          <div class="cld-actions">
            <button type="button" class="cld-btn cld-btn-cancel" id="cldNo">취소</button>
            <button type="button" class="cld-btn ${isDanger ? "cld-btn-danger" : "cld-btn-confirm"}" id="cldYes">${confirmText}</button>
          </div>
        </div>
      `;
      document.body.appendChild(el);
      const finish = (val) => {
        el.remove();
        resolve(val);
      };
      el.querySelector("#cldYes").addEventListener("click", () => finish(true));
      el.querySelector("#cldNo").addEventListener("click", () => finish(false));
      el.addEventListener("click", (e) => {
        if (e.target === el) finish(false);
      });
    });
  }

  // --------------------------------------------------------------------------
  // 2. 프리셋 추출 (#view-products 카드 기준)
  // --------------------------------------------------------------------------
  function extractPresetProductsFromDOM() {
    const cards = Array.from(
      document.querySelectorAll(
        '#view-products article.luxury-product-card, #manageProductList .luxury-product-card'
      )
    );

    const domItems = cards.map((card, idx) => {
      const id =
        card.getAttribute("data-prod-id") ||
        card.getAttribute("data-id") ||
        card.dataset?.prodId ||
        `preset_${idx + 1}`;

      const imgEl = card.querySelector("img");
      const img = imgEl ? imgEl.getAttribute("src") || "" : "";

      const lines = (card.innerText || "")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);

      const knownLabels = new Set(["상품명", "카테고리", "가격", "판매재고", "재고", "등록유형", "등록일시"]);
      const getField = (label) => {
        const i = lines.findIndex((t) => t === label);
        if (i !== -1 && lines[i + 1] && !knownLabels.has(lines[i + 1])) {
          return lines[i + 1];
        }
        return "";
      };

      const name = getField("상품명") || lines[0] || `상품 ${idx + 1}`;
      const category = getField("카테고리") || "기타";
      const priceRaw = getField("가격") || lines.find((t) => /원$/.test(t)) || "0";
      const price = Number(String(priceRaw).replace(/[^0-9.-]/g, "")) || 0;

      const stockRaw = getField("판매재고") || getField("재고") || lines.find((t) => /개$/.test(t)) || "0";
      const stock = Number(String(stockRaw).replace(/[^0-9.-]/g, "")) || 0;

      const regType = getField("등록유형") || "점포등록";
      const regDate = getField("등록일시") || "";

      return {
        id: String(id),
        presetId: String(id),
        name,
        prodName: name,
        category,
        price,
        salePrice: price,
        stock,
        qty: stock,
        regType,
        regDate,
        img,
        image: img,
      };
    });

    if (domItems.length > 0) return domItems;
    const fallback =
      window.presetProducts ||
      window.productPresets ||
      window.state?.products ||
      window.state?.presetProducts ||
      [];
    return Array.isArray(fallback) ? fallback : [];
  }

  // --------------------------------------------------------------------------
  // 3. 행사상품 영역 찾기 & 안정적 렌더링(저장/리렌더 시에도 사라지지 않게 유지)
  // --------------------------------------------------------------------------
  function getCampaignSection() {
    if (TRIGGER_ADD_BTN && document.body.contains(TRIGGER_ADD_BTN)) {
      const sec = TRIGGER_ADD_BTN.closest("section, article, .card, #camp-detail-view, [id*='camp']");
      if (sec) return sec;
    }
    const allSections = Array.from(document.querySelectorAll("section, article, div"));
    return (
      allSections.find((el) =>
        Array.from(el.querySelectorAll("button")).some((b) => (b.textContent || "").trim() === "추가")
      ) || document.body
    );
  }

  function ensureManagedContainer(section) {
    let wrap = section.querySelector("#cppManagedCampaignProducts");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.id = "cppManagedCampaignProducts";
      wrap.style.cssText = "display:flex;flex-direction:column;gap:10px;margin-top:14px;";

      // "등록된 행사상품이 없습니다..." 안내 박스 위치에 배치
      const emptyBox = Array.from(section.querySelectorAll("div, p")).find((el) =>
        (el.textContent || "").includes("등록된 행사상품이 없습니다")
      );
      if (emptyBox && emptyBox.parentElement) {
        emptyBox.style.display = "none";
        emptyBox.parentElement.insertBefore(wrap, emptyBox.nextSibling);
      } else {
        const addBtn = Array.from(section.querySelectorAll("button")).find(
          (b) => (b.textContent || "").trim() === "추가"
        );
        const btnRow = addBtn ? addBtn.closest("div") : null;
        if (btnRow && btnRow.parentElement) {
          btnRow.parentElement.insertBefore(wrap, btnRow.nextSibling);
        } else {
          section.appendChild(wrap);
        }
      }
    }
    return wrap;
  }

  function syncCampaignCountText(section, count) {
    const targets = Array.from(section.querySelectorAll("*")).filter((el) => {
      if (el.children.length > 0) return false;
      const t = (el.textContent || "").trim();
      return /^행사상품\s*\d+\s*개$/.test(t);
    });
    targets.forEach((el) => {
      el.textContent = `행사상품 ${count}개`;
    });
  }

  function renderManagedCampaignProducts() {
    const section = getCampaignSection();
    if (!section) return;

    const wrap = ensureManagedContainer(section);
    const emptyBox = Array.from(section.querySelectorAll("div, p")).find((el) =>
      (el.textContent || "").includes("등록된 행사상품이 없습니다")
    );

    if (!ADDED_CAMP_PRODUCTS.length) {
      wrap.innerHTML = "";
      if (emptyBox) emptyBox.style.display = "";
      syncCampaignCountText(section, 0);
      return;
    }

    if (emptyBox) emptyBox.style.display = "none";
    syncCampaignCountText(section, ADDED_CAMP_PRODUCTS.length);

    wrap.innerHTML = ADDED_CAMP_PRODUCTS.map((item) => {
      const checked = SELECTED_CAMP_PROD_KEYS.has(item._key);
      const thumb = item.img
        ? `<img src="${item.img}" alt="${item.name}" style="width:64px;height:64px;border-radius:12px;object-fit:cover;background:#e2e8f0;flex-shrink:0;" />`
        : `<div style="width:64px;height:64px;border-radius:12px;background:#e2e8f0;color:#64748b;font-size:11px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">NO IMG</div>`;

      return `
        <div class="cpp-camp-item" data-key="${item._key}" style="
          background:#ffffff;
          border:1.5px solid ${checked ? "#0f172a" : "#e2e8f0"};
          border-radius:16px;
          padding:12px 14px;
          display:flex;
          align-items:center;
          gap:12px;
          box-shadow:0 4px 14px rgba(15,23,42,0.04);
          transition:all 0.15s ease;
        ">
          <input type="checkbox" class="cpp-camp-chk" data-key="${item._key}" ${checked ? "checked" : ""} style="
            width:18px;height:18px;accent-color:#0f172a;cursor:pointer;flex-shrink:0;
          " />
          ${thumb}
          <div style="flex:1;min-width:0;">
            <div style="font-size:15px;font-weight:800;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${item.name}</div>
            <div style="font-size:12px;color:#64748b;margin-top:3px;display:flex;flex-wrap:wrap;gap:8px;">
              <span>카테고리: <strong style="color:#0f172a;">${item.category || "-"}</strong></span>
              <span>가격: <strong style="color:#0f172a;">${Number(item.price || 0).toLocaleString()}원</strong></span>
              <span>재고: <strong style="color:#0f172a;">${Number(item.stock || 0).toLocaleString()}개</strong></span>
            </div>
          </div>
        </div>
      `;
    }).join("");

    wrap.querySelectorAll(".cpp-camp-chk").forEach((chk) => {
      chk.addEventListener("change", (e) => {
        const key = e.target.getAttribute("data-key");
        if (!key) return;
        if (e.target.checked) SELECTED_CAMP_PROD_KEYS.add(key);
        else SELECTED_CAMP_PROD_KEYS.delete(key);
        renderManagedCampaignProducts();
      });
    });

    wrap.querySelectorAll(".cpp-camp-item").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.tagName === "INPUT") return;
        const key = card.getAttribute("data-key");
        if (!key) return;
        if (SELECTED_CAMP_PROD_KEYS.has(key)) SELECTED_CAMP_PROD_KEYS.delete(key);
        else SELECTED_CAMP_PROD_KEYS.add(key);
        renderManagedCampaignProducts();
      });
    });
  }

  // 기존 DOM 변경/저장이 덮어써도 관리 중인 행사상품 영역이 사라지지 않게 감시
  const observer = new MutationObserver(() => {
    if (!ADDED_CAMP_PRODUCTS.length) return;
    const section = getCampaignSection();
    if (!section) return;
    const exists = section.querySelector("#cppManagedCampaignProducts");
    const countText = Array.from(section.querySelectorAll("*")).find(
      (el) => el.children.length === 0 && /^행사상품\s*\d+\s*개$/.test((el.textContent || "").trim())
    );
    const currentShown = countText ? Number(countText.textContent.replace(/[^0-9]/g, "")) : -1;
    if (!exists || currentShown !== ADDED_CAMP_PRODUCTS.length) {
      renderManagedCampaignProducts();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // --------------------------------------------------------------------------
  // 4. 프리셋 선택 모달 (중복 추가 안내 포함)
  // --------------------------------------------------------------------------
  function ensurePresetPickerModal() {
    let backdrop = document.getElementById("campPresetPickerModal");
    if (backdrop) return backdrop;

    const style = document.createElement("style");
    style.id = "campPresetPickerStyle";
    style.textContent = `
      #campPresetPickerModal {
        position: fixed; inset: 0; z-index: 99990;
        background: rgba(15, 23, 42, 0.56);
        backdrop-filter: blur(4px);
        display: none; align-items: center; justify-content: center;
        padding: 14px;
        font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif;
      }
      #campPresetPickerModal.open { display: flex; }
      .cpp-sheet {
        width: 100%; max-width: 540px; max-height: 88vh;
        background: #f8fafc; border-radius: 20px;
        box-shadow: 0 24px 60px rgba(15, 23, 42, 0.28);
        border: 1px solid #e2e8f0;
        display: flex; flex-direction: column; overflow: hidden;
      }
      .cpp-header {
        background: #ffffff; padding: 16px 18px;
        border-bottom: 1px solid #e2e8f0;
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
      }
      .cpp-title { font-size: 17px; font-weight: 800; color: #0f172a; margin: 0; }
      .cpp-sub { font-size: 12px; color: #64748b; }
      .cpp-header-actions { display: flex; align-items: center; gap: 8px; }
      .cpp-count {
        font-size: 13px; font-weight: 700; color: #0f172a;
        background: #f1f5f9; padding: 7px 11px; border-radius: 999px;
        white-space: nowrap;
      }
      .cpp-add-btn {
        background: #0f172a; color: #ffffff; border: none;
        padding: 9px 15px; border-radius: 11px;
        font-size: 13px; font-weight: 700; cursor: pointer;
        white-space: nowrap;
      }
      .cpp-add-btn:disabled { background: #cbd5e1; color: #64748b; cursor: not-allowed; }
      .cpp-close-btn {
        width: 34px; height: 34px; border-radius: 10px;
        border: 1px solid #e2e8f0; background: #ffffff; color: #334155;
        font-size: 18px; line-height: 1; cursor: pointer;
      }
      .cpp-filters {
        background: #ffffff; padding: 14px 18px;
        border-bottom: 1px solid #e2e8f0;
        display: grid; grid-template-columns: 1fr 1fr; gap: 10px;
      }
      .cpp-field { display: flex; flex-direction: column; gap: 5px; }
      .cpp-field.full { grid-column: 1 / -1; }
      .cpp-label { font-size: 11px; font-weight: 700; color: #64748b; }
      .cpp-input, .cpp-select {
        width: 100%; height: 38px; padding: 0 12px;
        border: 1px solid #cbd5e1; border-radius: 11px;
        background: #f8fafc; color: #0f172a; font-size: 13px;
        box-sizing: border-box; outline: none;
      }
      .cpp-filter-btns {
        grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; gap: 8px;
      }
      .cpp-btn-reset {
        height: 38px; border-radius: 11px; border: 1px solid #cbd5e1;
        background: #ffffff; color: #334155; font-size: 13px; font-weight: 700; cursor: pointer;
      }
      .cpp-btn-search {
        height: 38px; border-radius: 11px; border: none;
        background: #1e293b; color: #ffffff; font-size: 13px; font-weight: 700; cursor: pointer;
      }
      .cpp-body {
        padding: 14px 18px 20px; overflow-y: auto; flex: 1;
        display: flex; flex-direction: column; gap: 10px;
      }
      .cpp-card {
        background: #ffffff; border: 1.5px solid #e2e8f0;
        border-radius: 16px; padding: 13px;
        display: flex; align-items: center; gap: 13px;
        cursor: pointer; transition: all 0.15s ease;
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.04);
      }
      .cpp-card.selected {
        border-color: #0f172a; background: #f1f5f9;
      }
      .cpp-card.already {
        border-style: dashed; background: #f8fafc;
      }
      .cpp-badge-dup {
        display: inline-block; margin-left: 6px; padding: 2px 8px;
        border-radius: 999px; font-size: 11px; font-weight: 700;
        background: #e2e8f0; color: #334155; vertical-align: middle;
      }
      .cpp-thumb {
        width: 70px; height: 70px; border-radius: 12px;
        object-fit: cover; background: #e2e8f0; flex-shrink: 0;
        display: flex; align-items: center; justify-content: center;
        color: #64748b; font-size: 11px; overflow: hidden;
      }
      .cpp-thumb img { width: 100%; height: 100%; object-fit: cover; }
      .cpp-info { flex: 1; min-width: 0; }
      .cpp-name {
        font-size: 15px; font-weight: 800; color: #0f172a;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .cpp-meta-grid {
        display: grid; grid-template-columns: auto 1fr; gap: 2px 10px;
        font-size: 12px; margin-top: 4px;
      }
      .cpp-k { color: #64748b; font-weight: 600; }
      .cpp-v { color: #0f172a; font-weight: 700; text-align: right; }
      .cpp-check {
        width: 24px; height: 24px; border-radius: 999px;
        border: 2px solid #cbd5e1; background: #ffffff;
        display: flex; align-items: center; justify-content: center;
        flex-shrink: 0; font-size: 13px; font-weight: 800; color: #ffffff;
      }
      .cpp-card.selected .cpp-check { border-color: #0f172a; background: #0f172a; }
    `;
    document.head.appendChild(style);

    backdrop = document.createElement("div");
    backdrop.id = "campPresetPickerModal";
    backdrop.innerHTML = `
      <div class="cpp-sheet" role="dialog" aria-modal="true">
        <div class="cpp-header">
          <div>
            <h3 class="cpp-title">행사상품 추가</h3>
            <span class="cpp-sub">프리셋에서 상품을 선택하세요 (이미 담긴 상품도 다시 선택 가능)</span>
          </div>
          <div class="cpp-header-actions">
            <span id="cppSelectedCount" class="cpp-count">0개 선택됨</span>
            <button type="button" id="cppConfirmAddBtn" class="cpp-add-btn" disabled>추가하기</button>
            <button type="button" id="cppCloseBtn" class="cpp-close-btn">&times;</button>
          </div>
        </div>
        <div class="cpp-filters">
          <div class="cpp-field full">
            <label class="cpp-label">상품명</label>
            <input id="cppSearchName" class="cpp-input" type="text" placeholder="상품명 검색" />
          </div>
          <div class="cpp-field">
            <label class="cpp-label">카테고리</label>
            <select id="cppFilterCategory" class="cpp-select"><option value="">전체</option></select>
          </div>
          <div class="cpp-field">
            <label class="cpp-label">등록유형</label>
            <select id="cppFilterRegType" class="cpp-select"><option value="">전체</option></select>
          </div>
          <div class="cpp-filter-btns">
            <button type="button" id="cppResetBtn" class="cpp-btn-reset">초기화</button>
            <button type="button" id="cppSearchBtn" class="cpp-btn-search">검색</button>
          </div>
        </div>
        <div class="cpp-body">
          <div style="font-size:12px;font-weight:700;color:#475569;">
            <span id="cppResultCount">검색결과 0</span>
          </div>
          <div id="cppCardList" style="display:flex;flex-direction:column;gap:10px;"></div>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    const closeModal = () => backdrop.classList.remove("open");
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeModal();
    });
    backdrop.querySelector("#cppCloseBtn").addEventListener("click", closeModal);

    backdrop.querySelector("#cppResetBtn").addEventListener("click", () => {
      backdrop.querySelector("#cppSearchName").value = "";
      backdrop.querySelector("#cppFilterCategory").value = "";
      backdrop.querySelector("#cppFilterRegType").value = "";
      renderPresetCards();
    });
    backdrop.querySelector("#cppSearchBtn").addEventListener("click", renderPresetCards);
    backdrop.querySelector("#cppSearchName").addEventListener("keydown", (e) => {
      if (e.key === "Enter") renderPresetCards();
    });
    backdrop.querySelector("#cppFilterCategory").addEventListener("change", renderPresetCards);
    backdrop.querySelector("#cppFilterRegType").addEventListener("change", renderPresetCards);

    backdrop.querySelector("#cppConfirmAddBtn").addEventListener("click", async () => {
      const allItems = extractPresetProductsFromDOM();
      const chosen = allItems.filter((it) => SELECTED_PRESET_IDS.has(it.id));
      if (!chosen.length) return;

      const existingPresetIds = new Set(ADDED_CAMP_PRODUCTS.map((p) => p.presetId));
      const dupNames = chosen.filter((c) => existingPresetIds.has(c.id)).map((c) => c.name);

      if (dupNames.length > 0) {
        const allowDup = await showCustomConfirm(
          "이미 등록된 프리셋 상품이 있어요",
          `[${dupNames.join(", ")}] 상품은 이미 행사에 추가되어 있습니다.\n중복으로 한 번 더 추가할까요?`,
          "중복 추가",
          false
        );
        if (!allowDup) return;
      }

      const now = Date.now();
      const created = chosen.map((p, idx) => ({
        ...p,
        _key: `${p.id}_${now}_${idx}`,
        presetId: p.id,
        campaignId: ACTIVE_CAMPAIGN_ID,
      }));

      ADDED_CAMP_PRODUCTS.push(...created);
      closeModal();
      renderManagedCampaignProducts();
      await showCustomAlert("추가 완료", `${created.length}개 상품이 행사에 추가되었습니다.`);
    });

    return backdrop;
  }

  function updatePresetSelectionUI() {
    const countEl = document.getElementById("cppSelectedCount");
    const addBtn = document.getElementById("cppConfirmAddBtn");
    if (countEl) countEl.textContent = `${SELECTED_PRESET_IDS.size}개 선택됨`;
    if (addBtn) addBtn.disabled = SELECTED_PRESET_IDS.size === 0;

    document.querySelectorAll("#cppCardList .cpp-card").forEach((card) => {
      const id = card.getAttribute("data-id");
      const sel = SELECTED_PRESET_IDS.has(id);
      card.classList.toggle("selected", sel);
      const chk = card.querySelector(".cpp-check");
      if (chk) chk.textContent = sel ? "✓" : "";
    });
  }

  function renderPresetCards() {
    const allItems = extractPresetProductsFromDOM();
    const nameQ = (document.getElementById("cppSearchName")?.value || "").trim().toLowerCase();
    const catQ = document.getElementById("cppFilterCategory")?.value || "";
    const regQ = document.getElementById("cppFilterRegType")?.value || "";

    const existingPresetIds = new Set(ADDED_CAMP_PRODUCTS.map((p) => p.presetId));

    const filtered = allItems.filter((item) => {
      if (nameQ && !String(item.name || "").toLowerCase().includes(nameQ)) return false;
      if (catQ && String(item.category || "") !== catQ) return false;
      if (regQ && String(item.regType || "") !== regQ) return false;
      return true;
    });

    const resCountEl = document.getElementById("cppResultCount");
    if (resCountEl) resCountEl.textContent = `검색결과 ${filtered.length}`;

    const listEl = document.getElementById("cppCardList");
    if (!listEl) return;

    if (!filtered.length) {
      listEl.innerHTML = `<div style="background:#fff;border:1px dashed #cbd5e1;border-radius:16px;padding:28px;text-align:center;color:#64748b;font-size:13px;">등록된 프리셋 상품이 없습니다.</div>`;
      updatePresetSelectionUI();
      return;
    }

    listEl.innerHTML = filtered
      .map((item) => {
        const isSel = SELECTED_PRESET_IDS.has(item.id);
        const isAlready = existingPresetIds.has(item.id);
        const thumb = item.img
          ? `<div class="cpp-thumb"><img src="${item.img}" alt="${item.name}" /></div>`
          : `<div class="cpp-thumb">NO IMG</div>`;

        return `
          <div class="cpp-card ${isSel ? "selected" : ""} ${isAlready ? "already" : ""}" data-id="${item.id}">
            ${thumb}
            <div class="cpp-info">
              <div class="cpp-name">
                ${item.name}
                ${isAlready ? `<span class="cpp-badge-dup">이미 추가됨</span>` : ""}
              </div>
              <div class="cpp-meta-grid">
                <span class="cpp-k">카테고리</span><span class="cpp-v">${item.category || "-"}</span>
                <span class="cpp-k">가격</span><span class="cpp-v">${Number(item.price || 0).toLocaleString()}원</span>
                <span class="cpp-k">판매재고</span><span class="cpp-v">${Number(item.stock || 0).toLocaleString()}개</span>
                <span class="cpp-k">등록유형</span><span class="cpp-v">${item.regType || "점포등록"}</span>
              </div>
            </div>
            <div class="cpp-check">${isSel ? "✓" : ""}</div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll(".cpp-card").forEach((card) => {
      card.addEventListener("click", () => {
        const id = card.getAttribute("data-id");
        if (!id) return;
        if (SELECTED_PRESET_IDS.has(id)) SELECTED_PRESET_IDS.delete(id);
        else SELECTED_PRESET_IDS.add(id);
        updatePresetSelectionUI();
      });
    });

    updatePresetSelectionUI();
  }

  window.openCampaignPresetPicker = function (campId) {
    ACTIVE_CAMPAIGN_ID = campId || "";
    SELECTED_PRESET_IDS.clear();

    const modal = ensurePresetPickerModal();
    const items = extractPresetProductsFromDOM();

    const catSelect = modal.querySelector("#cppFilterCategory");
    const regSelect = modal.querySelector("#cppFilterRegType");
    const cats = Array.from(new Set(items.map((x) => x.category).filter(Boolean)));
    const regs = Array.from(new Set(items.map((x) => x.regType).filter(Boolean)));

    if (catSelect) {
      catSelect.innerHTML = `<option value="">전체</option>` + cats.map((c) => `<option value="${c}">${c}</option>`).join("");
    }
    if (regSelect) {
      regSelect.innerHTML = `<option value="">전체</option>` + regs.map((r) => `<option value="${r}">${r}</option>`).join("");
    }
    modal.querySelector("#cppSearchName").value = "";
    renderPresetCards();
    modal.classList.add("open");
  };

  // --------------------------------------------------------------------------
  // 5. "추가" / "삭제" 버튼 클릭 가로채기
  // --------------------------------------------------------------------------
  document.addEventListener(
    "click",
    async function (e) {
      const btn = e.target.closest("button, a, [role='button']");
      if (!btn) return;
      if (btn.closest("#campPresetPickerModal, .cld-backdrop")) return;

      const text = (btn.textContent || "").trim();
      const inCamp = Boolean(btn.closest("#view-campaigns, #camp-detail-view, [id*='camp' i], [class*='camp' i]"));
      if (!inCamp) return;

      if (text === "추가" || text === "+ 추가") {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
        TRIGGER_ADD_BTN = btn;
        window.openCampaignPresetPicker(ACTIVE_CAMPAIGN_ID);
        return;
      }

      if (text === "삭제") {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();

        if (!SELECTED_CAMP_PROD_KEYS.size) {
          await showCustomAlert("선택된 상품 없음", "삭제할 행사상품의 체크박스를 먼저 선택해 주세요.");
          return;
        }

        const count = SELECTED_CAMP_PROD_KEYS.size;
        const ok = await showCustomConfirm(
          "행사상품 삭제",
          `선택한 ${count}개 상품을 이 행사에서 삭제할까요?`,
          "삭제하기",
          true
        );
        if (!ok) return;

        ADDED_CAMP_PRODUCTS = ADDED_CAMP_PRODUCTS.filter((p) => !SELECTED_CAMP_PROD_KEYS.has(p._key));
        SELECTED_CAMP_PROD_KEYS.clear();
        renderManagedCampaignProducts();
        await showCustomAlert("삭제 완료", `${count}개 상품이 삭제되었습니다.`);
      }
    },
    true
  );
})();

/* ============================================================================
 * [FINAL PATCH v17] 복제 시 원본 상품(메모리 + Firestore campaign_products) 동반 복제
 * - 복제/등록 행사 최상단 고정 + 새로고침 후 위치/상품 유지
 * - 삭제 즉시 화면 반영 + 삭제 ID 영구 차단
 * - MutationObserver 미사용 (무한로딩 방지)
 * ============================================================================ */
(function () {
  if (window.__jbFinalPatchV17) return;
  window.__jbFinalPatchV17 = true;

  const DELETED_KEY = "jangbogi_deleted_ids_v15";
  const CLONED_KEY = "jangbogi_cloned_list_v15";

  function getDeletedSet() {
    try {
      const raw = localStorage.getItem(DELETED_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr.map(String).filter(Boolean) : []);
    } catch (_) {
      return new Set();
    }
  }

  function addDeletedId(id) {
    const cleanId = String(id || "").trim();
    if (!cleanId) return;
    try {
      const set = getDeletedSet();
      set.add(cleanId);
      localStorage.setItem(DELETED_KEY, JSON.stringify(Array.from(set)));
    } catch (_) { }
  }

  function readClonedList() {
    try {
      const raw = localStorage.getItem(CLONED_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function writeClonedList(list) {
    try {
      localStorage.setItem(CLONED_KEY, JSON.stringify((list || []).slice(0, 80)));
    } catch (_) { }
  }

  function saveClonedItem(camp) {
    if (!camp || !camp.id) return;
    const deleted = getDeletedSet();
    if (deleted.has(String(camp.id))) return;
    const next = [camp, ...readClonedList().filter((c) => String(c.id) !== String(camp.id))];
    writeClonedList(next);
  }

  function removeClonedItem(id) {
    const cleanId = String(id || "").trim();
    if (!cleanId) return;
    writeClonedList(readClonedList().filter((c) => String(c.id) !== cleanId));
  }

  function ensureStyleV17() {
    if (document.getElementById("jbStyleV17")) return;
    const style = document.createElement("style");
    style.id = "jbStyleV17";
    style.textContent = `
      #camp-pagination,
      .camp-pagination {
        display: none !important;
      }

      #camp-list-view .jb17-badge-active {
        background: #fef3c7 !important;
        color: #92400e !important;
        border: 1px solid #fde68a !important;
        font-size: 11px !important;
        font-weight: 800 !important;
        padding: 2px 8px !important;
        border-radius: 999px !important;
        line-height: 1.4 !important;
      }

      #camp-list-view .jb17-badge-hidden {
        background: #f1f5f9 !important;
        color: #475569 !important;
        border: 1px solid #e2e8f0 !important;
        font-size: 11px !important;
        font-weight: 800 !important;
        padding: 2px 8px !important;
        border-radius: 999px !important;
        line-height: 1.4 !important;
      }

      .jb17-backdrop {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        background: rgba(15, 23, 42, 0.56);
        backdrop-filter: blur(4px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        font-family: "Pretendard", "Noto Sans KR", -apple-system, BlinkMacSystemFont, sans-serif;
      }

      .jb17-box {
        width: 100%;
        max-width: 390px;
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 22px;
        box-shadow: 0 26px 64px rgba(15, 23, 42, 0.28);
        overflow: hidden;
        animation: jb17Pop 0.15s ease-out;
      }

      @keyframes jb17Pop {
        from { opacity: 0; transform: translateY(8px) scale(0.98); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }

      .jb17-head {
        padding: 18px 20px 8px;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }

      .jb17-title {
        margin: 0;
        font-size: 17px;
        font-weight: 800;
        color: #0f172a;
      }

      .jb17-close {
        width: 32px;
        height: 32px;
        border-radius: 999px;
        border: 1px solid #e2e8f0;
        background: #f8fafc;
        color: #475569;
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }

      .jb17-body {
        padding: 6px 20px 18px;
        font-size: 14px;
        line-height: 1.55;
        color: #475569;
      }

      .jb17-body.center {
        text-align: center;
        white-space: pre-line;
      }

      .jb17-name-box {
        margin-top: 10px;
        padding: 10px 12px;
        border-radius: 12px;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        font-size: 13px;
        font-weight: 800;
        color: #0f172a;
        text-align: center;
        word-break: break-all;
      }

      .jb17-check-card {
        margin-top: 12px;
        padding: 12px 14px;
        border-radius: 14px;
        background: #f8fafc;
        border: 1px solid #cbd5e1;
        display: flex;
        align-items: center;
        gap: 10px;
        cursor: pointer;
        user-select: none;
      }

      .jb17-check-card input[type="checkbox"] {
        width: 18px;
        height: 18px;
        accent-color: #0f172a;
        cursor: pointer;
        flex-shrink: 0;
      }

      .jb17-check-label {
        font-size: 14px;
        font-weight: 800;
        color: #0f172a;
      }

      .jb17-check-desc {
        font-size: 12px;
        color: #64748b;
        margin-top: 2px;
      }

      .jb17-foot {
        padding: 0 20px 20px;
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 10px;
      }

      .jb17-foot.one {
        grid-template-columns: 1fr;
      }

      .jb17-btn {
        height: 44px;
        border-radius: 13px;
        border: none;
        font-size: 14px;
        font-weight: 800;
        cursor: pointer;
      }

      .jb17-cancel {
        background: #f1f5f9;
        color: #334155;
      }

      .jb17-ok {
        background: #0f172a;
        color: #ffffff;
      }

      .jb17-danger {
        background: linear-gradient(135deg, #e11d48 0%, #be123c 100%);
        color: #ffffff;
        box-shadow: 0 8px 20px rgba(225, 29, 72, 0.25);
      }
    `;
    document.head.appendChild(style);
  }

  function noticeV17(title, message) {
    ensureStyleV17();
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "jb17-backdrop";
      wrap.innerHTML = `
        <div class="jb17-box" role="dialog" aria-modal="true">
          <div class="jb17-head">
            <h4 class="jb17-title">${title}</h4>
            <button type="button" class="jb17-close" id="jb17X">&times;</button>
          </div>
          <div class="jb17-body center">${message}</div>
          <div class="jb17-foot one">
            <button type="button" class="jb17-btn jb17-ok" id="jb17Ok">확인</button>
          </div>
        </div>
      `;
      document.body.appendChild(wrap);
      const close = () => {
        wrap.remove();
        resolve();
      };
      wrap.querySelector("#jb17Ok").addEventListener("click", close);
      wrap.querySelector("#jb17X").addEventListener("click", close);
      wrap.addEventListener("click", (e) => {
        if (e.target === wrap) close();
      });
    });
  }

  function confirmDeleteV17(title, message) {
    ensureStyleV17();
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "jb17-backdrop";
      wrap.innerHTML = `
        <div class="jb17-box" role="dialog" aria-modal="true">
          <div class="jb17-head">
            <h4 class="jb17-title">${title}</h4>
            <button type="button" class="jb17-close" id="jb17X">&times;</button>
          </div>
          <div class="jb17-body center">${message}</div>
          <div class="jb17-foot">
            <button type="button" class="jb17-btn jb17-cancel" id="jb17Cancel">취소</button>
            <button type="button" class="jb17-btn jb17-danger" id="jb17Yes">삭제</button>
          </div>
        </div>
      `;
      document.body.appendChild(wrap);
      const done = (v) => {
        wrap.remove();
        resolve(v);
      };
      wrap.querySelector("#jb17Yes").addEventListener("click", () => done(true));
      wrap.querySelector("#jb17Cancel").addEventListener("click", () => done(false));
      wrap.querySelector("#jb17X").addEventListener("click", () => done(false));
      wrap.addEventListener("click", (e) => {
        if (e.target === wrap) done(false);
      });
    });
  }

  function cloneModalV17(clonedTitle) {
    ensureStyleV17();
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "jb17-backdrop";
      wrap.innerHTML = `
        <div class="jb17-box" role="dialog" aria-modal="true">
          <div class="jb17-head">
            <h4 class="jb17-title">행사 복제</h4>
            <button type="button" class="jb17-close" id="jb17X">&times;</button>
          </div>
          <div class="jb17-body">
            <div>체크 및 옵션 설정값은 미노출 상태로 복제됩니다.</div>
            <div class="jb17-name-box">${clonedTitle}</div>
            <label class="jb17-check-card" for="jb17IncludeProds">
              <input type="checkbox" id="jb17IncludeProds" />
              <div>
                <div class="jb17-check-label">상품까지 복제하기</div>
                <div class="jb17-check-desc">체크 시 등록된 상품도 함께 복사, 해제 시 옵션만 복사</div>
              </div>
            </label>
          </div>
          <div class="jb17-foot">
            <button type="button" class="jb17-btn jb17-cancel" id="jb17Cancel">취소</button>
            <button type="button" class="jb17-btn jb17-ok" id="jb17Ok">복제</button>
          </div>
        </div>
      `;
      document.body.appendChild(wrap);
      const done = (confirmed) => {
        const includeProducts = Boolean(wrap.querySelector("#jb17IncludeProds")?.checked);
        wrap.remove();
        resolve({ confirmed, includeProducts });
      };
      wrap.querySelector("#jb17Ok").addEventListener("click", () => done(true));
      wrap.querySelector("#jb17Cancel").addEventListener("click", () => done(false));
      wrap.querySelector("#jb17X").addEventListener("click", () => done(false));
      wrap.addEventListener("click", (e) => {
        if (e.target === wrap) done(false);
      });
    });
  }

  function styleBadgesOnceV17() {
    ensureStyleV17();
    const listView = document.getElementById("camp-list-view");
    if (!listView) return;
    listView.querySelectorAll(".camp-card span, .camp-card div").forEach((el) => {
      if (el.children.length > 0) return;
      const t = (el.textContent || "").replace(/\s+/g, "");
      if (t === "행사중") el.classList.add("jb17-badge-active");
      else if (t === "미노출") el.classList.add("jb17-badge-hidden");
    });
  }

  function syncResultCountV17() {
    const listView = document.getElementById("camp-list-view");
    if (!listView) return;
    const count = listView.querySelectorAll(".camp-card, [data-open-camp], [data-camp-id]").length;
    listView.querySelectorAll("span, div, p, strong").forEach((el) => {
      if (el.children.length === 0) {
        const t = (el.textContent || "").trim();
        if (/^검색결과\s*\d+$/.test(t)) {
          el.textContent = `검색결과 ${count}`;
        }
      }
    });
  }

  function formatWeekdayKo(dateStr) {
    if (!dateStr) return "수요일";
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return "수요일";
    return ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"][d.getDay()];
  }

  function buildCardV17(camp) {
    const rawDate = String(camp.pickupDate || "2026-12-23");
    const shortDate = rawDate.length >= 10 ? rawDate.slice(5).replace("-", "/") : rawDate;
    const weekday = formatWeekdayKo(rawDate);
    const prodCount = Array.isArray(camp.products) ? camp.products.length : 0;

    const card = document.createElement("div");
    card.className = "camp-card";
    card.setAttribute("data-open-camp", String(camp.id));
    card.style.cssText =
      "display:flex;align-items:center;justify-content:space-between;gap:14px;padding:16px 18px;background:linear-gradient(180deg,#ffffff 0%,#fcfbf8 100%);border:1px solid #e6e0d6;border-radius:18px;margin-bottom:12px;cursor:pointer;";
    card.innerHTML = `
      <div style="display:flex;align-items:center;gap:12px;min-width:0;">
        <div style="background:#141413;color:#f5c451;border-radius:12px;padding:8px 10px;text-align:center;font-weight:800;font-size:13px;min-width:54px;flex-shrink:0;">
          <div>${shortDate}</div>
          <div style="font-size:11px;color:#e2e8f0;font-weight:600;">${weekday}</div>
        </div>
        <div style="min-width:0;">
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
            <span class="jb17-badge-active">행사중</span>
            <span class="jb17-badge-hidden">미노출</span>
          </div>
          <div style="font-size:15px;font-weight:800;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${camp.name || "행사 (복사)"}</div>
          <div style="font-size:12px;color:#64748b;margin-top:2px;">상품 ${prodCount}개 · 주문 0건(0개)</div>
        </div>
      </div>
      <div style="text-align:right;flex-shrink:0;display:flex;flex-direction:column;align-items:flex-end;gap:6px;">
        <div style="font-size:16px;font-weight:800;color:#0f172a;">0원</div>
        <button type="button" style="padding:4px 10px;border-radius:999px;border:1px solid #d6d0c4;background:#ffffff;font-size:11px;font-weight:700;color:#334155;">재고조정</button>
      </div>
    `;
    return card;
  }

  function reconcileListStateV17() {
    ensureStyleV17();
    const listView = document.getElementById("camp-list-view");
    if (!listView) return;

    const deletedSet = getDeletedSet();

    if (deletedSet.size) {
      listView.querySelectorAll(".camp-card, [data-open-camp], [data-camp-id]").forEach((card) => {
        const cid = String(card.getAttribute("data-open-camp") || card.getAttribute("data-camp-id") || "");
        if (cid && deletedSet.has(cid)) {
          card.remove();
        }
      });
    }

    const feedList = listView.querySelector(".camp-feed-list, #camp-card-list");
    const clonedList = readClonedList().filter((c) => c && c.id && !deletedSet.has(String(c.id)));
    if (feedList && clonedList.length) {
      [...clonedList].reverse().forEach((camp) => {
        const existing = listView.querySelector(`[data-open-camp="${camp.id}"]`);
        if (existing) {
          feedList.prepend(existing);
        } else {
          feedList.prepend(buildCardV17(camp));
        }
      });
    }

    styleBadgesOnceV17();
    syncResultCountV17();
  }

  function showListScreenV17() {
    const formView = document.getElementById("camp-form-view");
    const listView = document.getElementById("camp-list-view");
    if (formView) {
      formView.classList.add("hidden");
      formView.style.display = "none";
    }
    if (listView) {
      listView.classList.remove("hidden");
      listView.style.display = "";
    }
  }

  function isExposedNowV17(deleteBtn) {
    const pubBtn = document.getElementById("btn-act-publish");
    if (pubBtn) {
      const txt = (pubBtn.textContent || "").replace(/\s+/g, "");
      if (txt.includes("내리기") || txt.includes("노출중")) return true;
      if (pubBtn.classList.contains("active") || pubBtn.getAttribute("aria-pressed") === "true") {
        return true;
      }
    }

    const campObj =
      window.currentCampaign ||
      window.editingCampaign ||
      window.state?.currentCampaign ||
      window.state?.editingCampaign;
    if (campObj && (campObj.exposed === true || campObj.isExposed === true)) {
      return true;
    }

    const scope = deleteBtn.closest("#camp-form-view, section, form") || document.body;
    return Array.from(scope.querySelectorAll("span, div, button, em, strong")).some((el) => {
      if (el.id === "btn-act-delete" || el.closest("#btn-act-delete") || el.children.length > 0) return false;
      const t = (el.textContent || "").replace(/\s+/g, "");
      if (t === "노출중" || t === "노출내리기") {
        const cls = `${el.className || ""} ${el.parentElement?.className || ""}`;
        return !/hidden|d-none|none|disabled|inactive/i.test(cls);
      }
      return false;
    });
  }

  function getEnteredCampaignIdV17(btn) {
    const formView = btn.closest("#camp-form-view") || document.getElementById("camp-form-view");
    const nameInput = formView?.querySelector('input[type="text"]');
    const formName = (nameInput?.value || "").trim();

    let id =
      btn.getAttribute("data-camp-id") ||
      btn.getAttribute("data-campaign-id") ||
      formView?.getAttribute("data-camp-id") ||
      formView?.getAttribute("data-campaign-id") ||
      window.currentCampaignId ||
      window.editingCampaignId ||
      window.currentCampaign?.campaignId ||
      window.currentCampaign?.id ||
      window.editingCampaign?.campaignId ||
      window.editingCampaign?.id ||
      window.state?.currentCampaign?.campaignId ||
      window.state?.currentCampaign?.id ||
      window.state?.editingCampaign?.campaignId ||
      window.state?.editingCampaign?.id ||
      "";

    if (!id && formName) {
      const card = Array.from(document.querySelectorAll("#camp-list-view .camp-card[data-open-camp]")).find(
        (c) => (c.innerText || "").includes(formName)
      );
      if (card) id = card.getAttribute("data-open-camp") || "";
    }

    return String(id || "").trim();
  }

  function snapshotFormOptionsV17() {
    const form = document.getElementById("camp-form-view");
    if (!form) return {};

    const checks = {};
    form.querySelectorAll('input[type="checkbox"]').forEach((chk, i) => {
      checks[chk.id || chk.name || `chk_${i}`] = Boolean(chk.checked);
    });

    const radios = {};
    form.querySelectorAll('input[type="radio"]:checked').forEach((rad, i) => {
      radios[rad.name || rad.id || `rad_${i}`] = rad.value;
    });

    const inputs = {};
    form.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]), select, textarea').forEach((el, i) => {
      inputs[el.id || el.name || `field_${i}`] = el.value;
    });

    const nameEl = form.querySelector('input[type="text"]');
    const dateEl = form.querySelector('input[type="date"]');

    return {
      name: (nameEl?.value || "").trim(),
      pickupDate: dateEl?.value || "",
      formChecks: checks,
      formRadios: radios,
      formInputs: inputs,
    };
  }

  function getBaseCampaignV17(sourceId) {
    const pools = [
      window.currentCampaign,
      window.editingCampaign,
      window.state?.currentCampaign,
      window.state?.editingCampaign,
    ];
    for (const c of pools) {
      if (c && typeof c === "object") return JSON.parse(JSON.stringify(c));
    }

    for (const arr of [window.campaigns, window.campaignList, window.state?.campaigns, readClonedList()]) {
      if (Array.isArray(arr)) {
        const hit = arr.find((c) => String(c.id || c.campaignId || "") === String(sourceId));
        if (hit) return JSON.parse(JSON.stringify(hit));
      }
    }
    return {};
  }

  // 원본 행사 ID로 메모리 및 Firestore campaign_products에서 상품 목록 수집
  async function findSourceProductsV17(sourceId, baseObj) {
    const found = [];

    if (Array.isArray(baseObj?.products) && baseObj.products.length) {
      found.push(...baseObj.products);
    }

    for (const arr of [window.campaignProducts, window.state?.campaignProducts]) {
      if (Array.isArray(arr) && arr.length) {
        const matched = arr.filter((p) => String(p.campaignId || p.campId || "") === String(sourceId));
        if (matched.length) found.push(...matched);
      }
    }

    if (!found.length && sourceId && window.db) {
      try {
        const fs = await import("https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js");
        const { collection, query, where, getDocs } = fs;
        for (const colName of ["campaign_products", "campaignProducts", "products"]) {
          try {
            const snap = await getDocs(query(collection(window.db, colName), where("campaignId", "==", String(sourceId))));
            snap.forEach((docSnap) => {
              found.push(Object.assign({ id: docSnap.id }, docSnap.data()));
            });
            if (found.length) break;
          } catch (_) { }
        }
      } catch (_) { }
    }

    // 중복 제거
    const uniqueMap = new Map();
    found.forEach((p, idx) => {
      const key = String(p.id || p.productId || `${p.name || "prod"}_${idx}`);
      if (!uniqueMap.has(key)) uniqueMap.set(key, p);
    });
    return Array.from(uniqueMap.values());
  }

  window.addEventListener(
    "click",
    async function (e) {
      const store = window.FirestoreStore || window.CampaignsStore;

      // 1) 삭제 버튼
      const delBtn = e.target.closest("#btn-act-delete");
      if (delBtn) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
        if (delBtn.dataset.jb17Busy === "1") return;
        delBtn.dataset.jb17Busy = "1";

        try {
          if (isExposedNowV17(delBtn)) {
            await noticeV17(
              "삭제 불가 (노출 중)",
              "현재 노출 중인 행사는 삭제할 수 없습니다.\n먼저 행사를 미노출 상태로 전환한 뒤 삭제해 주세요."
            );
            return;
          }

          const ok = await confirmDeleteV17(
            "행사 삭제",
            "정말 삭제하시겠습니까?\n삭제된 행사와 등록된 상품은 복구할 수 없습니다."
          );
          if (!ok) return;

          const cid = getEnteredCampaignIdV17(delBtn);
          if (!cid) {
            await noticeV17("삭제 오류", "삭제할 행사 ID를 찾지 못했습니다.");
            return;
          }

          addDeletedId(cid);
          removeClonedItem(cid);

          const listView = document.getElementById("camp-list-view");
          if (listView) {
            const targetCard = listView.querySelector(`[data-open-camp="${cid}"], [data-camp-id="${cid}"]`);
            if (targetCard) targetCard.remove();
          }

          showListScreenV17();
          reconcileListStateV17();

          if (store && typeof store.deleteCampaign === "function") {
            try { await store.deleteCampaign(cid); } catch (_) { }
          }

          await noticeV17("삭제 완료", "선택한 행사 1건과 등록된 상품이 삭제되었습니다.");
        } finally {
          delete delBtn.dataset.jb17Busy;
        }
        return;
      }

      // 2) 복제 버튼
      const cloneBtn = e.target.closest("#btn-act-clone");
      if (cloneBtn) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === "function") e.stopImmediatePropagation();
        if (cloneBtn.dataset.jb17Busy === "1") return;
        cloneBtn.dataset.jb17Busy = "1";

        try {
          const sourceId = getEnteredCampaignIdV17(cloneBtn);
          const baseObj = getBaseCampaignV17(sourceId);
          const formSnap = snapshotFormOptionsV17();
          const rawTitle = (formSnap.name || baseObj.name || "행사").trim();
          const cleanTitle = rawTitle.replace(/(\s*\(복사\))+$/g, "").trim() || "행사";
          const clonedTitle = `${cleanTitle} (복사)`;

          const { confirmed, includeProducts } = await cloneModalV17(clonedTitle);
          if (!confirmed) return;

          const nowMs = Date.now();
          const newId = `camp_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
          const realSourceId = sourceId || String(baseObj.id || baseObj.campaignId || "");
          const srcProds = includeProducts ? await findSourceProductsV17(realSourceId, baseObj) : [];

          const clonedProducts = includeProducts
            ? srcProds.map((p, idx) =>
              Object.assign({}, p, {
                id: `${p.id || p.productId || "prod"}_clone_${nowMs}_${idx}`,
                productId: `${p.productId || p.id || "prod"}_clone_${nowMs}_${idx}`,
                campaignId: newId,
                campId: newId,
              })
            )
            : [];

          const newCampPayload = Object.assign({}, baseObj, formSnap, {
            id: newId,
            campaignId: newId,
            name: clonedTitle,
            pickupDate: formSnap.pickupDate || baseObj.pickupDate || "",
            exposed: false,
            isExposed: false,
            status: "HIDDEN",
            manualOrder: -nowMs,
            products: clonedProducts,
            createdAt: new Date(nowMs).toISOString(),
          });

          saveClonedItem(newCampPayload);

          if (store && typeof store.saveCampaign === "function") {
            try { await store.saveCampaign(newCampPayload); } catch (_) { }
          }

          showListScreenV17();
          reconcileListStateV17();
        } finally {
          delete cloneBtn.dataset.jb17Busy;
        }
      }
    },
    true
  );

  // 초기 로드 1회 반영
  setTimeout(reconcileListStateV17, 600);
})();

/* ==========================================================================
   [PATCH v2] 주문서 노출 설정 & 추가 선택옵션 그룹 선택/저장 연동
   ========================================================================== */
(function () {
  const PRESET_STORAGE_KEY = 'jangbogi_order_option_presets_v1';
  const CAMPAIGN_EXTRA_CFG_KEY = 'jangbogi_campaign_order_cfg_v1';
  let cachedPresets = [];

  function readPresetsFromLocal() {
    try {
      const raw = localStorage.getItem(PRESET_STORAGE_KEY);
      const parsed = JSON.parse(raw || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function getPresetsNow() {
    const localList = readPresetsFromLocal();
    return localList.length ? localList : cachedPresets;
  }

  async function refreshPresetsCache() {
    let list = readPresetsFromLocal();
    if (window.FirestoreStore && typeof window.FirestoreStore.fetchOrderOptionPresets === 'function') {
      try {
        const remote = await window.FirestoreStore.fetchOrderOptionPresets();
        if (Array.isArray(remote) && remote.length > 0) {
          list = remote;
        }
      } catch (_) {}
    }
    cachedPresets = list;
    return list;
  }

  function getActiveCampaignId() {
    if (window.currentEditingCampaignId) return String(window.currentEditingCampaignId);
    if (window.activeCampaignId) return String(window.activeCampaignId);
    const hiddenId = document.querySelector('#camp-id, [name="campaignId"], [data-campaign-id]');
    if (hiddenId) {
      const val = hiddenId.value || hiddenId.dataset.campaignId || '';
      if (val) return String(val);
    }
    const titleEl = document.querySelector('#camp-form-title, #camp-detail-title, .camp-detail-title');
    return titleEl ? `title:${titleEl.textContent.trim()}` : 'default_campaign';
  }

  function loadSavedCampaignCfg(campId) {
    try {
      const map = JSON.parse(localStorage.getItem(CAMPAIGN_EXTRA_CFG_KEY) || '{}');
      return map[campId] || null;
    } catch (_) {
      return null;
    }
  }

  function saveCampaignCfgToStorage(campId, cfg) {
    try {
      const map = JSON.parse(localStorage.getItem(CAMPAIGN_EXTRA_CFG_KEY) || '{}');
      map[campId] = cfg;
      localStorage.setItem(CAMPAIGN_EXTRA_CFG_KEY, JSON.stringify(map));
    } catch (_) {}

    if (Array.isArray(window.campaigns)) {
      const target = window.campaigns.find(
        (c) => String(c.id || c.campaignId || c._id || '') === String(campId)
      );
      if (target) {
        target.orderDisplayEnabled = cfg.orderDisplayEnabled;
        target.showStockQty = cfg.showStockQty;
        target.showSoldQty = cfg.showSoldQty;
        target.useExtraOption = cfg.useExtraOption;
        target.extraOptionGroupId = cfg.extraOptionGroupId;
        target.extraOptionGroupName = cfg.extraOptionGroupName;
        target.extraOptionItems = cfg.extraOptionItems;
      }
    }
  }

  function findOrderSettingSection() {
    const extraCb = document.getElementById('camp-extra-option');
    if (extraCb) {
      return extraCb.closest('.subview-card, .admin-card, .card, section, div');
    }
    const rows = Array.from(document.querySelectorAll('label.camp-check-row, label'));
    const targetRow = rows.find((el) => (el.textContent || '').includes('주문서 추가 선택옵션 사용'));
    if (targetRow) {
      return targetRow.closest('.subview-card, .admin-card, .card, section, div');
    }
    return null;
  }

  function ensureOptionGroupUI(section) {
    if (!section) return null;

    const extraOptCb =
      document.getElementById('camp-extra-option') ||
      Array.from(section.querySelectorAll('input[type="checkbox"]')).find((cb) => {
        const lbl = cb.closest('label');
        return lbl && (lbl.textContent || '').includes('주문서 추가 선택옵션 사용');
      });

    if (!extraOptCb) return null;

    const extraOptLabel = extraOptCb.closest('label') || extraOptCb.parentElement;
    const allLabels = Array.from(section.querySelectorAll('label'));
    const stockLabel = allLabels.find((l) => (l.textContent || '').includes('재고 수량 표시'));
    const soldLabel = allLabels.find((l) => (l.textContent || '').includes('판매 수량 표시'));
    const stockCb = stockLabel ? stockLabel.querySelector('input[type="checkbox"]') : null;
    const soldCb = soldLabel ? soldLabel.querySelector('input[type="checkbox"]') : null;

    const subCbs = new Set([stockCb, soldCb, extraOptCb].filter(Boolean));
    const masterToggle = Array.from(section.querySelectorAll('input[type="checkbox"]')).find(
      (cb) => !subCbs.has(cb)
    );

    let pickerWrap = document.getElementById('camp-extra-option-group-wrap');
    if (!pickerWrap && extraOptLabel) {
      pickerWrap = document.createElement('div');
      pickerWrap.id = 'camp-extra-option-group-wrap';
      pickerWrap.style.cssText = 'margin-top: 10px; margin-bottom: 6px; display: none;';
      pickerWrap.innerHTML = `
        <div id="camp-extra-option-box" style="
          border: 1.5px solid #1d70f5;
          border-radius: 10px;
          padding: 10px 14px;
          background: #ffffff;
          cursor: pointer;
          position: relative;
        ">
          <div style="font-size: 12px; color: #1d70f5; font-weight: 600; margin-bottom: 2px;">선택옵션 그룹</div>
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
            <span id="camp-extra-option-selected-text" style="font-size: 15px; font-weight: 700; color: #111827;">선택 필요</span>
            <span id="camp-extra-option-arrow" style="font-size: 13px; color: #1d70f5;">⌄</span>
          </div>
          <select id="camp-extra-option-group-select" style="
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            opacity: 0;
            cursor: pointer;
          "></select>
        </div>
        <div id="camp-extra-option-help" style="
          margin-top: 6px;
          font-size: 12px;
          color: #e11d48;
          font-weight: 600;
          display: none;
        ">[주문서 선택옵션] 메뉴에서 등록 후 선택해주세요.</div>
      `;
      extraOptLabel.insertAdjacentElement('afterend', pickerWrap);
    }

    const selectEl = document.getElementById('camp-extra-option-group-select');
    const selectedTextEl = document.getElementById('camp-extra-option-selected-text');
    const boxEl = document.getElementById('camp-extra-option-box');
    const arrowEl = document.getElementById('camp-extra-option-arrow');
    const helpEl = document.getElementById('camp-extra-option-help');

    function syncVisualState() {
      const checked = !!extraOptCb.checked;
      if (!pickerWrap || !selectEl || !selectedTextEl || !boxEl) return;

      pickerWrap.style.setProperty('display', checked ? 'block' : 'none', 'important');
      if (!checked) return;

      const selectedOpt = selectEl.options[selectEl.selectedIndex];
      const val = selectEl.value;
      if (val && selectedOpt) {
        selectedTextEl.textContent = selectedOpt.dataset.presetName || selectedOpt.textContent || val;
        selectedTextEl.style.color = '#111827';
        boxEl.style.border = '1.5px solid #1d70f5';
        boxEl.style.background = '#ffffff';
        if (arrowEl) arrowEl.style.color = '#1d70f5';
        if (helpEl) helpEl.style.display = 'none';
      } else {
        selectedTextEl.textContent = '선택 필요';
        selectedTextEl.style.color = '#e11d48';
        boxEl.style.border = '1.5px solid #fbcfe8';
        boxEl.style.background = '#fdf2f8';
        if (arrowEl) arrowEl.style.color = '#e11d48';
        if (helpEl) helpEl.style.display = 'block';
      }
    }

    function refreshGroupOptions(keepValue) {
      if (!selectEl) return;
      const list = getPresetsNow();
      const prev = keepValue !== undefined ? String(keepValue) : String(selectEl.value || '');
      selectEl.innerHTML = '';

      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = list.length ? '선택 필요' : '[주문서 선택옵션] 메뉴에서 등록 후 선택해주세요.';
      selectEl.appendChild(emptyOpt);

      list.forEach((p) => {
        const opt = document.createElement('option');
        opt.value = String(p.id);
        const itemCnt = Array.isArray(p.items) ? p.items.length : 0;
        opt.textContent = `${p.name || '이름 없음'} (항목 ${itemCnt}개)`;
        opt.dataset.presetName = String(p.name || '');
        selectEl.appendChild(opt);
      });

      if (prev && Array.from(selectEl.options).some((o) => o.value === prev)) {
        selectEl.value = prev;
      } else {
        selectEl.value = '';
      }
      syncVisualState();
    }

    if (selectEl && !selectEl.dataset.bound) {
      selectEl.dataset.bound = '1';
      selectEl.addEventListener('change', syncVisualState);
      selectEl.addEventListener('mousedown', async () => {
        const curVal = selectEl.value;
        await refreshPresetsCache();
        refreshGroupOptions(curVal);
      });
    }

    if (!extraOptCb.dataset.optGroupBound) {
      extraOptCb.dataset.optGroupBound = '1';
      const onToggle = async () => {
        const curVal = selectEl ? selectEl.value : '';
        await refreshPresetsCache();
        refreshGroupOptions(curVal);
        syncVisualState();
      };
      extraOptCb.addEventListener('change', onToggle);
      extraOptCb.addEventListener('click', () => setTimeout(onToggle, 0));
      extraOptLabel?.addEventListener('click', () => setTimeout(onToggle, 0));
    }

    if (!extraOptCb.dataset.hydrated) {
      extraOptCb.dataset.hydrated = '1';
      const campId = getActiveCampaignId();
      const saved = loadSavedCampaignCfg(campId);
      if (saved) {
        if (masterToggle && typeof saved.orderDisplayEnabled === 'boolean') {
          masterToggle.checked = saved.orderDisplayEnabled;
        }
        if (stockCb && typeof saved.showStockQty === 'boolean') stockCb.checked = saved.showStockQty;
        if (soldCb && typeof saved.showSoldQty === 'boolean') soldCb.checked = saved.showSoldQty;
        if (typeof saved.useExtraOption === 'boolean') extraOptCb.checked = saved.useExtraOption;
        refreshGroupOptions(saved.extraOptionGroupId || '');
      } else {
        refreshGroupOptions('');
      }
    } else {
      syncVisualState();
    }

    return {
      section,
      masterToggle,
      stockCb,
      soldCb,
      extraOptCb,
      selectEl,
      syncVisualState
    };
  }

  function bindSaveButton() {
    document.addEventListener(
      'click',
      (e) => {
        const btn = e.target.closest('button, [role="button"], input[type="submit"]');
        if (!btn) return;
        const text = (btn.textContent || btn.value || '').trim();
        if (text !== '저장') return;

        const section = findOrderSettingSection();
        if (!section) return;

        const ui = ensureOptionGroupUI(section);
        if (!ui) return;

        const useExtraOption = !!ui.extraOptCb.checked;
        const extraOptionGroupId = ui.selectEl ? ui.selectEl.value : '';

        if (useExtraOption && !extraOptionGroupId) {
          ui.syncVisualState();
          e.preventDefault();
          e.stopPropagation();
          alert('주문서 추가 선택옵션 사용을 체크한 경우 선택옵션 그룹을 선택해 주세요.');
          return;
        }

        const matchedPreset = getPresetsNow().find((p) => String(p.id) === String(extraOptionGroupId));
        const campId = getActiveCampaignId();
        const cfg = {
          orderDisplayEnabled: ui.masterToggle ? !!ui.masterToggle.checked : true,
          showStockQty: ui.stockCb ? !!ui.stockCb.checked : false,
          showSoldQty: ui.soldCb ? !!ui.soldCb.checked : false,
          useExtraOption,
          extraOptionGroupId,
          extraOptionGroupName: matchedPreset ? matchedPreset.name : '',
          extraOptionItems: matchedPreset && Array.isArray(matchedPreset.items) ? matchedPreset.items : []
        };
        saveCampaignCfgToStorage(campId, cfg);
      },
      true
    );
  }

  async function init() {
    bindSaveButton();
    await refreshPresetsCache();

    const observer = new MutationObserver(() => {
      const section = findOrderSettingSection();
      if (section) ensureOptionGroupUI(section);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    const initialSection = findOrderSettingSection();
    if (initialSection) ensureOptionGroupUI(initialSection);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();