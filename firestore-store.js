// firestore-store.js
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  writeBatch,
  runTransaction,
  query,
  where,
  orderBy
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAwcV9EUgmo-jIgDjxtAFc03qtP3YA-GDM",
  authDomain: "jangbogi-store.firebaseapp.com",
  projectId: "jangbogi-store",
  storageBucket: "jangbogi-store.firebasestorage.app",
  messagingSenderId: "514243433275",
  appId: "1:514243433275:web:ce53d20a24331e5c68dd1e",
  measurementId: "G-DSP4SLHJJV"
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app);

export const CAMPAIGNS_COLLECTION = "campaigns";
export const CAMPAIGN_PRODUCTS_COLLECTION = "campaign_products";
export const ORDERS_COLLECTION = "orders";
export const LOADING_TIPS_COLLECTION = "loading_tips";
export const LIVE_CONFIRMED_COLLECTION = "live_confirmed_orders";
export const ORDER_OPTION_PRESETS_COLLECTION = "order_option_presets";

const CANCELED_ITEM_STATUSES = new Set(["취소됨", "고객취소", "매장취소"]);
const LOCAL_ORDER_OPTIONS_KEY = "jangbogi_order_option_presets_v1";
const CACHE_TTL_MS = 30 * 1000;

let campaignBundleCache = { data: null, expiresAt: 0, inFlight: null };
const customerOrdersCache = new Map();

export function invalidateCampaignCache() {
  campaignBundleCache.expiresAt = 0;
  campaignBundleCache.data = null;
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
  return items.map((it) => {
    const title = it.productTitle || it.name || "상품";
    const opt = it.optionName ? `(${it.optionName})` : "";
    const qty = Number(it.qty || 0);
    const statusTag = isCanceledItem(it) ? " [취소됨]" : "";
    return `${title}${opt} x ${qty}개${statusTag}`;
  }).join(", ");
}

function normalizeProductDoc(raw = {}, fallbackId = "", fallbackCampaignId = "") {
  const productId = String(raw.productId || raw.id || fallbackId || "").trim();
  const campaignId = String(raw.campaignId || fallbackCampaignId || "").trim();
  const unlimitedStock = Boolean(raw.unlimitedStock);
  const stock = Number(raw.stock || 0);
  const sold = Number(raw.sold || 0);
  const soldOut = Boolean(raw.soldOut) || (!unlimitedStock && Math.max(0, stock - sold) <= 0);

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
    pending: Number(raw.pending || 0),
    unlimitedStock,
    soldOut,
    hidden: Boolean(raw.hidden),
    sortOrder: Number(raw.sortOrder || 0)
  };
}

function normalizeCampaignDoc(raw = {}, fallbackId = "", products = []) {
  const campaignId = String(raw.campaignId || raw.id || fallbackId || "").trim();
  return {
    ...raw,
    id: campaignId,
    campaignId,
    name: String(raw.name || "공동구매 행사"),
    pickupDate: String(raw.pickupDate || raw.dateId || "").slice(0, 10),
    status: String(raw.status || "ACTIVE"),
    exposed: raw.exposed === true || String(raw.exposed).toUpperCase() === "TRUE",
    manualSortEnabled: raw.manualSortEnabled === true || String(raw.manualSortEnabled).toUpperCase() === "TRUE",
    manualOrder: Number(raw.manualOrder || 0),
    products
  };
}

// 1) 행사 + 상품 + 팁 조회 (메모리 캐시 + 중복 요청 합치기)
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
    const [campSnap, prodSnap, tipSnap] = await Promise.all([
      getDocs(collection(db, CAMPAIGNS_COLLECTION)),
      getDocs(collection(db, CAMPAIGN_PRODUCTS_COLLECTION)),
      getDocs(collection(db, LOADING_TIPS_COLLECTION))
    ]);

    const productsByCampaign = {};
    prodSnap.forEach((d) => {
      const item = normalizeProductDoc(d.data() || {}, d.id);
      if (!item.productId || !item.campaignId) return;
      if (!productsByCampaign[item.campaignId]) productsByCampaign[item.campaignId] = [];
      productsByCampaign[item.campaignId].push(item);
    });

    Object.keys(productsByCampaign).forEach((cid) => {
      productsByCampaign[cid].sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
    });

    const campaigns = [];
    campSnap.forEach((d) => {
      const raw = d.data() || {};
      const campaignId = String(raw.campaignId || d.id).trim();
      if (!campaignId) return;
      const embeddedProds = Array.isArray(raw.products)
        ? raw.products.map((p, idx) => normalizeProductDoc({ sortOrder: idx, ...p }, p?.id || `p-${idx}`, campaignId))
        : [];
      const mergedMap = new Map();
      embeddedProds.forEach((p) => { if (p.productId) mergedMap.set(p.productId, p); });
      (productsByCampaign[campaignId] || []).forEach((p) => {
        if (p.productId) mergedMap.set(p.productId, { ...(mergedMap.get(p.productId) || {}), ...p });
      });
      const mergedProds = Array.from(mergedMap.values()).sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
      campaigns.push(normalizeCampaignDoc(raw, d.id, mergedProds));
    });

    campaigns.sort((a, b) => {
      if (a.manualSortEnabled || b.manualSortEnabled) {
        const moDiff = Number(a.manualOrder || 999999) - Number(b.manualOrder || 999999);
        if (moDiff !== 0) return moDiff;
      }
      return String(a.pickupDate || "").localeCompare(String(b.pickupDate || ""));
    });

    const tips = [];
    tipSnap.forEach((d) => {
      const t = d.data() || {};
      if (t.title || t.sub) {
        tips.push({ title: String(t.title || "").trim(), sub: String(t.sub || "").trim() });
      }
    });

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
    normalizeProductDoc({ sortOrder: idx, ...p, campaignId }, p?.id || `p-${campaignId}-${idx}`, campaignId)
  );

  const payload = {
    ...campInput,
    id: campaignId,
    campaignId,
    products: normProds,
    updatedAt: nowIso
  };

  const batch = writeBatch(db);
  batch.set(doc(db, CAMPAIGNS_COLLECTION, campaignId), payload, { merge: true });
  normProds.forEach((p, idx) => {
    const pid = String(p.productId || p.id || `p-${campaignId}-${idx}`).trim();
    batch.set(
      doc(db, CAMPAIGN_PRODUCTS_COLLECTION, pid),
      {
        ...p,
        id: pid,
        productId: pid,
        campaignId,
        sortOrder: idx,
        updatedAt: nowIso
      },
      { merge: true }
    );
  });
  await batch.commit();
  invalidateCampaignCache();
  return payload;
}

export async function deleteCampaign(campaignId) {
  const cid = String(campaignId || "").trim();
  if (!cid) return { ok: false };

  const prodSnap = await getDocs(query(collection(db, CAMPAIGN_PRODUCTS_COLLECTION), where("campaignId", "==", cid)));
  const batch = writeBatch(db);
  prodSnap.forEach((d) => batch.delete(d.ref));
  batch.delete(doc(db, CAMPAIGNS_COLLECTION, cid));
  await batch.commit();
  invalidateCampaignCache();
  return { ok: true };
}

export async function saveCampaignProduct(campaignId, prodInput) {
  const cid = String(campaignId || prodInput?.campaignId || "").trim();
  if (!cid || !prodInput) return null;
  const pid = String(prodInput.productId || prodInput.id || `p-${Date.now()}`).trim();
  const nowIso = new Date().toISOString();
  const normProd = normalizeProductDoc({ ...prodInput, id: pid, productId: pid, campaignId: cid }, pid, cid);
  const payload = {
    ...normProd,
    id: pid,
    productId: pid,
    campaignId: cid,
    updatedAt: nowIso
  };

  await setDoc(doc(db, CAMPAIGN_PRODUCTS_COLLECTION, pid), payload, { merge: true });
  invalidateCampaignCache();
  return payload;
}

export async function deleteCampaignProduct(campaignId, productId) {
  const cid = String(campaignId || "").trim();
  const pid = String(productId || "").trim();
  if (!pid) return { ok: false };

  await deleteDoc(doc(db, CAMPAIGN_PRODUCTS_COLLECTION, pid));
  invalidateCampaignCache();
  return { ok: true };
}

// 2) 주문 생성 + 재고 트랜잭션 차감
export async function createOrderTransaction(orderInput) {
  const items = Array.isArray(orderInput.items) ? orderInput.items : [];
  const fallbackCampaignId = String(orderInput.campaignId || (items[0] && items[0].campaignId) || "").trim();
  const fallbackCampaignName = String(orderInput.campaignName || (items[0] && items[0].campaignName) || "").trim();
  const fallbackPickupDate = String(orderInput.pickupDate || (items[0] && items[0].dateId) || "").trim();
  const orderId = String(orderInput.orderId || `ORD-${Date.now()}`).trim();

  const deltaByProductId = new Map();
  for (const it of items) {
    if (isCanceledItem(it)) continue;
    const qty = Math.max(0, Number(it.qty || 0));
    if (qty <= 0) continue;
    const pid = String(it.productId || it.id || "").trim();
    if (!pid) {
      throw new Error(`상품 ID가 없어 재고를 확인할 수 없습니다: ${it.productTitle || it.name || "상품"}`);
    }
    deltaByProductId.set(pid, (deltaByProductId.get(pid) || 0) + qty);
  }

  const created = await runTransaction(db, async (tx) => {
    const productEntries = [];
    for (const [pid, deltaQty] of deltaByProductId.entries()) {
      const prodRef = doc(db, CAMPAIGN_PRODUCTS_COLLECTION, pid);
      const snap = await tx.get(prodRef);
      if (!snap.exists()) {
        throw new Error(`상품을 찾을 수 없습니다. (${pid})`);
      }
      productEntries.push({ pid, deltaQty, prodRef, data: snap.data() || {} });
    }

    const nowIso = new Date().toISOString();
    for (const entry of productEntries) {
      const p = entry.data;
      const unlimited = Boolean(p.unlimitedStock);
      const curStock = Number(p.stock || 0);
      const curSold = Number(p.sold || 0);
      const nextSold = Math.max(0, curSold + entry.deltaQty);

      if (!unlimited && entry.deltaQty > 0) {
        const available = Math.max(0, curStock - curSold);
        if (available < entry.deltaQty) {
          throw new Error(`'${p.name || "상품"}' 재고가 부족합니다. (남은 재고: ${available}개, 요청: ${entry.deltaQty}개)`);
        }
      }

      const updatePayload = {
        sold: nextSold,
        updatedAt: nowIso
      };
      if (!unlimited) {
        updatePayload.soldOut = Math.max(0, curStock - nextSold) <= 0;
      }
      tx.update(entry.prodRef, updatePayload);
    }

    const orderDoc = {
      orderId,
      createdAt: String(orderInput.createdAt || nowIso),
      customerName: String(orderInput.customerName || ""),
      customerPhone: String(orderInput.customerPhone || ""),
      userId: String(orderInput.userId || ""),
      status: String(orderInput.status || "주문접수"),
      totalPrice: Number(orderInput.totalPrice || 0),
      memo: String(orderInput.memo || ""),
      itemsSummary: orderInput.itemsSummary ? String(orderInput.itemsSummary) : formatOrderSummary(items),
      campaignId: fallbackCampaignId,
      campaignName: fallbackCampaignName,
      pickupDate: fallbackPickupDate,
      deliveryType: String(orderInput.deliveryType || "pickup"),
      paymentType: String(orderInput.paymentType || "오프라인 결제"),
      items
    };

    const orderRef = doc(db, ORDERS_COLLECTION, orderId);
    tx.set(orderRef, orderDoc);
    return orderDoc;
  });

  invalidateCampaignCache();
  customerOrdersCache.clear();
  return created;
}

// 3) 주문 수정/취소 + 재고 트랜잭션 증감
export async function updateOrderTransaction(patchInput) {
  const orderId = String((patchInput && patchInput.orderId) || "").trim();
  if (!orderId) throw new Error("orderId가 필요합니다.");

  const updated = await runTransaction(db, async (tx) => {
    const orderRef = doc(db, ORDERS_COLLECTION, orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error("해당 주문을 찾을 수 없습니다.");

    const existing = orderSnap.data() || {};
    const nextStatus = patchInput.status !== undefined ? String(patchInput.status) : existing.status;
    const nextTotal = patchInput.totalPrice !== undefined ? Number(patchInput.totalPrice) : Number(existing.totalPrice || 0);
    const nextMemo = patchInput.memo !== undefined ? String(patchInput.memo) : String(existing.memo || "");
    const nextItems = Array.isArray(patchInput.items) ? patchInput.items : (Array.isArray(existing.items) ? existing.items : []);
    const nextSummary = patchInput.itemsSummary !== undefined
      ? String(patchInput.itemsSummary)
      : (Array.isArray(patchInput.items) ? formatOrderSummary(nextItems) : String(existing.itemsSummary || ""));

    const wasCanceled = isOrderCanceledStatus(existing.status);
    const isNowCanceled = isOrderCanceledStatus(nextStatus);

    const sumByProductId = (list, wholeCanceled) => {
      const map = new Map();
      if (wholeCanceled || !Array.isArray(list)) return map;
      for (const it of list) {
        if (isCanceledItem(it)) continue;
        const qty = Math.max(0, Number(it.qty || 0));
        if (qty <= 0) continue;
        const pid = String(it.productId || it.id || "").trim();
        if (!pid) continue;
        map.set(pid, (map.get(pid) || 0) + qty);
      }
      return map;
    };

    const prevMap = sumByProductId(existing.items, wasCanceled);
    const nextMap = sumByProductId(nextItems, isNowCanceled);
    const allPids = new Set([...prevMap.keys(), ...nextMap.keys()]);

    const loadedProducts = new Map();
    for (const pid of allPids) {
      const diffSold = (nextMap.get(pid) || 0) - (prevMap.get(pid) || 0);
      if (diffSold !== 0) {
        const pRef = doc(db, CAMPAIGN_PRODUCTS_COLLECTION, pid);
        const pSnap = await tx.get(pRef);
        if (pSnap.exists()) {
          loadedProducts.set(pid, { pRef, data: pSnap.data() || {}, diffSold });
        }
      }
    }

    const nowIso = new Date().toISOString();
    for (const [pid, entry] of loadedProducts.entries()) {
      const p = entry.data;
      const unlimited = Boolean(p.unlimitedStock);
      const curStock = Number(p.stock || 0);
      const curSold = Number(p.sold || 0);
      const nextSold = Math.max(0, curSold + entry.diffSold);

      if (!unlimited && entry.diffSold > 0) {
        const available = Math.max(0, curStock - curSold);
        if (available < entry.diffSold) {
          throw new Error(`'${p.name || pid}' 재고가 부족합니다. (남은 재고: ${available}개, 요청: ${entry.diffSold}개)`);
        }
      }

      const prodUpdate = { sold: nextSold, updatedAt: nowIso };
      if (!unlimited) {
        prodUpdate.soldOut = Math.max(0, curStock - nextSold) <= 0;
      }
      tx.update(entry.pRef, prodUpdate);
    }

    const orderUpdate = {
      status: nextStatus,
      totalPrice: nextTotal,
      memo: nextMemo,
      itemsSummary: nextSummary,
      items: nextItems,
      updatedAt: nowIso
    };
    tx.update(orderRef, orderUpdate);

    return { orderId, ...orderUpdate };
  });

  invalidateCampaignCache();
  customerOrdersCache.clear();
  return updated;
}

// 4) 내 주문 조회(전화번호 또는 userId 기준 - 20초 캐시)
export async function fetchOrdersByCustomer({ customerPhone = "", userId = "", forceRefresh = false }) {
  const key = `${String(userId || "").trim()}|${String(customerPhone || "").trim()}`;
  const now = Date.now();
  const cached = customerOrdersCache.get(key);
  if (!forceRefresh && cached && now < cached.expiresAt) {
    return cached.rows;
  }

  const ordersCol = collection(db, ORDERS_COLLECTION);
  let q = null;
  if (userId) {
    q = query(ordersCol, where("userId", "==", String(userId).trim()), orderBy("createdAt", "desc"));
  } else if (customerPhone) {
    q = query(ordersCol, where("customerPhone", "==", String(customerPhone).trim()), orderBy("createdAt", "desc"));
  } else {
    q = query(ordersCol, orderBy("createdAt", "desc"));
  }
  const snap = await getDocs(q);
  const rows = snap.docs.map((d) => ({ orderId: d.id, ...(d.data() || {}) }));
  customerOrdersCache.set(key, { rows, expiresAt: now + 20 * 1000 });
  return rows;
}

export async function saveLiveConfirmedOrderIds(orderIds = []) {
  const nowIso = new Date().toISOString();
  const list = Array.from(new Set((orderIds || []).map((x) => String(x || "").trim()).filter(Boolean)));
  if (!list.length) return [];

  const batch = writeBatch(db);
  list.forEach((id) => {
    batch.set(doc(db, LIVE_CONFIRMED_COLLECTION, id), { orderId: id, confirmedAt: nowIso }, { merge: true });
  });
  await batch.commit();
  return list;
}

export async function fetchAllOrders() {
  const snap = await getDocs(collection(db, ORDERS_COLLECTION));
  const list = snap.docs.map((d) => ({ orderId: d.id, ...(d.data() || {}) }));
  list.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return list;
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
    const snap = await getDocs(collection(db, ORDER_OPTION_PRESETS_COLLECTION));
    if (snap.empty) return localList;

    const list = [];
    snap.forEach((d) => {
      const raw = d.data() || {};
      const id = String(raw.id || d.id || "").trim();
      if (!id) return;
      const items = Array.isArray(raw.items)
        ? raw.items.map((it, idx) => ({
            id: String(it?.id || `opt_item_${idx}`),
            name: String(it?.name || "").trim(),
            sortOrder: Number(it?.sortOrder ?? idx)
          }))
        : [];
      items.sort((a, b) => a.sortOrder - b.sortOrder);
      list.push({
        id,
        name: String(raw.name || "새 선택옵션").trim() || "새 선택옵션",
        sortOrder: Number(raw.sortOrder ?? 0),
        items
      });
    });

    list.sort((a, b) => a.sortOrder - b.sortOrder);
    writeLocalOrderOptionPresets(list);
    return list;
  } catch (err) {
    console.warn("[fetchOrderOptionPresets] Firestore 조회 실패, 로컬 사용:", err);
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
    const existingSnap = await getDocs(collection(db, ORDER_OPTION_PRESETS_COLLECTION));
    const batch = writeBatch(db);
    const keepIds = new Set(normalized.map((p) => p.id));

    existingSnap.forEach((d) => {
      if (!keepIds.has(d.id)) {
        batch.delete(d.ref);
      }
    });

    normalized.forEach((p) => {
      batch.set(doc(db, ORDER_OPTION_PRESETS_COLLECTION, p.id), p, { merge: true });
    });

    await batch.commit();
  } catch (err) {
    console.warn("[saveOrderOptionPresets] Firestore 저장 실패, 로컬에만 반영됨:", err);
  }

  return normalized;
}

export const storeApi = {
  db,
  isCanceledItem,
  isOrderCanceledStatus,
  formatOrderSummary,
  invalidateCampaignCache,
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