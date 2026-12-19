// firestore-store.js (Cloudflare Workers + D1 이관본 — 기존 export/전역 호환 유지)
const WORKER_API_BASE =
  (typeof window !== "undefined" &&
    (window.WORKER_API_BASE || window.BOOKING_API_BASE)) ||
  "https://booking-api.dongjin3808.workers.dev";

export const CAMPAIGNS_COLLECTION = "campaigns";
export const CAMPAIGN_PRODUCTS_COLLECTION = "campaign_products";
export const ORDERS_COLLECTION = "deals_orders";
export const LOADING_TIPS_COLLECTION = "loading_tips";
export const LIVE_CONFIRMED_COLLECTION = "live_confirmed_orders";
export const ORDER_OPTION_PRESETS_COLLECTION = "order_option_presets";

const CANCELED_ITEM_STATUSES = new Set(["취소됨", "고객취소", "매장취소"]);
const LOCAL_ORDER_OPTIONS_KEY = "jangbogi_order_option_presets_v1";
const CACHE_TTL_MS = 30 * 1000;
const CUSTOMER_ORDERS_TTL_MS = 20 * 1000;

let campaignBundleCache = { data: null, expiresAt: 0, inFlight: null };
const customerOrdersCache = new Map();
let allOrdersCache = { rows: null, expiresAt: 0, inFlight: null };

function buildWorkerUrl(path, params = null) {
  const base = String(WORKER_API_BASE || "").replace(/\/+$/, "");
  const cleanPath = String(path || "").startsWith("/") ? path : `/${path}`;
  const url = new URL(`${base}${cleanPath}`);
  if (params && typeof params === "object") {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v).trim() !== "") {
        url.searchParams.set(k, String(v).trim());
      }
    });
  }
  return url.toString();
}

async function workerRequest(path, { method = "GET", query = null, body = null } = {}) {
  const headers = {};
  if (body !== null && body !== undefined) {
    headers["Content-Type"] = "application/json; charset=utf-8";
  }

  const res = await fetch(buildWorkerUrl(path, query), {
    method,
    headers,
    body: body !== null && body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store"
  });

  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch (_) {
    json = { ok: false, error: text || "Invalid JSON response" };
  }

  if (!res.ok || json.ok === false) {
    const err = new Error(json.error || json.message || `Worker HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

function parseItemsArray(raw) {
  if (Array.isArray(raw?.items)) return raw.items;
  const candidates = [raw?.itemsJson, raw?.items_json, raw?.data_json];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) {
      try {
        const parsed = JSON.parse(c);
        if (Array.isArray(parsed)) return parsed;
        if (parsed && Array.isArray(parsed.items)) return parsed.items;
      } catch (_) {}
    }
  }
  return [];
}

function parseQuantityDiscounts(raw = {}) {
  let list = raw.quantityDiscounts ?? raw.quantity_discounts ?? [];
  if (typeof list === "string" && list.trim()) {
    try {
      list = JSON.parse(list);
    } catch (_) {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((d) => ({
      minQty: Number(d?.minQty ?? d?.min_qty ?? 0),
      unitPrice: Number(d?.unitPrice ?? d?.unit_price ?? 0)
    }))
    .filter((d) => Number.isFinite(d.minQty) && d.minQty >= 2 && Number.isFinite(d.unitPrice) && d.unitPrice > 0)
    .sort((a, b) => a.minQty - b.minQty);
}

function extractList(res, keys = []) {
  if (!res || typeof res !== "object") return [];
  for (const k of keys) {
    if (Array.isArray(res[k])) return res[k];
  }
  if (res.data && typeof res.data === "object") {
    for (const k of keys) {
      if (Array.isArray(res.data[k])) return res.data[k];
    }
  }
  return [];
}

export function invalidateCampaignCache() {
  campaignBundleCache.expiresAt = 0;
  campaignBundleCache.data = null;
  campaignBundleCache.inFlight = null;
}

export function invalidateOrdersCache() {
  customerOrdersCache.clear();
  allOrdersCache.expiresAt = 0;
  allOrdersCache.rows = null;
  allOrdersCache.inFlight = null;
}

export function isCanceledItem(item) {
  return Boolean(item && CANCELED_ITEM_STATUSES.has(String(item.itemStatus || "").trim()));
}

export function isOrderCanceledStatus(status) {
  const st = String(status || "").trim();
  return st === "전체취소" || st === "취소" || st.startsWith("취소됨");
}

export function formatOrderSummary(items) {
  if (!Array.isArray(items) || items.length === 0) return "";
  return items
    .map((it) => {
      const title = it.productTitle || it.name || "상품";
      const opt = it.optionName ? `(${it.optionName})` : "";
      const qty = Number(it.qty || 0);
      const statusTag = isCanceledItem(it) ? " [취소됨]" : "";
      return `${title}${opt} x ${qty}개${statusTag}`;
    })
    .join(", ");
}

function normalizeProductDoc(raw = {}, fallbackId = "", fallbackCampaignId = "") {
  const productId = String(raw.productId || raw.id || raw.docId || fallbackId || "").trim();
  const campaignId = String(raw.campaignId || raw.campaign_id || fallbackCampaignId || "").trim();
  const unlimitedStock = Boolean(raw.unlimitedStock ?? raw.unlimited_stock);
  const stock = Number(raw.stock ?? 0);
  const sold = Number(raw.sold ?? 0);
  const pending = Number(raw.pending ?? 0);
  const soldOut =
    Boolean(raw.soldOut ?? raw.sold_out) ||
    (!unlimitedStock && stock > 0 && Math.max(0, stock - sold) <= 0);
  const quantityDiscounts = parseQuantityDiscounts(raw);

  return {
    ...raw,
    id: productId,
    productId,
    campaignId,
    name: String(raw.name || raw.title || ""),
    category: String(raw.category || "오늘공구"),
    price: Number(raw.price || 0),
    stock,
    sold,
    pending,
    unlimitedStock,
    soldOut,
    hidden: Boolean(raw.hidden),
    sortOrder: Number(raw.sortOrder ?? raw.sort_order ?? 0),
    quantityDiscounts
  };
}

function normalizeCampaignDoc(raw = {}, fallbackId = "", products = []) {
  const campaignId = String(raw.campaignId || raw.id || raw.docId || fallbackId || "").trim();
  return {
    ...raw,
    id: campaignId,
    campaignId,
    name: String(raw.name || raw.title || "공동구매 행사"),
    pickupDate: String(raw.pickupDate || raw.pickup_date || raw.dateId || "").slice(0, 10),
    status: String(raw.status || "ACTIVE"),
    exposed: raw.exposed === true || String(raw.exposed).toUpperCase() === "TRUE",
    manualSortEnabled:
      raw.manualSortEnabled === true || String(raw.manualSortEnabled).toUpperCase() === "TRUE",
    manualOrder: Number(raw.manualOrder || 0),
    products
  };
}

function normalizeOrderDoc(raw = {}) {
  const orderId = String(raw.orderId || raw.order_id || raw.id || raw.docId || "").trim();
  const items = parseItemsArray(raw);
  const phoneDigits = String(raw.customerPhone || raw.customer_phone || raw.phone4 || "").replace(
    /[^0-9]/g,
    ""
  );
  return {
    ...raw,
    id: orderId,
    orderId,
    createdAt: String(raw.createdAt || raw.created_at || ""),
    updatedAt: String(raw.updatedAt || raw.updated_at || ""),
    customerName: String(raw.customerName || raw.customer_name || raw.nickname || ""),
    customerPhone: String(raw.customerPhone || raw.customer_phone || raw.phone4 || ""),
    phone4: String(raw.phone4 || phoneDigits.slice(-4)),
    userId: String(raw.userId || raw.user_id || raw.kakaoId || raw.kakao_id || ""),
    status: String(raw.status || "주문접수"),
    totalPrice: Number(raw.totalPrice ?? raw.total_price ?? 0),
    memo: String(raw.memo || ""),
    itemsSummary: String(raw.itemsSummary || raw.items_summary || formatOrderSummary(items) || ""),
    campaignId: String(raw.campaignId || raw.campaign_id || ""),
    campaignName: String(raw.campaignName || raw.campaign_name || ""),
    pickupDate: String(raw.pickupDate || raw.pickup_date || ""),
    deliveryType: String(raw.deliveryType || raw.delivery_type || "pickup"),
    paymentType: String(raw.paymentType || raw.payment_type || "오프라인 결제"),
    items
  };
}

// 1) 행사 + 상품 + 팁 조회 (캐시 + 중복 요청 합치기)
export async function fetchCampaignsWithProducts(options = {}) {
  const forceRefresh = Boolean(options && options.forceRefresh);
  const now = Date.now();

  if (!forceRefresh && campaignBundleCache.data && now < campaignBundleCache.expiresAt) {
    return campaignBundleCache.data;
  }
  if (!forceRefresh && campaignBundleCache.inFlight) {
    return await campaignBundleCache.inFlight;
  }

  campaignBundleCache.inFlight = (async () => {
    const [campRes, prodRes, tipRes] = await Promise.all([
      workerRequest("/api/campaigns", { query: { includeProducts: "1" } }),
      workerRequest("/api/campaign-products").catch(() => ({ rows: [] })),
      workerRequest("/api/admin/tips").catch(() => ({ rows: [] }))
    ]);

    const rawCampaigns = extractList(campRes, ["campaigns", "rows", "items"]);
    const rawProducts = extractList(prodRes, ["products", "rows", "items"]);
    const rawTips = extractList(tipRes, ["rows", "items", "tips"]);

    const productsByCampaign = {};
    rawProducts.forEach((p) => {
      const item = normalizeProductDoc(p || {});
      if (!item.productId || !item.campaignId) return;
      if (!productsByCampaign[item.campaignId]) productsByCampaign[item.campaignId] = [];
      productsByCampaign[item.campaignId].push(item);
    });

    Object.keys(productsByCampaign).forEach((cid) => {
      productsByCampaign[cid].sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
    });

    const campaigns = rawCampaigns
      .map((raw) => {
        const campaignId = String(raw.campaignId || raw.id || raw.docId || "").trim();
        if (!campaignId) return null;
        const embeddedProds = Array.isArray(raw.products)
          ? raw.products.map((p, idx) =>
              normalizeProductDoc({ sortOrder: idx, ...p }, p?.id || `p-${idx}`, campaignId)
            )
          : [];
        const mergedMap = new Map();
        embeddedProds.forEach((p) => {
          if (p.productId) mergedMap.set(p.productId, p);
        });
        (productsByCampaign[campaignId] || []).forEach((p) => {
          if (p.productId) {
            mergedMap.set(p.productId, { ...(mergedMap.get(p.productId) || {}), ...p });
          }
        });
        const mergedProds = Array.from(mergedMap.values()).sort(
          (a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0)
        );
        return normalizeCampaignDoc(raw, campaignId, mergedProds);
      })
      .filter(Boolean);

    campaigns.sort((a, b) => {
      if (a.manualSortEnabled || b.manualSortEnabled) {
        const moDiff = Number(a.manualOrder || 999999) - Number(b.manualOrder || 999999);
        if (moDiff !== 0) return moDiff;
      }
      return String(a.pickupDate || "").localeCompare(String(b.pickupDate || ""));
    });

    const tips = rawTips
      .filter((t) => t && (t.title || t.sub))
      .map((t) => ({ title: String(t.title || "").trim(), sub: String(t.sub || "").trim() }));

    const result = { campaigns, tips };
    campaignBundleCache.data = result;
    campaignBundleCache.expiresAt = Date.now() + CACHE_TTL_MS;
    return result;
  })();

  try {
    return await campaignBundleCache.inFlight;
  } finally {
    campaignBundleCache.inFlight = null;
  }
}

export async function getCampaigns(options = {}) {
  const { campaigns } = await fetchCampaignsWithProducts(options);
  return campaigns;
}

export async function saveCampaign(campInput) {
  if (!campInput) return null;
  const campaignId = String(campInput.campaignId || campInput.id || `c-${Date.now()}`).trim();
  const nowIso = new Date().toISOString();
  const rawProds = Array.isArray(campInput.products) ? campInput.products : [];
  const normProds = rawProds.map((p, idx) =>
    normalizeProductDoc(
      { sortOrder: idx, ...p, campaignId },
      p?.id || `p-${campaignId}-${idx}`,
      campaignId
    )
  );

  const payload = {
    ...campInput,
    id: campaignId,
    campaignId,
    products: normProds,
    updatedAt: nowIso
  };

  await workerRequest("/api/campaigns", { method: "POST", body: payload });
  invalidateCampaignCache();
  return payload;
}

export async function deleteCampaign(campaignId) {
  const cid = String(campaignId || "").trim();
  if (!cid) return { ok: false };
  await workerRequest(`/api/campaigns/${encodeURIComponent(cid)}`, { method: "DELETE" });
  invalidateCampaignCache();
  return { ok: true };
}

export async function saveCampaignProduct(campaignId, prodInput) {
  const cid = String(campaignId || prodInput?.campaignId || "").trim();
  if (!cid || !prodInput) return null;
  const pid = String(prodInput.productId || prodInput.id || `p-${Date.now()}`).trim();
  const nowIso = new Date().toISOString();
  const normProd = normalizeProductDoc(
    { ...prodInput, id: pid, productId: pid, campaignId: cid },
    pid,
    cid
  );
  const payload = { ...normProd, id: pid, productId: pid, campaignId: cid, updatedAt: nowIso };

  await workerRequest("/api/campaign-products", { method: "POST", body: payload });
  invalidateCampaignCache();
  return payload;
}

export async function deleteCampaignProduct(campaignId, productId) {
  const pid = String(productId || "").trim();
  if (!pid) return { ok: false };
  await workerRequest(`/api/campaign-products/${encodeURIComponent(pid)}`, { method: "DELETE" });
  invalidateCampaignCache();
  return { ok: true };
}

// 2) 주문 생성 + 서버 재고 차감
export async function createOrderTransaction(orderInput) {
  const items = parseItemsArray(orderInput);
  const fallbackCampaignId = String(
    orderInput.campaignId || (items[0] && items[0].campaignId) || ""
  ).trim();
  const fallbackCampaignName = String(
    orderInput.campaignName || (items[0] && items[0].campaignName) || ""
  ).trim();
  const fallbackPickupDate = String(
    orderInput.pickupDate || (items[0] && items[0].dateId) || ""
  ).trim();
  const orderId = String(orderInput.orderId || `ORD-${Date.now()}`).trim();
  const nowIso = new Date().toISOString();

  const orderDoc = {
    id: orderId,
    orderId,
    createdAt: String(orderInput.createdAt || nowIso),
    customerName: String(orderInput.customerName || ""),
    nickname: String(orderInput.customerName || ""),
    customerPhone: String(orderInput.customerPhone || ""),
    phone4: String(orderInput.customerPhone || "").replace(/[^0-9]/g, "").slice(-4),
    userId: String(orderInput.userId || ""),
    kakaoId: String(orderInput.userId || ""),
    status: String(orderInput.status || "주문접수"),
    totalPrice: Number(orderInput.totalPrice || 0),
    memo: String(orderInput.memo || ""),
    itemsSummary: orderInput.itemsSummary
      ? String(orderInput.itemsSummary)
      : formatOrderSummary(items),
    campaignId: fallbackCampaignId,
    campaignName: fallbackCampaignName,
    pickupDate: fallbackPickupDate,
    deliveryType: String(orderInput.deliveryType || "pickup"),
    paymentType: String(orderInput.paymentType || "오프라인 결제"),
    items
  };

  const res = await workerRequest("/api/deals-orders", {
    method: "POST",
    body: { order: orderDoc, adjustStock: true }
  });

  invalidateCampaignCache();
  invalidateOrdersCache();
  return normalizeOrderDoc(res.order || res.data || orderDoc);
}

// 3) 주문 수정/취소 + 서버 재고 증감
export async function updateOrderTransaction(patchInput) {
  const orderId = String((patchInput && (patchInput.orderId || patchInput.id)) || "").trim();
  if (!orderId) throw new Error("orderId가 필요합니다.");

  const payload = {
    ...patchInput,
    orderId,
    adjustStock: true
  };

  const res = await workerRequest(`/api/deals-orders/${encodeURIComponent(orderId)}`, {
    method: "PATCH",
    body: payload
  });

  invalidateCampaignCache();
  invalidateOrdersCache();
  return normalizeOrderDoc(res.order || res.data || { orderId, ...patchInput });
}

// 4) 내 주문 조회 (20초 캐시)
export async function fetchOrdersByCustomer({
  customerPhone = "",
  userId = "",
  forceRefresh = false
}) {
  const cleanUserId = String(userId || "").trim();
  const cleanPhone = String(customerPhone || "").trim();
  const key = `u:${cleanUserId}|p:${cleanPhone}`;
  const now = Date.now();
  const cached = customerOrdersCache.get(key);
  if (!forceRefresh && cached && now < cached.expiresAt) {
    return cached.rows;
  }

  const query = {};
  if (cleanUserId) query.userId = cleanUserId;
  if (cleanPhone) query.customerPhone = cleanPhone;

  const res = await workerRequest("/api/deals-orders", { query });
  const rawList = extractList(res, ["orders", "rows", "items"]);
  const rows = rawList.map(normalizeOrderDoc).filter((r) => r.orderId);
  rows.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));

  customerOrdersCache.set(key, { rows, expiresAt: now + CUSTOMER_ORDERS_TTL_MS });
  return rows;
}

export async function saveLiveConfirmedOrderIds(orderIds = []) {
  const nowIso = new Date().toISOString();
  const list = Array.from(
    new Set((orderIds || []).map((x) => String(x || "").trim()).filter(Boolean))
  );
  if (!list.length) return [];

  await Promise.all(
    list.map((id) =>
      workerRequest(`/api/admin/live_confirmed/${encodeURIComponent(id)}`, {
        method: "PUT",
        body: { id, orderId: id, confirmedAt: nowIso }
      })
    )
  );
  return list;
}

export async function fetchAllOrders(options = {}) {
  const forceRefresh = Boolean(options && options.forceRefresh);
  const now = Date.now();
  if (!forceRefresh && allOrdersCache.rows && now < allOrdersCache.expiresAt) {
    return allOrdersCache.rows;
  }
  if (!forceRefresh && allOrdersCache.inFlight) {
    return await allOrdersCache.inFlight;
  }

  allOrdersCache.inFlight = (async () => {
    const res = await workerRequest("/api/deals-orders");
    const rawList = extractList(res, ["orders", "rows", "items"]);
    const list = rawList.map(normalizeOrderDoc).filter((r) => r.orderId);
    list.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    allOrdersCache.rows = list;
    allOrdersCache.expiresAt = Date.now() + CUSTOMER_ORDERS_TTL_MS;
    return list;
  })();

  try {
    return await allOrdersCache.inFlight;
  } finally {
    allOrdersCache.inFlight = null;
  }
}

function readLocalOrderOptionPresets() {
  try {
    const raw = localStorage.getItem(LOCAL_ORDER_OPTIONS_KEY);
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function writeLocalOrderOptionPresets(list) {
  try {
    localStorage.setItem(LOCAL_ORDER_OPTIONS_KEY, JSON.stringify(Array.isArray(list) ? list : []));
  } catch (_) {}
}

export async function fetchOrderOptionPresets() {
  const localList = readLocalOrderOptionPresets();
  try {
    const res = await workerRequest("/api/admin/order_options");
    const rawRows = extractList(res, ["rows", "items", "presets"]);
    if (!rawRows.length) return localList;

    const list = rawRows
      .map((raw, pIdx) => {
        const id = String(raw.id || raw.docId || `preset_${pIdx}`).trim();
        if (!id) return null;
        const items = Array.isArray(raw.items)
          ? raw.items.map((it, idx) => ({
              id: String(it?.id || `opt_item_${idx}`),
              name: String(it?.name || "").trim(),
              sortOrder: Number(it?.sortOrder ?? idx)
            }))
          : [];
        items.sort((a, b) => a.sortOrder - b.sortOrder);
        return {
          id,
          name: String(raw.name || "새 선택옵션").trim() || "새 선택옵션",
          sortOrder: Number(raw.sortOrder ?? pIdx),
          items
        };
      })
      .filter(Boolean);

    list.sort((a, b) => a.sortOrder - b.sortOrder);
    writeLocalOrderOptionPresets(list);
    return list;
  } catch (err) {
    console.warn("[fetchOrderOptionPresets] Workers 조회 실패, 로컬 사용:", err);
    return localList;
  }
}

export async function saveOrderOptionPresets(presets = []) {
  const normalized = (Array.isArray(presets) ? presets : []).map((p, idx) => {
    const id = String(p?.id || `preset_${Date.now()}_${idx}`).trim();
    const items = (Array.isArray(p?.items) ? p.items : []).map((it, itemIdx) => ({
      id: String(it?.id || `item_${Date.now()}_${idx}_${itemIdx}`).trim(),
      name: String(it?.name || "").trim(),
      sortOrder: itemIdx
    }));
    return {
      id,
      name: String(p?.name || "새 선택옵션").trim() || "새 선택옵션",
      sortOrder: idx,
      items,
      updatedAt: new Date().toISOString()
    };
  });

  writeLocalOrderOptionPresets(normalized);

  try {
    const existingRes = await workerRequest("/api/admin/order_options");
    const existingRows = extractList(existingRes, ["rows", "items", "presets"]);
    const keepIds = new Set(normalized.map((p) => p.id));

    await Promise.all([
      ...existingRows
        .map((r) => String(r?.id || ""))
        .filter((id) => id && !keepIds.has(id))
        .map((id) =>
          workerRequest(`/api/admin/order_options/${encodeURIComponent(id)}`, { method: "DELETE" })
        ),
      ...normalized.map((p) =>
        workerRequest(`/api/admin/order_options/${encodeURIComponent(p.id)}`, {
          method: "PUT",
          body: p
        })
      )
    ]);
  } catch (err) {
    console.warn("[saveOrderOptionPresets] Workers 저장 실패, 로컬에만 반영됨:", err);
  }

  return normalized;
}

export const storeApi = {
  isCanceledItem,
  isOrderCanceledStatus,
  formatOrderSummary,
  invalidateCampaignCache,
  invalidateOrdersCache,
  fetchCampaignsWithProducts,
  getCampaigns,
  saveCampaign,
  deleteCampaign,
  saveCampaignProduct,
  deleteCampaignProduct,
  createOrderTransaction,
  updateOrderTransaction,
  fetchOrdersByCustomer,
  saveLiveConfirmedOrderIds,
  fetchAllOrders,
  fetchOrderOptionPresets,
  saveOrderOptionPresets
};

if (typeof window !== "undefined") {
  window.FirestoreStore = Object.assign(window.FirestoreStore || {}, storeApi);
  window.CampaignsStore = Object.assign(window.CampaignsStore || {}, storeApi);
}