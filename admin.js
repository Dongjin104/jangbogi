import {
  fetchAllOrders,
  updateOrderTransaction,
  formatOrderSummary
} from './firestore-store.js';

AdminAuth.requireAdmin();

const WORKER_API_BASE =
  (typeof window !== 'undefined' &&
    (window.WORKER_API_BASE || window.BOOKING_API_BASE)) ||
  'https://booking-api.dongjin3808.workers.dev';

const ADMIN_PRODUCTS_KEY = 'gonggu_products';
const ADMIN_ORDERS_KEY = 'gonggu_orders';
const ADMIN_CATEGORIES_KEY = 'gonggu_categories';
const ADMIN_CONFIRMED_KEY = 'gonggu_confirmed_orders';
const ADMIN_LAST_VIEW_KEY = 'admin_last_active_view_v1';
const ORDER_CACHE_TTL_MS = 90 * 1000;

const DEFAULT_CATEGORIES = ['오늘공구', '과일', '야채'];
const ORDER_STATUSES = ['주문접수', '픽업완료', '부분취소', '전체취소'];

let cachedOrders = [];
let lastOrdersFetchedAt = 0;
let inflightOrdersPromise = null;

let currentActiveAdminView = (function readInitialView() {
  try {
    const saved = sessionStorage.getItem(ADMIN_LAST_VIEW_KEY);
    return saved || 'dashboard';
  } catch (e) {
    return 'dashboard';
  }
})();

function saveActiveAdminView(viewKey) {
  try {
    if (!viewKey) return;
    currentActiveAdminView = viewKey;
    sessionStorage.setItem(ADMIN_LAST_VIEW_KEY, viewKey);
    const preStyle = document.getElementById('prehide-dashboard-live');
    if (viewKey !== 'live-orders' && preStyle) {
      preStyle.remove();
    }
    if (viewKey === 'products' && typeof window.AdminProducts !== 'undefined' && typeof window.AdminProducts.init === 'function') {
      window.AdminProducts.init();
    }
  } catch (e) { }
}

function getSavedActiveAdminView() {
  try {
    return sessionStorage.getItem(ADMIN_LAST_VIEW_KEY) || '';
  } catch (e) {
    return '';
  }
}

const dom = {
  btnOpenDrawer: document.getElementById('btnOpenDrawer'),
  btnCloseDrawer: document.getElementById('btnCloseDrawer'),
  drawerBackdrop: document.getElementById('drawerBackdrop'),
  drawerPanel: document.getElementById('drawerPanel'),
  btnAdminLogout: document.getElementById('btnAdminLogout'),
  navButtons: Array.from(document.querySelectorAll('.drawer-nav-btn')),
  views: {
    campaigns: document.getElementById('view-campaigns'),
    products: document.getElementById('view-products'),
    orders: document.getElementById('view-orders'),
    dashboard: document.getElementById('view-dashboard'),
    phrases: document.getElementById('view-phrases'),
    templates: document.getElementById('view-templates'),
    category: document.getElementById('view-category'),
    orderOptions: document.getElementById('view-order-options'),
    sales: document.getElementById('view-sales'),
    settings: document.getElementById('view-settings')
  },
  // 실시간 / 주문 관리
  soundAlertToggle: document.getElementById('soundAlertToggle'),
  btnRefreshRealtime: document.getElementById('btnRefreshRealtime'),
  unconfirmedCountText: document.getElementById('unconfirmedCountText'),
  btnMarkAllConfirmed: document.getElementById('btnMarkAllConfirmed'),
  realtimeOrderList: document.getElementById('realtimeOrderList'),
  orderSearchBuyer: document.getElementById('orderSearchBuyer'),
  orderSearchProd: document.getElementById('orderSearchProd'),
  orderSearchStatus: document.getElementById('orderSearchStatus'),
  btnResetOrderFilter: document.getElementById('btnResetOrderFilter'),
  btnApplyOrderFilter: document.getElementById('btnApplyOrderFilter'),
  btnRefreshOrdersView: document.getElementById('btnRefreshOrdersView'),
  orderSummaryStrip: document.getElementById('orderSummaryStrip'),
  manageOrderList: document.getElementById('manageOrderList'),
  // 상품 관리
  btnToggleProductForm: document.getElementById('btnToggleProductForm'),
  productCreateCard: document.getElementById('productCreateCard'),
  newProductForm: document.getElementById('newProductForm'),
  newProdDate: document.getElementById('newProdDate'),
  newProdCat: document.getElementById('newProdCat'),
  newProdTitle: document.getElementById('newProdTitle'),
  newOptName: document.getElementById('newOptName'),
  newOptPrice: document.getElementById('newOptPrice'),
  newOptStock: document.getElementById('newOptStock'),
  newProdImg: document.getElementById('newProdImg'),
  prodSearchName: document.getElementById('prodSearchName'),
  prodSearchCat: document.getElementById('prodSearchCat'),
  btnResetProdFilter: document.getElementById('btnResetProdFilter'),
  btnApplyProdFilter: document.getElementById('btnApplyProdFilter'),
  prodResultCount: document.getElementById('prodResultCount'),
  manageProductList: document.getElementById('manageProductList'),
  // 카테고리
  btnAddCategory: document.getElementById('btnAddCategory'),
  categoryListContainer: document.getElementById('categoryListContainer')
};

function won(n) {
  return `${Number(n || 0).toLocaleString('ko-KR')}원`;
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function shortDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yy}-${mm}-${dd} ${hh}:${mi}`;
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function writeJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (e) { }
}

function getCategories() {
  const list = readJson(ADMIN_CATEGORIES_KEY, null);
  return Array.isArray(list) && list.length > 0 ? list : [...DEFAULT_CATEGORIES];
}

function saveCategories(list) {
  writeJson(ADMIN_CATEGORIES_KEY, list);
}

function getProducts() {
  const list = readJson(ADMIN_PRODUCTS_KEY, []);
  return Array.isArray(list) ? list : [];
}

function saveProducts(list) {
  writeJson(ADMIN_PRODUCTS_KEY, list);
}

function getLocalOrders() {
  const list = readJson(ADMIN_ORDERS_KEY, []);
  return Array.isArray(list) ? list : [];
}

function saveLocalOrders(list) {
  writeJson(ADMIN_ORDERS_KEY, list);
}

function getConfirmedSet() {
  const arr = readJson(ADMIN_CONFIRMED_KEY, []);
  return new Set(Array.isArray(arr) ? arr : []);
}

function saveConfirmedSet(setObj) {
  writeJson(ADMIN_CONFIRMED_KEY, Array.from(setObj));
}

function normalizeWorkerOrder(raw) {
  const o = raw || {};
  const orderId = String(o.orderId || o.id || '').trim();
  const items = Array.isArray(o.items) ? o.items : [];
  const firstItem = items[0] || {};
  const pickupDate = o.pickupDate || o.dateId || firstItem.dateId || '';
  return {
    ...o,
    orderId,
    pickupDate,
    createdAt: o.createdAt || '',
    customerName: o.customerName || '',
    customerPhone: o.customerPhone || '',
    status: o.status || '주문접수',
    totalPrice: Number(o.totalPrice || 0),
    memo: o.memo || '',
    items,
    itemsSummary: o.itemsSummary || (typeof formatOrderSummary === 'function' ? formatOrderSummary(items) : '')
  };
}

function syncOrdersToActiveViews(orders) {
  const safeOrders = Array.isArray(orders) ? orders : [];
  window.cachedOrders = safeOrders;
  window.latestOrders = safeOrders;

  if (typeof currentActiveAdminView === 'undefined' || currentActiveAdminView !== 'campaigns') {
    if (typeof AdminDashboard !== 'undefined' && typeof AdminDashboard.setOrders === 'function') {
      AdminDashboard.setOrders(safeOrders);
    }
  }
  if (typeof AdminOrders !== 'undefined' && typeof AdminOrders.setOrders === 'function') {
    AdminOrders.setOrders(safeOrders);
  }
}

function isOrderCacheFresh(maxAgeMs = ORDER_CACHE_TTL_MS) {
  if (!Array.isArray(cachedOrders) || cachedOrders.length === 0) return false;
  if (!lastOrdersFetchedAt) return false;
  return (Date.now() - lastOrdersFetchedAt) < maxAgeMs;
}

// Workers/D1에서 주문 목록 조회 (캐시 우선 + 강제 갱신 옵션 + 네트워크 오류 시에만 로컬 폴백)
async function fetchOrdersFromWorker(showToastOnError = false, options = {}) {
  const force = Boolean(options?.force);
  const maxAgeMs = typeof options?.maxAgeMs === 'number' ? options.maxAgeMs : ORDER_CACHE_TTL_MS;

  const localFallback = () => {
    const rawLocal = typeof getLocalOrders === 'function' ? getLocalOrders() : [];
    return (Array.isArray(rawLocal) ? rawLocal : []).map(normalizeWorkerOrder);
  };

  if (!force) {
    if (isOrderCacheFresh(maxAgeMs)) {
      syncOrdersToActiveViews(cachedOrders);
      return cachedOrders;
    }
    if (!cachedOrders.length) {
      const localList = localFallback();
      if (localList.length > 0) {
        cachedOrders = localList;
        syncOrdersToActiveViews(cachedOrders);
        if (!lastOrdersFetchedAt) {
          lastOrdersFetchedAt = Date.now() - Math.floor(maxAgeMs * 0.75);
        }
        return cachedOrders;
      }
    }
  }

  if (inflightOrdersPromise) {
    return inflightOrdersPromise;
  }

  inflightOrdersPromise = (async () => {
    try {
      const rawOrders = typeof fetchAllOrders === 'function' ? await fetchAllOrders({ forceRefresh: force }) : [];
      const list = (Array.isArray(rawOrders) ? rawOrders : []).map(normalizeWorkerOrder);
      cachedOrders = list;
      lastOrdersFetchedAt = Date.now();
      if (typeof saveLocalOrders === 'function') {
        saveLocalOrders(cachedOrders);
      }
      syncOrdersToActiveViews(cachedOrders);
      return cachedOrders;
    } catch (err) {
      console.warn('[fetchOrdersFromWorker] Workers 조회 실패, 로컬 캐시 사용:', err);
      const fallback = cachedOrders.length ? cachedOrders : localFallback();
      cachedOrders = fallback;
      syncOrdersToActiveViews(cachedOrders);
      if (showToastOnError && typeof window.UI !== 'undefined' && typeof window.UI.toast === 'function') {
        window.UI.toast('Workers 주문 조회에 실패해 로컬 주문을 표시합니다.', 'error');
      }
      return cachedOrders;
    } finally {
      inflightOrdersPromise = null;
    }
  })();

  return inflightOrdersPromise;
}

function broadcastStockUpdated() {
  try { window.FirestoreStore?.invalidateCampaignCache?.(); } catch (_) {}
  try { window.FirestoreStore?.invalidateOrdersCache?.(); } catch (_) {}
  try {
    localStorage.removeItem('gonggu_campaigns_cache_v1');
    sessionStorage.removeItem('gonggu_worker_campaigns_cache_v1');
  } catch (_) {}
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('jangbogi_stock');
      ch.postMessage({ type: 'stock-changed', at: Date.now() });
      ch.close();
    }
  } catch (_) {}
}

// Workers/D1 트랜잭션으로 주문 상태/금액/품목 및 재고 반영
async function updateOrderInWorker(payload) {
  const p = payload || {};
  const orderId = String(p.orderId || '').trim();
  if (!orderId) {
    throw new Error('orderId가 필요합니다.');
  }

  const txPayload = {
    orderId,
    ...(p.status !== undefined ? { status: p.status } : {}),
    ...(p.totalPrice !== undefined ? { totalPrice: Number(p.totalPrice || 0) } : {}),
    ...(p.memo !== undefined ? { memo: p.memo } : {}),
    ...(p.cancelBy !== undefined ? { cancelBy: p.cancelBy } : {}),
    ...(p.depositorName !== undefined ? { depositorName: p.depositorName } : {}),
    ...(p.depositor_name !== undefined ? { depositor_name: p.depositor_name } : {}),
    ...(p.bankDepositor !== undefined ? { bankDepositor: p.bankDepositor } : {}),
    ...(p.prepaid !== undefined ? { prepaid: p.prepaid } : {}),
    ...(p.orderMemo !== undefined ? { orderMemo: p.orderMemo } : {}),
    ...(Array.isArray(p.items)
      ? { items: p.items, itemsSummary: p.itemsSummary || formatOrderSummary(p.items) }
      : (p.itemsSummary !== undefined ? { itemsSummary: p.itemsSummary } : {}))
  };

  const updated = await updateOrderTransaction(txPayload);
  const merged = normalizeWorkerOrder({
    ...(cachedOrders.find((o) => o.orderId === orderId) || {}),
    ...updated,
    orderId
  });

  cachedOrders = cachedOrders.map((o) => (o.orderId === orderId ? merged : o));
  window.cachedOrders = cachedOrders;
  window.latestOrders = cachedOrders;
  lastOrdersFetchedAt = Date.now();
  saveLocalOrders(cachedOrders);
  broadcastStockUpdated();

  if (typeof AdminDashboard !== 'undefined' && typeof AdminDashboard.setOrders === 'function') {
    AdminDashboard.setOrders(cachedOrders);
  }

  return merged;
}

function ensureAdminOrdersBound() {
  if (typeof AdminOrders === 'undefined' || typeof AdminOrders.init !== 'function') return;
  if (AdminOrders._initialized) return;

  AdminOrders.init({
    onPersist: async (updatedOrder) => {
      try {
        const saved = await updateOrderInWorker({
          orderId: updatedOrder.orderId,
          status: updatedOrder.status,
          totalPrice: updatedOrder.totalPrice,
          memo: updatedOrder.memo,
          items: updatedOrder.items,
          itemsSummary: updatedOrder.itemsSummary,
          cancelBy: updatedOrder.cancelBy,
          depositorName: updatedOrder.depositorName,
          depositor_name: updatedOrder.depositor_name,
          bankDepositor: updatedOrder.bankDepositor,
          prepaid: updatedOrder.prepaid,
          orderMemo: updatedOrder.orderMemo
        });
        if (typeof AdminOrders.setOrders === 'function') {
          AdminOrders.setOrders(cachedOrders);
        }
        if (typeof window.UI !== 'undefined' && typeof window.UI.toast === 'function') {
          window.UI.toast('Workers DB에 반영되었습니다.', 'success');
        }
        return saved;
      } catch (err) {
        console.error('[AdminOrders.onPersist] Workers 저장 실패:', err);
        if (typeof window.UI !== 'undefined' && typeof window.UI.toast === 'function') {
          window.UI.toast(err?.message || 'Workers 저장에 실패했습니다.', 'error');
        }
        // AdminOrders.commitOrderChange가 이전 상태로 롤백하도록 에러를 다시 던짐
        throw err;
      }
    }
  });
  AdminOrders._initialized = true;
}

function openDrawer() {
  dom.drawerPanel?.classList.add('open');
  dom.drawerBackdrop?.classList.add('open');
}

function closeDrawer() {
  dom.drawerPanel?.classList.remove('open');
  dom.drawerBackdrop?.classList.remove('open');
}

function hideAllStandardViews() {
  const realtimeSection = document.getElementById('view-realtime');
  if (realtimeSection) {
    realtimeSection.classList.add('hidden');
    realtimeSection.style.display = 'none';
  }
  Object.values(dom.views || {}).forEach((el) => {
    if (!el) return;
    el.classList.add('hidden');
    el.style.display = 'none';
  });
}

let isSwitchingMenu = false;

async function switchMenu(menuKey) {
  if (isSwitchingMenu) return;
  isSwitchingMenu = true;

  try {
    const rawKey = menuKey || 'dashboard';
    const targetKey = rawKey === 'phrase' || rawKey === 'phrases' ? 'promo' : rawKey;

    saveActiveAdminView(targetKey);

    if (location.hash !== `#${targetKey}`) {
      try {
        history.replaceState({ adminMenu: targetKey }, '', `#${targetKey}`);
      } catch (e) { }
    }

    if (dom.views) {
      dom.views.dashboard = document.getElementById('view-dashboard') || dom.views.dashboard;
      dom.views.promo = document.getElementById('view-promo') || dom.views.promo;
      dom.views.orderOptions = document.getElementById('view-order-options') || dom.views.orderOptions;
    }

    dom.navButtons.forEach((btn) => {
      const rawBtn = btn.dataset.menu || '';
      const btnKey = rawBtn === 'phrase' || rawBtn === 'phrases' ? 'promo' : rawBtn;
      btn.classList.toggle('active', btnKey === targetKey);
    });

    const showLive = targetKey === 'live-orders' || targetKey === 'realtime';
    ['view-live-orders', 'view-realtime'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.classList.toggle('hidden', !showLive);
      el.style.setProperty('display', showLive ? 'block' : 'none', 'important');
      el.style.setProperty('visibility', showLive ? 'visible' : 'hidden', 'important');
    });

    const promoSection = document.getElementById('view-promo');
    if (promoSection) {
      const showPromo = targetKey === 'promo';
      promoSection.classList.toggle('hidden', !showPromo);
      promoSection.style.setProperty('display', showPromo ? 'block' : 'none', 'important');
      promoSection.style.setProperty('visibility', showPromo ? 'visible' : 'hidden', 'important');
    }

    const optSection = document.getElementById('view-order-options');
    if (optSection) {
      const showOpt = targetKey === 'order-options' || targetKey === 'orderOptions';
      optSection.classList.toggle('hidden', !showOpt);
      optSection.style.setProperty('display', showOpt ? 'block' : 'none', 'important');
      optSection.style.setProperty('visibility', showOpt ? 'visible' : 'hidden', 'important');
      optSection.style.setProperty('opacity', showOpt ? '1' : '0', 'important');
    }

    const campSection = document.getElementById('view-campaigns');
    const campModule = document.getElementById('campaigns-module');
    const campSubViews = [
      'camp-list-view',
      'camp-reorder-view',
      'camp-form-view',
      'camp-stock-view',
      'camp-prod-register-view',
      'camp-prod-edit-view'
    ];
    if (targetKey !== 'campaigns') {
      if (campSection) {
        campSection.classList.remove('dash-active');
        campSection.classList.add('hidden');
        campSection.style.setProperty('display', 'none', 'important');
      }
      if (campModule) {
        campModule.style.setProperty('display', 'none', 'important');
      }
      campSubViews.forEach((id) => {
        const subEl = document.getElementById(id);
        if (subEl) {
          subEl.classList.add('hidden');
          subEl.style.setProperty('display', 'none', 'important');
        }
      });
    } else {
      if (campSection) {
        campSection.classList.remove('hidden');
        campSection.style.setProperty('display', 'block', 'important');
        campSection.style.setProperty('visibility', 'visible', 'important');
        campSection.style.setProperty('opacity', '1', 'important');
      }
      if (campModule) {
        campModule.style.setProperty('display', 'block', 'important');
        campModule.style.setProperty('visibility', 'visible', 'important');
        campModule.style.setProperty('opacity', '1', 'important');
      }
    }

    Object.entries(dom.views || {}).forEach(([key, el]) => {
      if (!el) return;
      const normKey =
        key === 'realtime'
          ? 'live-orders'
          : (key === 'orderOptions' ? 'order-options' : key);
      const isOrderOptMatch =
        normKey === 'order-options' &&
        (targetKey === 'order-options' || targetKey === 'orderOptions');
      const shouldShow = normKey === targetKey || isOrderOptMatch;

      el.classList.toggle('hidden', !shouldShow);
      if (shouldShow) {
        el.style.setProperty('display', 'block', 'important');
        el.style.setProperty('visibility', 'visible', 'important');
        el.style.setProperty('opacity', '1', 'important');
      } else {
        el.classList.remove('dash-active');
        el.style.setProperty('display', 'none', 'important');
      }
    });

    closeDrawer();

    if (targetKey === 'dashboard') {
      const dashEl = document.getElementById('view-dashboard');
      if (dashEl) {
        dashEl.classList.remove('hidden');
        dashEl.style.setProperty('display', 'block', 'important');
        dashEl.style.setProperty('visibility', 'visible', 'important');
        dashEl.style.setProperty('opacity', '1', 'important');
      }

      if (typeof window.AdminDashboard !== 'undefined' && window.AdminDashboard) {
        if (typeof window.AdminDashboard.showDashboard === 'function') {
          window.AdminDashboard.showDashboard();
        } else if (typeof window.AdminDashboard.setOrders === 'function') {
          window.AdminDashboard.setOrders(cachedOrders || []);
        } else if (typeof window.AdminDashboard.render === 'function') {
          window.AdminDashboard.render();
        }
      }
    } else if (targetKey === 'campaigns') {
      await loadCampaignsView();
    } else if (targetKey === 'realtime' || targetKey === 'live-orders') {
      await fetchOrdersFromWorker(false);
      if (typeof AdminLiveOrders !== 'undefined' && typeof AdminLiveOrders.init === 'function') {
        AdminLiveOrders.init(cachedOrders);
      } else {
        renderRealtimeOrders();
      }
    } else if (targetKey === 'orders') {
      ensureAdminOrdersBound();
      await fetchOrdersFromWorker(false);
      if (typeof AdminOrders !== 'undefined' && typeof AdminOrders.setOrders === 'function') {
        AdminOrders.setOrders(cachedOrders);
      } else {
        renderManageOrders();
      }
    } else if (targetKey === 'products') {
      syncCategorySelects();
      if (typeof window.AdminProducts !== 'undefined' && typeof window.AdminProducts.init === 'function') {
        window.AdminProducts.init();
      } else if (typeof renderManageProducts === 'function') {
        renderManageProducts();
      }
    } else if (targetKey === 'category') {
      renderCategoryList();
    } else if (targetKey === 'promo') {
      if (typeof window.renderPromoReservations === 'function') {
        window.renderPromoReservations();
      }
    } else if (targetKey === 'order-options' || targetKey === 'orderOptions') {
      if (window.AdminOrderOptions && typeof window.AdminOrderOptions.init === 'function') {
        await window.AdminOrderOptions.init();
      }
    }

    if (typeof window.onAdminMenuSwitch === 'function') {
      await window.onAdminMenuSwitch(targetKey);
    }

    if (typeof restoreAdminTopbar === 'function') {
      restoreAdminTopbar();
    }
  } finally {
    isSwitchingMenu = false;
  }
}

window.switchMenu = switchMenu;

async function loadCampaignsView() {
  const host = dom.views?.campaigns || document.getElementById('view-campaigns');
  if (!host) return;

  const hideNonCampaignViews = () => {
    ['view-dashboard', 'view-live-orders', 'view-realtime', 'view-orders', 'view-products', 'view-category', 'view-promo', 'view-order-options', 'view-settings'].forEach((id) => {
      const otherEl = document.getElementById(id);
      if (!otherEl || otherEl === host) return;
      otherEl.classList.remove('dash-active');
      otherEl.classList.add('hidden');
      otherEl.style.setProperty('display', 'none', 'important');
    });
    host.classList.remove('hidden');
    host.style.setProperty('display', 'block', 'important');
    host.style.setProperty('visibility', 'visible', 'important');
    host.style.setProperty('opacity', '1', 'important');
  };

  try {
    if (!window.__campaignsHtmlLoaded) {
      const res = await fetch('campaigns.html', { cache: 'no-store' });
      if (!res.ok) {
        hideNonCampaignViews();
        return;
      }
      const htmlText = await res.text();
      const parser = new DOMParser();
      const doc = parser.parseFromString(htmlText, 'text/html');

      if (!document.querySelector('link[href="campaigns.css"]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'campaigns.css';
        document.head.appendChild(link);
      }

      const modEl = doc.getElementById('campaigns-module');
      host.innerHTML = '';
      if (modEl) {
        host.appendChild(document.importNode(modEl, true));
      }

      // campaigns-module 바깥에 있는 공용 모달/토스트 누락 방지 (중복 ID 제외)
      ['quick-edit-modal', 'prod-add-modal', 'camp-dialog-modal', 'camp-toast'].forEach((id) => {
        if (!document.getElementById(id)) {
          const extraEl = doc.getElementById(id);
          if (extraEl) {
            document.body.appendChild(document.importNode(extraEl, true));
          }
        }
      });

      window.__campaignsHtmlLoaded = true;
    }

    if (typeof currentActiveAdminView === 'undefined' || currentActiveAdminView === 'campaigns') {
      hideNonCampaignViews();
    }

    if (window.CampaignsModule && typeof window.CampaignsModule.init === 'function') {
      await window.CampaignsModule.init();
    }
  } catch (_) {
    if (typeof currentActiveAdminView === 'undefined' || currentActiveAdminView === 'campaigns') {
      hideNonCampaignViews();
    }
  }
}

function renderRealtimeOrders() {
  if (!dom.realtimeOrderList) return;

  const orders = cachedOrders.length ? cachedOrders : getLocalOrders();
  const confirmed = getConfirmedSet();
  const unconfirmedCount = orders.filter((o) => !confirmed.has(o.orderId)).length;

  if (dom.unconfirmedCountText) {
    dom.unconfirmedCountText.textContent = `미확인 ${unconfirmedCount}건`;
  }

  if (orders.length === 0) {
    dom.realtimeOrderList.innerHTML = `<div class="box-card" style="text-align:center; color:#64748b;">접수된 주문이 아직 없습니다.</div>`;
    return;
  }

  dom.realtimeOrderList.innerHTML = orders.map((order) => {
    const isUnconf = !confirmed.has(order.orderId);
    const firstItem = (order.items && order.items[0]) || {};
    const extraCount = (order.items && order.items.length > 1) ? ` 외 ${order.items.length - 1}건` : '';
    const totalQty = (order.items || []).reduce((acc, it) => acc + Number(it.qty || 0), 0);

    return `
      <div class="order-row-card">
        <div class="order-row-head">
          <span class="order-time-txt">${shortDateTime(order.createdAt)}</span>
          <span class="order-status-pill">${isUnconf ? '미확인' : order.status}</span>
        </div>
        <div style="font-size:12px; color:#475569; font-weight:700;">
          ${order.customerName || '고객'} ${order.customerPhone ? `· ${order.customerPhone}` : ''}
        </div>
        <div class="order-prod-title">${firstItem.productTitle || order.itemsSummary || '상품'}${extraCount}</div>
        <div class="order-bottom-line">
          <span style="color:#475569;">${totalQty}개</span>
          <span style="color:#0f172a;">${won(order.totalPrice)}</span>
        </div>
        <div style="font-size:11px; color:#64748b; margin-top:4px;">
          픽업 · ${firstItem.dateId || order.pickupDate || ''}
        </div>
      </div>
    `;
  }).join('');
}

function renderManageOrders() {
  const allOrders = cachedOrders.length ? cachedOrders : getLocalOrders();

  if (typeof AdminOrders !== 'undefined' && typeof AdminOrders.setOrders === 'function') {
    AdminOrders.setOrders(allOrders);
    return;
  }

  const buyerQuery = (dom.orderSearchBuyer?.value || '').trim().toLowerCase();
  const prodQuery = (dom.orderSearchProd?.value || '').trim().toLowerCase();
  const statusFilter = dom.orderSearchStatus?.value || '전체';

  const filtered = allOrders.filter((o) => {
    const buyerText = `${o.customerName || ''} ${o.customerPhone || ''}`.toLowerCase();
    const prodText = `${(o.items || []).map((i) => i.productTitle || '').join(' ')} ${o.itemsSummary || ''}`.toLowerCase();
    const matchBuyer = !buyerQuery || buyerText.includes(buyerQuery);
    const matchProd = !prodQuery || prodText.includes(prodQuery);
    const matchStatus = statusFilter === '전체' || o.status === statusFilter;
    return matchBuyer && matchProd && matchStatus;
  });

  if (dom.orderSummaryStrip) {
    const countBy = (st) => allOrders.filter((o) => o.status === st).length;
    dom.orderSummaryStrip.innerHTML = `
      <span>전체 ${allOrders.length}건</span>
      <span>· 접수 ${countBy('주문접수')}</span>
      <span>· 완료 ${countBy('픽업완료')}</span>
      <span>· 부분취소 ${countBy('부분취소')}</span>
      <span>· 전체취소 ${countBy('전체취소')}</span>
    `;
  }

  if (!dom.manageOrderList) return;

  if (filtered.length === 0) {
    dom.manageOrderList.innerHTML = `<div class="box-card" style="text-align:center; color:#64748b;">조건에 맞는 주문이 없습니다.</div>`;
    return;
  }

  dom.manageOrderList.innerHTML = filtered.map((order) => {
    const itemsHtml = (order.items && order.items.length > 0)
      ? order.items.map((it) => {
        const cancelTag = it.itemStatus === '취소됨' ? ' (취소됨)' : '';
        return `<div style="font-size:12px; color:#334155;">- ${it.productTitle || it.name || '상품'} / ${it.optionName || '기본'} x ${it.qty}개${cancelTag}</div>`;
      }).join('')
      : `<div style="font-size:12px; color:#334155;">${order.itemsSummary || '-'}</div>`;

    const opts = ORDER_STATUSES.map((s) => `<option value="${s}" ${order.status === s ? 'selected' : ''}>${s}</option>`).join('');

    return `
      <div class="order-row-card">
        <div class="order-row-head">
          <span class="order-time-txt">${order.orderId} (${shortDateTime(order.createdAt)})</span>
          <select class="field-select order-status-changer" data-order-id="${order.orderId}" style="width:auto; height:32px; font-size:12px; padding:0 8px; background:#fff;">
            ${opts}
          </select>
        </div>
        <div style="font-size:13px; font-weight:800; margin-bottom:4px;">
          ${order.customerName || '고객'} ${order.customerPhone ? `(${order.customerPhone})` : ''} · ${won(order.totalPrice)}
        </div>
        <div>${itemsHtml}</div>
      </div>
    `;
  }).join('');
}

function syncCategorySelects() {
  const cats = getCategories();
  if (dom.newProdCat) dom.newProdCat.innerHTML = cats.map((c) => `<option value="${c}">${c}</option>`).join('');
  if (dom.prodSearchCat) dom.prodSearchCat.innerHTML = `<option value="전체">전체</option>` + cats.map((c) => `<option value="${c}">${c}</option>`).join('');
}

function renderManageProducts() {
  if (typeof window.AdminProducts !== 'undefined') {
    if (typeof window.AdminProducts.init === 'function') {
      window.AdminProducts.init();
    }
    if (typeof window.AdminProducts.render === 'function') {
      window.AdminProducts.render();
    }
    return;
  }

  const allProducts = getProducts().filter((p) => p && (p.name || p.title));
  const nameQ = (dom.prodSearchName?.value || '').trim().toLowerCase();
  const catQ = dom.prodSearchCat?.value || '전체';

  const list = allProducts.filter((p) => {
    const titleText = String(p.name || p.title || '').toLowerCase();
    const matchName = !nameQ || titleText.includes(nameQ);
    const matchCat = catQ === '전체' || p.category === catQ;
    return matchName && matchCat;
  });

  if (dom.prodResultCount) dom.prodResultCount.textContent = `검색결과 ${list.length}`;
  if (!dom.manageProductList) return;

  if (list.length === 0) {
    dom.manageProductList.innerHTML = `<div class="box-card" style="text-align:center; color:#64748b;">등록된 상품이 없습니다.</div>`;
    return;
  }

  dom.manageProductList.innerHTML = list.map((p) => {
    const titleText = p.name || p.title || '상품명 없음';
    const firstOpt = (p.options && p.options[0]) || { price: p.price ?? 0, stock: p.stock ?? p.maxStock ?? 0 };
    const isHidden = p.isActive === false;
    const imgSrc = p.image || p.imageUrl || '';
    const imgHtml = imgSrc ? `<img src="${imgSrc}" alt="${titleText}" />` : `이미지`;

    return `
      <div class="prod-card-row">
        <div class="prod-thumb-box">${imgHtml}</div>
        <div style="flex:1; min-width:0;">
          <div style="font-size:14px; font-weight:800;">
            ${titleText} ${isHidden ? '<span style="color:#dc2626; font-size:11px;">[숨김]</span>' : ''}
          </div>
          <div style="font-size:12px; color:#64748b; margin-top:2px;">카테고리: ${p.category || '오늘공구'} · 픽업: ${p.dateId || '-'}</div>
          <div style="font-size:12px; color:#334155; margin-top:2px;">판매가: ${won(firstOpt.price)} · 재고: ${firstOpt.stock}개</div>
          <div style="display:flex; gap:6px; margin-top:8px;">
            <button type="button" class="btn-sm-outline" data-prod-act="toggle" data-id="${p.id}">${isHidden ? '노출' : '숨김'}</button>
            <button type="button" class="btn-sm-danger" data-prod-act="delete" data-id="${p.id}">삭제</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function renderCategoryList() {
  if (!dom.categoryListContainer) return;
  const cats = getCategories();
  dom.categoryListContainer.innerHTML = cats.map((cat, idx) => `
    <div class="cat-item-row" data-idx="${idx}">
      <input type="text" class="field-input cat-name-input" value="${cat}" />
      <button type="button" class="btn-sm-outline" data-cat-act="up" data-idx="${idx}">▲</button>
      <button type="button" class="btn-sm-outline" data-cat-act="down" data-idx="${idx}">▼</button>
      <button type="button" class="btn-sm-blue" data-cat-act="save" data-idx="${idx}">수정</button>
      <button type="button" class="btn-sm-danger" data-cat-act="del" data-idx="${idx}">삭제</button>
    </div>
  `).join('');
}

function renderOrdersIntoView() {
  if (typeof AdminOrders === 'undefined') return;
  ensureAdminOrdersBound();

  const localOrders = typeof getLocalOrders === 'function' ? getLocalOrders().map(normalizeWorkerOrder) : [];
  const baseOrders =
    Array.isArray(cachedOrders) && cachedOrders.length > 0
      ? cachedOrders
      : localOrders;

  if (baseOrders.length > 0) {
    cachedOrders = baseOrders;
    window.cachedOrders = baseOrders;
  }

  if (typeof AdminOrders.setOrders === 'function') {
    AdminOrders.setOrders(baseOrders);
  } else if (typeof AdminOrders.render === 'function') {
    AdminOrders.render();
  }
}

function showAdminSection(sectionId) {
  const studioPage = document.getElementById('pe-template-studio');
  if (studioPage) {
    studioPage.style.setProperty('display', 'none', 'important');
  }

  document.querySelectorAll('main.admin-body > section[id^="view-"]').forEach((sec) => {
    const isTarget = sec.id === sectionId;
    sec.classList.toggle('hidden', !isTarget);
    sec.style.setProperty('display', isTarget ? 'block' : 'none', 'important');
    sec.style.setProperty('visibility', isTarget ? 'visible' : 'hidden', 'important');
  });

  const header = document.querySelector('header.admin-topbar') || document.querySelector('header');
  if (header) {
    header.style.display = '';
  }
}

function enforceAdminViewVisibility() {
  showAdminSection('view-orders');
}

window.enforceAdminViewVisibility = enforceAdminViewVisibility;

function enforceLiveOrdersView() {
  const liveContainer = document.getElementById('view-live-orders');
  showAdminSection(liveContainer ? 'view-live-orders' : 'view-realtime');
}

window.enforceLiveOrdersView = enforceLiveOrdersView;

function openOrdersScreen() {
  saveActiveAdminView('orders');
  if (location.hash !== '#orders') {
    try { history.replaceState({ adminMenu: 'orders' }, '', '#orders'); } catch (e) {}
  }
  hideAllStandardViews();
  enforceAdminViewVisibility();

  document.querySelectorAll('#drawerPanel .drawer-nav-btn[data-menu]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.menu === 'orders');
  });

  renderOrdersIntoView();
  enforceAdminViewVisibility();

  if (typeof closeDrawer === 'function') {
    closeDrawer();
  }

  fetchOrdersFromWorker(false).then(() => {
    if (currentActiveAdminView === 'orders' && typeof AdminOrders !== 'undefined' && typeof AdminOrders.setOrders === 'function') {
      AdminOrders.setOrders(cachedOrders);
    }
  });
}

function openLiveOrdersScreen() {
  saveActiveAdminView('live-orders');
  if (location.hash !== '#live-orders') {
    try { history.replaceState({ adminMenu: 'live-orders' }, '', '#live-orders'); } catch (e) {}
  }
  hideAllStandardViews();

  document.querySelectorAll('#drawerPanel .drawer-nav-btn[data-menu]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.menu === 'live-orders');
  });

  const baseOrders =
    Array.isArray(cachedOrders) && cachedOrders.length
      ? cachedOrders
      : (typeof getLocalOrders === 'function' ? getLocalOrders() : []);

  if (typeof AdminLiveOrders !== 'undefined' && typeof AdminLiveOrders.init === 'function') {
    AdminLiveOrders.init(baseOrders);
  }
  renderRealtimeOrders();
  enforceLiveOrdersView();

  if (typeof closeDrawer === 'function') {
    closeDrawer();
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  if (dom.newProdDate) dom.newProdDate.value = todayStr();
  syncCategorySelects();

  dom.navButtons = Array.from(document.querySelectorAll('#drawerPanel .drawer-nav-btn[data-menu]'));

  document.querySelectorAll('#drawerPanel .drawer-nav-btn[data-menu]').forEach((btn) => {
    btn.classList.remove('hidden');
    btn.style.removeProperty('display');
  });

  dom.btnOpenDrawer?.addEventListener('click', openDrawer);
  dom.btnCloseDrawer?.addEventListener('click', closeDrawer);
  dom.drawerBackdrop?.addEventListener('click', closeDrawer);

  document.getElementById('adminBrandHomeBtn')?.addEventListener('click', async () => {
    document.querySelectorAll('.prod-modal-backdrop').forEach((el) => el.remove());
    document.documentElement.classList.remove('modal-scroll-locked');
    document.body.classList.remove('modal-scroll-locked');
    closeDrawer?.();
    if (typeof AdminDashboard !== 'undefined' && typeof AdminDashboard.init === 'function') {
      AdminDashboard.init();
    }
    await switchMenu('dashboard');
    if (typeof restoreAdminTopbar === 'function') {
      restoreAdminTopbar();
    }
  });

  dom.navButtons.forEach((btn) => {
    btn.addEventListener('click', () => switchMenu(btn.dataset.menu));
  });

  dom.btnAdminLogout?.addEventListener('click', async () => {
    const ok = await UI.confirm({
      title: '관리자 로그아웃',
      message: '로그아웃 하시겠습니까?',
      confirmText: '로그아웃',
      cancelText: '취소'
    });
    if (ok) {
      AdminAuth.clearSession();
      location.replace('/admin-login.html');
    }
  });

  dom.btnRefreshRealtime?.addEventListener('click', async () => {
    await fetchOrdersFromWorker(true, { force: true });
    renderRealtimeOrders();
    UI.toast('실시간 주문을 갱신했습니다.', 'success');
  });

  dom.btnMarkAllConfirmed?.addEventListener('click', () => {
    const orders = cachedOrders.length ? cachedOrders : getLocalOrders();
    const setObj = new Set(orders.map((o) => o.orderId));
    saveConfirmedSet(setObj);
    renderRealtimeOrders();
    UI.toast('모든 주문을 확인 처리했습니다.', 'success');
  });

  dom.btnRefreshOrdersView?.addEventListener('click', async () => {
    const enforceOrdersOnly = () => {
      document.querySelectorAll('main.admin-body > section[id^="view-"], [id^="view-"]').forEach((sec) => {
        const isOrders = sec.id === 'view-orders';
        sec.classList.toggle('hidden', !isOrders);
        if (isOrders) {
          sec.style.setProperty('display', 'block', 'important');
          sec.style.setProperty('visibility', 'visible', 'important');
          sec.style.setProperty('opacity', '1', 'important');
        } else {
          sec.classList.remove('dash-active');
          sec.style.setProperty('display', 'none', 'important');
          sec.style.setProperty('visibility', 'hidden', 'important');
        }
      });
    };

    ensureAdminOrdersBound();
    await fetchOrdersFromWorker(true, { force: true });
    if (typeof AdminOrders !== 'undefined' && typeof AdminOrders.setOrders === 'function') {
      AdminOrders.setOrders(cachedOrders);
    } else if (typeof renderManageOrders === 'function') {
      renderManageOrders();
    }
    enforceOrdersOnly();
    if (typeof restoreAdminTopbar === 'function') {
      restoreAdminTopbar();
    }
    if (typeof window.UI !== 'undefined' && typeof window.UI.toast === 'function') {
      window.UI.toast('주문 목록을 갱신했습니다.', 'success');
    }
  });

  dom.btnApplyOrderFilter?.addEventListener('click', renderManageOrders);
  dom.btnResetOrderFilter?.addEventListener('click', () => {
    if (dom.orderSearchBuyer) dom.orderSearchBuyer.value = '';
    if (dom.orderSearchProd) dom.orderSearchProd.value = '';
    if (dom.orderSearchStatus) dom.orderSearchStatus.value = '전체';
    renderManageOrders();
  });

  dom.manageOrderList?.addEventListener('change', async (e) => {
    const sel = e.target.closest('.order-status-changer');
    if (!sel) return;

    const orders = cachedOrders.length ? cachedOrders : getLocalOrders();
    const target = orders.find((o) => o.orderId === sel.dataset.orderId);
    if (!target) return;

    const prevStatus = target.status;
    const prevTotal = Number(target.totalPrice || 0);
    const prevItems = Array.isArray(target.items) ? target.items.map((it) => ({ ...it })) : [];

    const nextStatus = sel.value;
    const nextItems = Array.isArray(target.items) ? target.items.map((it) => ({ ...it })) : [];
    let nextTotal = Number(target.totalPrice || 0);
    let nextCancelBy = target.cancelBy;

    if (nextStatus === '전체취소') {
      nextTotal = 0;
      nextCancelBy = '매장';
      nextItems.forEach((it) => {
        const st = String(it.itemStatus || '').trim();
        if (st !== '취소됨' && st !== '고객취소' && st !== '매장취소' && st !== '취소') {
          it.itemStatus = '매장취소';
          it.cancelBy = '매장';
        }
      });
    }

    try {
      await updateOrderInWorker({
        orderId: target.orderId,
        status: nextStatus,
        totalPrice: nextTotal,
        items: nextItems,
        ...(nextCancelBy !== undefined ? { cancelBy: nextCancelBy } : {})
      });
      renderManageOrders();
      UI.toast(`D1/Workers 상태가 '${nextStatus}'(으)로 저장되었습니다.`, 'success');
    } catch (err) {
      target.status = prevStatus;
      target.totalPrice = prevTotal;
      target.items = prevItems;
      sel.value = prevStatus;
      renderManageOrders();
      UI.toast(err?.message || 'Workers 저장에 실패했습니다.', 'error');
    }
  });

  ensureAdminOrdersBound();

  if (typeof window.AdminProducts !== 'undefined' && typeof window.AdminProducts.init === 'function') {
    window.AdminProducts.init();
  }

  dom.btnAddCategory?.addEventListener('click', () => {
    const cats = getCategories();
    cats.push('새카테고리');
    saveCategories(cats);
    renderCategoryList();
    syncCategorySelects();
    UI.toast('카테고리가 추가되었습니다.', 'success');
  });

  dom.categoryListContainer?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-cat-act]');
    if (!btn) return;
    const idx = Number(btn.dataset.idx);
    const cats = getCategories();
    const rowEl = dom.categoryListContainer.querySelector(`.cat-item-row[data-idx="${idx}"]`);
    const inputVal = rowEl ? rowEl.querySelector('.cat-name-input').value.trim() : cats[idx];

    if (btn.dataset.catAct === 'save') {
      if (!inputVal) {
        UI.toast('카테고리 이름을 입력해 주세요.', 'error');
        return;
      }
      cats[idx] = inputVal;
      saveCategories(cats);
      syncCategorySelects();
      UI.toast('카테고리가 수정되었습니다.', 'success');
    } else if (btn.dataset.catAct === 'up' && idx > 0) {
      [cats[idx - 1], cats[idx]] = [cats[idx], cats[idx - 1]];
      saveCategories(cats);
      renderCategoryList();
      syncCategorySelects();
    } else if (btn.dataset.catAct === 'down' && idx < cats.length - 1) {
      [cats[idx + 1], cats[idx]] = [cats[idx], cats[idx + 1]];
      saveCategories(cats);
      renderCategoryList();
      syncCategorySelects();
    } else if (btn.dataset.catAct === 'del') {
      if (cats.length <= 1) {
        UI.toast('카테고리는 최소 1개가 필요합니다.', 'error');
        return;
      }
      cats.splice(idx, 1);
      saveCategories(cats);
      renderCategoryList();
      syncCategorySelects();
      UI.toast('카테고리가 삭제되었습니다.', 'success');
    }
  });

  closeDrawer();

  const hashKey = String(location.hash || '').replace(/^#/, '').trim();
  const normHash =
    hashKey === 'phrases' || hashKey === 'phrase' || hashKey === 'promo'
      ? 'promo'
      : hashKey === 'orderOptions'
        ? 'order-options'
        : hashKey;
  const knownViews = new Set([
    'dashboard',
    'live-orders',
    'orders',
    'products',
    'campaigns',
    'category',
    'promo',
    'order-options',
    'settings'
  ]);
  const savedCandidate = getSavedActiveAdminView();
  const initialSavedView = knownViews.has(normHash)
    ? normHash
    : (knownViews.has(savedCandidate) ? savedCandidate : 'dashboard');

  if (initialSavedView === 'promo') {
    await switchMenu('promo');
  } else if (initialSavedView === 'live-orders') {
    await switchMenu('live-orders');
  } else if (initialSavedView === 'orders') {
    await switchMenu('orders');
  } else if (initialSavedView === 'products') {
    await switchMenu('products');
    if (typeof window.AdminProducts !== 'undefined' && typeof window.AdminProducts.init === 'function') {
      window.AdminProducts.init();
    }
  } else if (initialSavedView === 'campaigns') {
    await switchMenu('campaigns');
  } else if (initialSavedView === 'category') {
    await switchMenu('category');
  } else if (initialSavedView === 'order-options') {
    await switchMenu('order-options');
  } else if (initialSavedView === 'settings') {
    await switchMenu('settings');
  } else {
    if (typeof AdminDashboard !== 'undefined' && typeof AdminDashboard.init === 'function') {
      AdminDashboard.init();
    }
    await switchMenu('dashboard');
  }

  // 초기 캐시(로컬/메모리) 반영 및 백그라운드 1회 동기화
  Promise.resolve(fetchOrdersFromWorker(false))
    .then(function () {
      if (
        currentActiveAdminView === 'dashboard' &&
        typeof AdminDashboard !== 'undefined' &&
        typeof AdminDashboard.setOrders === 'function'
      ) {
        AdminDashboard.setOrders(cachedOrders);
      } else if (
        currentActiveAdminView === 'orders' &&
        typeof AdminOrders !== 'undefined' &&
        typeof AdminOrders.setOrders === 'function'
      ) {
        AdminOrders.setOrders(cachedOrders);
      } else if (
        (currentActiveAdminView === 'live-orders' || currentActiveAdminView === 'realtime') &&
        typeof AdminLiveOrders !== 'undefined' &&
        typeof AdminLiveOrders.setOrders === 'function'
      ) {
        AdminLiveOrders.setOrders(cachedOrders);
      } else if (currentActiveAdminView === 'products') {
        if (typeof window.AdminProducts !== 'undefined' && typeof window.AdminProducts.init === 'function') {
          window.AdminProducts.init();
        } else if (typeof renderManageProducts === 'function') {
          renderManageProducts();
        }
      }
    })
    .catch(function () {
      if (
        currentActiveAdminView === 'dashboard' &&
        typeof AdminDashboard !== 'undefined' &&
        typeof AdminDashboard.render === 'function'
      ) {
        AdminDashboard.render();
      }
    });
});

// 빠른 화면 전환(실시간주문 / 주문관리) 통합 핸들러
document.addEventListener('click', (e) => {
  const target = e.target instanceof Element ? e.target : e.target?.parentElement;
  if (!target) return;

  const liveTrigger = target.closest('[data-menu="live-orders"], [data-view="live-orders"], [data-dash-nav="live-orders"]');
  if (liveTrigger) {
    e.preventDefault();
    e.stopImmediatePropagation();
    openLiveOrdersScreen();
    return;
  }

  const ordersTrigger = target.closest(
    '[data-menu="orders"], [data-target="orders"], [data-view="orders"], [data-dash-nav="orders"], #btnQuickOrders, #btnGoOrders'
  );
  if (ordersTrigger) {
    e.preventDefault();
    e.stopImmediatePropagation();
    openOrdersScreen();
    return;
  }

  const btn = target.closest('button, a');
  if (!btn) return;
  const inNavArea = Boolean(btn.closest('.admin-shell, #drawerPanel, #view-dashboard, .d2-nav-grid, .quick-menu-bar, header, .admin-topbar, nav'));
  if (!inNavArea) return;

  const txt = (btn.textContent || '').trim();
  if (txt === '실시간주문') {
    e.preventDefault();
    e.stopImmediatePropagation();
    openLiveOrdersScreen();
  } else if (txt === '주문' || txt === '주문 관리') {
    e.preventDefault();
    e.stopImmediatePropagation();
    openOrdersScreen();
  } else if (txt === '대시보드') {
    e.preventDefault();
    e.stopImmediatePropagation();
    switchMenu('dashboard');
  }
}, true);

function enforceCampaignsExclusiveView() {
  if (currentActiveAdminView !== 'campaigns') return;

  const campView = document.getElementById('view-campaigns');
  const dashView = document.getElementById('view-dashboard');
  const ordersView = document.getElementById('view-orders');
  const liveView = document.getElementById('view-live-orders');
  const realtimeView = document.getElementById('view-realtime');

  if (dashView) {
    dashView.classList.remove('dash-active');
    dashView.classList.add('hidden');
    dashView.style.setProperty('display', 'none', 'important');
  }
  if (ordersView) {
    ordersView.classList.add('hidden');
    ordersView.style.setProperty('display', 'none', 'important');
  }
  if (liveView) {
    liveView.classList.add('hidden');
    liveView.style.setProperty('display', 'none', 'important');
  }
  if (realtimeView) {
    realtimeView.classList.add('hidden');
    realtimeView.style.setProperty('display', 'none', 'important');
  }
  if (campView) {
    campView.classList.remove('hidden');
    campView.style.setProperty('display', 'block', 'important');
    campView.style.setProperty('visibility', 'visible', 'important');
    campView.style.setProperty('opacity', '1', 'important');
  }
}

window.AdminPages = window.AdminPages || {};
window.__adminNavHistory = window.__adminNavHistory || ['dashboard'];

(function cleanupInjectedBackButtons() {
  document.querySelectorAll('.auto-back-btn').forEach((btn) => btn.remove());
})();

function getRealtimeContainer() {
  return document.getElementById('view-live-orders') || document.getElementById('view-realtime');
}

function pushAdminMenuState(menuKey) {
  const target = menuKey || 'dashboard';
  const stack = window.__adminNavHistory || ['dashboard'];
  if (stack[stack.length - 1] !== target) {
    stack.push(target);
  }
  if (!history.state || history.state.adminMenu !== target || window.location.hash !== `#${target}`) {
    history.pushState({ adminMenu: target, step: history.length + 1 }, '', `#${target}`);
  }
}

function applyExclusiveAdminView(activeKey) {
  const key = activeKey || 'dashboard';
  if (typeof currentActiveAdminView !== 'undefined') {
    currentActiveAdminView = key;
  }
  if (typeof saveActiveAdminView === 'function') {
    saveActiveAdminView(key);
  }

  document.querySelectorAll('.auto-back-btn').forEach((btn) => btn.remove());

  const showLive = key === 'realtime' || key === 'live-orders';
  ['view-live-orders', 'view-realtime'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('hidden', !showLive);
    el.style.setProperty('display', showLive ? 'block' : 'none', 'important');
    el.style.setProperty('visibility', showLive ? 'visible' : 'hidden', 'important');
  });

  const allViews = document.querySelectorAll('[id^="view-"]');
  allViews.forEach((el) => {
    if (el.id === 'view-live-orders' || el.id === 'view-realtime') return;
    const viewKey = el.id.replace(/^view-/, '');
    const shouldShow = viewKey === key;
    el.classList.toggle('hidden', !shouldShow);
    if (shouldShow) {
      el.classList.remove('hidden');
      el.style.setProperty('display', 'block', 'important');
      el.style.setProperty('visibility', 'visible', 'important');
      el.style.setProperty('opacity', '1', 'important');
    } else {
      el.classList.remove('dash-active');
      el.style.setProperty('display', 'none', 'important');
    }
  });
}

async function openAdminModule(key, htmlFile, cssFile, jsFile, initFn) {
  const host = document.getElementById(`view-${key}`);
  if (!host) return;

  const loadedFlag = `__adminModLoaded_${key}`;
  if (!window[loadedFlag]) {
    if (cssFile && !document.querySelector(`link[href="${cssFile}"]`)) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = cssFile;
      document.head.appendChild(link);
    }

    if (htmlFile) {
      const res = await fetch(htmlFile, { cache: 'no-store' });
      if (res.ok) {
        const htmlText = await res.text();
        const doc = new DOMParser().parseFromString(htmlText, 'text/html');
        const root = doc.body && doc.body.firstElementChild ? doc.body : null;
        host.innerHTML = root ? root.innerHTML : htmlText;
      }
    }

    if (jsFile && !document.querySelector(`script[src="${jsFile}"]`)) {
      await new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = jsFile;
        sc.onload = resolve;
        sc.onerror = reject;
        document.body.appendChild(sc);
      });
    }

    window[loadedFlag] = true;
  }

  applyExclusiveAdminView(key);

  if (typeof initFn === 'function') {
    initFn();
  } else if (window.AdminPages[key] && typeof window.AdminPages[key].mount === 'function') {
    window.AdminPages[key].mount();
  }
}

const AdminProducts = (() => {
  const STORAGE_KEY = 'gonggu_preset_products_v1';
  const PAGE_SIZE = 10;

  let products = [];
  let currentPage = 1;
  let onPersistProducts = null;
  let eventsBound = false;

  const els = {
    btnOpenNew: null,
    filterName: null,
    filterCategory: null,
    filterRegType: null,
    btnReset: null,
    btnSearch: null,
    btnRefresh: null,
    resultCount: null,
    listContainer: null,
    paginationBar: null
  };

  function refreshEls() {
    els.btnOpenNew = document.getElementById('btnOpenNewProductModal');
    els.filterName = document.getElementById('prodFilterName');
    els.filterCategory = document.getElementById('prodFilterCategory');
    els.filterRegType = document.getElementById('prodFilterRegType');
    els.btnReset = document.getElementById('btnResetProductFilter');
    els.btnSearch = document.getElementById('btnApplyProductFilter');
    els.btnRefresh = document.getElementById('btnRefreshProductsView');
    els.resultCount = document.getElementById('productResultCountText');
    els.listContainer = document.getElementById('manageProductList');
    els.paginationBar = document.getElementById('productPaginationBar');
  }

  function formatWon(n) {
    return `${Number(n || 0).toLocaleString('ko-KR')}원`;
  }

  function formatRegisteredAt(isoOrText) {
    if (!isoOrText) return '';
    if (String(isoOrText).includes('년')) return String(isoOrText);
    const d = new Date(isoOrText);
    if (Number.isNaN(d.getTime())) return String(isoOrText);
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const day = d.getDate();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${y}년 ${m}월 ${day}일 ${hh}:${mm}`;
  }

  function generateProductCode() {
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const c1 = letters[Math.floor(Math.random() * letters.length)];
    const c2 = letters[Math.floor(Math.random() * letters.length)];
    const digits = String(Math.floor(100000 + Math.random() * 900000));
    return `${c1}${c2}${digits}`;
  }

  function loadStoredProducts() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) { }
    return [];
  }

  function saveStoredProducts() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(products));
    } catch (e) {
      console.error('[AdminProducts] localStorage 저장 실패:', e);
      if (window.UI && typeof window.UI.toast === 'function') {
        window.UI.toast('저장 공간이 부족해 브라우저에 저장하지 못했습니다. 이미지 수를 줄이거나 크기를 줄여 주세요.', 'error');
      } else {
        alert('브라우저 저장 공간이 부족해 상품을 저장하지 못했습니다.');
      }
    }
    if (typeof onPersistProducts === 'function') {
      try { onPersistProducts(products.slice()); } catch (e) { }
    }
  }

  function syncCategorySelects() {
    refreshEls();
    let cats = ['오늘공구', '과일 🍎', '야채 🥬'];
    try {
      const storedCats = JSON.parse(localStorage.getItem('gonggu_categories') || 'null');
      if (Array.isArray(storedCats) && storedCats.length > 0) {
        cats = storedCats.map((c) => (typeof c === 'string' ? c : (c.name || c.title || ''))).filter(Boolean);
      }
    } catch (e) { }

    if (els.filterCategory) {
      const cur = els.filterCategory.value || '전체';
      els.filterCategory.innerHTML = [
        `<option value="전체">전체</option>`,
        ...cats.map((c) => `<option value="${c.replace(/"/g, '&quot;')}">${c}</option>`)
      ].join('');
      els.filterCategory.value = Array.from(els.filterCategory.options).some((o) => o.value === cur) ? cur : '전체';
    }
    return cats;
  }

  function getFilteredProducts() {
    refreshEls();
    const nameQ = (els.filterName?.value || '').trim().toLowerCase();
    const catQ = els.filterCategory?.value || '전체';
    const regQ = els.filterRegType?.value || '전체';

    return products.filter((p) => {
      if (nameQ && !String(p.name || p.title || '').toLowerCase().includes(nameQ)) return false;
      if (catQ !== '전체' && String(p.category || '') !== catQ) return false;
      if (regQ !== '전체' && String(p.regType || '점포등록') !== regQ) return false;
      return true;
    });
  }

  function renderProductCard(prod) {
    const title = prod.name || prod.title || '상품명 없음';
    const cat = prod.category || '';
    const price = Number(prod.price || 0);
    const stock = Number(prod.stock ?? prod.maxStock ?? 0);
    const regType = prod.regType || '점포등록';
    const regAt = formatRegisteredAt(prod.createdAt);
    const thumbHtml = prod.imageUrl
      ? `<img src="${prod.imageUrl}" alt="${title.replace(/"/g, '&quot;')}" />`
      : `<span>이미지</span>`;

    return `
      <article class="luxury-product-card" data-prod-id="${prod.id}">
        <div class="luxury-product-thumb">${thumbHtml}</div>
        <div class="luxury-product-meta">
          <div class="prod-meta-row">
            <span class="prod-meta-label">상품명</span>
            <span class="prod-meta-value is-title">${title}</span>
          </div>
          <div class="prod-meta-row">
            <span class="prod-meta-label">카테고리</span>
            <span class="prod-meta-value">${cat}</span>
          </div>
          <div class="prod-meta-row">
            <span class="prod-meta-label">가격</span>
            <span class="prod-meta-value is-price">${formatWon(price)}</span>
          </div>
          <div class="prod-meta-row">
            <span class="prod-meta-label">판매재고</span>
            <span class="prod-meta-value">${stock}개</span>
          </div>
          <div class="prod-meta-row">
            <span class="prod-meta-label">등록유형</span>
            <span class="prod-meta-value">${regType}</span>
          </div>
          <div class="prod-meta-row">
            <span class="prod-meta-label">등록일시</span>
            <span class="prod-meta-value">${regAt}</span>
          </div>
        </div>
      </article>
    `;
  }

  function renderPagination(totalItems) {
    refreshEls();
    if (!els.paginationBar) return;
    const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;

    let html = '';
    for (let i = 1; i <= totalPages; i++) {
      html += `<button type="button" class="prod-page-btn ${i === currentPage ? 'is-active' : ''}" data-prod-page="${i}">${i}</button>`;
    }
    els.paginationBar.innerHTML = html;
  }

  function render() {
    syncCategorySelects();
    refreshEls();
    const filtered = getFilteredProducts();

    if (els.resultCount) {
      els.resultCount.textContent = `검색결과 ${filtered.length}`;
    }

    if (!els.listContainer) return;

    if (filtered.length === 0) {
      els.listContainer.innerHTML = `<div class="luxury-filter-card" style="text-align:center;color:#64748b;padding:28px 16px;">등록된 상품이 없거나 검색 조건에 맞는 상품이 없습니다.</div>`;
      renderPagination(0);
      return;
    }

    const startIdx = (currentPage - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);
    els.listContainer.innerHTML = pageItems.map(renderProductCard).join('');
    renderPagination(filtered.length);
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const rawUrl = String(reader.result || '');
        if (!rawUrl.startsWith('data:image/') || rawUrl.startsWith('data:image/gif')) {
          resolve(rawUrl);
          return;
        }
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
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          canvas.getContext('2d').drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.78));
        };
        img.onerror = () => resolve(rawUrl);
        img.src = rawUrl;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function buildPromoCopy(name, price, stock, category) {
    const pText = price ? formatWon(price) : '특가';
    const sText = stock ? `한정 ${stock}개` : '수량 한정';
    const cText = category ? `[${category}] ` : '';
    return `${cText}${name || '오늘의 추천상품'}! ${pText} (${sText}) — 서둘러 예약해 주세요!`;
  }

  function lockPageScroll() {
    document.documentElement.classList.add('modal-scroll-locked');
    document.body.classList.add('modal-scroll-locked');
  }

  function unlockPageScroll() {
    if (document.querySelector('.prod-modal-backdrop')) return;
    document.documentElement.classList.remove('modal-scroll-locked');
    document.body.classList.remove('modal-scroll-locked');
  }

  const CUSTOM_PROMO_KEY = 'gonggu_custom_promo_list_v1';

  const DEFAULT_PROMO_LIST = [
    '🔥 인기상품! 지금 바로 주문하세요',
    '⏰ 마감 임박! 한정 수량',
    '🆕 신상품! 첫 선보임',
    '💰 3개 이상 구매 시 추가 할인',
    '✨ 오늘 입고! 신선 보장',
    '🚚 오늘 주문! 빠른 수령 가능',
    '🎁 이번 행사 한정 특별 구성',
    '👍 재구매 많은 만족 상품',
    '🥇 많이 찾는 베스트 상품이에요',
    '🛒 같이 담으면 더 좋은 상품이에요'
  ];

  function loadCustomPromoList() {
    try {
      const raw = JSON.parse(localStorage.getItem(CUSTOM_PROMO_KEY) || 'null');
      if (Array.isArray(raw)) {
        return raw.map((x) => (typeof x === 'string' ? x : String(x?.text || ''))).filter(Boolean);
      }
    } catch (e) { }
    return [];
  }

  function saveCustomPromoList(list) {
    try {
      localStorage.setItem(CUSTOM_PROMO_KEY, JSON.stringify(list));
    } catch (e) { }
  }

  function getAllRecommendPromoList() {
    return [...loadCustomPromoList(), ...DEFAULT_PROMO_LIST];
  }

  function openPromoAlertModal(message) {
    const alertBackdrop = document.createElement('div');
    alertBackdrop.className = 'prod-modal-backdrop';
    alertBackdrop.style.zIndex = '99998';
    alertBackdrop.innerHTML = `
      <div style="width:100%;max-width:340px;background:#ffffff;border-radius:18px;box-shadow:0 20px 44px rgba(15,23,42,0.28);overflow:hidden;position:relative;">
        <button type="button" data-pa-close="1" style="position:absolute;top:12px;right:14px;border:none;background:transparent;font-size:20px;color:#64748b;cursor:pointer;">&times;</button>
        <div style="padding:32px 20px 20px;text-align:center;">
          <div style="font-size:15px;font-weight:700;color:#1e293b;margin-bottom:22px;">${String(message)}</div>
          <button type="button" data-pa-close="1" style="width:100%;height:44px;border:none;border-radius:10px;background:#0075ff;color:#ffffff;font-size:15px;font-weight:700;cursor:pointer;">확인</button>
        </div>
      </div>
    `;
    alertBackdrop.addEventListener('click', (e) => {
      if (e.target === alertBackdrop || e.target.closest('[data-pa-close]')) {
        alertBackdrop.remove();
        unlockPageScroll();
      }
    });
    lockPageScroll();
    document.body.appendChild(alertBackdrop);
  }

  function openPromoConfirmDeleteModal(onConfirmed) {
    const delBackdrop = document.createElement('div');
    delBackdrop.className = 'prod-modal-backdrop';
    delBackdrop.style.zIndex = '99998';
    delBackdrop.innerHTML = `
      <div style="width:100%;max-width:340px;background:#ffffff;border-radius:18px;box-shadow:0 20px 44px rgba(15,23,42,0.28);overflow:hidden;position:relative;">
        <button type="button" data-pd-cancel="1" style="position:absolute;top:12px;right:14px;border:none;background:transparent;font-size:20px;color:#64748b;cursor:pointer;">&times;</button>
        <div style="padding:20px 20px 20px;">
          <div style="font-size:16px;font-weight:800;color:#0f172a;margin-bottom:18px;">문구 삭제</div>
          <div style="font-size:14px;font-weight:600;color:#334155;text-align:center;margin-bottom:22px;">이 문구를 삭제하시겠습니까?</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <button type="button" data-pd-cancel="1" style="height:44px;border:none;border-radius:10px;background:#f1f5f9;color:#475569;font-size:14px;font-weight:700;cursor:pointer;">취소</button>
            <button type="button" data-pd-ok="1" style="height:44px;border:none;border-radius:10px;background:#ff0055;color:#ffffff;font-size:14px;font-weight:700;cursor:pointer;">삭제</button>
          </div>
        </div>
      </div>
    `;
    const closeDel = () => {
      delBackdrop.remove();
      unlockPageScroll();
    };
    delBackdrop.querySelector('[data-pd-ok]')?.addEventListener('click', () => {
      closeDel();
      if (typeof onConfirmed === 'function') onConfirmed();
    });
    delBackdrop.addEventListener('click', (e) => {
      if (e.target === delBackdrop || e.target.closest('[data-pd-cancel]')) {
        closeDel();
      }
    });
    lockPageScroll();
    document.body.appendChild(delBackdrop);
  }

  function openPromoManagerModal(onAfterChange) {
    let customList = loadCustomPromoList();
    let editingIndex = -1;

    const mgrBackdrop = document.createElement('div');
    mgrBackdrop.className = 'prod-modal-backdrop';
    mgrBackdrop.style.zIndex = '99995';

    const closeMgr = () => {
      mgrBackdrop.remove();
      unlockPageScroll();
      if (typeof onAfterChange === 'function') onAfterChange();
    };

    mgrBackdrop.innerHTML = `
      <div class="prod-modal-sheet" role="dialog" aria-modal="true" style="max-width:430px;">
        <div class="prod-modal-head">
          <div style="display:flex;align-items:center;gap:10px;">
            <button type="button" data-pmgr-close="1" style="border:none;background:transparent;font-size:20px;line-height:1;color:#0f172a;cursor:pointer;padding:2px;">&larr;</button>
            <span style="font-size:15px;font-weight:800;color:#0f172a;">(파트너) 장보기좋은날 동천점</span>
          </div>
          <span style="padding:6px 12px;border-radius:8px;background:#dbeafe;color:#1d4ed8;font-size:12px;font-weight:700;">오픈톡방</span>
        </div>

        <div class="prod-modal-body">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <h3 style="margin:0;font-size:18px;font-weight:800;color:#0f172a;">상품 홍보 문구 서식</h3>
            <button type="button" id="pmgrMyFormatLink" style="border:none;background:transparent;color:#94a3b8;font-size:13px;font-weight:600;text-decoration:underline;cursor:pointer;padding:0;">나의 문구 서식</button>
          </div>

          <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:14px;box-shadow:0 4px 14px rgba(15,23,42,0.04);">
            <div id="pmgrFormHeading" style="font-size:14px;font-weight:800;color:#0f172a;margin-bottom:10px;">문구 등록</div>
            <div style="background:#f1f5f9;border-radius:10px;padding:8px 12px;margin-bottom:12px;">
              <div style="font-size:11px;color:#94a3b8;font-weight:600;">문구</div>
              <input type="text" id="pmgrInput" placeholder="예시) 🔥 인기상품! 지금 바로 주문하세요" style="width:100%;border:none;background:transparent;font-size:13px;color:#0f172a;outline:none;padding:2px 0 0;" />
            </div>
            <div id="pmgrActionButtons">
              <button type="button" id="pmgrBtnSave" style="width:100%;height:42px;border:none;border-radius:10px;background:#0075ff;color:#ffffff;font-size:14px;font-weight:700;cursor:pointer;">등록</button>
            </div>
          </div>

          <div id="pmgrCustomList" style="display:flex;flex-direction:column;gap:8px;"></div>

          <div style="margin-top:4px;">
            <div style="font-size:13px;font-weight:800;color:#0f172a;margin-bottom:8px;">기본 문구 (고정)</div>
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${DEFAULT_PROMO_LIST.map((txt) => `
                <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;padding:12px 14px;font-size:13px;font-weight:600;color:#1e293b;">${txt}</div>
              `).join('')}
            </div>
          </div>
        </div>
      </div>
    `;

    const inputEl = mgrBackdrop.querySelector('#pmgrInput');
    const headingEl = mgrBackdrop.querySelector('#pmgrFormHeading');
    const actionWrap = mgrBackdrop.querySelector('#pmgrActionButtons');
    const listWrap = mgrBackdrop.querySelector('#pmgrCustomList');

    function renderFormMode() {
      if (editingIndex >= 0) {
        if (headingEl) headingEl.textContent = '문구 수정';
        if (actionWrap) {
          actionWrap.innerHTML = `
            <div style="display:grid;grid-template-columns:1fr 90px;gap:8px;">
              <button type="button" id="pmgrBtnUpdate" style="height:42px;border:none;border-radius:10px;background:#0075ff;color:#ffffff;font-size:14px;font-weight:700;cursor:pointer;">수정 저장</button>
              <button type="button" id="pmgrBtnCancelEdit" style="height:42px;border:1px solid #cbd5e1;border-radius:10px;background:#ffffff;color:#475569;font-size:14px;font-weight:700;cursor:pointer;">취소</button>
            </div>
          `;
        }
        actionWrap.querySelector('#pmgrBtnUpdate')?.addEventListener('click', () => {
          const val = (inputEl?.value || '').trim();
          if (!val) {
            openPromoAlertModal('문구를 입력해주세요.');
            return;
          }
          customList[editingIndex] = val;
          saveCustomPromoList(customList);
          editingIndex = -1;
          if (inputEl) inputEl.value = '';
          renderFormMode();
          renderCustomItems();
          openPromoAlertModal('수정되었습니다.');
        });
        actionWrap.querySelector('#pmgrBtnCancelEdit')?.addEventListener('click', () => {
          editingIndex = -1;
          if (inputEl) inputEl.value = '';
          renderFormMode();
          renderCustomItems();
        });
      } else {
        if (headingEl) headingEl.textContent = '문구 등록';
        if (actionWrap) {
          actionWrap.innerHTML = `
            <button type="button" id="pmgrBtnSave" style="width:100%;height:42px;border:none;border-radius:10px;background:#0075ff;color:#ffffff;font-size:14px;font-weight:700;cursor:pointer;">등록</button>
          `;
        }
        actionWrap.querySelector('#pmgrBtnSave')?.addEventListener('click', () => {
          const val = (inputEl?.value || '').trim();
          if (!val) {
            openPromoAlertModal('문구를 입력해주세요.');
            return;
          }
          customList.unshift(val);
          saveCustomPromoList(customList);
          if (inputEl) inputEl.value = '';
          renderCustomItems();
          openPromoAlertModal('등록되었습니다.');
        });
      }
    }

    function renderCustomItems() {
      if (!listWrap) return;
      if (!customList.length) {
        listWrap.innerHTML = `<div style="font-size:12px;color:#94a3b8;padding:4px 2px;">등록된 문구가 없습니다.</div>`;
        return;
      }
      listWrap.innerHTML = customList.map((txt, idx) => {
        const isEditingThis = editingIndex === idx;
        return `
          <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span style="flex:1;min-width:0;font-size:13px;font-weight:600;color:#0f172a;word-break:break-all;">${txt}</span>
            <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
              <button type="button" data-pmgr-edit="${idx}" style="height:32px;padding:0 12px;border:${isEditingThis ? '1.5px solid #0075ff' : '1px solid #cbd5e1'};border-radius:8px;background:#ffffff;color:${isEditingThis ? '#0075ff' : '#334155'};font-size:12px;font-weight:700;cursor:pointer;">수정</button>
              <button type="button" data-pmgr-del="${idx}" style="height:32px;padding:0 12px;border:1px solid #fda4af;border-radius:8px;background:#fff1f2;color:#ff0055;font-size:12px;font-weight:700;cursor:pointer;">삭제</button>
            </div>
          </div>
        `;
      }).join('');

      listWrap.querySelectorAll('[data-pmgr-edit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.pmgrEdit);
          editingIndex = idx;
          if (inputEl) {
            inputEl.value = customList[idx] || '';
            inputEl.focus();
          }
          renderFormMode();
          renderCustomItems();
        });
      });

      listWrap.querySelectorAll('[data-pmgr-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.pmgrDel);
          openPromoConfirmDeleteModal(() => {
            customList.splice(idx, 1);
            saveCustomPromoList(customList);
            if (editingIndex === idx) {
              editingIndex = -1;
              if (inputEl) inputEl.value = '';
            } else if (editingIndex > idx) {
              editingIndex -= 1;
            }
            renderFormMode();
            renderCustomItems();
          });
        });
      });
    }

    mgrBackdrop.querySelector('#pmgrMyFormatLink')?.addEventListener('click', () => {
      openPromoAlertModal('나의 문구 서식은 추후 업데이트 예정입니다.');
    });

    mgrBackdrop.addEventListener('click', (e) => {
      if (e.target === mgrBackdrop || e.target.closest('[data-pmgr-close]')) {
        closeMgr();
      }
    });

    renderFormMode();
    renderCustomItems();
    lockPageScroll();
    document.body.appendChild(mgrBackdrop);
  }

  function openProductFormModal(existingProd = null, isCopyMode = false) {
    const isEdit = Boolean(existingProd && !isCopyMode);
    const categories = syncCategorySelects();

    const state = {
      id: isEdit ? existingProd.id : `prod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      code: isEdit ? (existingProd.code || generateProductCode()) : generateProductCode(),
      regType: isEdit ? (existingProd.regType || '점포등록') : '점포등록',
      createdAt: isEdit ? (existingProd.createdAt || new Date().toISOString()) : new Date().toISOString(),
      imageUrl: existingProd?.imageUrl || '',
      promoItems: Array.isArray(existingProd?.promoItems) && existingProd.promoItems.length > 0
        ? existingProd.promoItems.map((t) => String(t || ''))
        : [existingProd?.promoText || ''],
      discountItems: Array.isArray(existingProd?.discountItems) && existingProd.discountItems.length > 0
        ? existingProd.discountItems.map((d) => ({ qty: d?.qty ?? '2', unitPrice: d?.unitPrice ?? '' }))
        : [{ qty: '2', unitPrice: '' }],
      optionItems: Array.isArray(existingProd?.optionItems) && existingProd.optionItems.length > 0
        ? existingProd.optionItems.map((o) => ({
          name: o?.name ?? '',
          priceDiff: o?.priceDiff ?? '-',
          stock: o?.stock ?? ''
        }))
        : [{ name: '', priceDiff: '-', stock: '' }],
      maxOrderQty: existingProd?.maxOrderQty ?? '',
      internalMemo: existingProd?.internalMemo ?? '',
      descriptionHtml: existingProd?.descriptionHtml || ''
    };

    const backdrop = document.createElement('div');
    backdrop.className = 'prod-modal-backdrop';

    const closeModal = () => {
      backdrop.remove();
      unlockPageScroll();
    };

    const modalTitle = isEdit ? '상품 수정' : (isCopyMode ? '상품 등록 (복제)' : '상품 등록');

    backdrop.innerHTML = `
      <div class="prod-modal-sheet" role="dialog" aria-modal="true">
        <div class="prod-modal-head">
          <h3 class="prod-modal-title">${modalTitle}</h3>
          <div class="prod-head-actions">
            ${isEdit ? `<button type="button" id="pmBtnCopy" class="btn-prod-copy">복제</button>` : ''}
            ${isEdit ? `<button type="button" id="pmBtnDelete" class="btn-prod-delete">삭제</button>` : ''}
            <button type="button" class="prod-modal-close" data-pm-close="1" aria-label="닫기">&times;</button>
          </div>
        </div>

        <div class="prod-modal-body">
          <div class="prod-img-uploader-row">
            <div id="pmThumbPreview" class="prod-form-preview">
              ${state.imageUrl ? `<img src="${state.imageUrl}" alt="상품 이미지" />` : `<span>이미지</span>`}
            </div>
            <div class="prod-img-btn-stack">
              <button type="button" id="pmBtnImgUpload" class="btn-prod-gray">${isEdit ? '이미지 변경' : '이미지 등록'}</button>
              <button type="button" id="pmBtnPromoCopy" class="btn-prod-promo">판매문구</button>
              ${isEdit ? `<button type="button" id="pmBtnImgDownload" class="btn-prod-gray">이미지 다운로드</button>` : ''}
              <input type="file" id="pmFileInput" accept="image/*" style="display:none;" />
            </div>
          </div>

          <div class="filter-field-block" style="margin-bottom:0;">
            <select id="pmCategory" class="clean-select full-w">
              <option value="">카테고리 선택</option>
              ${categories.map((c) => `<option value="${c.replace(/"/g, '&quot;')}" ${existingProd?.category === c ? 'selected' : ''}>${c}</option>`).join('')}
            </select>
          </div>

          <div class="filter-field-block" style="margin-bottom:0;">
            <label class="filter-caption" for="pmName">상품명<span class="prod-req-star">*</span></label>
            <input type="text" id="pmName" class="clean-input full-w" value="${String(existingProd?.name || '').replace(/"/g, '&quot;')}" placeholder="상품명" />
          </div>

          <div class="filter-field-block" style="margin-bottom:0;">
            <label class="filter-caption" for="pmPrice">가격<span class="prod-req-star">*</span></label>
            <input type="number" id="pmPrice" class="clean-input full-w" value="${existingProd?.price ?? ''}" placeholder="가격" min="0" />
          </div>

          <div class="filter-field-block" style="margin-bottom:0;">
            <label class="filter-caption" for="pmStock">판매재고<span class="prod-req-star">*</span></label>
            <input type="number" id="pmStock" class="clean-input full-w" value="${existingProd?.stock ?? ''}" placeholder="판매재고" min="0" />
          </div>

          <div class="filter-field-block" style="margin-bottom:0;">
            <label class="filter-caption" for="pmTaxType">면세여부 (온라인 결제 시)</label>
            <select id="pmTaxType" class="clean-select full-w">
              <option value="과세상품" ${(existingProd?.taxType || '과세상품') === '과세상품' ? 'selected' : ''}>과세상품</option>
              <option value="면세상품" ${existingProd?.taxType === '면세상품' ? 'selected' : ''}>면세상품</option>
            </select>
          </div>

          <div style="display:flex;flex-direction:column;gap:10px;margin-top:2px;">
            <div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <label class="checkbox-row" style="margin:0;">
                  <input type="checkbox" id="pmChkPromo" ${existingProd?.chkPromo ? 'checked' : ''} />
                  <span>상품 홍보 문구 노출</span>
                </label>
                <button type="button" id="pmBtnAddPromo" class="${existingProd?.chkPromo ? '' : 'hidden'}" style="height:32px;padding:0 14px;border:1.5px solid #0075ff;border-radius:8px;background:#ffffff;color:#0075ff;font-size:12px;font-weight:700;cursor:pointer;">추가</button>
              </div>
              <div id="pmBoxPromo" class="prod-extra-box ${existingProd?.chkPromo ? '' : 'hidden'}" style="margin-top:8px;"></div>
            </div>

            <div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <label class="checkbox-row" style="margin:0;flex-wrap:wrap;gap:4px;">
                  <input type="checkbox" id="pmChkDiscount" ${existingProd?.chkDiscount ? 'checked' : ''} />
                  <span>수량 할인 적용</span>
                  <span id="pmDiscountSummary" style="font-size:12px;color:#94a3b8;font-weight:500;">(2개 이상 0원)</span>
                </label>
                <button type="button" id="pmBtnAddDiscount" class="${existingProd?.chkDiscount ? '' : 'hidden'}" style="height:32px;padding:0 14px;border:1.5px solid #0075ff;border-radius:8px;background:#ffffff;color:#0075ff;font-size:12px;font-weight:700;cursor:pointer;flex-shrink:0;">추가</button>
              </div>
              <div id="pmBoxDiscount" class="prod-extra-box ${existingProd?.chkDiscount ? '' : 'hidden'}" style="margin-top:8px;"></div>
            </div>

            <div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <label class="checkbox-row" style="margin:0;">
                  <input type="checkbox" id="pmChkOption" ${existingProd?.chkOption ? 'checked' : ''} />
                  <span>상품 옵션 사용</span>
                </label>
                <button type="button" id="pmBtnAddOption" class="${existingProd?.chkOption ? '' : 'hidden'}" style="height:32px;padding:0 14px;border:1.5px solid #0075ff;border-radius:8px;background:#ffffff;color:#0075ff;font-size:12px;font-weight:700;cursor:pointer;">추가</button>
              </div>
              <div id="pmBoxOption" class="prod-extra-box ${existingProd?.chkOption ? '' : 'hidden'}" style="margin-top:8px;"></div>
            </div>

            <div>
              <label class="checkbox-row" style="margin:0;">
                <input type="checkbox" id="pmChkMaxQty" ${existingProd?.chkMaxQty ? 'checked' : ''} />
                <span>최대 주문가능 수량 적용</span>
              </label>
              <div id="pmBoxMaxQty" class="prod-extra-box ${existingProd?.chkMaxQty ? '' : 'hidden'}" style="margin-top:8px;">
                <div class="clean-input" style="display:flex;flex-direction:column;justify-content:center;height:auto;padding:8px 14px;">
                  <span style="font-size:11px;color:#94a3b8;font-weight:600;">최대 주문가능 수량<span class="prod-req-star">*</span></span>
                  <input type="number" id="pmMaxQty" value="${state.maxOrderQty}" placeholder="최대 주문 수량" min="1" style="border:none;background:transparent;font-size:14px;color:#0f172a;outline:none;padding:2px 0 0;width:100%;" />
                </div>
              </div>
            </div>

            ${isEdit ? `
              <div class="clean-input" style="display:flex;flex-direction:column;justify-content:center;height:auto;padding:8px 14px;background:#f8fafc;">
                <span style="font-size:11px;color:#64748b;font-weight:700;">상품코드</span>
                <strong style="font-size:14px;color:#0f172a;margin-top:2px;">${state.code}</strong>
              </div>
            ` : ''}

            <div>
              <label class="checkbox-row" style="margin:0;">
                <input type="checkbox" id="pmChkMemo" ${existingProd?.chkMemo ? 'checked' : ''} />
                <span>상품 메모(내부용)</span>
              </label>
              <div id="pmBoxMemo" class="prod-extra-box ${existingProd?.chkMemo ? '' : 'hidden'}" style="margin-top:8px;">
                <textarea id="pmInternalMemo" rows="2" placeholder="상품관리를 위한 메모를 입력해주세요. (발주, 단가 등)" style="width:100%;border:none;background:transparent;font-size:13px;color:#0f172a;outline:none;resize:vertical;">${String(state.internalMemo)}</textarea>
              </div>
            </div>
          </div>

          <button type="button" id="pmBtnSubmit" class="btn-luxury-solid" style="margin-top:4px;">${isEdit ? '저장' : '등록'}</button>

          <div class="prod-editor-shell" data-rich-editor="modal">
            <div class="prod-editor-toolbar">
              <div class="prod-ed-control-wrap">
                <button type="button" class="prod-ed-size-btn" data-ed-size-toggle="1">
                  <span data-ed-size-label="1">12px</span>
                  <span style="font-size:9px;line-height:1;color:#475569;">▲<br/>▼</span>
                </button>
                <div class="prod-ed-size-menu" data-ed-size-menu="1">
                  <button type="button" class="prod-ed-size-option is-selected" data-ed-px="12">12px</button>
                  <button type="button" class="prod-ed-size-option" data-ed-px="14">14px</button>
                  <button type="button" class="prod-ed-size-option" data-ed-px="16">16px</button>
                  <button type="button" class="prod-ed-size-option" data-ed-px="18">18px</button>
                  <button type="button" class="prod-ed-size-option" data-ed-px="20">20px</button>
                  <button type="button" class="prod-ed-size-option" data-ed-px="24">24px</button>
                  <button type="button" class="prod-ed-size-option" data-ed-px="32">32px</button>
                </div>
              </div>

              <div class="prod-ed-control-wrap">
                <button type="button" class="prod-editor-tool-btn" data-ed-color-toggle="1" title="글자 색상">
                  <span style="display:inline-flex;flex-direction:column;align-items:center;line-height:1;">
                    <span style="font-size:15px;font-weight:600;color:#64748b;">A</span>
                    <span style="width:16px;height:3px;background:#94a3b8;margin-top:1px;"></span>
                  </span>
                </button>
                <div class="prod-ed-color-menu" data-ed-color-menu="1"></div>
              </div>

              <button type="button" class="prod-editor-tool-btn" data-ed-toggle-cmd="bold" title="굵게">
                <span style="font-size:15px;font-weight:800;">B</span>
              </button>

              <button type="button" class="prod-editor-tool-btn" data-ed-toggle-cmd="insertUnorderedList" title="목록">
                <span style="font-size:15px;line-height:1;">≡</span>
              </button>

              <div class="prod-ed-control-wrap">
                <button type="button" class="prod-editor-tool-btn" data-ed-align-toggle="1" title="정렬">
                  <span data-ed-align-icon="1" style="font-size:14px;line-height:1;">≣</span>
                </button>
                <div class="prod-ed-align-menu" data-ed-align-menu="1">
                  <button type="button" class="prod-ed-align-option" data-ed-align="justifyLeft" title="왼쪽 정렬">≣</button>
                  <button type="button" class="prod-ed-align-option" data-ed-align="justifyCenter" title="가운데 정렬">≡</button>
                  <button type="button" class="prod-ed-align-option" data-ed-align="justifyRight" title="오른쪽 정렬">≣</button>
                  <button type="button" class="prod-ed-align-option" data-ed-align="justifyFull" title="양쪽 정렬">☰</button>
                </div>
              </div>

              <button type="button" class="prod-editor-tool-btn is-img-btn" data-ed-img-btn="1">
                <span>🖼</span>
                <span>이미지 추가</span>
              </button>
              <input type="file" accept="image/*" style="display:none;" data-ed-img-input="1" />
            </div>
            <div id="pmEditorBody" class="prod-editor-area" contenteditable="true">${state.descriptionHtml}</div>
          </div>
        </div>
      </div>
    `;

    const thumbEl = backdrop.querySelector('#pmThumbPreview');
    const fileInput = backdrop.querySelector('#pmFileInput');
    const editorBody = backdrop.querySelector('#pmEditorBody');
    const modalEditorShell = backdrop.querySelector('[data-rich-editor="modal"]');
    if (modalEditorShell) setupRichEditorShell(modalEditorShell);

    const promoBox = backdrop.querySelector('#pmBoxPromo');
    const promoAddBtn = backdrop.querySelector('#pmBtnAddPromo');
    const discountBox = backdrop.querySelector('#pmBoxDiscount');
    const discountAddBtn = backdrop.querySelector('#pmBtnAddDiscount');
    const discountSummary = backdrop.querySelector('#pmDiscountSummary');
    const optionBox = backdrop.querySelector('#pmBoxOption');
    const optionAddBtn = backdrop.querySelector('#pmBtnAddOption');

    function syncPromoDomToState() {
      if (!promoBox) return;
      state.promoItems = Array.from(promoBox.querySelectorAll('[data-promo-input]')).map((inp) => inp.value);
    }

    function renderPromoRows() {
      if (!promoBox) return;
      if (!state.promoItems.length) state.promoItems = [''];
      promoBox.innerHTML = state.promoItems.map((txt, idx) => `
        <div data-promo-row="${idx}" style="display:flex;flex-direction:column;gap:8px;${idx > 0 ? 'padding-top:8px;border-top:1px dashed #e2e8f0;' : ''}">
          <div style="display:flex;align-items:center;gap:8px;">
            <input type="text" data-promo-input="${idx}" class="clean-input" style="flex:1;background:#f1f5f9;" value="${String(txt).replace(/"/g, '&quot;')}" placeholder="상품 문구 입력 또는 아래에서 추천 문구 선택" />
            <button type="button" data-promo-del="${idx}" style="border:none;background:transparent;color:#f43f5e;font-size:15px;font-weight:700;cursor:pointer;padding:4px 6px;">X</button>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <div style="position:relative;">
              <button type="button" data-promo-rec-btn="${idx}" style="width:100%;height:36px;border:1.5px solid #0075ff;border-radius:8px;background:#ffffff;color:#0075ff;font-size:13px;font-weight:700;cursor:pointer;">추천 문구 ▾</button>
              <div data-promo-rec-menu="${idx}" class="hidden" style="position:absolute;top:40px;left:0;min-width:240px;max-height:240px;overflow-y:auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:8px;box-shadow:0 10px 24px rgba(15,23,42,0.18);z-index:999;padding:6px 4px;"></div>
            </div>
            <button type="button" data-promo-mgr-btn="${idx}" style="height:36px;border:1.5px solid #cbd5e1;border-radius:8px;background:#ffffff;color:#64748b;font-size:13px;font-weight:700;cursor:pointer;">문구 관리</button>
          </div>
        </div>
      `).join('');

      promoBox.querySelectorAll('[data-promo-input]').forEach((inp) => {
        inp.addEventListener('input', () => syncPromoDomToState());
      });

      promoBox.querySelectorAll('[data-promo-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          syncPromoDomToState();
          const idx = Number(btn.dataset.promoDel);
          state.promoItems.splice(idx, 1);
          if (!state.promoItems.length) state.promoItems = [''];
          renderPromoRows();
        });
      });

      promoBox.querySelectorAll('[data-promo-rec-btn]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const idx = Number(btn.dataset.promoRecBtn);
          const menu = promoBox.querySelector(`[data-promo-rec-menu="${idx}"]`);
          if (!menu) return;
          const willOpen = menu.classList.contains('hidden');
          promoBox.querySelectorAll('[data-promo-rec-menu]').forEach((m) => m.classList.add('hidden'));
          if (!willOpen) return;

          const presets = getAllRecommendPromoList();
          menu.innerHTML = presets.map((p, pIdx) => `
            <button type="button" data-pick-preset="${pIdx}" style="display:block;width:100%;text-align:left;padding:8px 10px;border:none;background:transparent;border-radius:6px;font-size:13px;color:#0f172a;cursor:pointer;white-space:nowrap;">${p}</button>
          `).join('');
          menu.classList.remove('hidden');

          menu.querySelectorAll('[data-pick-preset]').forEach((pBtn) => {
            pBtn.addEventListener('click', () => {
              const chosen = presets[Number(pBtn.dataset.pickPreset)] || '';
              syncPromoDomToState();
              state.promoItems[idx] = chosen;
              renderPromoRows();
            });
          });
        });
      });

      promoBox.querySelectorAll('[data-promo-mgr-btn]').forEach((btn) => {
        btn.addEventListener('click', () => {
          syncPromoDomToState();
          openPromoManagerModal(() => {
            renderPromoRows();
          });
        });
      });
    }

    function updateDiscountSummary() {
      if (!discountSummary) return;
      const first = state.discountItems[0] || { qty: '2', unitPrice: '' };
      const q = first.qty || '2';
      const up = Number(first.unitPrice || 0).toLocaleString('ko-KR');
      discountSummary.textContent = `(${q}개 이상 ${up}원)`;
    }

    function syncDiscountDomToState() {
      if (!discountBox) return;
      const rows = Array.from(discountBox.querySelectorAll('[data-disc-row]'));
      state.discountItems = rows.map((r) => ({
        qty: r.querySelector('[data-disc-qty]')?.value ?? '',
        unitPrice: r.querySelector('[data-disc-price]')?.value ?? ''
      }));
      updateDiscountSummary();
    }

    function renderDiscountRows() {
      if (!discountBox) return;
      if (!state.discountItems.length) state.discountItems = [{ qty: '2', unitPrice: '' }];
      discountBox.innerHTML = state.discountItems.map((item, idx) => `
        <div data-disc-row="${idx}" style="display:grid;grid-template-columns:1fr 1fr 24px;align-items:center;gap:8px;">
          <div class="clean-input" style="display:flex;flex-direction:column;justify-content:center;height:auto;padding:7px 12px;background:#f1f5f9;">
            <span style="font-size:11px;color:#94a3b8;font-weight:600;">수량기준<span class="prod-req-star">*</span></span>
            <input type="number" data-disc-qty="${idx}" min="2" value="${String(item.qty).replace(/"/g, '&quot;')}" placeholder="2 이상" style="border:none;background:transparent;font-size:13px;color:#0f172a;outline:none;padding:2px 0 0;width:100%;" />
          </div>
          <div class="clean-input" style="display:flex;flex-direction:column;justify-content:center;height:auto;padding:7px 12px;background:#f1f5f9;">
            <span style="font-size:11px;color:#94a3b8;font-weight:600;">개당 판매가<span class="prod-req-star">*</span></span>
            <input type="number" data-disc-price="${idx}" min="0" value="${String(item.unitPrice).replace(/"/g, '&quot;')}" placeholder="개당 판매가" style="border:none;background:transparent;font-size:13px;color:#0f172a;outline:none;padding:2px 0 0;width:100%;" />
          </div>
          <button type="button" data-disc-del="${idx}" style="border:none;background:transparent;color:#f43f5e;font-size:15px;font-weight:700;cursor:pointer;padding:2px;">X</button>
        </div>
      `).join('');

      discountBox.querySelectorAll('input').forEach((inp) => {
        inp.addEventListener('input', () => syncDiscountDomToState());
      });

      discountBox.querySelectorAll('[data-disc-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          syncDiscountDomToState();
          const idx = Number(btn.dataset.discDel);
          state.discountItems.splice(idx, 1);
          if (!state.discountItems.length) state.discountItems = [{ qty: '2', unitPrice: '' }];
          renderDiscountRows();
          updateDiscountSummary();
        });
      });
      updateDiscountSummary();
    }

    function syncOptionDomToState() {
      if (!optionBox) return;
      const rows = Array.from(optionBox.querySelectorAll('[data-opt-row]'));
      state.optionItems = rows.map((r) => ({
        name: r.querySelector('[data-opt-name]')?.value ?? '',
        priceDiff: r.querySelector('[data-opt-diff]')?.value ?? '-',
        stock: r.querySelector('[data-opt-stock]')?.value ?? ''
      }));
    }

    function renderOptionRows() {
      if (!optionBox) return;
      if (!state.optionItems.length) state.optionItems = [{ name: '', priceDiff: '-', stock: '' }];
      optionBox.innerHTML = state.optionItems.map((opt, idx) => `
        <div data-opt-row="${idx}" style="display:grid;grid-template-columns:1fr 24px;align-items:center;gap:8px;${idx > 0 ? 'padding-top:8px;border-top:1px dashed #e2e8f0;' : ''}">
          <div style="display:flex;flex-direction:column;gap:8px;">
            <div class="clean-input" style="display:flex;flex-direction:column;justify-content:center;height:auto;padding:7px 12px;background:#f1f5f9;">
              <span style="font-size:11px;color:#94a3b8;font-weight:600;">옵션값(15자 이내)<span class="prod-req-star">*</span></span>
              <input type="text" data-opt-name="${idx}" maxlength="15" value="${String(opt.name).replace(/"/g, '&quot;')}" placeholder="옵션값(15자 이내)" style="border:none;background:transparent;font-size:13px;color:#0f172a;outline:none;padding:2px 0 0;width:100%;" />
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <div class="clean-input" style="display:flex;flex-direction:column;justify-content:center;height:auto;padding:7px 12px;background:#f1f5f9;">
                <span style="font-size:11px;color:#94a3b8;font-weight:600;">가격조정</span>
                <input type="text" data-opt-diff="${idx}" value="${String(opt.priceDiff).replace(/"/g, '&quot;')}" placeholder="-" style="border:none;background:transparent;font-size:13px;color:#0f172a;outline:none;padding:2px 0 0;width:100%;" />
              </div>
              <div class="clean-input" style="display:flex;flex-direction:column;justify-content:center;height:auto;padding:7px 12px;background:#f1f5f9;">
                <span style="font-size:11px;color:#94a3b8;font-weight:600;">판매재고<span class="prod-req-star">*</span></span>
                <input type="number" data-opt-stock="${idx}" min="0" value="${String(opt.stock).replace(/"/g, '&quot;')}" placeholder="판매재고" style="border:none;background:transparent;font-size:13px;color:#0f172a;outline:none;padding:2px 0 0;width:100%;" />
              </div>
            </div>
          </div>
          <button type="button" data-opt-del="${idx}" style="border:none;background:transparent;color:#f43f5e;font-size:15px;font-weight:700;cursor:pointer;padding:2px;">X</button>
        </div>
      `).join('');

      optionBox.querySelectorAll('input').forEach((inp) => {
        inp.addEventListener('input', () => syncOptionDomToState());
      });

      optionBox.querySelectorAll('[data-opt-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          syncOptionDomToState();
          const idx = Number(btn.dataset.optDel);
          state.optionItems.splice(idx, 1);
          if (!state.optionItems.length) state.optionItems = [{ name: '', priceDiff: '-', stock: '' }];
          renderOptionRows();
        });
      });
    }

    renderPromoRows();
    renderDiscountRows();
    renderOptionRows();

    const chkPromo = backdrop.querySelector('#pmChkPromo');
    const chkDiscount = backdrop.querySelector('#pmChkDiscount');
    const chkOption = backdrop.querySelector('#pmChkOption');
    const chkMaxQty = backdrop.querySelector('#pmChkMaxQty');
    const chkMemo = backdrop.querySelector('#pmChkMemo');

    chkPromo?.addEventListener('change', () => {
      promoBox?.classList.toggle('hidden', !chkPromo.checked);
      promoAddBtn?.classList.toggle('hidden', !chkPromo.checked);
    });
    promoAddBtn?.addEventListener('click', () => {
      syncPromoDomToState();
      state.promoItems.push('');
      renderPromoRows();
    });

    chkDiscount?.addEventListener('change', () => {
      discountBox?.classList.toggle('hidden', !chkDiscount.checked);
      discountAddBtn?.classList.toggle('hidden', !chkDiscount.checked);
    });
    discountAddBtn?.addEventListener('click', () => {
      syncDiscountDomToState();
      state.discountItems.push({ qty: '2', unitPrice: '' });
      renderDiscountRows();
    });

    chkOption?.addEventListener('change', () => {
      optionBox?.classList.toggle('hidden', !chkOption.checked);
      optionAddBtn?.classList.toggle('hidden', !chkOption.checked);
    });
    optionAddBtn?.addEventListener('click', () => {
      syncOptionDomToState();
      state.optionItems.push({ name: '', priceDiff: '-', stock: '' });
      renderOptionRows();
    });

    chkMaxQty?.addEventListener('change', () => {
      backdrop.querySelector('#pmBoxMaxQty')?.classList.toggle('hidden', !chkMaxQty.checked);
    });

    chkMemo?.addEventListener('change', () => {
      backdrop.querySelector('#pmBoxMemo')?.classList.toggle('hidden', !chkMemo.checked);
    });

    backdrop.querySelector('#pmBtnImgUpload')?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      const dataUrl = await readFileAsDataUrl(f);
      state.imageUrl = dataUrl;
      if (thumbEl) thumbEl.innerHTML = `<img src="${dataUrl}" alt="상품 이미지" />`;
    });

    backdrop.querySelector('#pmBtnImgDownload')?.addEventListener('click', () => {
      if (!state.imageUrl) {
        alert('다운로드할 상품 이미지가 없습니다.');
        return;
      }
      const a = document.createElement('a');
      a.href = state.imageUrl;
      const safeName = (backdrop.querySelector('#pmName')?.value || state.code || 'product').trim();
      a.download = `${safeName}.png`;
      a.click();
    });

    backdrop.querySelector('#pmBtnPromoCopy')?.addEventListener('click', async () => {
      const nm = (backdrop.querySelector('#pmName')?.value || '').trim();
      const pr = backdrop.querySelector('#pmPrice')?.value || '';
      const st = backdrop.querySelector('#pmStock')?.value || '';
      const ct = backdrop.querySelector('#pmCategory')?.value || '';
      const txt = buildPromoCopy(nm, pr, st, ct);
      try {
        await navigator.clipboard?.writeText(txt);
        alert(`판매문구가 복사되었습니다.\n\n${txt}`);
      } catch (e) {
        alert(txt);
      }
    });

    backdrop.querySelector('#pmBtnCopy')?.addEventListener('click', () => {
      const copyDraft = {
        ...existingProd,
        name: `${existingProd.name || '상품'} (복사)`
      };
      closeModal();
      openProductFormModal(copyDraft, true);
    });

    backdrop.querySelector('#pmBtnDelete')?.addEventListener('click', () => {
      if (!confirm('이 상품을 프리셋 목록에서 삭제하시겠습니까?')) return;
      products = products.filter((p) => String(p.id) !== String(existingProd.id));
      saveStoredProducts();
      render();
      closeModal();
    });

    backdrop.querySelector('#pmBtnSubmit')?.addEventListener('click', () => {
      syncPromoDomToState();
      syncDiscountDomToState();
      syncOptionDomToState();

      const nameVal = (backdrop.querySelector('#pmName')?.value || '').trim();
      const priceVal = Number(backdrop.querySelector('#pmPrice')?.value);
      const stockVal = Number(backdrop.querySelector('#pmStock')?.value);
      const catVal = backdrop.querySelector('#pmCategory')?.value || '';
      const taxVal = backdrop.querySelector('#pmTaxType')?.value || '과세상품';

      if (!nameVal) {
        alert('상품명을 입력해 주세요.');
        backdrop.querySelector('#pmName')?.focus();
        return;
      }
      if (!Number.isFinite(priceVal) || priceVal < 0 || backdrop.querySelector('#pmPrice')?.value === '') {
        alert('가격을 입력해 주세요.');
        backdrop.querySelector('#pmPrice')?.focus();
        return;
      }
      if (!Number.isFinite(stockVal) || stockVal < 0 || backdrop.querySelector('#pmStock')?.value === '') {
        alert('판매재고를 입력해 주세요.');
        backdrop.querySelector('#pmStock')?.focus();
        return;
      }

      const payload = {
        id: state.id,
        code: state.code,
        name: nameVal,
        title: nameVal,
        category: catVal,
        price: priceVal,
        stock: stockVal,
        maxStock: stockVal,
        taxType: taxVal,
        regType: state.regType,
        createdAt: state.createdAt,
        imageUrl: state.imageUrl,
        chkPromo: Boolean(chkPromo?.checked),
        promoItems: state.promoItems.map((s) => s.trim()).filter(Boolean),
        promoText: state.promoItems.map((s) => s.trim()).filter(Boolean).join(' / '),
        chkDiscount: Boolean(chkDiscount?.checked),
        discountItems: state.discountItems,
        bulkDiscountText: state.discountItems.map((d) => `${d.qty}개 이상 ${d.unitPrice}원`).join(', '),
        chkOption: Boolean(chkOption?.checked),
        optionItems: state.optionItems,
        optionsText: state.optionItems.map((o) => o.name.trim()).filter(Boolean).join(', '),
        chkMaxQty: Boolean(chkMaxQty?.checked),
        maxOrderQty: backdrop.querySelector('#pmMaxQty')?.value || '',
        chkMemo: Boolean(chkMemo?.checked),
        internalMemo: (backdrop.querySelector('#pmInternalMemo')?.value || '').trim(),
        descriptionHtml: editorBody?.innerHTML || ''
      };

      if (isEdit) {
        const idx = products.findIndex((p) => String(p.id) === String(existingProd.id));
        if (idx !== -1) products[idx] = payload;
        else products.unshift(payload);
      } else {
        products.unshift(payload);
      }

      saveStoredProducts();
      render();
      closeModal();
    });

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop || e.target.closest('[data-pm-close]')) {
        closeModal();
      }
    });

    lockPageScroll();
    document.body.appendChild(backdrop);
  }

  const EDITOR_COLORS = [
    '#000000', '#d40000', '#f58200', '#ffff00', '#008000', '#0066cc', '#8b2cf5',
    '#ffffff', '#f8d7da', '#ffebd2', '#ffffd4', '#d9edd9', '#d6e6f7', '#ebd9fc',
    '#b8b8b8', '#f28585', '#ffc478', '#ffff7a', '#7cc47c', '#7ab0eb', '#c699f7',
    '#808080', '#9e0000', '#b85d00', '#b8b800', '#005c00', '#00438a', '#5b14a8',
    '#4a4a4a', '#590000', '#693400', '#696900', '#003300', '#00264d', '#330961'
  ];

  function setupRichEditorShell(shellEl) {
    if (!shellEl || shellEl.dataset.edBound === '1') return;
    shellEl.dataset.edBound = '1';

    const editorArea = shellEl.querySelector('.prod-editor-area');
    const sizeBtn = shellEl.querySelector('[data-ed-size-toggle]');
    const sizeMenu = shellEl.querySelector('[data-ed-size-menu]');
    const sizeLabel = shellEl.querySelector('[data-ed-size-label]');
    const colorBtn = shellEl.querySelector('[data-ed-color-toggle]');
    const colorMenu = shellEl.querySelector('[data-ed-color-menu]');
    const alignBtn = shellEl.querySelector('[data-ed-align-toggle]');
    const alignMenu = shellEl.querySelector('[data-ed-align-menu]');
    const alignIcon = shellEl.querySelector('[data-ed-align-icon]');
    const boldBtn = shellEl.querySelector('[data-ed-toggle-cmd="bold"]');
    const listBtn = shellEl.querySelector('[data-ed-toggle-cmd="insertUnorderedList"]');
    const imgBtn = shellEl.querySelector('[data-ed-img-btn]');
    const imgInput = shellEl.querySelector('[data-ed-img-input]');

    let savedRange = null;

    const saveSelection = () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && editorArea?.contains(sel.anchorNode)) {
        savedRange = sel.getRangeAt(0).cloneRange();
      }
    };

    const restoreSelection = () => {
      editorArea?.focus();
      if (!savedRange) return;
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(savedRange);
    };

    const closeAllPopups = (exceptEl = null) => {
      [sizeMenu, colorMenu, alignMenu].forEach((m) => {
        if (m && m !== exceptEl) m.classList.remove('is-open');
      });
      [sizeBtn, colorBtn, alignBtn].forEach((b) => {
        if (b && b.nextElementSibling !== exceptEl) b.classList.remove('is-open');
      });
    };

    const syncToggleStates = () => {
      try {
        boldBtn?.classList.toggle('is-active', document.queryCommandState('bold'));
        listBtn?.classList.toggle('is-active', document.queryCommandState('insertUnorderedList'));
      } catch (e) { }
    };

    if (colorMenu) {
      colorMenu.innerHTML = EDITOR_COLORS.map(
        (hex) => `<button type="button" class="prod-ed-color-swatch" data-ed-hex="${hex}" style="background:${hex};" title="${hex}"></button>`
      ).join('');
    }

    editorArea?.addEventListener('mouseup', () => {
      saveSelection();
      syncToggleStates();
    });
    editorArea?.addEventListener('keyup', () => {
      saveSelection();
      syncToggleStates();
    });
    editorArea?.addEventListener('focus', () => {
      closeAllPopups();
      syncToggleStates();
    });

    sizeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      saveSelection();
      const willOpen = !sizeMenu?.classList.contains('is-open');
      closeAllPopups(willOpen ? sizeMenu : null);
      sizeMenu?.classList.toggle('is-open', willOpen);
      sizeBtn.classList.toggle('is-open', willOpen);
    });

    sizeMenu?.querySelectorAll('[data-ed-px]').forEach((opt) => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        const px = opt.dataset.edPx;
        if (sizeLabel) sizeLabel.textContent = `${px}px`;
        sizeMenu.querySelectorAll('[data-ed-px]').forEach((o) => o.classList.remove('is-selected'));
        opt.classList.add('is-selected');
        restoreSelection();
        if (editorArea) editorArea.style.fontSize = `${px}px`;
        document.execCommand('fontSize', false, '4');
        editorArea?.querySelectorAll('font[size="4"]').forEach((fontEl) => {
          const span = document.createElement('span');
          span.style.fontSize = `${px}px`;
          span.innerHTML = fontEl.innerHTML;
          fontEl.replaceWith(span);
        });
        saveSelection();
        closeAllPopups();
      });
    });

    colorBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      saveSelection();
      const willOpen = !colorMenu?.classList.contains('is-open');
      closeAllPopups(willOpen ? colorMenu : null);
      colorMenu?.classList.toggle('is-open', willOpen);
      colorBtn.classList.toggle('is-open', willOpen);
    });

    colorMenu?.querySelectorAll('[data-ed-hex]').forEach((sw) => {
      sw.addEventListener('click', (e) => {
        e.stopPropagation();
        const hex = sw.dataset.edHex;
        restoreSelection();
        document.execCommand('foreColor', false, hex);
        saveSelection();
        closeAllPopups();
      });
    });

    [boldBtn, listBtn].forEach((btn) => {
      btn?.addEventListener('click', (e) => {
        e.stopPropagation();
        const cmd = btn.dataset.edToggleCmd;
        restoreSelection();
        document.execCommand(cmd, false, null);
        saveSelection();
        syncToggleStates();
        closeAllPopups();
      });
    });

    alignBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      saveSelection();
      const willOpen = !alignMenu?.classList.contains('is-open');
      closeAllPopups(willOpen ? alignMenu : null);
      alignMenu?.classList.toggle('is-open', willOpen);
      alignBtn.classList.toggle('is-open', willOpen);
    });

    alignMenu?.querySelectorAll('[data-ed-align]').forEach((opt) => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        const cmd = opt.dataset.edAlign;
        if (alignIcon) alignIcon.textContent = opt.textContent || '≣';
        restoreSelection();
        document.execCommand(cmd, false, null);
        saveSelection();
        closeAllPopups();
      });
    });

    imgBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      saveSelection();
      closeAllPopups();
      imgInput?.click();
    });

    imgInput?.addEventListener('change', async () => {
      const f = imgInput.files?.[0];
      if (!f || !editorArea) return;
      const dataUrl = await readFileAsDataUrl(f);
      restoreSelection();
      document.execCommand('insertImage', false, dataUrl);
      saveSelection();
      imgInput.value = '';
    });

    document.addEventListener('click', (e) => {
      if (!shellEl.contains(e.target)) {
        closeAllPopups();
      }
    });
  }

  function bindEvents() {
    if (eventsBound) return;
    eventsBound = true;
    refreshEls();

    els.btnOpenNew?.addEventListener('click', () => openProductFormModal(null, false));
    els.btnSearch?.addEventListener('click', () => {
      currentPage = 1;
      render();
    });
    els.btnRefresh?.addEventListener('click', () => {
      products = loadStoredProducts();
      render();
    });
    els.btnReset?.addEventListener('click', () => {
      refreshEls();
      if (els.filterName) els.filterName.value = '';
      if (els.filterCategory) els.filterCategory.value = '전체';
      if (els.filterRegType) els.filterRegType.value = '전체';
      currentPage = 1;
      render();
    });

    els.filterCategory?.addEventListener('change', () => {
      currentPage = 1;
      render();
    });
    els.filterRegType?.addEventListener('change', () => {
      currentPage = 1;
      render();
    });

    els.listContainer?.addEventListener('click', (e) => {
      const card = e.target.closest('.luxury-product-card[data-prod-id]');
      if (!card) return;
      const pid = card.dataset.prodId;
      const target = products.find((p) => String(p.id) === String(pid));
      if (target) openProductFormModal(target, false);
    });

    els.paginationBar?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-prod-page]');
      if (!btn) return;
      currentPage = Number(btn.dataset.prodPage) || 1;
      render();
    });

    document.querySelectorAll('[data-rich-editor]').forEach((shell) => setupRichEditorShell(shell));
  }

  function init({ onPersist, initialProducts } = {}) {
    onPersistProducts = onPersist || null;
    const stored = loadStoredProducts();
    if (stored.length > 0) {
      products = stored;
    } else if (Array.isArray(initialProducts) && initialProducts.length > 0) {
      products = initialProducts;
      saveStoredProducts();
    } else {
      products = [];
    }
    bindEvents();
    render();
  }

  function setProducts(list) {
    products = Array.isArray(list) ? list : [];
    saveStoredProducts();
    render();
  }

  function getPresetProducts() {
    if (!products.length) products = loadStoredProducts();
    return products.slice();
  }

  return {
    init,
    setProducts,
    getPresetProducts,
    render
  };
})();

window.AdminProducts = AdminProducts;

function restoreAdminTopbar() {
  const topbar = document.querySelector('header.admin-topbar') || document.querySelector('.admin-topbar');
  if (!topbar) return;

  topbar.classList.remove('hidden');
  topbar.style.setProperty('display', 'flex', 'important');
  topbar.style.setProperty('visibility', 'visible', 'important');
  topbar.style.setProperty('opacity', '1', 'important');
  topbar.style.setProperty('position', 'sticky', 'important');
  topbar.style.setProperty('top', '0', 'important');
  topbar.style.setProperty('z-index', '30', 'important');

  const inner = topbar.querySelector('.admin-topbar-inner');
  if (inner) {
    inner.classList.remove('hidden');
    inner.style.setProperty('display', 'flex', 'important');
    inner.style.setProperty('visibility', 'visible', 'important');
    inner.style.setProperty('opacity', '1', 'important');
  }
}

const topbarObserver = new MutationObserver(() => {
  const topbar = document.querySelector('header.admin-topbar') || document.querySelector('.admin-topbar');
  if (!topbar) return;
  const computed = getComputedStyle(topbar);
  if (computed.display === 'none' || computed.visibility === 'hidden' || topbar.classList.contains('hidden')) {
    restoreAdminTopbar();
  }
});

document.addEventListener('DOMContentLoaded', () => {
  restoreAdminTopbar();
  const target = document.querySelector('header.admin-topbar') || document.querySelector('.admin-topbar');
  if (target) {
    topbarObserver.observe(target, { attributes: true, attributeFilter: ['style', 'class'] });
  }
});

window.addEventListener('pageshow', restoreAdminTopbar);

(() => {
  const STORAGE_KEY = "jangbogi_promo_templates_v1";
  const MAX_CUSTOM = 5;
  const HEADER_TITLE = "장보기좋은날 동천점";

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
  let templateHistoryPushed = false;
  let clockTimer = null;

  function notify(msg) {
    if (typeof showToast === "function") return showToast(msg);
    if (window.UI?.toast) return window.UI.toast(msg, "success");
  }

  function formatLiveDateTime(d = new Date()) {
    const pad = (n) => String(n).padStart(2, "0");
    const yyyy = d.getFullYear();
    const mm = pad(d.getMonth() + 1);
    const dd = pad(d.getDate());
    const hh = pad(d.getHours());
    const mi = pad(d.getMinutes());
    const ss = pad(d.getSeconds());
    return `${yyyy}/${mm}/${dd} ${hh}:${mi}:${ss}`;
  }

  function cleanupStaticDashboardChrome() {
    document.querySelectorAll('.d2-title, .d2-hero-title, .d-hero-title').forEach((el) => {
      el.remove();
    });

    document.querySelectorAll('button').forEach((btn) => {
      if ((btn.textContent || '').trim() === '도움말' && !btn.closest('#pe-template-studio')) {
        btn.remove();
      }
    });
  }

  function pinTopbarAndBrand() {
    const header = document.querySelector('header.admin-topbar') || document.querySelector('header');
    if (!header) return;

    const titleCandidate = header.querySelector(
      '.topbar-title, .brand-title, .header-title, h1, h2, a, span, strong'
    );
    if (titleCandidate && titleCandidate.textContent.trim() !== HEADER_TITLE) {
      const hasOnlyTextOrSmallBadge =
        titleCandidate.children.length === 0 ||
        titleCandidate.textContent.includes('우리동네') ||
        titleCandidate.textContent.includes('파트너');
      if (hasOnlyTextOrSmallBadge && titleCandidate.textContent !== HEADER_TITLE) {
        titleCandidate.textContent = HEADER_TITLE;
      }
    }

    const page = document.getElementById('pe-template-studio');
    if (page) {
      const h = Math.max(52, Math.round(header.getBoundingClientRect().height || 56));
      const nextTop = `${h}px`;
      if (page.style.top !== nextTop) {
        page.style.top = nextTop;
      }
    }
  }

  function updateDashboardLiveClock() {
    if (typeof document !== 'undefined' && document.hidden) return;

    const textNow = formatLiveDateTime(new Date());

    const dateChip =
      document.getElementById('pe-live-clock-badge') ||
      document.querySelector('.d2-date-chip, .d2-live-chip, .d-live-chip');

    if (dateChip) {
      if (!dateChip.id) dateChip.id = 'pe-live-clock-badge';
      if (dateChip.textContent !== textNow) {
        dateChip.textContent = textNow;
      }
    }

    const badgeEl = document.getElementById('pe-net-status-badge');
    const dotEl = document.getElementById('pe-net-status-dot');
    const txtEl = document.getElementById('pe-net-status-text');

    if (badgeEl && dotEl && txtEl) {
      const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
      const conn = navigator?.connection || navigator?.mozConnection || navigator?.webkitConnection;
      const isSlow = isOnline && conn && (conn.rtt >= 800 || conn.downlink < 0.5);

      if (!isOnline) {
        if (txtEl.textContent !== '연결 끊김') txtEl.textContent = '연결 끊김';
        dotEl.style.background = '#f87171';
        dotEl.style.boxShadow = '0 0 6px rgba(248,113,113,0.8)';
        badgeEl.style.background = 'rgba(248,113,113,0.16)';
        badgeEl.style.borderColor = 'rgba(248,113,113,0.42)';
        badgeEl.style.color = '#fecaca';
      } else if (isSlow) {
        if (txtEl.textContent !== '불안정') txtEl.textContent = '불안정';
        dotEl.style.background = '#fbbf24';
        dotEl.style.boxShadow = '0 0 6px rgba(251,191,36,0.8)';
        badgeEl.style.background = 'rgba(251,191,36,0.16)';
        badgeEl.style.borderColor = 'rgba(251,191,36,0.42)';
        badgeEl.style.color = '#fde68a';
      } else {
        if (txtEl.textContent !== '원활') txtEl.textContent = '원활';
        dotEl.style.background = '#6ee7b7';
        dotEl.style.boxShadow = '0 0 6px rgba(110,231,183,0.75)';
        badgeEl.style.background = 'rgba(110,231,183,0.14)';
        badgeEl.style.borderColor = 'rgba(110,231,183,0.35)';
        badgeEl.style.color = '#a7f3d0';
      }
    }
  }

  function startClockLoop() {
    cleanupStaticDashboardChrome();
    pinTopbarAndBrand();
    updateDashboardLiveClock();
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = setInterval(() => {
      updateDashboardLiveClock();
    }, 1000);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      updateDashboardLiveClock();
    }
  });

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
    } catch (_) { }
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

  function restoreDrawerStyles() {
    const targets = [
      "#drawerBackdrop",
      "#drawerPanel",
      "#menuBackdrop",
      "#sideMenuBackdrop",
      ".drawer-backdrop",
      ".drawer-panel"
    ];
    targets.forEach((sel) => {
      document.querySelectorAll(sel).forEach((el) => {
        el.style.removeProperty("display");
        el.style.removeProperty("transform");
        el.style.removeProperty("opacity");
        el.style.removeProperty("pointer-events");
      });
    });
  }

  function closeExistingDrawer() {
    const closeSelectors = [
      "#drawerBackdrop",
      "#drawerPanel",
      "#menuBackdrop",
      "#sideMenuBackdrop",
      ".drawer-backdrop.open",
      ".drawer-backdrop.active",
      ".drawer-panel.open",
      ".drawer-panel.active"
    ];

    closeSelectors.forEach((sel) => {
      document.querySelectorAll(sel).forEach((el) => {
        el.classList.remove("open", "active", "show", "is-open");
        if (el.id === "drawerPanel" || el.classList.contains("drawer-panel")) {
          el.style.setProperty("transform", "translateX(-100%)", "important");
        }
        if (el.id === "drawerBackdrop" || el.classList.contains("drawer-backdrop")) {
          el.style.setProperty("opacity", "0", "important");
          el.style.setProperty("pointer-events", "none", "important");
        }
      });
    });

    if (typeof closeDrawer === "function") {
      try { closeDrawer(); } catch (_) { }
    }
    if (window.AdminDrawer && typeof window.AdminDrawer.close === "function") {
      try { window.AdminDrawer.close(); } catch (_) { }
    }

    setTimeout(restoreDrawerStyles, 150);
  }

  function pushTemplateHistoryState() {
    if (templateHistoryPushed) return;
    try {
      history.pushState({ peTemplateStudio: true }, "");
      templateHistoryPushed = true;
    } catch (_) { }
  }

  function ensureTemplatePage() {
    let page = document.getElementById("pe-template-studio");
    if (page) return page;

    const headerEl = document.querySelector("header.admin-topbar") || document.querySelector("header");
    const topOffset = headerEl ? Math.max(52, Math.round(headerEl.getBoundingClientRect().height || 56)) : 56;
    const shellEl = document.querySelector(".admin-shell");
    const shellRect = shellEl ? shellEl.getBoundingClientRect() : null;

    page = document.createElement("section");
    page.id = "pe-template-studio";
    page.style.cssText =
      `display:none;position:fixed;top:${topOffset}px;bottom:0;z-index:900;overflow-y:auto;` +
      (shellRect && shellRect.width > 0
        ? `left:${Math.round(shellRect.left)}px;width:${Math.round(shellRect.width)}px;`
        : "left:0;right:0;") +
      "background:linear-gradient(180deg,#faf7f2 0%,#f3eee6 100%);" +
      "color:#1f1a17;padding:20px 16px 64px;box-sizing:border-box;" +
      "font-family:'Pretendard','Noto Sans KR',sans-serif;";

    page.innerHTML = `
      <div style="max-width:560px;margin:0 auto;">
        <div id="pe-ts-hub-view">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
            <h2 id="pe-ts-heading" style="margin:0;font-size:20px;font-weight:800;color:#1f1a17;">나의 문구 서식</h2>
            <button type="button" id="pe-ts-hub-close" style="display:none;border:1px solid #d8cec0;background:#fffdf9;color:#4a3f35;border-radius:10px;padding:6px 12px;font-size:12.5px;font-weight:700;cursor:pointer;">닫기</button>
          </div>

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
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
            <h2 style="margin:0;font-size:20px;font-weight:800;color:#1f1a17;">상품 홍보 문구 서식</h2>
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
    pinTopbarAndBrand();

    const hubCloseBtn = page.querySelector("#pe-ts-hub-close");
    if (hubCloseBtn) {
      hubCloseBtn.style.display = returnToEditAfterPromo ? "inline-block" : "none";
      hubCloseBtn.onclick = () => closeTemplatePage();
    }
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
    closeExistingDrawer();
    returnToEditAfterPromo = Boolean(fromEdit);
    pushTemplateHistoryState();
    const page = ensureTemplatePage();
    const heading = page.querySelector("#pe-ts-heading");
    const hubView = page.querySelector("#pe-ts-hub-view");
    const promoView = page.querySelector("#pe-ts-promo-view");
    const hubCloseBtn = page.querySelector("#pe-ts-hub-close");
    if (heading) heading.textContent = "나의 문구 서식";
    if (hubCloseBtn) hubCloseBtn.style.display = returnToEditAfterPromo ? "inline-block" : "none";
    if (hubView) hubView.style.setProperty("display", "block", "important");
    if (promoView) promoView.style.setProperty("display", "none", "important");
    page.style.setProperty("display", "block", "important");
    pinTopbarAndBrand();
  }

  function showPromoTemplateView(fromEdit = false, targetInput = null) {
    closeDropdown();
    closeExistingDrawer();
    if (fromEdit) returnToEditAfterPromo = true;
    if (targetInput) activeTargetInput = targetInput;
    pushTemplateHistoryState();

    const page = ensureTemplatePage();
    const heading = page.querySelector("#pe-ts-heading");
    const hubView = page.querySelector("#pe-ts-hub-view");
    const promoView = page.querySelector("#pe-ts-promo-view");
    if (heading) heading.textContent = "상품 홍보 문구 서식";
    if (hubView) hubView.style.setProperty("display", "none", "important");
    if (promoView) promoView.style.setProperty("display", "block", "important");
    renderPromoTemplateLists();
    page.style.setProperty("display", "block", "important");
    pinTopbarAndBrand();
  }

  function hideTemplateDomOnly() {
    const page = document.getElementById("pe-template-studio");
    if (page) page.style.setProperty("display", "none", "important");
    restoreDrawerStyles();
    pinTopbarAndBrand();
    returnToEditAfterPromo = false;
    templateHistoryPushed = false;
  }

  window.addEventListener(
    "popstate",
    (e) => {
      const page = document.getElementById("pe-template-studio");
      const wasOpen = page && page.style.display !== "none";
      const shouldRestoreEdit = returnToEditAfterPromo;
      if (!wasOpen) {
        pinTopbarAndBrand();
        updateDashboardLiveClock();
        return;
      }

      if (typeof e.stopImmediatePropagation === "function") {
        e.stopImmediatePropagation();
      }
      hideTemplateDomOnly();

      if (shouldRestoreEdit) {
        const editView = document.getElementById("camp-prod-edit-view");
        const restoreEditView = () => {
          const host = document.getElementById("view-campaigns");
          if (host) {
            host.classList.remove("hidden");
            host.style.setProperty("display", "block", "important");
            host.style.setProperty("visibility", "visible", "important");
            host.style.setProperty("opacity", "1", "important");
          }
          ["camp-list-view", "camp-reorder-view", "camp-form-view", "camp-stock-view", "camp-prod-register-view"].forEach((id) => {
            const el = document.getElementById(id);
            if (el) {
              el.classList.add("hidden");
              el.style.setProperty("display", "none", "important");
            }
          });
          if (editView) {
            editView.classList.remove("hidden");
            editView.classList.remove("is-active", "active", "open");
            editView.style.setProperty("display", "flex", "important");
            editView.style.setProperty("visibility", "visible", "important");
            editView.style.setProperty("opacity", "1", "important");
          }
        };
        restoreEditView();
        requestAnimationFrame(restoreEditView);
        setTimeout(restoreEditView, 80);
      }

      pinTopbarAndBrand();
      updateDashboardLiveClock();
    },
    true
  );

  function closeTemplatePage() {
    const wasPushed = templateHistoryPushed;
    hideTemplateDomOnly();
    if (wasPushed) {
      try {
        history.back();
      } catch (_) { }
    }
  }

  function findRowPromoInput(triggerEl) {
    const row =
      triggerEl.closest(".pe-ref-promo-row, .cpe-promo-row, .promo-row, [data-pe-promo-idx], [class*='promo']") ||
      triggerEl.parentElement?.parentElement;
    if (row) {
      const found =
        row.querySelector("input.pe-promo-txt") ||
        row.querySelector("input[data-pe-promo-field]") ||
        row.querySelector('input[type="text"]');
      if (found) return found;
    }
    const editView = document.getElementById("camp-prod-edit-view");
    return editView ? editView.querySelector("#pe-promo-body input[type='text']") : null;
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

      const stopLeak = (ev) => {
        ev.stopPropagation();
        if (typeof ev.stopImmediatePropagation === "function") {
          ev.stopImmediatePropagation();
        }
      };
      optBtn.addEventListener("pointerdown", stopLeak, true);
      optBtn.addEventListener("mousedown", stopLeak, true);
      optBtn.addEventListener("click", stopLeak, true);

      optBtn.onclick = (ev) => {
        ev.preventDefault();
        stopLeak(ev);

        const chosenText = items[idx];
        const editView = document.getElementById("camp-prod-edit-view");
        const hostView = document.getElementById("view-campaigns");
        const shellEl = document.querySelector(".admin-shell");
        const mainEl = document.querySelector("main.admin-body");

        const targets = [
          window,
          document.scrollingElement,
          document.documentElement,
          document.body,
          shellEl,
          mainEl,
          hostView,
          editView
        ].filter(Boolean);

        const saved = targets.map((t) => ({
          t,
          top: t === window ? window.scrollY : t.scrollTop,
          left: t === window ? window.scrollX : t.scrollLeft
        }));

        const targetInp =
          (inputEl && document.body.contains(inputEl) ? inputEl : null) ||
          findRowPromoInput(btn);

        if (targetInp) {
          targetInp.value = chosenText;
          try { targetInp.blur(); } catch (_) {}
        }

        closeDropdown();

        const restorePositions = () => {
          if (editView) {
            editView.classList.remove("hidden");
            editView.style.setProperty("display", "flex", "important");
            editView.style.setProperty("visibility", "visible", "important");
            editView.style.setProperty("opacity", "1", "important");
          }
          saved.forEach(({ t, top, left }) => {
            try {
              if (t === window) {
                window.scrollTo({ left, top, behavior: "instant" });
              } else if (typeof t.scrollTop === "number") {
                t.scrollTop = top;
                t.scrollLeft = left;
              }
            } catch (_) {}
          });
        };

        // 선택 직후 짧은 구간 동안만 스크롤 초기화가 끼어들어도 원래 위치로 되돌림
        restorePositions();
        let rafId = 0;
        const deadline = Date.now() + 350;
        const tick = () => {
          restorePositions();
          if (Date.now() < deadline) {
            rafId = requestAnimationFrame(tick);
          }
        };
        rafId = requestAnimationFrame(tick);

        const cancelPinOnUserScroll = () => {
          if (rafId) cancelAnimationFrame(rafId);
          window.removeEventListener("wheel", cancelPinOnUserScroll, true);
          window.removeEventListener("touchmove", cancelPinOnUserScroll, true);
        };
        window.addEventListener("wheel", cancelPinOnUserScroll, { passive: true, capture: true });
        window.addEventListener("touchmove", cancelPinOnUserScroll, { passive: true, capture: true });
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
    pinTopbarAndBrand();
    updateDashboardLiveClock();
    const page = document.getElementById("pe-template-studio");
    if (location.hash === "#templates") {
      if (!page || page.style.display === "none") {
        showTemplateHub(false);
      }
    } else if (!returnToEditAfterPromo && page && page.style.display !== "none") {
      page.style.setProperty("display", "none", "important");
      restoreDrawerStyles();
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

    const headerTitleClicked = Boolean(
      target.closest("header .brand, header .title, header [class*='title'], header [class*='brand']")
    );
    if (headerTitleClicked && !btn) {
      closeTemplatePage();
    }

    if (activeDropdown && !activeDropdown.contains(target)) {
      closeDropdown();
    }
  }, true);

  window.addEventListener("hashchange", syncByHash);
  window.addEventListener("popstate", () => {
    const page = document.getElementById("pe-template-studio");
    const wasOpen = page && page.style.display !== "none";
    const shouldRestoreEdit = returnToEditAfterPromo;
    if (wasOpen) {
      hideTemplateDomOnly();
    }
    if (wasOpen && shouldRestoreEdit) {
      const editView = document.getElementById("camp-prod-edit-view");
      if (editView) {
        const host = document.getElementById("view-campaigns");
        if (host) {
          host.classList.remove("hidden");
          host.style.setProperty("display", "block", "important");
          host.style.setProperty("visibility", "visible", "important");
          host.style.setProperty("opacity", "1", "important");
        }
        ["camp-list-view", "camp-reorder-view", "camp-form-view", "camp-stock-view", "camp-prod-register-view"].forEach((id) => {
          const el = document.getElementById(id);
          if (el) {
            el.classList.add("hidden");
            el.style.setProperty("display", "none", "important");
          }
        });
        editView.classList.remove("hidden");
        editView.style.setProperty("display", "flex", "important");
        editView.style.setProperty("visibility", "visible", "important");
        editView.style.setProperty("opacity", "1", "important");
      }
    }
    pinTopbarAndBrand();
    updateDashboardLiveClock();
  });

  startClockLoop();
  syncByHash();

  window.PePromoTemplates = {
    openHub: showTemplateHub,
    openPromoEditor: showPromoTemplateView,
    getAll: getCombinedPromos,
    refreshClock: updateDashboardLiveClock
  };
})();