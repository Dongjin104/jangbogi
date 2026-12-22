import {
  fetchCampaignsWithProducts,
  createOrderTransaction
} from './firestore-store.js';
import {
  resolveOptionUnitPrice,
  normalizeQuantityDiscountsList,
  normalizeQtyDiscount,
  formatQtyDiscountBadge,
  buildProductQtyMap,
  calcCartLineTotal
} from './pricing.js';

function parseKstTimestamp(raw) {
  const s = String(raw || '').trim();
  if (!s) return NaN;
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) {
    const t = Date.parse(s);
    return Number.isNaN(t) ? NaN : t;
  }
  const norm = s.replace(' ', 'T');
  const m = norm.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (m) {
    const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}+09:00`);
    return Number.isNaN(t) ? NaN : t;
  }
  const fallback = Date.parse(s);
  return Number.isNaN(fallback) ? NaN : fallback;
}

function isProductEffectivelyHidden(p, nowMs = Date.now()) {
  if (!p || typeof p !== 'object') return true;
  const manualHidden = Boolean(p.hidden);
  const hiddenAtMs = parseKstTimestamp(p.hiddenAt || '');
  const schedMs = parseKstTimestamp(p.scheduleAt || '');
  const action = String(p.scheduleAction || 'SHOW').trim().toUpperCase();

  if (Number.isFinite(schedMs)) {
    if (action === 'SHOW') {
      if (nowMs < schedMs) return true;
      if (manualHidden && Number.isFinite(hiddenAtMs) && hiddenAtMs >= schedMs) return true;
      return false;
    }
    if (action === 'HIDE') {
      if (nowMs >= schedMs) {
        if (!manualHidden && Number.isFinite(hiddenAtMs) && hiddenAtMs >= schedMs) return false;
        return true;
      }
      return manualHidden;
    }
  }
  return manualHidden;
}

function sanitizeDetailHtml(rawHtml) {
  const src = String(rawHtml || '').trim();
  if (!src || src === '<p><br></p>' || src === '<p><br /></p>') return '';

  const ALLOWED_TAGS = new Set([
    'P', 'DIV', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S',
    'SPAN', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'IMG', 'BLOCKQUOTE'
  ]);
  const ALLOWED_STYLE_KEYS = new Set([
    'font-size', 'font-weight', 'font-style', 'text-decoration',
    'color', 'background-color', 'text-align', 'margin', 'padding',
    'max-width', 'width', 'height', 'display', 'border-radius'
  ]);

  const doc = new DOMParser().parseFromString(`<div>${src}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  if (!root) return '';

  const cleanNode = (node) => {
    Array.from(node.childNodes).forEach((child) => {
      if (child.nodeType === Node.COMMENT_NODE) {
        child.remove();
        return;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      if (!ALLOWED_TAGS.has(child.tagName)) {
        const frag = doc.createDocumentFragment();
        while (child.firstChild) frag.appendChild(child.firstChild);
        child.replaceWith(frag);
        cleanNode(node);
        return;
      }
      Array.from(child.attributes).forEach((attr) => {
        const name = attr.name.toLowerCase();
        if (name === 'style') {
          const safeRules = attr.value
            .split(';')
            .map((r) => r.trim())
            .filter(Boolean)
            .map((rule) => {
              const colonIdx = rule.indexOf(':');
              if (colonIdx === -1) return '';
              const key = rule.slice(0, colonIdx).trim().toLowerCase();
              const val = rule.slice(colonIdx + 1).trim();
              if (!ALLOWED_STYLE_KEYS.has(key)) return '';
              if (/url\s*\(|expression\s*\(|javascript:/i.test(val)) return '';
              return `${key}: ${val}`;
            })
            .filter(Boolean)
            .join('; ');
          if (safeRules) child.setAttribute('style', safeRules);
          else child.removeAttribute('style');
          return;
        }
        if (child.tagName === 'IMG' && (name === 'src' || name === 'alt')) {
          if (name === 'src') {
            const v = attr.value.trim();
            if (!/^(https?:\/\/|data:image\/)/i.test(v)) {
              child.remove();
            }
          }
          return;
        }
        child.removeAttribute(attr.name);
      });
      if (child.tagName === 'IMG') {
        child.style.maxWidth = '100%';
        child.style.height = 'auto';
        child.style.display = 'block';
        child.style.margin = '8px auto';
        child.style.borderRadius = '10px';
      }
      cleanNode(child);
    });
  };

  cleanNode(root);
  return root.innerHTML.trim();
}

const currentUser =
  typeof Auth !== 'undefined' && typeof Auth.requireLogin === 'function'
    ? Auth.requireLogin()
    : null;

const CART_STORAGE_KEY = 'gonggu_cart';
const ORDERS_STORAGE_KEY = 'gonggu_orders';
const CAMPAIGN_CACHE_KEY = 'gonggu_campaigns_cache_v1';
const LOCAL_CACHE_MAX_AGE_MS = 30 * 1000;
const MAX_LOCAL_ORDERS = 30;

const state = {
  dates: [],
  products: [],
  selectedDateId: '',
  selectedCampaignId: '',
  selectedCategory: '전체',
  searchQuery: '',
  compactView: false,
  activeOptionProductId: null,
  activeDetailProductId: null,
  detailQty: 0,
  cart: {},
  isLoadingCampaigns: true,
  isRefreshingCampaigns: false,
  isSubmittingOrder: false,
  loadingTips: []
};

const els = {
  dateTabs: document.getElementById('dateTabs'),
  pickupBanner: document.querySelector('.pickup-banner'),
  selectedDateTitle: document.getElementById('selectedDateTitle'),
  pickupSub: document.querySelector('.pickup-sub'),
  categoryTabs: document.getElementById('categoryTabs'),
  productList: document.getElementById('productList'),
  btnViewToggle: document.getElementById('btnViewToggle'),
  searchBar: document.getElementById('searchBar'),
  searchInput: document.getElementById('searchInput'),
  btnOpenSearch: document.getElementById('btnOpenSearch'),
  btnClearSearch: document.getElementById('btnClearSearch'),
  cartBadge: document.getElementById('cartBadge'),
  bottomTotalPrice: document.getElementById('bottomTotalPrice'),
  btnOpenCart: document.getElementById('btnOpenCart'),
  btnGoOrder: document.getElementById('btnGoOrder'),
  btnMyInfo: document.getElementById('btnMyInfo'),
  optionModal: document.getElementById('optionModal'),
  optionModalTitle: document.getElementById('optionModalTitle'),
  optionModalBody: document.getElementById('optionModalBody'),
  btnConfirmOptionModal: document.getElementById('btnConfirmOptionModal'),
  cartModal: document.getElementById('cartModal'),
  cartBody: document.getElementById('cartBody'),
  cartItemCount: document.getElementById('cartItemCount'),
  cartModalTotal: document.getElementById('cartModalTotal'),
  btnModalOrder: document.getElementById('btnModalOrder'),
  detailModal: document.getElementById('detailModal'),
  detailTitle: document.getElementById('detailTitle'),
  detailImage: document.getElementById('detailImage'),
  detailPrice: document.getElementById('detailPrice'),
  detailDate: document.getElementById('detailDate'),
  detailDesc: document.getElementById('detailDesc'),
  infoModal: document.getElementById('infoModal'),
  indexInfoCustomerName: document.getElementById('indexInfoCustomerName'),
  indexInfoCustomerPhone: document.getElementById('indexInfoCustomerPhone'),
  indexInfoCustomerAddress: document.getElementById('indexInfoCustomerAddress'),
  btnIndexEditName: document.getElementById('btnIndexEditName'),
  indexEditNameBox: document.getElementById('indexEditNameBox'),
  indexInputEditName: document.getElementById('indexInputEditName'),
  btnIndexCancelName: document.getElementById('btnIndexCancelName'),
  btnIndexSaveName: document.getElementById('btnIndexSaveName'),
  orderCompleteModal: document.getElementById('orderCompleteModal'),
  completeOrderSub: document.getElementById('completeOrderSub'),
  btnConfirmOrderComplete: document.getElementById('btnConfirmOrderComplete'),
  btnCloseCompleteModal: document.getElementById('btnCloseCompleteModal')
};

function findProductById(productId) {
  const target = String(productId || '').trim();
  if (!target) return null;
  return (
    state.products.find(
      (p) => String(p.id) === target || String(p.productId) === target
    ) || null
  );
}

function getSelectedDateObj() {
  if (state.selectedCampaignId) {
    const byCamp = state.dates.find((d) => String(d.campaignId || '') === String(state.selectedCampaignId));
    if (byCamp) return byCamp;
  }
  return state.dates.find((d) => d.id === state.selectedDateId) || null;
}

function ensureRefreshIconButton() {
  if (!els.pickupBanner) return null;
  let btn = document.getElementById('btnRefreshCampaigns');
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btnRefreshCampaigns';
    btn.className = 'pickup-refresh-icon-btn';
    btn.title = '최신 행사 및 상품 새로고침';
    btn.setAttribute('aria-label', '최신 행사 및 상품 새로고침');
    els.pickupBanner.appendChild(btn);
  }
  btn.innerHTML = `
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <polyline points="21 3 21 9 15 9" />
    </svg>
  `;
  return btn;
}

function setRefreshButtonSpinning(spinning) {
  const btn = document.getElementById('btnRefreshCampaigns');
  if (!btn) return;
  btn.disabled = Boolean(spinning);
  btn.classList.toggle('is-spinning', Boolean(spinning));
}

function formatWon(num) {
  return `${Number(num || 0).toLocaleString('ko-KR')}원`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function generateOrderId(now = new Date()) {
  const yy = now.getFullYear().toString().slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mi = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const rand = Math.floor(100 + Math.random() * 900);
  return `ORD-${yy}${mm}${dd}-${hh}${mi}${ss}-${rand}`;
}

function notifyStockChanged() {
  try {
    sessionStorage.removeItem('gonggu_worker_campaigns_cache_v1');
  } catch (e) {}
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('jangbogi_stock');
      ch.postMessage({ type: 'stock-changed', at: Date.now() });
      ch.close();
    }
  } catch (e) {}
}

function formatDateTabLabel(ymdStr) {
  const m = String(ymdStr || '').match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return ymdStr || '픽업일';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const weeks = ['일', '월', '화', '수', '목', '금', '토'];
  return `${Number(m[2])}/${Number(m[3])} (${weeks[d.getDay()]})`;
}

function formatDateFullText(ymdStr, campaignName) {
  const m = String(ymdStr || '').match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return campaignName || '픽업';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const weeks = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
  return `${Number(m[2])}월 ${Number(m[3])}일 ${weeks[d.getDay()]} 픽업`;
}

function formatEventSubText(ymdStr) {
  const m = String(ymdStr || '').match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const weeks = ['일', '월', '화', '수', '목', '금', '토'];
  return `행사일 ${m[1].slice(-2)}-${m[2]}-${m[3]} (${weeks[d.getDay()]})`;
}

function parseOpenAtDate(rawVal) {
  if (!rawVal) return null;
  const s = String(rawVal).trim();
  if (!s) return null;
  const normalized = s.includes(' ') && !s.includes('T') ? s.replace(' ', 'T') : s;
  const dt = new Date(normalized);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function formatOpenAtLabel(openDate) {
  if (!openDate) return '';
  const mm = String(openDate.getMonth() + 1).padStart(2, '0');
  const dd = String(openDate.getDate()).padStart(2, '0');
  const hh = String(openDate.getHours()).padStart(2, '0');
  const min = String(openDate.getMinutes()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${min} 오픈예약`;
}

function isSingleDefaultOption(product) {
  return (
    Array.isArray(product?.options) &&
    product.options.length === 1 &&
    String(product.options[0]?.name || '').trim() === '기본 구성'
  );
}

function normalizeCampaignsData(rawCampaigns) {
  const now = Date.now();
  const activeCampaigns = (Array.isArray(rawCampaigns) ? rawCampaigns : []).filter((c) => {
    if (!c || typeof c !== 'object') return false;
    const st = String(c.status || 'ACTIVE').toUpperCase();
    if (st === 'HIDDEN' || st === 'DRAFT' || st === 'CLOSED' || st === 'ENDED') return false;

    const exposedVal = c.exposed ?? c.isExposed ?? c.visible;
    if (exposedVal === false || String(exposedVal).toLowerCase() === 'false') return false;
    return true;
  });

  if (activeCampaigns.length === 0) {
    return { dates: [], products: [] };
  }

  const dates = [];
  const products = [];

  activeCampaigns.forEach((camp, cIdx) => {
    const campId = String(camp.id || camp.campaignId || `camp-${cIdx}`);
    const campName = String(camp.name || '공동구매 행사').trim();
    const rawDate = String(camp.pickupDate || camp.dateId || '').slice(0, 10) || `date-${cIdx}`;

    const campPromoText = String(
      camp.promoText ?? camp.promoBanner ?? camp.promo ?? camp.notice ?? ''
    ).trim();
    const campMemo = String(
      camp.customerMemo ?? camp.guideMemo ?? camp.noticeMemo ?? ''
    ).trim();
    const campOpenDate = parseOpenAtDate(
      camp.preOrderOpenAt ?? camp.openAt ?? camp.openTime
    );
    const campPreOrderLocked = Boolean(
      (camp.isPreOrder && !campOpenDate) || (campOpenDate && now < campOpenDate.getTime())
    );

    dates.push({
      id: rawDate,
      label: formatDateTabLabel(rawDate),
      fullText: formatDateFullText(rawDate, campName),
      subText: formatEventSubText(rawDate),
      campaignId: campId,
      campaignName: campName,
      manualSortEnabled: Boolean(camp.manualSortEnabled),
      manualOrder: Number(camp.manualOrder || 999999),
      fulfillment: String(camp.fulfillment || 'PICKUP').toUpperCase(),
      minOrder: Boolean(camp.minOrder),
      minOrderAmt: Number(camp.minOrderAmt || 0),
      twoCol: Boolean(camp.twoCol),
      notice: String(camp.notice || ''),
      promoText: campPromoText,
      customerMemo: campMemo,
      openAtLabel: formatOpenAtLabel(campOpenDate),
      preOrderLocked: campPreOrderLocked
    });

    const campProducts = Array.isArray(camp.products) ? camp.products : [];
    campProducts.forEach((p, pIdx) => {
      if (!p || isProductEffectivelyHidden(p, now)) return;
      const pid = String(p.id || p.productId || `${campId}-p-${pIdx}`);
      const basePrice = Number(p.price || 0);
      const unlimited = Boolean(p.unlimitedStock);
      const stockTotal = Number(p.stock || 0);
      const soldCount = Number(p.sold || 0);
      const remainStock = unlimited ? 9999 : Math.max(0, stockTotal - soldCount);

      const prodMaxQtyRaw = Number(p.maxQty ?? p.maxOrderQty ?? p.maxBuyQty ?? 0);
      const prodMaxQty = prodMaxQtyRaw > 0 ? prodMaxQtyRaw : 9999;

      const quantityDiscounts = normalizeQuantityDiscountsList(p.quantityDiscounts ?? p.quantity_discounts);
      const qtyDiscount =
        normalizeQtyDiscount(p.qtyDiscount ?? p.bulkDiscount ?? p.quantityDiscount) ||
        (quantityDiscounts.length > 0 ? { ...quantityDiscounts[0], unitDiscount: 0, discountRate: 0 } : null);

      // 홍보 문구는 상품 자체 입력값(promos 배열 우선)만 표시하고 camp.notice는 상단 배너에만 둠
      const rawPromosArr = Array.isArray(p.promos)
        ? p.promos.map((s) => String(s || '').trim()).filter(Boolean)
        : [];
      const fallbackPromo = String(p.promoText ?? p.promoBanner ?? p.promo ?? '').trim();
      const promoList = Array.from(new Set(rawPromosArr.length > 0 ? rawPromosArr : (fallbackPromo ? [fallbackPromo] : [])));
      const promoText = promoList[0] || '';

      // 내부 관리용 메모(p.memo)는 고객에게 절대 노출하지 않음
      const memoText = String(
        p.customerMemo ?? p.guideMemo ?? p.noticeMemo ?? campMemo ?? ''
      ).trim();

      const prodOpenDate = parseOpenAtDate(
        p.preOrderOpenAt ?? p.openAt ?? p.openTime
      ) || campOpenDate;
      const isPreOrderLocked = Boolean(
        campPreOrderLocked ||
        (p.isPreOrder && !prodOpenDate) ||
        (prodOpenDate && now < prodOpenDate.getTime())
      );
      const openAtLabel = formatOpenAtLabel(prodOpenDate);

      const buildEffectiveMax = (optStock, isOptUnlimited, optMaxRaw) => {
        const stockCap = isOptUnlimited ? 9999 : Math.max(0, Number(optStock || 0));
        const optMax = Number(optMaxRaw || 0) > 0 ? Number(optMaxRaw) : 9999;
        return Math.max(0, Math.min(stockCap, prodMaxQty, optMax));
      };

      const manualSoldOut = Boolean(p.soldOut);
      let options = [];
      if (Array.isArray(p.optionDetails) && p.optionDetails.length > 0) {
        options = p.optionDetails.map((od, oIdx) => {
          const optUnlimited = Boolean(unlimited || od.unlimitedStock);
          const optSold = Math.max(0, Number(od.sold || 0));
          const optBaseStock = optUnlimited
            ? 9999
            : (od.stock !== undefined ? Math.max(0, Number(od.stock) - optSold) : remainStock);
          const rawStock = manualSoldOut ? 0 : Math.max(0, optBaseStock);
          const resolvedPrice = resolveOptionUnitPrice(basePrice, od);
          const effectiveAdj =
            od.priceAdj !== undefined && od.priceAdj !== '' && od.priceAdj !== '-'
              ? od.priceAdj
              : (resolvedPrice !== basePrice ? String(resolvedPrice - basePrice) : '0');
          const maxQty = manualSoldOut ? 0 : buildEffectiveMax(rawStock, optUnlimited, od.maxQty ?? od.maxOrderQty);
          return {
            id: `${pid}__opt${oIdx}`,
            name: String(od.name || od.label || '기본 옵션'),
            price: resolvedPrice,
            priceAdj: effectiveAdj,
            stock: rawStock,
            maxQty,
            unlimitedStock: optUnlimited
          };
        });
      } else if (Array.isArray(p.options) && p.options.length > 0) {
        options = p.options.map((opt, oIdx) => {
          if (typeof opt === 'object' && opt !== null) {
            const optUnlimited = Boolean(unlimited || opt.unlimitedStock);
            const optSold = Math.max(0, Number(opt.sold || 0));
            const optBaseStock = optUnlimited
              ? 9999
              : (opt.stock !== undefined ? Math.max(0, Number(opt.stock) - optSold) : remainStock);
            const rawStock = manualSoldOut ? 0 : Math.max(0, optBaseStock);
            const resolvedPrice = resolveOptionUnitPrice(basePrice, opt);
            const effectiveAdj =
              opt.priceAdj !== undefined && opt.priceAdj !== '' && opt.priceAdj !== '-'
                ? opt.priceAdj
                : (resolvedPrice !== basePrice ? String(resolvedPrice - basePrice) : '0');
            const maxQty = manualSoldOut ? 0 : buildEffectiveMax(rawStock, optUnlimited, opt.maxQty ?? opt.maxOrderQty);
            return {
              id: `${pid}__opt${oIdx}`,
              name: String(opt.name || opt.label || '기본 옵션'),
              price: resolvedPrice,
              priceAdj: effectiveAdj,
              stock: rawStock,
              maxQty,
              unlimitedStock: optUnlimited
            };
          }
          const maxQty = manualSoldOut ? 0 : buildEffectiveMax(remainStock, unlimited, 0);
          return {
            id: `${pid}__opt${oIdx}`,
            name: String(opt),
            price: basePrice,
            priceAdj: '0',
            stock: manualSoldOut ? 0 : remainStock,
            maxQty,
            unlimitedStock: unlimited
          };
        });
      } else {
        const maxQty = manualSoldOut ? 0 : buildEffectiveMax(remainStock, unlimited, 0);
        options = [{
          id: `${pid}__opt0`,
          name: '기본 구성',
          price: basePrice,
          priceAdj: '0',
          stock: manualSoldOut ? 0 : remainStock,
          maxQty,
          unlimitedStock: unlimited
        }];
      }

      const isSoldOut =
        manualSoldOut ||
        (!unlimited && options.every((o) => !o.unlimitedStock && Number(o.stock || 0) <= 0));

      const detailHtml = sanitizeDetailHtml(p.detailHtml || '');
      const plainFallback = String(p.pitch || '')
        .replace(/\r\n/g, '\n')
        .trim();

      products.push({
        id: pid,
        productId: pid,
        campaignId: campId,
        campaignName: campName,
        dateId: rawDate,
        category: String(p.category || '오늘공구').trim() || '오늘공구',
        title: String(p.name || p.title || '상품명 없음').trim(),
        image: String(p.image || '').trim() || 'https://via.placeholder.com/200x200?text=Gonggu',
        basePrice,
        detailHtml,
        desc: plainFallback || `${campName} 공동구매 상품입니다.`,
        soldOut: isSoldOut,
        unlimitedStock: unlimited,
        maxQty: prodMaxQty < 9999 ? prodMaxQty : 0,
        qtyDiscount,
        quantityDiscounts,
        promoText,
        promoList,
        memoText,
        isPreOrderLocked,
        openAtLabel,
        options
      });
    });
  });

  const useManualSort = dates.some((d) => d.manualSortEnabled);
  dates.sort((a, b) => {
    if (useManualSort) {
      const orderDiff = Number(a.manualOrder || 999999) - Number(b.manualOrder || 999999);
      if (orderDiff !== 0) return orderDiff;
    }
    return String(a.id || '').localeCompare(String(b.id || ''));
  });

  return { dates, products };
}

function readCachedCampaigns() {
  try {
    const raw = localStorage.getItem(CAMPAIGN_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.dates) || !Array.isArray(parsed.products)) return null;
    return parsed;
  } catch (e) {
    return null;
  }
}

function writeCachedCampaigns(dates, products, tips) {
  try {
    localStorage.setItem(CAMPAIGN_CACHE_KEY, JSON.stringify({
      savedAt: Date.now(),
      dates,
      products,
      tips: Array.isArray(tips) ? tips : []
    }));
  } catch (e) { }
}

function isCustomerExposedCampaign(c) {
  if (!c || typeof c !== 'object') return false;
  if (String(c.status || 'ACTIVE').toUpperCase() !== 'ACTIVE') return false;
  if (c.exposed === false || String(c.exposed).toLowerCase() === 'false') return false;
  if (c.isExposed === false || c.visible === false) return false;
  return true;
}

function applyCampaignListToState(rawList, tips = [], options = {}) {
  const { allowEmptyOverwrite = false } = options;
  const visibleList = Array.isArray(rawList)
    ? rawList.filter(isCustomerExposedCampaign)
    : [];

  const normalized = normalizeCampaignsData(visibleList);
  const hasData = normalized.dates.length > 0 || normalized.products.length > 0;

  if (!hasData && !allowEmptyOverwrite && (state.dates.length > 0 || state.products.length > 0)) {
    return;
  }

  state.dates = normalized.dates;
  state.products = normalized.products;
  state.loadingTips = Array.isArray(tips) ? tips : [];
  if (hasData || allowEmptyOverwrite) {
    writeCachedCampaigns(state.dates, state.products, state.loadingTips);
  }

  if (state.dates.length > 0) {
    const matched = state.dates.find((d) =>
      state.selectedCampaignId
        ? String(d.campaignId || '') === String(state.selectedCampaignId)
        : d.id === state.selectedDateId
    );
    const chosen = matched || state.dates[0];
    state.selectedDateId = chosen.id;
    state.selectedCampaignId = String(chosen.campaignId || '');
  } else {
    state.selectedDateId = '';
    state.selectedCampaignId = '';
  }
}

function renderAllStorefront() {
  loadCartState();
  renderDateTabs();
  renderCategoryTabs();
  renderProducts();
  updateBottomBar();
}

async function fetchCampaignsAndProducts(options = {}) {
  const { silent = false, forceRefresh = false } = options;
  const hasCached = state.dates.length > 0 || state.products.length > 0;
  if (!silent && !hasCached) {
    state.isLoadingCampaigns = true;
  }

  try {
    const result = await fetchCampaignsWithProducts({ forceRefresh });
    const rawList = Array.isArray(result?.campaigns) ? result.campaigns : [];
    const tips = Array.isArray(result?.tips) ? result.tips : [];
    applyCampaignListToState(rawList, tips, { allowEmptyOverwrite: true });
  } catch (err) {
    console.warn('Workers 행사/상품 조회 실패:', err);
    if (!hasCached) {
      state.dates = [];
      state.products = [];
      state.loadingTips = [];
      state.selectedDateId = '';
      state.selectedCampaignId = '';
    }
  } finally {
    state.isLoadingCampaigns = false;
  }
}

async function refreshCampaignsNow() {
  if (state.isRefreshingCampaigns) return;
  state.isRefreshingCampaigns = true;
  setRefreshButtonSpinning(true);

  const prevScrollY = window.scrollY;
  const anchorSelector = '[data-product-id], [data-pid], .product-card, .deal-card';
  const cards = [...document.querySelectorAll(anchorSelector)];
  const anchorEl = cards.find((el) => {
    const r = el.getBoundingClientRect();
    return r.bottom > 80 && r.top < window.innerHeight;
  });
  const anchorAttr = anchorEl?.hasAttribute('data-product-id')
    ? 'data-product-id'
    : anchorEl?.hasAttribute('data-pid')
      ? 'data-pid'
      : '';
  const anchorId = anchorAttr ? String(anchorEl.getAttribute(anchorAttr) || '') : '';
  const anchorTop = anchorEl ? anchorEl.getBoundingClientRect().top : 0;

  try {
    try {
      sessionStorage.removeItem('gonggu_worker_campaigns_cache_v1');
    } catch (e) {}

    await fetchCampaignsAndProducts({ silent: true, forceRefresh: true });
    renderAllStorefront();

    requestAnimationFrame(() => {
      const nextAnchor =
        anchorAttr && anchorId
          ? document.querySelector(`[${anchorAttr}="${CSS.escape(anchorId)}"]`)
          : null;

      if (nextAnchor) {
        const delta = nextAnchor.getBoundingClientRect().top - anchorTop;
        window.scrollTo({ top: Math.max(0, window.scrollY + delta), behavior: 'instant' });
      } else {
        window.scrollTo({ top: prevScrollY, behavior: 'instant' });
      }

      requestAnimationFrame(() => {
        if (Math.abs(window.scrollY - prevScrollY) > 2 && !nextAnchor) {
          window.scrollTo({ top: prevScrollY, behavior: 'instant' });
        }
      });
    });
  } finally {
    state.isRefreshingCampaigns = false;
    setRefreshButtonSpinning(false);
  }
}

function getDateProducts(dateId, campaignId = '') {
  if (campaignId) {
    return state.products.filter((p) => String(p.campaignId || '') === String(campaignId));
  }
  return state.products.filter((p) => p.dateId === dateId);
}

function getFilteredProducts() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.products.filter((p) => {
    const matchDate = q
      ? true
      : state.selectedCampaignId
        ? String(p.campaignId || '') === String(state.selectedCampaignId)
        : p.dateId === state.selectedDateId;
    const matchCat = state.selectedCategory === '전체' || p.category === state.selectedCategory;
    const matchQuery = !q || p.title.toLowerCase().includes(q) || p.options.some((o) => o.name.toLowerCase().includes(q));
    return matchDate && matchCat && matchQuery;
  });
}

function renderCampaignNoticeStrip(dateObj) {
  let strip = document.getElementById('campaignMetaStrip');
  if (!strip && els.pickupBanner && els.pickupBanner.parentElement) {
    strip = document.createElement('div');
    strip.id = 'campaignMetaStrip';
    strip.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-top:8px;';
    els.pickupBanner.insertAdjacentElement('afterend', strip);
  }
  if (!strip) return;

  if (!dateObj || state.isLoadingCampaigns) {
    strip.innerHTML = '';
    strip.style.display = 'none';
    return;
  }

  const badges = [];
  if (dateObj.openAtLabel) {
    badges.push(dateObj.preOrderLocked ? `⏰ ${dateObj.openAtLabel} (오픈 대기중)` : `⏰ ${dateObj.openAtLabel}`);
  }
  if (dateObj.promoText) {
    badges.push(`🔥 ${dateObj.promoText}`);
  }
  if (dateObj.customerMemo) {
    badges.push(`📝 ${dateObj.customerMemo}`);
  }

  if (badges.length === 0) {
    strip.innerHTML = '';
    strip.style.display = 'none';
    return;
  }

  strip.style.display = 'flex';
  strip.innerHTML = badges.map((txt) => `
    <div style="
      padding:8px 12px;
      border-radius:10px;
      background:#fff8ea;
      border:1px solid #e6d3ad;
      color:#5c3d0c;
      font-size:12.5px;
      font-weight:700;
      line-height:1.45;
    ">${escapeHtml(txt)}</div>
  `).join('');
}

function setLoadingChromeHidden(hidden) {
  const titleEl = document.getElementById('selectedDateTitle') || els.selectedDateTitle;
  const titleRow = titleEl
    ? (titleEl.closest('.date-header, .pickup-header, .section-head, .list-header') || titleEl.parentElement)
    : null;
  const subEl = els.pickupSub || document.querySelector('.pickup-sub');
  const refreshBtn = document.getElementById('btnRefreshCampaigns');
  const filterBar = els.categoryTabs
    ? (els.categoryTabs.closest('.filter-bar, .category-bar, .toolbar, .view-bar') || els.categoryTabs.parentElement)
    : null;
  const metaStrip = document.getElementById('campaignMetaStrip');

  const targets = [
    titleRow || titleEl,
    !titleRow && subEl ? subEl : null,
    !titleRow && refreshBtn ? refreshBtn : null,
    filterBar || els.categoryTabs,
    !filterBar && els.btnViewToggle ? els.btnViewToggle : null,
    metaStrip
  ].filter(Boolean);

  targets.forEach((el) => {
    if (hidden) {
      if (el.dataset.prevDisplay === undefined) {
        el.dataset.prevDisplay = el.style.display || '';
      }
      el.style.display = 'none';
    } else if (el.dataset.prevDisplay !== undefined) {
      el.style.display = el.dataset.prevDisplay;
      delete el.dataset.prevDisplay;
    }
  });
}

function renderDateTabs() {
  ensureRefreshIconButton();

  if (!state.dates.length) {
    els.dateTabs.innerHTML = '';
    renderCampaignNoticeStrip(null);

    if (state.isLoadingCampaigns) {
      setLoadingChromeHidden(true);
      return;
    }

    setLoadingChromeHidden(false);
    els.selectedDateTitle.textContent = '진행 중인 공동구매 일정이 없습니다.';
    if (els.pickupSub) els.pickupSub.textContent = '';
    return;
  }

  setLoadingChromeHidden(false);

  els.dateTabs.innerHTML = state.dates.map((d) => {
    const count = getDateProducts(d.id, d.campaignId).length;
    const isMatch = state.selectedCampaignId
      ? String(d.campaignId || '') === String(state.selectedCampaignId)
      : d.id === state.selectedDateId;
    const active = isMatch && !state.searchQuery.trim() ? 'active' : '';
    return `
      <button type="button" class="date-tab ${active}" data-date-id="${escapeHtml(d.id)}" data-camp-id="${escapeHtml(d.campaignId || '')}">
        <span class="d-label">${escapeHtml(d.label)}</span>
        <span class="d-count">${count}개 상품</span>
      </button>
    `;
  }).join('');

  const current = getSelectedDateObj();
  renderCampaignNoticeStrip(current);

  if (state.searchQuery.trim()) {
    els.selectedDateTitle.textContent = `"${state.searchQuery.trim()}" 검색 결과`;
    if (els.pickupSub) els.pickupSub.textContent = '';
  } else {
    els.selectedDateTitle.textContent = current ? current.fullText : '';
    if (els.pickupSub) els.pickupSub.textContent = current ? current.subText : '';
  }
}

function renderCategoryTabs() {
  const dateItems = getDateProducts(state.selectedDateId, state.selectedCampaignId);
  const categories = ['전체', ...new Set(dateItems.map((p) => p.category))];

  if (!categories.includes(state.selectedCategory)) {
    state.selectedCategory = '전체';
  }

  els.categoryTabs.innerHTML = categories.map((cat) => {
    const count = cat === '전체' ? dateItems.length : dateItems.filter((p) => p.category === cat).length;
    const active = cat === state.selectedCategory ? 'active' : '';
    const safeCat = escapeHtml(cat);
    return `
      <button type="button" class="cat-tab ${active}" data-cat="${safeCat}">
        ${safeCat} ${count}
      </button>
    `;
  }).join('');
}

function formatStockLabel(optOrProduct, totalStock, unlimited) {
  if (unlimited) return '예약 가능';
  if (totalStock <= 0) return '품절';
  return `${totalStock}개 남았어요!`;
}

function renderProductTagBadges(product, showAllPromos = false) {
  const tags = [];
  if (product.isPreOrderLocked) {
    tags.push(`<span style="display:inline-block;padding:2px 7px;border-radius:6px;background:#fef3c7;color:#92400e;font-size:11px;font-weight:800;">${escapeHtml(product.openAtLabel || '오픈예약 대기')}</span>`);
  }
  if ((Array.isArray(product.quantityDiscounts) && product.quantityDiscounts.length > 0) || product.qtyDiscount) {
    const badgeText = formatQtyDiscountBadge(product.qtyDiscount, product.quantityDiscounts, formatWon);
    if (badgeText) {
      tags.push(`<span style="display:inline-block;padding:2px 7px;border-radius:6px;background:#dcfce7;color:#166534;font-size:11px;font-weight:800;">${escapeHtml(badgeText)}</span>`);
    }
  }
  if (product.maxQty > 0) {
    tags.push(`<span style="display:inline-block;padding:2px 7px;border-radius:6px;background:#f3f4f6;color:#374151;font-size:11px;font-weight:800;">최대 ${product.maxQty}개</span>`);
  }
  const list = Array.isArray(product.promoList) && product.promoList.length > 0
    ? product.promoList
    : (product.promoText ? [product.promoText] : []);
  const visiblePromos = showAllPromos ? list : list.slice(0, 2);
  visiblePromos.forEach((txt) => {
    tags.push(`<span style="display:inline-block;padding:2px 7px;border-radius:6px;background:#fff1f2;color:#be123c;font-size:11px;font-weight:800;">${escapeHtml(txt)}</span>`);
  });
  if (!showAllPromos && list.length > 2) {
    tags.push(`<span style="display:inline-block;padding:2px 7px;border-radius:6px;background:#ffe4e6;color:#9f1239;font-size:11px;font-weight:800;">+${list.length - 2}</span>`);
  }
  if (!tags.length) return '';
  return `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:5px;">${tags.join('')}</div>`;
}

function renderProducts() {
  const list = getFilteredProducts();
  els.productList.classList.toggle('compact', state.compactView);

  if (state.isLoadingCampaigns && list.length === 0) {
    els.productList.innerHTML = `
      <div class="catalog-skeleton-wrap" style="
        grid-column: 1 / -1;
        background: linear-gradient(180deg, #fffdf9 0%, #faf5ea 100%);
        border: 1px solid #e7decb;
        border-radius: 22px;
        padding: 24px 18px;
        box-shadow: 0 10px 28px rgba(29, 26, 22, 0.06);
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 14px;
      ">
        <div style="display:inline-flex;align-items:center;gap:6px;padding:5px 12px;border-radius:999px;background:#f3ead6;border:1px solid #e3d2af;color:#8a5a14;font-size:11px;font-weight:800;letter-spacing:0.06em;">
          <span>✦</span><span>TODAY'S GROUP BUY</span>
        </div>
        <div style="position:relative;width:68px;height:68px;display:flex;align-items:center;justify-content:center;">
          <div style="position:absolute;inset:0;border-radius:50%;border:4px solid #ece3d0;border-top-color:#9a6712;border-right-color:#1d1a16;animation:catalogSpinRing 1s linear infinite;"></div>
          <div style="width:44px;height:44px;border-radius:50%;background:#f5ebd6;border:1px solid #e4d4b2;display:flex;align-items:center;justify-content:center;font-size:18px;">🛒</div>
        </div>
        <div style="text-align:center;">
          <div style="font-size:17px;font-weight:800;color:#1d1a16;letter-spacing:-0.02em;margin-bottom:5px;">오늘의 공동구매 상품을 불러오고 있습니다</div>
          <div style="font-size:12.5px;color:#7c7468;line-height:1.45;">실시간 재고와 오늘의 픽업 일정을 확인 중입니다.</div>
        </div>
      </div>
      <style>
        @keyframes catalogSpinRing { to { transform: rotate(360deg); } }
      </style>
    `;
    return;
  }

  if (list.length === 0) {
    els.productList.innerHTML = `<div class="empty-state">표시할 상품이 없습니다.</div>`;
    return;
  }

  if (state.compactView) {
    els.productList.innerHTML = list.map((product) => {
      const hasUnlimited = product.options.some((o) => o.unlimitedStock) || product.unlimitedStock;
      const totalStock = product.options.reduce((sum, o) => sum + Number(o.stock || 0), 0);
      const minPrice = Math.min(...product.options.map((o) => Number(o.price || 0)));
      const isAllSoldout = !hasUnlimited && totalStock <= 0;
      const isLocked = Boolean(product.isPreOrderLocked);
      const selectedQty = product.options.reduce((sum, o) => sum + (state.cart[o.id]?.qty || 0), 0);
      const safeTitle = escapeHtml(product.title);
      const safeImg = escapeHtml(product.image);
      const safePid = escapeHtml(product.id);

      return `
        <article class="product-card grid-card">
          <div class="product-main-row" data-detail-id="${safePid}">
            <img class="product-thumb" src="${safeImg}" alt="${safeTitle}" loading="lazy" />
            <div class="product-info">
              <h3 class="product-title">${safeTitle}</h3>
              <div class="product-price">${formatWon(minPrice)}</div>
              <div class="product-stock ${isAllSoldout ? 'soldout' : ''}">
                ${isAllSoldout ? '품절' : (hasUnlimited ? '예약 가능' : `${totalStock}개 남았어요!`)}
              </div>
              ${renderProductTagBadges(product)}
            </div>
          </div>
          ${isAllSoldout
          ? `<button type="button" class="option-select-btn is-soldout" disabled>품절</button>`
          : isLocked
            ? `<button type="button" class="option-select-btn is-soldout" disabled>${escapeHtml(product.openAtLabel || '오픈예약 대기')}</button>`
            : `<button type="button" class="option-select-btn ${selectedQty > 0 ? 'has-qty' : ''}" data-open-options="${safePid}">
                   ${selectedQty > 0 ? `옵션 선택 (${selectedQty}개 담김)` : '옵션 선택'}
                 </button>`
        }
        </article>
      `;
    }).join('');
    return;
  }

  els.productList.innerHTML = list.map((product) => {
    const hasUnlimited = product.options.some((o) => o.unlimitedStock) || product.unlimitedStock;
    const totalStock = product.options.reduce((sum, o) => sum + Number(o.stock || 0), 0);
    const minPrice = Math.min(...product.options.map((o) => Number(o.price || 0)));
    const isAllSoldout = !hasUnlimited && totalStock <= 0;
    const isLocked = Boolean(product.isPreOrderLocked);
    const hasMultiPrice = new Set(product.options.map((o) => Number(o.price || 0))).size > 1;
    const safeTitle = escapeHtml(product.title);
    const safeImg = escapeHtml(product.image);
    const safePid = escapeHtml(product.id);
    const memoHtml = product.memoText
      ? `<div style="margin-top:6px;padding:6px 10px;border-radius:8px;background:#faf5ea;color:#5c5349;font-size:12px;font-weight:600;">📌 ${escapeHtml(product.memoText)}</div>`
      : '';

    if (isSingleDefaultOption(product)) {
      const opt = product.options[0];
      const qty = state.cart[opt.id]?.qty || 0;
      const optSoldout = isAllSoldout || (!opt.unlimitedStock && Number(opt.stock || 0) <= 0);
      const effectiveMax = Number(opt.maxQty ?? (opt.unlimitedStock ? 9999 : Number(opt.stock || 0)));
      const canPlus = !isLocked && qty < effectiveMax;
      const safeOid = escapeHtml(opt.id);

      return `
        <article class="product-card">
          <div class="product-main-row" data-detail-id="${safePid}">
            <img class="product-thumb" src="${safeImg}" alt="${safeTitle}" loading="lazy" />
            <div class="product-info">
              <h3 class="product-title">${safeTitle}</h3>
              <div class="product-price">${formatWon(minPrice)}</div>
              <div class="product-stock ${optSoldout ? 'soldout' : ''}">
                ${formatStockLabel(product, totalStock, hasUnlimited)}
              </div>
              ${renderProductTagBadges(product)}
              ${memoHtml}
            </div>
          </div>
          <div class="card-quick-qty-bar">
            ${optSoldout
          ? `<button type="button" class="option-select-btn is-soldout" disabled>품절</button>`
          : isLocked
            ? `<button type="button" class="option-select-btn is-soldout" disabled>${escapeHtml(product.openAtLabel || '오픈예약 대기')}</button>`
            : `
                  <div class="qty-control">
                    <button type="button" class="qty-btn" data-action="minus" data-pid="${safePid}" data-oid="${safeOid}" ${qty <= 0 ? 'disabled' : ''}>-</button>
                    <span class="qty-value">${qty}개</span>
                    <button type="button" class="qty-btn" data-action="plus" data-pid="${safePid}" data-oid="${safeOid}" ${!canPlus ? 'disabled' : ''}>+</button>
                  </div>
                `
        }
          </div>
        </article>
      `;
    }

    const optionsHtml = product.options.map((opt) => {
      const qty = state.cart[opt.id]?.qty || 0;
      const optSoldout = !opt.unlimitedStock && Number(opt.stock || 0) <= 0;
      const effectiveMax = Number(opt.maxQty ?? (opt.unlimitedStock ? 9999 : Number(opt.stock || 0)));
      const canPlus = !isLocked && qty < effectiveMax;
      const safeOid = escapeHtml(opt.id);

      return `
        <div class="option-row">
          <div>
            <span class="option-name">${escapeHtml(opt.name)}</span>
            <span class="option-sub">${formatWon(opt.price)}${opt.unlimitedStock ? ' · 예약 가능' : ''}</span>
          </div>
          ${optSoldout
          ? `<span class="soldout-pill">품절</span>`
          : isLocked
            ? `<span class="soldout-pill">${escapeHtml(product.openAtLabel || '오픈대기')}</span>`
            : `
                <div class="qty-control">
                  <button type="button" class="qty-btn" data-action="minus" data-pid="${safePid}" data-oid="${safeOid}" ${qty <= 0 ? 'disabled' : ''}>-</button>
                  <span class="qty-value">${qty}개</span>
                  <button type="button" class="qty-btn" data-action="plus" data-pid="${safePid}" data-oid="${safeOid}" ${!canPlus ? 'disabled' : ''}>+</button>
                </div>
              `
        }
        </div>
      `;
    }).join('');

    return `
      <article class="product-card">
        <div class="product-main-row" data-detail-id="${safePid}">
          <img class="product-thumb" src="${safeImg}" alt="${safeTitle}" loading="lazy" />
          <div class="product-info">
            <h3 class="product-title">${safeTitle}</h3>
            <div class="product-price">${formatWon(minPrice)}${hasMultiPrice ? '~' : ''}</div>
            <div class="product-stock ${isAllSoldout ? 'soldout' : ''}">
              ${formatStockLabel(product, totalStock, hasUnlimited)}
            </div>
            ${renderProductTagBadges(product)}
            ${memoHtml}
          </div>
        </div>
        <div class="option-list">${optionsHtml}</div>
      </article>
    `;
  }).join('');
}

function saveCartState() {
  try {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(Object.values(state.cart)));
  } catch (e) { }
}

function getProductCartQtyExcluding(productId, excludeOptionId = '') {
  const pid = String(productId || '').trim();
  return Object.values(state.cart).reduce((sum, item) => {
    if (!item || String(item.productId || '') !== pid) return sum;
    if (excludeOptionId && String(item.optionId || '') === String(excludeOptionId)) return sum;
    return sum + Number(item.qty || 0);
  }, 0);
}

function setOptionQty(product, option, nextQty) {
  if (!product || !option) return;
  if (product.isPreOrderLocked && Number(nextQty || 0) > 0) {
    openCustomPopup({
      title: '오픈예약 안내',
      message: `${product.openAtLabel || '오픈예약 시각'} 이후부터 주문할 수 있습니다.`,
      confirmText: '확인'
    });
    return;
  }

  const optStockCap = option.unlimitedStock ? 9999 : Math.max(0, Number(option.stock || 0));
  const otherOptsQty = getProductCartQtyExcluding(product.productId || product.id, option.id);
  const prodLimitCap = product.maxQty > 0 ? Math.max(0, Number(product.maxQty) - otherOptsQty) : 9999;
  const maxStock = Math.min(optStockCap, prodLimitCap);
  const reqQty = Math.max(0, Number(nextQty || 0));

  if (product.maxQty > 0 && reqQty > prodLimitCap && reqQty <= optStockCap) {
    openCustomPopup({
      title: '최대 주문 수량 안내',
      message: `'${product.title}'은(는) 옵션 합산 최대 ${product.maxQty}개까지 주문할 수 있습니다.`,
      confirmText: '확인'
    });
    return;
  }

  const clampedQty = Math.max(0, Math.min(reqQty, maxStock));

  if (clampedQty <= 0) {
    delete state.cart[option.id];
  } else {
    const tiers = normalizeQuantityDiscountsList(product.quantityDiscounts);
    state.cart[option.id] = {
      productId: product.productId || product.id,
      campaignId: product.campaignId || '',
      campaignName: product.campaignName || '',
      productTitle: product.title,
      dateId: product.dateId,
      optionId: option.id,
      optionName: option.name,
      basePrice: Number(product.basePrice ?? option.price ?? 0),
      price: option.price,
      priceAdj: option.priceAdj ?? '0',
      qtyDiscount: product.qtyDiscount || null,
      quantityDiscounts: tiers,
      qty: clampedQty,
      maxStock: optStockCap
    };
  }

  saveCartState();
  renderProducts();
  updateBottomBar();
  if (!els.optionModal.classList.contains('hidden') && state.activeOptionProductId === product.id) {
    renderOptionModal();
  }
  if (!els.cartModal.classList.contains('hidden')) {
    renderCartModal();
  }
}

function updateQty(productId, optionId, delta) {
  const product = findProductById(productId);
  const option = product?.options.find((o) => o.id === optionId);
  if (!product || !option) return;

  const currentQty = state.cart[optionId]?.qty || 0;
  setOptionQty(product, option, currentQty + delta);
}

function openOptionModal(productId) {
  const product = findProductById(productId);
  if (!product) return;

  state.activeOptionProductId = product.id;
  els.optionModalTitle.textContent = product.title;
  renderOptionModal();
  els.optionModal.classList.remove('hidden');
}

function renderOptionModal() {
  const product = findProductById(state.activeOptionProductId);
  if (!product || !els.optionModalBody) return;

  const isLocked = Boolean(product.isPreOrderLocked);
  const safePid = escapeHtml(product.id);

  els.optionModalBody.innerHTML = product.options.map((opt) => {
    const qty = state.cart[opt.id]?.qty || 0;
    const optSoldout = !opt.unlimitedStock && Number(opt.stock || 0) <= 0;
    const effectiveMax = Number(opt.maxQty ?? (opt.unlimitedStock ? 9999 : Number(opt.stock || 0)));
    const canPlus = !isLocked && qty < effectiveMax;
    const safeOid = escapeHtml(opt.id);
    return `
      <div class="option-row">
        <div>
          <span class="option-name">${escapeHtml(opt.name)}</span>
          <span class="option-sub">${formatWon(opt.price)} ${optSoldout ? '(품절)' : (opt.unlimitedStock ? '(예약 가능)' : `(최대 ${effectiveMax}개)`)}</span>
        </div>
        ${optSoldout
        ? `<span class="soldout-pill">품절</span>`
        : isLocked
          ? `<span class="soldout-pill">${escapeHtml(product.openAtLabel || '오픈대기')}</span>`
          : `
              <div class="qty-control">
                <button type="button" class="qty-btn" data-action="minus" data-pid="${safePid}" data-oid="${safeOid}" ${qty <= 0 ? 'disabled' : ''}>-</button>
                <span class="qty-value">${qty}개</span>
                <button type="button" class="qty-btn" data-action="plus" data-pid="${safePid}" data-oid="${safeOid}" ${!canPlus ? 'disabled' : ''}>+</button>
              </div>
            `
      }
      </div>
    `;
  }).join('');
}

const VIEW_ICONS = {
  grid: `
    <svg class="view-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="2" />
      <rect x="14" y="3.5" width="6.5" height="6.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="2" />
      <rect x="3.5" y="14" width="6.5" height="6.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="2" />
      <rect x="14" y="14" width="6.5" height="6.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="2" />
    </svg>
  `,
  list: `
    <svg class="view-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <line x1="4" y1="6" x2="20" y2="6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
      <line x1="4" y1="12" x2="20" y2="12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
      <line x1="4" y1="18" x2="20" y2="18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
    </svg>
  `
};

function syncViewToggleButton() {
  if (!els.btnViewToggle) return;
  const label = state.compactView ? '1열 목록보기로 전환' : '2열 카드보기로 전환';
  els.btnViewToggle.innerHTML = state.compactView ? VIEW_ICONS.list : VIEW_ICONS.grid;
  els.btnViewToggle.title = label;
  els.btnViewToggle.setAttribute('aria-label', label);
  els.btnViewToggle.classList.toggle('is-grid', state.compactView);
}

function getCartSummary() {
  const items = Object.values(state.cart);
  const qtyMap = buildProductQtyMap(items);
  const totalQty = items.reduce((sum, item) => sum + Number(item.qty || 0), 0);
  const totalPrice = items.reduce((sum, item) => sum + calcCartLineTotal(item, qtyMap), 0);
  return { items, qtyMap, totalQty, totalPrice };
}

function loadCartState() {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return;

    const restored = {};
    const usedByPid = {};
    parsed.forEach((item) => {
      if (!item || !item.optionId) return;
      const product = findProductById(item.productId);
      if (!product && !state.isLoadingCampaigns) return;
      if (product?.isPreOrderLocked) return;

      const option = product?.options.find((o) => o.id === item.optionId);
      if (product && !option) return;

      const pid = String(product?.productId || item.productId || '');
      const optStockCap = option
        ? (option.unlimitedStock ? 9999 : Math.max(0, Number(option.stock || 0)))
        : Number(item.maxStock || item.qty || 0);
      const prodRemainCap = product && product.maxQty > 0
        ? Math.max(0, Number(product.maxQty) - (usedByPid[pid] || 0))
        : 9999;
      const safeQty = Math.min(Number(item.qty || 0), optStockCap, prodRemainCap);
      const tiers = normalizeQuantityDiscountsList(product?.quantityDiscounts || item.quantityDiscounts);

      if (safeQty > 0) {
        usedByPid[pid] = (usedByPid[pid] || 0) + safeQty;
        restored[item.optionId] = {
          productId: pid,
          campaignId: product?.campaignId || item.campaignId || '',
          campaignName: product?.campaignName || item.campaignName || '',
          productTitle: product?.title || item.productTitle,
          dateId: product?.dateId || item.dateId,
          optionId: item.optionId,
          optionName: option?.name || item.optionName,
          basePrice: Number(product?.basePrice ?? item.basePrice ?? option?.price ?? item.price ?? 0),
          price: Number(option?.price ?? item.price ?? 0),
          priceAdj: option?.priceAdj ?? item.priceAdj ?? '0',
          qtyDiscount: product?.qtyDiscount || item.qtyDiscount || null,
          quantityDiscounts: tiers,
          qty: safeQty,
          maxStock: optStockCap
        };
      }
    });
    state.cart = restored;
  } catch (e) {
    state.cart = {};
  }
}

function updateBottomBar() {
  const { totalQty, totalPrice } = getCartSummary();
  if (els.cartBadge) els.cartBadge.textContent = totalQty;
  if (els.bottomTotalPrice) els.bottomTotalPrice.textContent = formatWon(totalPrice);
}

function getDetailMaxStock(product) {
  if (!product || !Array.isArray(product.options) || product.options.length === 0) return 0;
  const maxes = product.options.map((o) =>
    Number(o.maxQty ?? (o.unlimitedStock ? 9999 : Number(o.stock || 0)))
  );
  return Math.max(0, ...maxes);
}

function renderDetailModalContent() {
  const product = findProductById(state.activeDetailProductId);
  if (!product || !els.detailModal) return;

  const dateObj =
    state.dates.find((d) => String(d.campaignId || '') === String(product.campaignId || '')) ||
    state.dates.find((d) => d.id === product.dateId);
  const primaryOpt = product.options[0];
  const priceVal = Number(primaryOpt?.price ?? Math.min(...product.options.map((o) => Number(o.price || 0))));
  const hasUnlimited = product.options.some((o) => o.unlimitedStock) || product.unlimitedStock;
  const totalStock = product.options.reduce((sum, o) => sum + Number(o.stock || 0), 0);
  const isSoldout = product.soldOut || (!hasUnlimited && totalStock <= 0);
  const isLocked = Boolean(product.isPreOrderLocked);
  const maxStock = getDetailMaxStock(product);
  const eventLabel = dateObj?.subText || formatEventSubText(product.dateId) || dateObj?.fullText || '';
  const safeTitle = escapeHtml(product.title);
  const safeImg = escapeHtml(product.image);
  const safeDescHtml = product.detailHtml
    ? product.detailHtml
    : escapeHtml(product.desc).replace(/\n/g, '<br>');
  const safeMemo = product.memoText ? `<div style="margin-top:10px;">📌 ${escapeHtml(product.memoText)}</div>` : '';

  const modalCard = els.detailModal.querySelector('.modal-card');
  if (!modalCard) return;

  modalCard.classList.add('vendor-detail-card');
  modalCard.innerHTML = `
    <div class="vendor-detail-top">
      <button type="button" class="vendor-detail-close" id="btnCloseDetailModal" aria-label="상세닫기">✕</button>
    </div>

    <div class="vendor-detail-scroll">
      <div class="vendor-hero-wrap">
        <img class="vendor-hero-img" src="${safeImg}" alt="${safeTitle}" />
      </div>

      <div class="vendor-info-block">
        <h2 class="vendor-prod-title">${safeTitle}</h2>
        <div class="vendor-price-stock-row">
          <span class="vendor-prod-price">${formatWon(priceVal)}</span>
          <span class="vendor-prod-stock ${isSoldout ? 'soldout' : ''}">
            ${isSoldout ? '품절' : (hasUnlimited ? '예약 가능' : `재고 ${totalStock}개`)}
          </span>
        </div>
        ${renderProductTagBadges(product, true)}
        ${eventLabel ? `<div class="vendor-event-date">${escapeHtml(eventLabel)}</div>` : ''}
      </div>

      <div class="vendor-desc-section">
        <div class="vendor-desc-heading">상세 정보</div>
        <div class="vendor-desc-body" style="white-space:normal;line-height:1.6;">${safeDescHtml}${safeMemo}</div>
      </div>
    </div>

    <div class="vendor-detail-action-bar">
      <div class="vendor-detail-qty">
        <button type="button" class="vendor-qty-btn" id="btnDetailQtyMinus" ${state.detailQty <= 0 || isSoldout || isLocked ? 'disabled' : ''}>-</button>
        <span class="vendor-qty-text" id="detailQtyText">${state.detailQty}개</span>
        <button type="button" class="vendor-qty-btn" id="btnDetailQtyPlus" ${isSoldout || isLocked || state.detailQty >= maxStock ? 'disabled' : ''}>+</button>
      </div>
      <button type="button" class="vendor-add-cart-btn" id="btnDetailAddCart" ${isSoldout || isLocked ? 'disabled' : ''}>
        ${isSoldout ? '품절' : (isLocked ? escapeHtml(product.openAtLabel || '오픈예약 대기') : '담기')}
      </button>
    </div>
  `;

  document.getElementById('btnCloseDetailModal')?.addEventListener('click', () => {
    els.detailModal.classList.add('hidden');
  });

  document.getElementById('btnDetailQtyMinus')?.addEventListener('click', () => {
    if (state.detailQty > 0) {
      state.detailQty -= 1;
      renderDetailModalContent();
    }
  });

  document.getElementById('btnDetailQtyPlus')?.addEventListener('click', () => {
    if (!isSoldout && !isLocked && state.detailQty < maxStock) {
      state.detailQty += 1;
      renderDetailModalContent();
    }
  });

  document.getElementById('btnDetailAddCart')?.addEventListener('click', async () => {
    if (isSoldout || isLocked) return;
    if (state.detailQty < 1) {
      await openCustomPopup({
        title: '안내',
        message: '담으실 수량을 1개 이상 선택해 주세요.',
        confirmText: '확인'
      });
      return;
    }

    const targetOpt = product.options.find((o) => o.unlimitedStock || Number(o.stock || 0) > 0) || product.options[0];
    if (!targetOpt) return;

    const currentCartQty = state.cart[targetOpt.id]?.qty || 0;
    const optMax = Number(targetOpt.maxQty ?? (targetOpt.unlimitedStock ? 9999 : Number(targetOpt.stock || 0)));
    const nextTotalQty = Math.min(currentCartQty + state.detailQty, optMax);

    setOptionQty(product, targetOpt, nextTotalQty);
    state.detailQty = 0;
    els.detailModal.classList.add('hidden');
  });
}

function openDetailModal(productId) {
  const product = findProductById(productId);
  if (!product || !els.detailModal) return;

  state.activeDetailProductId = product.id;
  const firstOpt = product.options[0];
  state.detailQty = firstOpt ? (state.cart[firstOpt.id]?.qty || 0) : 0;
  renderDetailModalContent();
  els.detailModal.classList.remove('hidden');
}

function renderCartModal() {
  const { items, qtyMap, totalQty, totalPrice } = getCartSummary();
  els.cartItemCount.textContent = totalQty;
  els.cartModalTotal.textContent = formatWon(totalPrice);

  if (items.length === 0) {
    els.cartBody.innerHTML = `<div class="empty-state">담은 상품이 없습니다.<br />원하시는 상품의 + 버튼을 눌러 담아주세요.</div>`;
    return;
  }

  els.cartBody.innerHTML = items.map((item) => {
    const lineTotal = calcCartLineTotal(item, qtyMap);
    const regularTotal = Number(item.price || 0) * Number(item.qty || 0);
    const hasDiscount = lineTotal < regularTotal;
    const product = findProductById(item.productId);
    const otherOptsQty = getProductCartQtyExcluding(item.productId, item.optionId);
    const prodLimitCap = product && product.maxQty > 0 ? Math.max(0, Number(product.maxQty) - otherOptsQty) : 9999;
    const maxPlusCap = Math.min(Number(item.maxStock || 9999), prodLimitCap);
    const safePid = escapeHtml(item.productId);
    const safeOid = escapeHtml(item.optionId);
    return `
      <div class="cart-item-box">
        <div>
          <div class="cart-item-title">${escapeHtml(item.productTitle)}</div>
          <div class="cart-item-sub">${escapeHtml(item.optionName)} · ${formatWon(lineTotal)}${hasDiscount ? ' (수량할인 적용)' : ''}</div>
        </div>
        <div class="qty-control">
          <button type="button" class="qty-btn" data-action="minus" data-pid="${safePid}" data-oid="${safeOid}">-</button>
          <span class="qty-value">${item.qty}개</span>
          <button type="button" class="qty-btn" data-action="plus" data-pid="${safePid}" data-oid="${safeOid}" ${item.qty >= maxPlusCap ? 'disabled' : ''}>+</button>
        </div>
      </div>
    `;
  }).join('');
}

function stripHeavyLocalImages(orderObj) {
  if (!orderObj || typeof orderObj !== 'object') return orderObj;
  const items = Array.isArray(orderObj.items)
    ? orderObj.items.map((it) => {
        if (!it || typeof it !== 'object') return it;
        const copy = { ...it };
        if (typeof copy.image === 'string' && copy.image.startsWith('data:image/')) {
          delete copy.image;
        }
        if (typeof copy.img === 'string' && copy.img.startsWith('data:image/')) {
          delete copy.img;
        }
        return copy;
      })
    : [];
  return { ...orderObj, items };
}

function saveCompletedOrderLocal(orderObj) {
  try {
    const slimOrder = stripHeavyLocalImages(orderObj);
    const targetId = String(slimOrder?.orderId || slimOrder?.id || '');
    const raw = localStorage.getItem(ORDERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    const list = (Array.isArray(parsed) ? parsed : []).filter(
      (o) => String(o?.orderId || o?.id || '') !== targetId
    );
    list.unshift(slimOrder);
    localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(list.slice(0, MAX_LOCAL_ORDERS)));
  } catch (e) {
    console.warn('로컬 주문 저장 생략:', e);
  }
}

function setOrderButtonsBusy(busy) {
  const priceText = formatWon(getCartSummary().totalPrice);
  if (els.btnGoOrder) {
    els.btnGoOrder.disabled = busy;
    if (busy) {
      els.btnGoOrder.textContent = '처리중...';
    } else {
      els.btnGoOrder.innerHTML = `주문하기 (<span id="bottomTotalPrice">${priceText}</span>)`;
      els.bottomTotalPrice = document.getElementById('bottomTotalPrice');
    }
  }
  if (els.btnModalOrder) {
    els.btnModalOrder.disabled = busy;
    els.btnModalOrder.textContent = busy ? '처리중...' : '주문하기';
  }
}

async function handleGoOrder() {
  if (state.isSubmittingOrder || !currentUser) return;

  const { items } = getCartSummary();
  if (items.length < 1) {
    await openCustomPopup({
      title: '안내',
      message: '1개 이상 상품을 담아주셔야 주문할 수 있어요.',
      confirmText: '확인'
    });
    return;
  }

  state.isSubmittingOrder = true;
  setOrderButtonsBusy(true);

  try {
    await fetchCampaignsAndProducts({ silent: true, forceRefresh: true });
    renderAllStorefront();
    saveCartState();

    const { items: latestItems, totalQty: latestQty, totalPrice: latestPrice } = getCartSummary();
    if (latestQty < 1 || latestItems.length === 0) {
      await openCustomPopup({
        title: '품절 안내',
        message: '담으신 상품이 품절되었거나 오픈예약 대기 중이라 주문 가능한 상품이 없습니다.',
        confirmText: '확인'
      });
      return;
    }

    const stockIssues = [];
    const matchedPairs = [];

    items.forEach((prevItem) => {
      const product =
        findProductById(prevItem.productId) ||
        state.products.find(
          (p) =>
            String(p.campaignId || '') === String(prevItem.campaignId || '') &&
            String(p.title || '').trim() === String(prevItem.productTitle || '').trim()
        ) ||
        state.products.find(
          (p) => String(p.title || '').trim() === String(prevItem.productTitle || '').trim()
        );

      const option =
        product?.options.find((o) => String(o.id) === String(prevItem.optionId)) ||
        product?.options.find((o) => String(o.name || '').trim() === String(prevItem.optionName || '').trim()) ||
        product?.options?.[0];

      if (!product || !option) {
        stockIssues.push(`${prevItem.productTitle}${prevItem.optionName ? ` [${prevItem.optionName}]` : ''} (상품 정보 확인 필요)`);
        return;
      }

      if (product.isPreOrderLocked) {
        stockIssues.push(`${product.title}${option.name ? ` [${option.name}]` : ''} (오픈예약 대기)`);
        return;
      }

      const isUnlimited = Boolean(option.unlimitedStock || product.unlimitedStock);
      const rawStock = Number(option.stock ?? product.stock ?? 0);
      const isSoldOut = Boolean(product.soldOut) || (!isUnlimited && rawStock <= 0);

      if (isSoldOut) {
        stockIssues.push(`${product.title}${option.name ? ` [${option.name}]` : ''} (품절/마감)`);
        return;
      }

      const maxStock = Number(option.maxQty ?? (isUnlimited ? 9999 : rawStock));
      if (Number(prevItem.qty || 0) > maxStock) {
        stockIssues.push(`${product.title}${option.name ? ` [${option.name}]` : ''} (최대 ${maxStock}개 가능)`);
        return;
      }

      matchedPairs.push({ prevItem, product, option });
    });

    if (stockIssues.length > 0) {
      if (!els.cartModal.classList.contains('hidden')) {
        renderCartModal();
      }
      await openCustomPopup({
        title: '재고·수량 변동 안내',
        message: `방금 재고나 구매 가능 수량이 변동되어 장바구니를 최신 기준으로 조정했습니다.\n\n${stockIssues.join('\n')}`,
        confirmText: '확인'
      });
      return;
    }

    const firstPair = matchedPairs[0];
    const firstItem = firstPair?.prevItem || latestItems[0] || {};
    const matchedDateObj =
      state.dates.find((d) => firstPair?.product?.campaignId && d.campaignId === firstPair.product.campaignId) ||
      state.dates.find((d) => firstItem.campaignId && d.campaignId === firstItem.campaignId) ||
      state.dates.find((d) => d.id === (firstPair?.product?.dateId || firstItem.dateId || state.selectedDateId));

    const minOrderEnabled = Boolean(matchedDateObj?.minOrder);
    const minOrderAmt = Number(matchedDateObj?.minOrderAmt || 0);
    const fulfillment = String(matchedDateObj?.fulfillment || 'PICKUP').toUpperCase();

    if (minOrderEnabled && minOrderAmt > 0 && fulfillment !== 'DELIVERY' && latestPrice < minOrderAmt) {
      const diffAmt = minOrderAmt - latestPrice;
      await openCustomPopup({
        title: '최소주문 금액 안내',
        message: `이 행사의 최소주문 금액은 ${formatWon(minOrderAmt)}입니다.\n현재 담은 금액은 ${formatWon(latestPrice)}이며, ${formatWon(diffAmt)} 더 담으셔야 예약할 수 있어요.`,
        confirmText: '확인'
      });
      return;
    }

    const customerName = currentUser.name || '단골고객';
    const customerPhone = currentUser.phone || '';
    const now = new Date();
    const orderId = generateOrderId(now);

    const normalizedItems = matchedPairs.map(({ prevItem, product, option }) => ({
      ...prevItem,
      productId: product.productId || product.id,
      campaignId: product.campaignId || prevItem.campaignId || '',
      campaignName: product.campaignName || prevItem.campaignName || '',
      productTitle: product.title,
      dateId: product.dateId || prevItem.dateId || '',
      optionId: option.id,
      optionName: option.name,
      basePrice: Number(product.basePrice ?? option.price ?? prevItem.price ?? 0),
      price: Number(option.price ?? prevItem.price ?? 0),
      priceAdj: option.priceAdj ?? prevItem.priceAdj ?? '0',
      qtyDiscount: product.qtyDiscount || prevItem.qtyDiscount || null,
      quantityDiscounts: normalizeQuantityDiscountsList(product.quantityDiscounts || prevItem.quantityDiscounts),
      itemStatus: '주문접수'
    }));

    const finalQtyMap = buildProductQtyMap(normalizedItems);
    const finalTotalPrice = normalizedItems.reduce(
      (sum, item) => sum + calcCartLineTotal(item, finalQtyMap),
      0
    );

    const newOrder = {
      orderId,
      userId: currentUser.id || customerName,
      customerName,
      customerPhone,
      campaignId: matchedDateObj?.campaignId || firstItem.campaignId || '',
      campaignName: matchedDateObj?.campaignName || firstItem.campaignName || '',
      pickupDate: matchedDateObj?.id || firstItem.dateId || state.selectedDateId || '',
      deliveryType: 'pickup',
      address: '',
      memo: '',
      status: '주문접수',
      createdAt: now.toISOString(),
      totalPrice: finalTotalPrice,
      items: normalizedItems
    };

    const savedOrder = await createOrderTransaction(newOrder);
    const finalOrderId = savedOrder?.orderId || orderId;
    notifyStockChanged();
    saveCompletedOrderLocal(savedOrder || newOrder);

    state.cart = {};
    try {
      localStorage.removeItem(CART_STORAGE_KEY);
    } catch (_) {}
    els.cartModal?.classList.add('hidden');
    els.optionModal?.classList.add('hidden');

    await fetchCampaignsAndProducts({ silent: true, forceRefresh: true });
    renderAllStorefront();

    if (els.completeOrderSub) {
      els.completeOrderSub.textContent = `주문번호 ${finalOrderId} · 총 ${formatWon(finalTotalPrice)}`;
    }
    els.orderCompleteModal?.classList.remove('hidden');
  } catch (err) {
    console.error('Workers 주문 접수 오류:', err);
    notifyStockChanged();
    await fetchCampaignsAndProducts({ silent: true, forceRefresh: true });
    renderAllStorefront();

    await openCustomPopup({
      title: '주문 안내',
      message: err.message || '주문 처리 중 문제가 발생했습니다. 남은 재고를 확인해 주세요.',
      confirmText: '확인'
    });
  } finally {
    state.isSubmittingOrder = false;
    setOrderButtonsBusy(false);
  }
}

function openCustomPopup({ title = '안내', message = '', confirmText = '확인', cancelText = '' }) {
  return new Promise((resolve) => {
    const modal = document.getElementById('customPopupModal');
    const titleEl = document.getElementById('customPopupTitle');
    const msgEl = document.getElementById('customPopupMessage');
    const footerEl = document.getElementById('customPopupFooter');
    const confirmBtn = document.getElementById('btnCustomPopupConfirm');
    const closeTopBtn = document.getElementById('btnCloseCustomPopupTop');

    if (!modal || !confirmBtn || !msgEl) {
      resolve(true);
      return;
    }

    if (titleEl) titleEl.textContent = title;
    msgEl.textContent = message;
    confirmBtn.textContent = confirmText;

    let cancelBtn = document.getElementById('btnCustomPopupCancel');
    if (cancelText) {
      if (footerEl) footerEl.style.gridTemplateColumns = '1fr 1fr';
      if (!cancelBtn && footerEl) {
        cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.id = 'btnCustomPopupCancel';
        cancelBtn.className = 'btn-cancel-close';
        footerEl.insertBefore(cancelBtn, confirmBtn);
      }
      if (cancelBtn) {
        cancelBtn.textContent = cancelText;
        cancelBtn.classList.remove('hidden');
      }
    } else {
      if (footerEl) footerEl.style.gridTemplateColumns = '1fr';
      if (cancelBtn) cancelBtn.classList.add('hidden');
    }

    modal.classList.remove('hidden');

    const cleanup = (result) => {
      modal.classList.add('hidden');
      confirmBtn.removeEventListener('click', onConfirm);
      cancelBtn?.removeEventListener('click', onCancel);
      closeTopBtn?.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      resolve(result);
    };

    const onConfirm = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBackdrop = (e) => {
      if (e.target === modal) cleanup(false);
    };

    confirmBtn.addEventListener('click', onConfirm);
    cancelBtn?.addEventListener('click', onCancel);
    closeTopBtn?.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
  });
}

let isRefreshingCampaigns = false;

function bindEvents() {
  els.pickupBanner?.addEventListener('click', async (e) => {
    const refreshBtn = e.target.closest('#btnRefreshCampaigns');
    if (!refreshBtn) return;
    e.stopPropagation();

    if (isRefreshingCampaigns || refreshBtn.disabled) return;
    isRefreshingCampaigns = true;
    refreshBtn.disabled = true;
    refreshBtn.classList.add('is-spinning');

    try {
      await refreshCampaignsNow();
    } finally {
      setTimeout(() => {
        isRefreshingCampaigns = false;
        if (refreshBtn && refreshBtn.isConnected) {
          refreshBtn.disabled = false;
          refreshBtn.classList.remove('is-spinning');
        }
      }, 800);
    }
  });

  els.dateTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.date-tab');
    if (!btn) return;
    state.searchQuery = '';
    els.searchInput.value = '';
    state.selectedDateId = btn.dataset.dateId;
    state.selectedCampaignId = btn.dataset.campId || '';
    renderDateTabs();
    renderCategoryTabs();
    renderProducts();
  });

  els.categoryTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.cat-tab');
    if (!btn) return;
    state.selectedCategory = btn.dataset.cat;
    renderCategoryTabs();
    renderProducts();
  });

  els.btnViewToggle.addEventListener('click', () => {
    state.compactView = !state.compactView;
    syncViewToggleButton();
    renderProducts();
  });

  els.btnConfirmOptionModal?.addEventListener('click', () => {
    els.optionModal?.classList.add('hidden');
  });

  document.addEventListener('click', (e) => {
    const optionBtn = e.target.closest('[data-open-options]');
    if (optionBtn) {
      openOptionModal(optionBtn.dataset.openOptions);
      return;
    }

    const qtyBtn = e.target.closest('.qty-btn');
    if (qtyBtn) {
      const delta = qtyBtn.dataset.action === 'plus' ? 1 : -1;
      updateQty(qtyBtn.dataset.pid, qtyBtn.dataset.oid, delta);
      return;
    }

    const detailTrigger = e.target.closest('.product-main-row');
    if (detailTrigger) {
      openDetailModal(detailTrigger.dataset.detailId);
      return;
    }

    const closeBtn = e.target.closest('[data-close]');
    if (closeBtn) {
      document.getElementById(closeBtn.dataset.close)?.classList.add('hidden');
    }
  });

  els.btnOpenSearch.addEventListener('click', () => {
    els.searchBar.classList.remove('hidden');
    els.searchInput.focus();
  });

  els.btnClearSearch.addEventListener('click', () => {
    state.searchQuery = '';
    els.searchInput.value = '';
    els.searchBar.classList.add('hidden');
    renderDateTabs();
    renderCategoryTabs();
    renderProducts();
  });

  els.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderDateTabs();
    renderProducts();
  });

  els.btnOpenCart.addEventListener('click', () => {
    renderCartModal();
    els.cartModal.classList.remove('hidden');
  });

  els.btnMyInfo.addEventListener('click', () => {
    const user = (typeof currentUser !== 'undefined' && currentUser) || {};
    if (els.indexInfoCustomerName) {
      els.indexInfoCustomerName.textContent = user.name || '단골고객';
    }
    if (els.indexInfoCustomerPhone) {
      els.indexInfoCustomerPhone.textContent = user.phone || '-';
    }
    if (els.indexInfoCustomerAddress) {
      els.indexInfoCustomerAddress.textContent = user.address || '-';
    }
    els.indexEditNameBox?.classList.add('hidden');
    els.infoModal.classList.remove('hidden');
  });

  els.btnIndexEditName?.addEventListener('click', () => {
    const user = (typeof currentUser !== 'undefined' && currentUser) || {};
    if (els.indexInputEditName) {
      els.indexInputEditName.value = user.name || '';
    }
    els.indexEditNameBox?.classList.remove('hidden');
    els.indexInputEditName?.focus();
  });

  els.btnIndexCancelName?.addEventListener('click', () => {
    els.indexEditNameBox?.classList.add('hidden');
  });

  els.btnIndexSaveName?.addEventListener('click', () => {
    const nextName = (els.indexInputEditName?.value || '').trim();
    if (!nextName) return;
    const updatedUser = { ...(currentUser || {}), name: nextName };
    if (currentUser) {
      currentUser.name = nextName;
    }
    if (typeof Auth !== 'undefined' && typeof Auth.setUser === 'function') {
      Auth.setUser(updatedUser);
    } else {
      try {
        const saved = JSON.parse(localStorage.getItem('gonggu_user') || '{}');
        localStorage.setItem('gonggu_user', JSON.stringify({ ...saved, name: nextName }));
      } catch (e) { }
    }
    if (els.indexInfoCustomerName) {
      els.indexInfoCustomerName.textContent = nextName;
    }
    els.indexEditNameBox?.classList.add('hidden');
  });

  els.btnGoOrder.addEventListener('click', handleGoOrder);
  els.btnModalOrder.addEventListener('click', handleGoOrder);

  els.btnConfirmOrderComplete?.addEventListener('click', () => {
    location.href = '/mypage';
  });

  els.btnCloseCompleteModal?.addEventListener('click', () => {
    location.href = '/mypage';
  });
}

(async function initStorefront() {
  if (!currentUser) return;
  ensureRefreshIconButton();
  bindEvents();
  syncViewToggleButton();

  const cached = readCachedCampaigns();
  const isCacheFresh = cached && (Date.now() - Number(cached.savedAt || 0)) < LOCAL_CACHE_MAX_AGE_MS;

  if (cached && cached.dates.length > 0) {
    state.dates = cached.dates;
    state.products = cached.products;
    state.loadingTips = cached.tips || [];
    state.isLoadingCampaigns = false;
    const first = state.dates[0];
    if (!state.dates.some((d) => d.id === state.selectedDateId)) {
      state.selectedDateId = first.id;
      state.selectedCampaignId = String(first.campaignId || '');
    }
    renderAllStorefront();
    if (isCacheFresh) {
      return;
    }
  }

  await fetchCampaignsAndProducts({ silent: Boolean(cached && cached.dates.length > 0) });
  renderAllStorefront();
})();