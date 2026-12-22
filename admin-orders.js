const AdminOrders = (() => {
  const WORKER_API_BASE = 'https://booking-api.dongjin3808.workers.dev';
  const META_STORAGE_KEY = 'gonggu_order_admin_meta';
  const CUSTOMER_MEMO_KEY = 'gonggu_customer_memos';
  const LOCAL_ORDERS_KEY = 'gonggu_orders';
  const MAX_MEMO_LEN = 255;

  let sourceOrders = [];
  let onPersistOrder = null;
  let eventsBound = false;
  const busyOrderIds = new Set();

  let dateRange = getResetRange(new Date());
  let calCursor = new Date(dateRange.start.getFullYear(), dateRange.start.getMonth(), 1);
  let datePickStep = 0;
  let tempRangeStart = null;

  let selectedCampaignNames = [];

  const els = {
    groupByCustomer: null,
    dateRangeTrigger: null,
    dateRangeText: null,
    dateCalendarPopover: null,
    dateFrom: null,
    dateTo: null,
    btnDateToday: null,
    buyerInput: null,
    btnClearBuyer: null,
    prodInput: null,
    campaignInput: null,
    btnSelectCampaign: null,
    deliverySelect: null,
    prepaidSelect: null,
    statusSelect: null,
    onlyMemoCheckbox: null,
    btnReset: null,
    btnSearch: null,
    btnRefresh: null,
    resultCount: null,
    counters: null,
    btnPrintAll: null,
    btnExportCsv: null,
    listContainer: null
  };

  function refreshEls() {
    els.groupByCustomer = document.getElementById('orderGroupByCustomer');
    els.dateRangeTrigger = document.getElementById('orderDateRangeTrigger');
    els.dateRangeText = document.getElementById('orderDateRangeText');
    els.dateCalendarPopover = document.getElementById('orderDateCalendarPopover');
    els.dateFrom = document.getElementById('orderDateFrom');
    els.dateTo = document.getElementById('orderDateTo');
    els.btnDateToday = document.getElementById('btnOrderDateToday');
    els.buyerInput = document.getElementById('orderSearchBuyer');
    els.btnClearBuyer = document.getElementById('btnClearBuyerSearch');
    els.prodInput = document.getElementById('orderSearchProd');
    els.campaignInput = document.getElementById('orderSearchCampaign');
    els.btnSelectCampaign = document.getElementById('btnSelectCampaign');
    els.deliverySelect = document.getElementById('orderSearchDelivery');
    els.prepaidSelect = document.getElementById('orderSearchPrepaid');
    els.statusSelect = document.getElementById('orderSearchStatus');
    els.onlyMemoCheckbox = document.getElementById('orderOnlyMemo');
    els.btnReset = document.getElementById('btnResetOrderFilter');
    els.btnSearch = document.getElementById('btnApplyOrderFilter');
    els.btnRefresh = document.getElementById('btnRefreshOrdersView');
    els.resultCount = document.getElementById('orderResultCountText');
    els.counters = document.getElementById('orderStatusCounters');
    els.btnPrintAll = document.getElementById('btnPrintAllSlips');
    els.btnExportCsv = document.getElementById('btnExportOrdersCsv');
    els.listContainer = document.getElementById('manageOrderList');
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function syncLocalOrders(orders) {
    try {
      localStorage.setItem(LOCAL_ORDERS_KEY, JSON.stringify(orders));
    } catch (e) {}
  }

  function parseMoneySafe(rawVal) {
    if (typeof rawVal === 'number') return Number.isFinite(rawVal) ? rawVal : NaN;
    const s = String(rawVal ?? '')
      .trim()
      .replace(/[−–]/g, '-')
      .replace(/[,원\s]/g, '');
    if (!s || s === '-' || s === '∞') return NaN;
    const num = Number(s);
    return Number.isFinite(num) ? num : NaN;
  }

  function calcItemLineTotal(it, allItems = null) {
    if (!it || typeof it !== 'object') return 0;
    const parsedPrice = parseMoneySafe(it.price);
    const unitPrice = Number.isFinite(parsedPrice) ? Math.max(0, parsedPrice) : 0;
    const parsedQty = Number(it.qty || 0);
    const count = Number.isFinite(parsedQty) ? Math.max(0, parsedQty) : 0;
    if (count === 0) return 0;

    let effectiveQty = count;
    if (!isItemCanceled(it) && Array.isArray(allItems)) {
      const pid = String(it.productId || it.id || '').trim();
      if (pid) {
        const sumPid = allItems.reduce((s, x) => {
          if (!x || isItemCanceled(x)) return s;
          return String(x.productId || x.id || '').trim() === pid ? s + Number(x.qty || 0) : s;
        }, 0);
        if (sumPid > 0) effectiveQty = sumPid;
      }
    }

    const adjNum = parseMoneySafe(it.priceAdj ?? it.price_adj);
    const safeAdj = Number.isFinite(adjNum) ? adjNum : 0;

    let rawTiers = it.quantityDiscounts ?? it.quantity_discounts ?? [];
    if (typeof rawTiers === 'string' && rawTiers.trim()) {
      try { rawTiers = JSON.parse(rawTiers); } catch (_) { rawTiers = []; }
    }
    if (Array.isArray(rawTiers) && rawTiers.length > 0) {
      const matched = rawTiers
        .map((d) => ({
          minQty: parseMoneySafe(d?.minQty ?? d?.min_qty ?? d?.qty),
          unitPrice: parseMoneySafe(d?.unitPrice ?? d?.unit_price)
        }))
        .filter((d) => Number.isFinite(d.minQty) && d.minQty >= 2 && Number.isFinite(d.unitPrice) && d.unitPrice > 0 && effectiveQty >= d.minQty)
        .sort((a, b) => b.minQty - a.minQty || a.unitPrice - b.unitPrice)[0];
      if (matched) {
        const cand = Math.max(0, matched.unitPrice + safeAdj);
        return (cand < unitPrice ? cand : unitPrice) * count;
      }
      return unitPrice * count;
    }

    const qd = it.qtyDiscount;
    if (qd && typeof qd === 'object' && effectiveQty >= Number(qd.minQty || 0)) {
      let candidate = unitPrice;
      const uPrice = parseMoneySafe(qd.unitPrice);
      const rate = parseMoneySafe(qd.discountRate ?? qd.rate);
      const uDisc = parseMoneySafe(qd.unitDiscount ?? qd.discountPrice ?? qd.discountAmt);
      if (Number.isFinite(uPrice) && uPrice > 0) candidate = Math.max(0, uPrice + safeAdj);
      else if (Number.isFinite(rate) && rate > 0) candidate = Math.max(0, Math.round(unitPrice * (1 - rate / 100)));
      else if (Number.isFinite(uDisc) && uDisc > 0) candidate = Math.max(0, unitPrice - uDisc);
      return (candidate < unitPrice ? candidate : unitPrice) * count;
    }
    return unitPrice * count;
  }

  function buildOrderSummaryFromItems(items) {
    if (!Array.isArray(items) || items.length === 0) return '';
    return items
      .map((it) => {
        const title = it.productTitle || it.name || '상품';
        const opt = it.optionName ? `(${it.optionName})` : '';
        const qty = Number(it.qty || 0);
        const tag = isItemCanceled(it) ? ' [취소됨]' : '';
        return `${title}${opt} x ${qty}개${tag}`;
      })
      .join(', ');
  }

  function notifyStockChanged() {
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

  async function patchOrderMetaToWorker(orderId, metaPatch) {
    const cleanId = String(orderId || '').trim();
    if (!cleanId || !metaPatch || typeof metaPatch !== 'object') return;
    try {
      await fetch(`${WORKER_API_BASE}/api/deals-orders/${encodeURIComponent(cleanId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: { id: cleanId, orderId: cleanId, ...metaPatch } })
      });
    } catch (err) {
      console.warn('[patchOrderMetaToWorker] 메타 동기화 실패:', err);
    }
  }

  async function updateOrderViaWorker(order) {
    const orderId = String(order?.orderId || order?.id || '').trim();
    if (!orderId) {
      throw new Error('주문 ID가 없습니다.');
    }

    const res = await fetch(`${WORKER_API_BASE}/api/orders/${encodeURIComponent(orderId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order: {
          ...order,
          id: orderId,
          orderId
        }
      })
    });

    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errData = await res.json();
        if (errData?.error) msg = errData.error;
      } catch (_) {}
      throw new Error(msg);
    }

    const data = await res.json();
    return data?.order || order;
  }

  function ensureOrdersThemeAssets() {
    if (!document.getElementById('adminOrdersFontLink')) {
      const link = document.createElement('link');
      link.id = 'adminOrdersFontLink';
      link.rel = 'stylesheet';
      link.href =
        'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css';
      document.head.appendChild(link);
    }

    if (document.getElementById('adminOrdersRebuiltStyle')) return;
    const style = document.createElement('style');
    style.id = 'adminOrdersRebuiltStyle';
    style.textContent = `
      .ao-shell-wrap {
        font-family: 'Pretendard', 'Noto Sans KR', sans-serif;
        font-variant-numeric: tabular-nums;
        color: #181412;
      }
      .ao-top-banner {
        background: linear-gradient(155deg, #161311 0%, #241c17 70%, #2e231b 100%);
        color: #fbf8f3;
        border-radius: 16px;
        padding: 15px 16px;
        margin-bottom: 10px;
        border: 1px solid rgba(228, 183, 117, 0.28);
      }
      .ao-top-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }
      .ao-top-kicker {
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 0.11em;
        color: #e4b775;
      }
      .ao-top-title {
        margin: 2px 0 0;
        font-size: 20px;
        font-weight: 800;
        letter-spacing: -0.03em;
        color: #fbf8f3;
      }
      .ao-top-total-box {
        text-align: right;
        background: rgba(251, 248, 243, 0.08);
        border: 1px solid rgba(228, 183, 117, 0.25);
        border-radius: 11px;
        padding: 7px 11px;
      }
      .ao-top-total-label {
        font-size: 10.5px;
        color: #d6c7b2;
        display: block;
      }
      .ao-top-total-val {
        font-size: 15px;
        font-weight: 900;
        color: #e4b775;
      }
      .ao-top-sub {
        margin-top: 10px;
        padding-top: 9px;
        border-top: 1px solid rgba(251, 248, 243, 0.12);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 11.5px;
        color: #d6d3d1;
      }
      .ao-status-strip {
        display: grid;
        grid-template-columns: repeat(5, minmax(0, 1fr));
        gap: 5px;
        margin-bottom: 10px;
        background: #ebe4d8;
        padding: 4px;
        border-radius: 12px;
      }
      .ao-stage-pill {
        border: none;
        background: transparent;
        color: #3d332c;
        border-radius: 9px;
        padding: 7px 4px;
        font-size: 11.5px;
        font-weight: 800;
        cursor: pointer;
        white-space: nowrap;
        text-align: center;
      }
      .ao-stage-pill.is-selected {
        background: #181412;
        color: #fbf8f3;
        box-shadow: 0 2px 6px rgba(24, 20, 18, 0.18);
      }
      .ao-stage-pill.is-wait.is-selected {
        background: #b45309;
        color: #ffffff;
      }
      .ao-stage-pill.is-done.is-selected {
        background: #15803d;
        color: #ffffff;
      }
      .ao-stage-pill.is-cancel.is-selected {
        background: #991b1b;
        color: #ffffff;
      }
      .ao-card {
        background: #fcfaf6;
        border: 1px solid rgba(24, 20, 18, 0.12);
        border-top: 3px solid #181412;
        border-radius: 14px;
        padding: 12px 13px;
        margin-bottom: 10px;
        box-shadow: 0 3px 10px rgba(24, 20, 18, 0.04);
      }
      .ao-card.state-prep {
        border-top-color: #d97706;
      }
      .ao-card.state-done {
        border-top-color: #16a34a;
        background: #f9fcf9;
      }
      .ao-card.state-cancel {
        border-top-color: #a8a29e;
        background: #f5f2ec;
        opacity: 0.72;
      }
      .ao-card-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 10px;
        margin-bottom: 8px;
      }
      .ao-card-customer {
        font-size: 15px;
        font-weight: 900;
        color: #181412;
      }
      .ao-card-phone {
        font-size: 12px;
        color: #78716c;
        margin-left: 5px;
      }
      .ao-card-amount-col {
        text-align: right;
        flex-shrink: 0;
      }
      .ao-card-amount {
        font-size: 15.5px;
        font-weight: 900;
        color: #181412;
      }
      .ao-card-time {
        font-size: 11px;
        color: #78716c;
        margin-top: 2px;
      }
      .ao-badge {
        display: inline-block;
        padding: 2px 7px;
        border-radius: 6px;
        font-size: 10.5px;
        font-weight: 800;
      }
      .ao-badge.is-wait { background: #fef3c7; color: #92400e; }
      .ao-badge.is-prep { background: #ffedd5; color: #9a3412; }
      .ao-badge.is-done { background: #dcfce7; color: #166534; }
      .ao-badge.is-cancel { background: #fee2e2; color: #991b1b; }
      .ao-campaign-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        background: #f3ede2;
        border-radius: 9px;
        padding: 6px 10px;
        font-size: 11.5px;
        color: #3d332c;
        margin-bottom: 8px;
      }
      .ao-control-strip {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px;
        padding: 7px 0;
        border-top: 1px solid rgba(24, 20, 18, 0.07);
        border-bottom: 1px solid rgba(24, 20, 18, 0.07);
        margin-bottom: 8px;
      }
      .ao-strip-group {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 5px;
      }
      .ao-chip {
        background: #f3ede2;
        color: #292524;
        padding: 3px 7px;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 700;
      }
      .ao-chip.is-paid {
        background: #dcfce7;
        color: #166534;
      }
      .ao-util-btn {
        border: 1px solid rgba(24, 20, 18, 0.14);
        background: #ffffff;
        color: #241c17;
        border-radius: 7px;
        padding: 4px 8px;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
      }
      .ao-util-btn:hover:not(:disabled) {
        background: #f3ede2;
      }
      .ao-util-btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .ao-util-btn.is-paid {
        background: #dcfce7;
        border-color: #86efac;
        color: #166534;
      }
      .ao-items-box {
        margin-bottom: 10px;
      }
      .ao-items-summary {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 12px;
        font-weight: 800;
        color: #575046;
        margin-bottom: 5px;
      }
      .ao-item-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 12.5px;
        color: #181412;
        padding: 5px 8px;
        background: #ffffff;
        border: 1px solid rgba(24, 20, 18, 0.07);
        border-radius: 8px;
        margin-bottom: 5px;
      }
      .ao-strike {
        text-decoration: line-through;
        color: #a8a29e;
      }
      .ao-footer-actions {
        display: flex;
        gap: 8px;
      }
      .ao-btn-primary {
        flex: 1.2;
        height: 38px;
        border: none;
        border-radius: 10px;
        background: #181412;
        color: #e4b775;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
      }
      .ao-btn-primary:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .ao-btn-warn {
        flex: 0.8;
        height: 38px;
        border: 1px solid #fde68a;
        border-radius: 10px;
        background: #fef3c7;
        color: #92400e;
        font-size: 12.5px;
        font-weight: 800;
        cursor: pointer;
      }
      .ao-btn-warn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .ao-btn-muted {
        flex: 1;
        height: 38px;
        border: 1px solid rgba(24, 20, 18, 0.12);
        border-radius: 10px;
        background: #efeae0;
        color: #78716c;
        font-size: 12.5px;
        font-weight: 800;
      }
      .ao-mini-blue {
        border: none;
        border-radius: 6px;
        background: #181412;
        color: #fbf8f3;
        font-size: 11px;
        font-weight: 700;
        padding: 3px 7px;
        cursor: pointer;
      }
      .ao-mini-blue:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .ao-mini-amber {
        border: 1px solid #fde68a;
        border-radius: 6px;
        background: #fef3c7;
        color: #92400e;
        font-size: 11px;
        font-weight: 700;
        padding: 3px 7px;
        cursor: pointer;
      }
      .ao-mini-amber:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .ao-bundle-summary {
        background: #f3ede2;
        border: 1px solid rgba(24, 20, 18, 0.1);
        border-radius: 10px;
        padding: 9px 11px;
        margin-bottom: 10px;
        font-size: 12.5px;
      }
      .ao-bundle-summary-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-top: 4px;
      }
      .ao-bundle-sub {
        border: 1px solid rgba(24, 20, 18, 0.12);
        border-radius: 11px;
        padding: 10px 11px;
        margin-top: 8px;
        background: #ffffff;
      }
      .ao-modal-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(24, 20, 18, 0.58);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 99999;
        padding: 16px;
      }
      .ao-modal-box {
        width: 100%;
        max-width: 390px;
        background: #fcfaf6;
        border-radius: 16px;
        box-shadow: 0 20px 45px rgba(24, 20, 18, 0.28);
        overflow: hidden;
        font-family: 'Pretendard', 'Noto Sans KR', sans-serif;
        animation: aoModalPop 0.14s ease-out;
      }
      @keyframes aoModalPop {
        from { transform: translateY(6px) scale(0.98); opacity: 0; }
        to { transform: translateY(0) scale(1); opacity: 1; }
      }
      .ao-modal-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 15px 18px 10px;
        font-size: 16px;
        font-weight: 800;
        color: #181412;
      }
      .ao-modal-close {
        border: none;
        background: transparent;
        font-size: 20px;
        line-height: 1;
        color: #78716c;
        cursor: pointer;
        padding: 2px 6px;
      }
      .ao-modal-body {
        padding: 8px 18px 20px;
        font-size: 14px;
        line-height: 1.5;
        color: #292524;
        text-align: center;
        word-break: keep-all;
      }
      .ao-modal-sub {
        margin-top: 6px;
        font-size: 12px;
        color: #78716c;
      }
      .ao-modal-textarea {
        width: 100%;
        min-height: 112px;
        box-sizing: border-box;
        border: 1px solid #d4cfc4;
        border-radius: 10px;
        padding: 10px 12px;
        font-size: 13px;
        line-height: 1.45;
        color: #181412;
        background: #ffffff;
        resize: vertical;
        outline: none;
      }
      .ao-modal-count {
        margin-top: 6px;
        text-align: right;
        font-size: 11px;
        color: #78716c;
      }
      .ao-modal-footer {
        display: flex;
        gap: 10px;
        padding: 0 18px 18px;
      }
      .ao-modal-btn {
        flex: 1;
        height: 42px;
        border-radius: 10px;
        border: none;
        font-size: 14px;
        font-weight: 800;
        cursor: pointer;
      }
      .ao-btn-cancel {
        background: #efeae0;
        color: #44403c;
      }
      .ao-btn-blue {
        background: #181412;
        color: #e4b775;
      }
      .ao-btn-amber {
        background: #d97706;
        color: #ffffff;
      }
      .ao-btn-single {
        flex: 1 1 100%;
      }
      .campaign-jump-btn {
        padding: 3px 8px;
        font-size: 11px;
        font-weight: 800;
        border-radius: 6px;
        border: 1px solid rgba(24, 20, 18, 0.16);
        background: #ffffff;
        color: #181412;
        cursor: pointer;
        white-space: nowrap;
      }
    `;
    document.head.appendChild(style);
  }

  function startOfDay(d) {
    const dt = d instanceof Date ? d : new Date(d);
    return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  }

  function getResetRange(baseDate = new Date()) {
    const base = startOfDay(baseDate);
    return {
      start: new Date(base.getFullYear(), base.getMonth(), base.getDate() - 5),
      end: new Date(base.getFullYear(), base.getMonth(), base.getDate() + 7)
    };
  }

  function getTodayRange(baseDate = new Date()) {
    const base = startOfDay(baseDate);
    return {
      start: new Date(base.getFullYear(), base.getMonth(), base.getDate()),
      end: new Date(base.getFullYear(), base.getMonth(), base.getDate())
    };
  }

  function formatSlashDate(d) {
    const dt = startOfDay(d);
    return `${dt.getMonth() + 1}/${dt.getDate()}/${dt.getFullYear()}`;
  }

  function toYmdFromDate(d) {
    const dt = startOfDay(d);
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }

  function parseYmdToDate(ymd) {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function syncDateRangeInputs() {
    refreshEls();
    const sYmd = toYmdFromDate(dateRange.start);
    const eYmd = toYmdFromDate(dateRange.end);
    if (els.dateFrom) els.dateFrom.value = sYmd;
    if (els.dateTo) els.dateTo.value = eYmd;
    if (els.dateRangeText) {
      els.dateRangeText.textContent = `${formatSlashDate(dateRange.start)} - ${formatSlashDate(dateRange.end)}`;
    }
  }

  function renderOrderCalendarPopover() {
    refreshEls();
    const pop = els.dateCalendarPopover;
    if (!pop) return;

    const y = calCursor.getFullYear();
    const m = calCursor.getMonth();
    const firstDow = new Date(y, m, 1).getDay();
    const lastDate = new Date(y, m + 1, 0).getDate();
    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];

    const sYmd = toYmdFromDate(dateRange.start);
    const eYmd = toYmdFromDate(dateRange.end);

    let html = `
      <div class="cal-head">
        <button type="button" id="orderCalPrev" class="cal-nav-btn">&lt;</button>
        <span>${monthNames[m]} ${y}</span>
        <button type="button" id="orderCalNext" class="cal-nav-btn">&gt;</button>
      </div>
      <div class="cal-grid">
        <div class="cal-dow">S</div><div class="cal-dow">M</div><div class="cal-dow">T</div>
        <div class="cal-dow">W</div><div class="cal-dow">T</div><div class="cal-dow">F</div><div class="cal-dow">S</div>
    `;

    for (let i = 0; i < firstDow; i++) html += `<div></div>`;

    for (let day = 1; day <= lastDate; day++) {
      const ymd = `${y}-${pad2(m + 1)}-${pad2(day)}`;
      let cls = 'cal-day';
      if (ymd === sYmd || ymd === eYmd) cls += ' selected';
      else if (ymd > sYmd && ymd < eYmd) cls += ' in-range';
      html += `<button type="button" class="${cls}" data-ymd="${ymd}">${day}</button>`;
    }
    html += `</div>`;
    pop.innerHTML = html;

    pop.querySelector('#orderCalPrev')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      calCursor = new Date(y, m - 1, 1);
      renderOrderCalendarPopover();
    });

    pop.querySelector('#orderCalNext')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      calCursor = new Date(y, m + 1, 1);
      renderOrderCalendarPopover();
    });

    pop.querySelectorAll('.cal-day').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const picked = parseYmdToDate(btn.dataset.ymd);
        if (!picked) return;

        if (datePickStep === 0) {
          tempRangeStart = picked;
          dateRange = { start: picked, end: picked };
          datePickStep = 1;
          syncDateRangeInputs();
          renderOrderCalendarPopover();
        } else {
          if (picked < tempRangeStart) {
            dateRange = { start: picked, end: tempRangeStart };
          } else {
            dateRange = { start: tempRangeStart, end: picked };
          }
          datePickStep = 0;
          tempRangeStart = null;
          syncDateRangeInputs();
          pop.style.display = 'none';
          render();
        }
      });
    });
  }

  function getListContainer() {
    if (!els.listContainer || !document.body.contains(els.listContainer)) {
      els.listContainer = document.getElementById('manageOrderList');
    }
    return els.listContainer;
  }

  function ensureHeaderBanner(filtered) {
    const listEl = getListContainer();
    if (!listEl || !listEl.parentElement) return;
    let banner = document.getElementById('aoRebuiltBanner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'aoRebuiltBanner';
      banner.className = 'ao-top-banner';
      listEl.parentElement.insertBefore(banner, listEl);
    }

    const totalAmt = filtered.reduce((sum, o) => sum + calcOrderEffectiveAmount(enrichOrder(o)), 0);
    const activeCnt = filtered.filter((o) => getStageBucket(o.status) !== '취소').length;

    banner.innerHTML = `
      <div class="ao-top-head">
        <div>
          <div class="ao-top-kicker">ORDER DESK · LEDGER</div>
          <div class="ao-top-title">주문 관리</div>
        </div>
        <div class="ao-top-total-box">
          <span class="ao-top-total-label">유효 합계</span>
          <span class="ao-top-total-val">${formatWon(totalAmt)}</span>
        </div>
      </div>
      <div class="ao-top-sub">
        <span>조회 <strong>${filtered.length}건</strong></span>
        <span>유효 주문 <strong>${activeCnt}건</strong></span>
      </div>
    `;
  }

  function ensurePrepaidFilterControl() {
    if (!els.prepaidSelect || !document.body.contains(els.prepaidSelect)) {
      els.prepaidSelect = document.getElementById('orderSearchPrepaid');
    }
    if (els.prepaidSelect) return els.prepaidSelect;

    const statusEl = document.getElementById('orderSearchStatus');
    const listEl = getListContainer();
    if (!statusEl && !listEl) return null;

    const anchor = statusEl?.closest('.filter-group, .form-group, .field-row, .search-row, .filter-field-block, div') || statusEl?.parentElement;
    const wrapper = document.createElement('div');
    wrapper.className = 'filter-field-block';

    const label = document.createElement('label');
    label.htmlFor = 'orderSearchPrepaid';
    label.textContent = '사전결제';
    label.className = 'filter-caption';

    const select = document.createElement('select');
    select.id = 'orderSearchPrepaid';
    select.className = statusEl?.className || 'clean-select full-w';
    select.innerHTML = `
      <option value="전체">전체</option>
      <option value="사전결제">사전결제 완료</option>
      <option value="미결제">미결제</option>
    `;

    wrapper.appendChild(label);
    wrapper.appendChild(select);

    if (anchor && anchor.parentElement) {
      anchor.insertAdjacentElement('afterend', wrapper);
    } else if (listEl && listEl.parentElement) {
      listEl.parentElement.insertBefore(wrapper, listEl);
    }

    els.prepaidSelect = select;
    return select;
  }

  function openActionModal({
    title,
    message,
    subMessage = '',
    confirmText = '확인',
    cancelText = '취소',
    showCancel = true,
    tone = 'blue'
  }) {
    ensureOrdersThemeAssets();
    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'ao-modal-backdrop';
      const confirmClass = tone === 'amber' ? 'ao-btn-amber' : 'ao-btn-blue';
      const singleClass = showCancel ? '' : 'ao-modal-btn ao-btn-single ' + confirmClass;

      backdrop.innerHTML = `
        <div class="ao-modal-box" role="dialog" aria-modal="true">
          <div class="ao-modal-header">
            <span>${escapeHtml(title)}</span>
            <button type="button" class="ao-modal-close" data-ao-close="1" aria-label="닫기">&times;</button>
          </div>
          <div class="ao-modal-body">
            <div>${escapeHtml(message)}</div>
            ${subMessage ? `<div class="ao-modal-sub">${escapeHtml(subMessage)}</div>` : ''}
          </div>
          <div class="ao-modal-footer">
            ${showCancel ? `<button type="button" class="ao-modal-btn ao-btn-cancel" data-ao-cancel="1">${escapeHtml(cancelText)}</button>` : ''}
            <button type="button" class="ao-modal-btn ${singleClass || confirmClass}" data-ao-confirm="1">${escapeHtml(confirmText)}</button>
          </div>
        </div>
      `;

      const cleanup = (result) => {
        backdrop.remove();
        resolve(result);
      };

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          cleanup(showCancel ? false : true);
          return;
        }
        if (e.target.closest('[data-ao-confirm]')) cleanup(true);
        else if (e.target.closest('[data-ao-cancel], [data-ao-close]')) cleanup(false);
      });

      document.body.appendChild(backdrop);
      backdrop.querySelector('[data-ao-confirm]')?.focus();
    });
  }

  function openMemoModal({ title, initialValue = '', placeholder = '255자까지만 입력 가능합니다.' }) {
    ensureOrdersThemeAssets();
    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'ao-modal-backdrop';
      const safeInit = String(initialValue || '').slice(0, MAX_MEMO_LEN);

      backdrop.innerHTML = `
        <div class="ao-modal-box" role="dialog" aria-modal="true">
          <div class="ao-modal-header">
            <span>${escapeHtml(title)}</span>
            <button type="button" class="ao-modal-close" data-ao-close="1" aria-label="닫기">&times;</button>
          </div>
          <div class="ao-modal-body" style="text-align:left;">
            <textarea class="ao-modal-textarea" maxlength="${MAX_MEMO_LEN}" placeholder="${escapeHtml(placeholder)}">${escapeHtml(safeInit)}</textarea>
            <div class="ao-modal-count"><span data-ao-len>${safeInit.length}</span> / ${MAX_MEMO_LEN}자</div>
          </div>
          <div class="ao-modal-footer">
            <button type="button" class="ao-modal-btn ao-btn-cancel" data-ao-cancel="1">취소</button>
            <button type="button" class="ao-modal-btn ao-btn-blue" data-ao-save="1">저장</button>
          </div>
        </div>
      `;

      const textarea = backdrop.querySelector('.ao-modal-textarea');
      const lenSpan = backdrop.querySelector('[data-ao-len]');

      textarea?.addEventListener('input', () => {
        if (textarea.value.length > MAX_MEMO_LEN) {
          textarea.value = textarea.value.slice(0, MAX_MEMO_LEN);
        }
        if (lenSpan) lenSpan.textContent = String(textarea.value.length);
      });

      const cleanup = (val) => {
        backdrop.remove();
        resolve(val);
      };

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop || e.target.closest('[data-ao-cancel], [data-ao-close]')) {
          cleanup(null);
        } else if (e.target.closest('[data-ao-save]')) {
          cleanup((textarea?.value || '').slice(0, MAX_MEMO_LEN));
        }
      });

      document.body.appendChild(backdrop);
      textarea?.focus();
    });
  }

  async function showProcessedPopup() {
    await openActionModal({
      title: '안내',
      message: '처리되었습니다.',
      confirmText: '확인',
      showCancel: false,
      tone: 'blue'
    });
  }

  function readMap(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function writeMap(key, obj) {
    try {
      localStorage.setItem(key, JSON.stringify(obj));
    } catch (e) {}
  }

  function getMetaMap() {
    return readMap(META_STORAGE_KEY);
  }

  function saveOrderMeta(orderId, patch) {
    if (!orderId) return;
    const map = getMetaMap();
    map[orderId] = { ...(map[orderId] || {}), ...patch };
    writeMap(META_STORAGE_KEY, map);
  }

  function getCustomerMemos() {
    return readMap(CUSTOMER_MEMO_KEY);
  }

  function saveCustomerMemo(phoneOrName, memoText) {
    const key = String(phoneOrName || '').trim();
    if (!key) return;
    const map = getCustomerMemos();
    map[key] = memoText;
    writeMap(CUSTOMER_MEMO_KEY, map);
  }

  function formatWon(n) {
    return `${Number(n || 0).toLocaleString('ko-KR')}원`;
  }

  function toYmd(dateLike) {
    if (!dateLike) return '';
    const s = String(dateLike);
    const match = s.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function formatKoreanFullDate(ymd) {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '-';
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    return `${y}년 ${pad2(m)}월 ${pad2(d)}일 (${days[dt.getDay()]})`;
  }

  function formatDotShortDate(ymd) {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '-';
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    return `${y}.${pad2(m)}.${pad2(d)}(${days[dt.getDay()]})`;
  }

  function formatOrderStamp(isoOrStr) {
    if (!isoOrStr) return '-';
    const d = new Date(isoOrStr);
    if (Number.isNaN(d.getTime())) return String(isoOrStr);
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} (${days[d.getDay()]}) ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function isItemCanceled(item) {
    const st = String(item?.itemStatus || '').trim();
    return st === '취소됨' || st === '고객취소' || st === '매장취소' || st === '취소';
  }

  function getStageBucket(status) {
    const st = String(status || '').trim();
    if (st === '준비') return '준비';
    if (st === '완료' || st === '픽업완료') return '완료';
    if (st === '취소' || st === '전체취소' || st.startsWith('취소됨')) return '취소';
    return '주문대기';
  }

  function getStatusDisplayLabel(order) {
    const st = String(order.status || '').trim();
    const meta = getMetaMap()[order.orderId] || {};
    if (
      st === '전체취소' ||
      st === '취소' ||
      st === '매장취소' ||
      st === '취소(매장)' ||
      st === '취소(고객)' ||
      st.startsWith('취소됨')
    ) {
      if (st === '취소(고객)') return '취소됨(고객)';
      if (st === '취소(매장)' || st === '매장취소') return '취소됨(매장)';
      const actor = String(order.cancelBy || meta.cancelBy || '').trim();
      if (actor) return `취소됨(${actor})`;
      const items = Array.isArray(order.items) ? order.items : [];
      if (items.length > 0 && items.every((it) => String(it?.itemStatus || '').trim() === '고객취소')) {
        return '취소됨(고객)';
      }
      return '취소됨(매장)';
    }
    if (st === '부분취소') return '부분취소';
    if (st === '픽업완료' || st === '완료') return '완료';
    if (st === '준비') return '준비';
    return '대기';
  }

  function enrichOrder(order) {
    const meta = getMetaMap()[order.orderId] || {};
    const items = Array.isArray(order.items) ? order.items : [];
    const firstItem = items[0] || {};
    const pickupYmd = toYmd(firstItem.dateId || order.pickupDate || order.createdAt);
    const campaignName = meta.campaignName || order.campaignName || (pickupYmd ? `${formatKoreanFullDate(pickupYmd)} 픽업` : '일반 주문');
    const campaignId = order.campaignId || firstItem.campaignId || meta.campaignId || '';
    const campaignUrl = order.campaignUrl || firstItem.campaignUrl || meta.campaignUrl || '';

    return {
      ...order,
      items,
      pickupYmd,
      campaignName,
      campaignId,
      campaignUrl,
      paymentType: meta.paymentType || order.paymentType || '오프라인 결제',
      prepaid: meta.prepaid !== undefined ? Boolean(meta.prepaid) : Boolean(order.prepaid),
      movedAt: meta.movedAt || order.movedAt || '',
      completedAt: meta.completedAt || order.completedAt || '',
      canceledAt: meta.canceledAt || order.canceledAt || '',
      orderMemo: meta.orderMemo !== undefined ? meta.orderMemo : String(order.orderMemo || '')
    };
  }

  function collectCampaignCatalog() {
    const todayYmd = toYmdFromDate(new Date());
    const map = new Map();

    sourceOrders.forEach((raw) => {
      const o = enrichOrder(raw);
      const name = o.campaignName;
      if (!name || map.has(name)) return;
      const eventDate = o.pickupYmd || todayYmd;
      const isEnded = getStageBucket(o.status) === '취소' || (eventDate && eventDate < todayYmd);
      map.set(name, {
        name,
        eventDate,
        statusText: isEnded ? '종료' : '진행중',
        isEnded
      });
    });

    const liveCamps = Array.isArray(window.campaigns) ? window.campaigns : [];
    liveCamps.forEach((c) => {
      const name = c?.title || c?.name;
      if (!name || map.has(name)) return;
      const eventDate = toYmd(c.pickupDate || c.dateId) || todayYmd;
      const isEnded = c.status === 'ENDED' || (eventDate && eventDate < todayYmd);
      map.set(name, {
        name,
        eventDate,
        statusText: isEnded ? '종료' : '진행중',
        isEnded
      });
    });

    try {
      const storedCamps = JSON.parse(localStorage.getItem('gonggu_campaigns') || '[]');
      if (Array.isArray(storedCamps)) {
        storedCamps.forEach((c) => {
          const name = c.title || c.name;
          if (!name || map.has(name)) return;
          const eventDate = toYmd(c.pickupDate || c.dateId) || todayYmd;
          const isEnded = c.status === 'ENDED' || (eventDate && eventDate < todayYmd);
          map.set(name, {
            name,
            eventDate,
            statusText: isEnded ? '종료' : '진행중',
            isEnded
          });
        });
      }
    } catch (e) {}

    return Array.from(map.values());
  }

  function openCampaignPickerModal() {
    refreshEls();
    ensureOrdersThemeAssets();

    const catalog = collectCampaignCatalog();
    const today = startOfDay(new Date());

    const pickerState = {
      keyword: (els.campaignInput?.value || '').trim(),
      startDate: new Date(today.getFullYear(), today.getMonth(), today.getDate() - 2),
      endDate: new Date(today.getFullYear(), today.getMonth(), today.getDate() + 2),
      allPeriod: false,
      tab: 'ACTIVE',
      onlySelected: false,
      selectedSet: new Set(selectedCampaignNames)
    };

    const backdrop = document.createElement('div');
    backdrop.className = 'camp-picker-backdrop';
    backdrop.innerHTML = `
      <div class="camp-picker-sheet" role="dialog" aria-modal="true">
        <div class="camp-picker-head">
          <h3 class="camp-picker-title">행사 선택</h3>
          <button type="button" class="camp-picker-close" data-cp-close="1" aria-label="닫기">&times;</button>
        </div>
        <div class="camp-picker-body">
          <div class="inline-control-row" style="margin-bottom:10px;">
            <input type="text" id="cpKeywordInput" class="clean-input flex-1" placeholder="행사명을 검색해 주세요" />
            <button type="button" id="cpBtnSearch" class="btn-soft-navy">검색</button>
          </div>

          <div class="inline-control-row" style="margin-bottom:6px;">
            <div class="date-range-box">
              <span id="cpDateRangeText" class="clean-date-input" style="display:flex;align-items:center;"></span>
              <span aria-hidden="true">📅</span>
            </div>
            <button type="button" id="cpBtnToday" class="btn-soft-navy">오늘</button>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#78716c;margin-bottom:8px;">
            <span id="cpDateSubNote"></span>
            <button type="button" id="cpBtnAllPeriod" style="border:none;background:none;color:#181412;font-weight:800;cursor:pointer;padding:0;text-decoration:underline;">전체 기간</button>
          </div>

          <div class="camp-picker-seg">
            <button type="button" class="camp-picker-seg-btn is-active" data-cp-tab="ACTIVE">진행중</button>
            <button type="button" class="camp-picker-seg-btn" data-cp-tab="ENDED">종료</button>
            <button type="button" class="camp-picker-seg-btn" data-cp-tab="ALL">전체</button>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong id="cpSelectedCountText" style="font-size:14px;color:#181412;">선택 0개</strong>
            <button type="button" id="cpBtnOnlySelected" class="btn-mini-ghost">선택한 행사만 보기</button>
          </div>
          <div style="font-size:12px;color:#a8a29e;margin-bottom:10px;">탭이나 검색어를 바꿔도 선택은 유지돼요.</div>

          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span id="cpResultCountText" style="font-size:13px;font-weight:700;color:#57534e;">행사 0개</span>
            <button type="button" id="cpBtnSelectResults" class="btn-mini-ghost">결과 0개 선택</button>
          </div>

          <div id="cpListContainer"></div>
        </div>

        <div class="camp-picker-foot">
          <div class="camp-picker-foot-note">선택하지 않으면 전체 행사로 조회해요.</div>
          <div class="camp-picker-foot-btns">
            <button type="button" id="cpBtnClearAll" class="btn-luxury-outline" style="flex:1;height:44px;font-size:14px;">모두 해제</button>
            <button type="button" id="cpBtnApply" class="btn-luxury-solid" style="flex:2;height:44px;font-size:14px;">전체 행사로 적용</button>
          </div>
        </div>
      </div>
    `;

    const kwInput = backdrop.querySelector('#cpKeywordInput');
    const rangeTextEl = backdrop.querySelector('#cpDateRangeText');
    const subNoteEl = backdrop.querySelector('#cpDateSubNote');
    const selCountEl = backdrop.querySelector('#cpSelectedCountText');
    const resCountEl = backdrop.querySelector('#cpResultCountText');
    const btnSelRes = backdrop.querySelector('#cpBtnSelectResults');
    const btnOnlySel = backdrop.querySelector('#cpBtnOnlySelected');
    const btnApply = backdrop.querySelector('#cpBtnApply');
    const listBox = backdrop.querySelector('#cpListContainer');

    if (kwInput) kwInput.value = pickerState.keyword;

    function getFilteredCatalog() {
      const q = (kwInput ? kwInput.value : pickerState.keyword).trim().toLowerCase();
      const sYmd = toYmdFromDate(pickerState.startDate);
      const eYmd = toYmdFromDate(pickerState.endDate);

      return catalog.filter((item) => {
        if (pickerState.onlySelected && !pickerState.selectedSet.has(item.name)) return false;
        if (pickerState.tab === 'ACTIVE' && item.isEnded) return false;
        if (pickerState.tab === 'ENDED' && !item.isEnded) return false;
        if (q && !item.name.toLowerCase().includes(q)) return false;
        if (!pickerState.allPeriod && item.eventDate) {
          if (item.eventDate < sYmd || item.eventDate > eYmd) return false;
        }
        return true;
      });
    }

    function paintPicker() {
      const sSlash = formatSlashDate(pickerState.startDate);
      const eSlash = formatSlashDate(pickerState.endDate);
      const sDot = `${pad2(pickerState.startDate.getMonth() + 1)}.${pad2(pickerState.startDate.getDate())}`;
      const eDot = `${pad2(pickerState.endDate.getMonth() + 1)}.${pad2(pickerState.endDate.getDate())}`;

      if (rangeTextEl) rangeTextEl.textContent = `${sSlash} - ${eSlash}`;
      if (subNoteEl) {
        subNoteEl.textContent = pickerState.allPeriod
          ? '전체 기간 행사 표시 중'
          : `행사일 ${sDot} ~ ${eDot} 행사만 표시`;
      }

      backdrop.querySelectorAll('[data-cp-tab]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.cpTab === pickerState.tab);
      });

      const filtered = getFilteredCatalog();
      const selCount = pickerState.selectedSet.size;

      if (selCountEl) selCountEl.textContent = `선택 ${selCount}개`;
      if (resCountEl) resCountEl.textContent = `행사 ${filtered.length}개`;
      if (btnSelRes) btnSelRes.textContent = `결과 ${filtered.length}개 선택`;
      if (btnOnlySel) {
        btnOnlySel.style.borderColor = pickerState.onlySelected ? '#181412' : '#d4d1c7';
        btnOnlySel.style.color = pickerState.onlySelected ? '#181412' : '#57534e';
      }
      if (btnApply) {
        btnApply.textContent = selCount > 0 ? `선택 행사 ${selCount}개 적용` : '전체 행사로 적용';
      }

      if (!filtered.length) {
        listBox.innerHTML = `<div style="text-align:center;color:#a8a29e;padding:24px 10px;font-size:13px;">표시할 행사가 없습니다.</div>`;
        return;
      }

      listBox.innerHTML = filtered.map((item) => {
        const checked = pickerState.selectedSet.has(item.name);
        return `
          <div class="camp-picker-item" data-cp-name="${escapeHtml(item.name)}">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <input type="checkbox" ${checked ? 'checked' : ''} style="width:18px;height:18px;accent-color:#181412;pointer-events:none;" />
              <div style="min-width:0;">
                <div style="font-size:14px;font-weight:800;color:#181412;">${escapeHtml(item.name)}</div>
                <div style="font-size:12px;color:#78716c;margin-top:2px;">행사일 ${escapeHtml(formatDotShortDate(item.eventDate))}</div>
              </div>
            </div>
            <span class="camp-picker-badge ${item.isEnded ? 'is-ended' : ''}">${escapeHtml(item.statusText)}</span>
          </div>
        `;
      }).join('');

      listBox.querySelectorAll('.camp-picker-item').forEach((row) => {
        row.addEventListener('click', () => {
          const nm = row.dataset.cpName || '';
          if (!nm) return;
          if (pickerState.selectedSet.has(nm)) pickerState.selectedSet.delete(nm);
          else pickerState.selectedSet.add(nm);
          paintPicker();
        });
      });
    }

    backdrop.querySelector('#cpBtnSearch')?.addEventListener('click', paintPicker);
    kwInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        paintPicker();
      }
    });

    backdrop.querySelector('#cpBtnToday')?.addEventListener('click', () => {
      const t = startOfDay(new Date());
      pickerState.allPeriod = false;
      pickerState.startDate = t;
      pickerState.endDate = t;
      paintPicker();
    });

    backdrop.querySelector('#cpBtnAllPeriod')?.addEventListener('click', () => {
      pickerState.allPeriod = true;
      paintPicker();
    });

    backdrop.querySelectorAll('[data-cp-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        pickerState.tab = b.dataset.cpTab;
        paintPicker();
      });
    });

    btnOnlySel?.addEventListener('click', () => {
      pickerState.onlySelected = !pickerState.onlySelected;
      paintPicker();
    });

    btnSelRes?.addEventListener('click', () => {
      getFilteredCatalog().forEach((item) => pickerState.selectedSet.add(item.name));
      paintPicker();
    });

    backdrop.querySelector('#cpBtnClearAll')?.addEventListener('click', () => {
      pickerState.selectedSet.clear();
      paintPicker();
    });

    btnApply?.addEventListener('click', () => {
      selectedCampaignNames = Array.from(pickerState.selectedSet);
      if (els.campaignInput) {
        els.campaignInput.value = selectedCampaignNames.join(', ');
      }
      backdrop.remove();
      render();
    });

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop || ev.target.closest('[data-cp-close]')) {
        backdrop.remove();
      }
    });

    document.body.appendChild(backdrop);
    paintPicker();
  }

  function getFilteredOrders() {
    refreshEls();
    const fromVal = els.dateFrom?.value || toYmdFromDate(dateRange.start);
    const toVal = els.dateTo?.value || toYmdFromDate(dateRange.end);
    const buyerQ = (els.buyerInput?.value || '').trim().toLowerCase();
    const prodQ = (els.prodInput?.value || '').trim().toLowerCase();
    const campRaw = (els.campaignInput?.value || '').trim();
    const campList = campRaw
      ? campRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
      : [];
    const delivQ = els.deliverySelect?.value || '전체';
    const prepaidQ = els.prepaidSelect?.value || '전체';
    const statusQ = els.statusSelect?.value || '전체';
    const onlyMemo = Boolean(els.onlyMemoCheckbox?.checked);

    if (!Array.isArray(sourceOrders) || sourceOrders.length === 0) {
      try {
        const localRaw = JSON.parse(localStorage.getItem(LOCAL_ORDERS_KEY) || '[]');
        if (Array.isArray(localRaw) && localRaw.length > 0) {
          sourceOrders = localRaw.slice();
        }
      } catch (e) {}
    }

    return sourceOrders.map((raw) => {
      const ord = enrichOrder(raw);
      const ymd =
        toYmd(raw?.pickupDate) ||
        toYmd(raw?.dateId) ||
        toYmd(raw?.items?.[0]?.dateId) ||
        ord.pickupYmd ||
        toYmd(raw?.createdAt) ||
        '';
      return { ...ord, pickupYmd: ymd };
    }).filter((ord) => {
      if (fromVal && ord.pickupYmd && ord.pickupYmd < fromVal) return false;
      if (toVal && ord.pickupYmd && ord.pickupYmd > toVal) return false;

      if (buyerQ) {
        const hay = `${ord.customerName || ''} ${ord.customerPhone || ''} ${ord.memo || ''} ${ord.orderMemo || ''}`.toLowerCase();
        if (!hay.includes(buyerQ)) return false;
      }

      if (prodQ) {
        const itemText = ord.items.map((it) => `${it.productTitle || ''} ${it.optionName || ''}`).join(' ');
        const hay = `${itemText} ${ord.itemsSummary || ''}`.toLowerCase();
        if (!hay.includes(prodQ)) return false;
      }

      if (campList.length > 0) {
        const cName = String(ord.campaignName || '').toLowerCase();
        if (!campList.some((q) => cName.includes(q))) return false;
      }

      if (delivQ !== '전체') {
        const ordType = ord.deliveryType === 'delivery' ? '배송' : '픽업';
        if (ordType !== delivQ) return false;
      }

      if (prepaidQ === '사전결제' && !ord.prepaid) return false;
      if (prepaidQ === '미결제' && ord.prepaid) return false;

      if (statusQ !== '전체') {
        if (getStageBucket(ord.status) !== statusQ) return false;
      }

      if (onlyMemo) {
        const hasMemo = Boolean((ord.memo && ord.memo.trim()) || (ord.orderMemo && ord.orderMemo.trim()));
        if (!hasMemo) return false;
      }

      return true;
    });
  }

  function getGroupedBundles(filtered) {
    const map = new Map();
    filtered.forEach((ord) => {
      const custKey = `${String(ord.customerName || '고객').trim()}__${String(ord.customerPhone || '').trim()}`;
      const campKey = String(ord.campaignName || '일반 주문').trim();
      const bundleKey = `${custKey}::${campKey}`;
      if (!map.has(bundleKey)) {
        map.set(bundleKey, {
          bundleKey,
          customerName: ord.customerName || '고객',
          customerPhone: ord.customerPhone || '',
          customerKey: ord.customerPhone || ord.customerName || ord.orderId,
          campaignName: ord.campaignName || '일반 주문',
          campaignId: ord.campaignId || '',
          campaignUrl: ord.campaignUrl || '',
          pickupYmd: ord.pickupYmd || '',
          orders: []
        });
      }
      map.get(bundleKey).orders.push(ord);
    });
    return Array.from(map.values());
  }

  function renderCounters(filtered) {
    const countStage = (bucket) => filtered.filter((o) => getStageBucket(o.status) === bucket).length;
    const waitCnt = countStage('주문대기');
    const prepCnt = countStage('준비');
    const doneCnt = countStage('완료');
    const cancelCnt = countStage('취소');
    const curStatus = els.statusSelect?.value || '전체';
    const isGrouped = Boolean(els.groupByCustomer?.checked);
    const bundleCount = isGrouped ? getGroupedBundles(filtered).length : 0;

    if (els.resultCount) {
      els.resultCount.textContent = isGrouped
        ? `검색결과 ${filtered.length}건 · 묶음 ${bundleCount}개`
        : `검색결과 ${filtered.length}건`;
    }

    if (els.counters) {
      els.counters.className = 'ao-status-strip';
      els.counters.innerHTML = `
        <button type="button" class="ao-stage-pill ${curStatus === '전체' ? 'is-selected' : ''}" data-quick-status="전체">전체 ${filtered.length}</button>
        <button type="button" class="ao-stage-pill is-wait ${curStatus === '주문대기' ? 'is-selected' : ''}" data-quick-status="주문대기">대기 ${waitCnt}</button>
        <button type="button" class="ao-stage-pill ${curStatus === '준비' ? 'is-selected' : ''}" data-quick-status="준비">준비 ${prepCnt}</button>
        <button type="button" class="ao-stage-pill is-done ${curStatus === '완료' ? 'is-selected' : ''}" data-quick-status="완료">완료 ${doneCnt}</button>
        <button type="button" class="ao-stage-pill is-cancel ${curStatus === '취소' ? 'is-selected' : ''}" data-quick-status="취소">취소 ${cancelCnt}</button>
      `;
    }
  }

  function calcOrderEffectiveAmount(ord) {
    if (getStageBucket(ord.status) === '취소') return 0;
    const activeItems = (ord.items || []).filter((it) => !isItemCanceled(it));
    if (activeItems.length > 0) {
      return activeItems.reduce((sum, it) => sum + calcItemLineTotal(it, activeItems), 0);
    }
    return Number(ord.totalPrice || 0);
  }

  function calcOrderActiveQty(ord) {
    if (getStageBucket(ord.status) === '취소') return 0;
    return (ord.items || [])
      .filter((it) => !isItemCanceled(it))
      .reduce((sum, it) => sum + Number(it.qty || 0), 0);
  }

  function renderItemsListHtml(ord, isCanceledOrder, isCompletedOrder, isBusy) {
    if (!ord.items || ord.items.length === 0) {
      return `<div class="ao-item-row"><span>${escapeHtml(ord.itemsSummary || '-')}</span></div>`;
    }

    const meta = getMetaMap()[ord.orderId] || {};
    const orderActorRaw = String(
      ord?.cancelBy ||
      ord?.cancelledBy ||
      ord?.canceledBy ||
      ord?.cancelActor ||
      ord?.actor ||
      meta?.cancelBy ||
      ''
    ).trim().toUpperCase();

    const orderIsCustomerCancel = ['고객취소', '고객', 'CUSTOMER', 'USER', 'MYPAGE'].includes(orderActorRaw);
    const orderIsStoreCancel = ['매장취소', '매장', 'ADMIN', 'STORE', 'MANAGER'].includes(orderActorRaw);

    return ord.items.map((it, idx) => {
      const st = String(it.itemStatus || '').trim();
      const itemActorRaw = String(
        it?.cancelBy ||
        it?.cancelledBy ||
        it?.canceledBy ||
        it?.cancelActor ||
        it?.actor ||
        ''
      ).trim().toUpperCase();

      const itemIsCustomerCancel = st === '고객취소' || ['고객취소', '고객', 'CUSTOMER', 'USER', 'MYPAGE'].includes(itemActorRaw);
      const itemIsStoreCancel = st === '매장취소' || ['매장취소', '매장', 'ADMIN', 'STORE', 'MANAGER'].includes(itemActorRaw);
      const itemCanceled = isItemCanceled(it) || Boolean(isCanceledOrder);
      const itemPicked = st === '픽업완료' || (Boolean(isCompletedOrder) && !itemCanceled);
      const lineAmt = calcItemLineTotal(it, ord.items);
      const optPart = it.optionName ? ` [${it.optionName}]` : '';
      const strikeClass = itemCanceled ? 'ao-strike' : '';

      let rightHtml = '';
      if (itemCanceled) {
        let cLabel = '고객취소';
        if (itemIsStoreCancel) {
          cLabel = '매장취소';
        } else if (itemIsCustomerCancel) {
          cLabel = '고객취소';
        } else if (orderIsStoreCancel) {
          cLabel = '매장취소';
        } else if (orderIsCustomerCancel || st === '취소됨' || st === '취소') {
          cLabel = '고객취소';
        }
        const badgeModClass = cLabel === '고객취소' ? 'is-customer-cancel' : 'is-store-cancel';
        rightHtml = `<span class="ao-badge is-cancel ${badgeModClass}">${cLabel}</span>`;
      } else if (itemPicked) {
        rightHtml = `<span class="ao-badge is-done">픽업완료</span>`;
      } else if (!isCanceledOrder) {
        rightHtml = `
          <span style="display:inline-flex;gap:4px;flex-shrink:0;">
            <button type="button" class="ao-mini-blue" data-ord-act="item-pickup" data-order-id="${escapeHtml(ord.orderId)}" data-idx="${idx}" ${isBusy ? 'disabled' : ''}>픽업</button>
            <button type="button" class="ao-mini-amber" data-ord-act="item-cancel" data-order-id="${escapeHtml(ord.orderId)}" data-idx="${idx}" ${isBusy ? 'disabled' : ''}>취소</button>
          </span>
        `;
      }

      return `
        <div class="ao-item-row">
          <span class="${strikeClass}" style="min-width:0;">${escapeHtml(it.productTitle || '상품')}${escapeHtml(optPart)} · <strong>${Number(it.qty || 0)}개</strong> · ${formatWon(lineAmt)}</span>
          ${rightHtml}
        </div>
      `;
    }).join('');
  }

  function renderFooterActionsHtml(ord, bucket, isBusy) {
    if (bucket === '취소') {
      return `<button type="button" class="ao-btn-muted" disabled>${escapeHtml(getStatusDisplayLabel(ord))}</button>`;
    }
    if (bucket === '완료') {
      return `
        <button type="button" class="ao-btn-warn" data-ord-act="restore-pickup" data-order-id="${escapeHtml(ord.orderId)}" ${isBusy ? 'disabled' : ''}>${isBusy ? '처리중...' : '픽업복구'}</button>
        <button type="button" class="ao-btn-muted" disabled>픽업완료</button>
      `;
    }
    if (bucket === '준비') {
      return `
        <button type="button" class="ao-btn-primary" data-ord-act="complete-order" data-order-id="${escapeHtml(ord.orderId)}" ${isBusy ? 'disabled' : ''}>${isBusy ? '처리중...' : '픽업하기'}</button>
        <button type="button" class="ao-btn-warn" data-ord-act="cancel-order" data-order-id="${escapeHtml(ord.orderId)}" ${isBusy ? 'disabled' : ''}>취소하기</button>
      `;
    }
    return `
      <button type="button" class="ao-btn-primary" data-ord-act="confirm-order" data-order-id="${escapeHtml(ord.orderId)}" ${isBusy ? 'disabled' : ''}>${isBusy ? '처리중...' : '주문확정'}</button>
      <button type="button" class="ao-btn-warn" data-ord-act="cancel-order" data-order-id="${escapeHtml(ord.orderId)}" ${isBusy ? 'disabled' : ''}>취소하기</button>
    `;
  }

  function renderSubOrderInsideBundle(ord, indexNum) {
    const bucket = getStageBucket(ord.status);
    const isCanceledOrder = bucket === '취소';
    const isCompletedOrder = bucket === '완료';
    const isPrepOrder = bucket === '준비';
    const isBusy = busyOrderIds.has(String(ord.orderId));

    let toneClass = '';
    let badgeClass = 'is-wait';
    if (isPrepOrder) { toneClass = 'state-prep'; badgeClass = 'is-prep'; }
    else if (isCompletedOrder) { toneClass = 'state-done'; badgeClass = 'is-done'; }
    else if (isCanceledOrder) { toneClass = 'state-cancel'; badgeClass = 'is-cancel'; }

    const totalQty = calcOrderActiveQty(ord);
    const totalAmt = calcOrderEffectiveAmount(ord);
    const prepayText = ord.prepaid ? '사전결제 완료' : '미결제';
    const prepayBtnText = ord.prepaid ? '미결제 전환' : '사전결제';

    return `
      <div class="ao-bundle-sub ${toneClass}" data-order-id="${escapeHtml(ord.orderId || '')}">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
          <div style="display:flex;align-items:center;gap:6px;">
            <strong style="font-size:13px;">주문 #${indexNum}</strong>
            <span class="ao-badge ${badgeClass}">${escapeHtml(getStatusDisplayLabel(ord))}</span>
          </div>
          <span style="font-size:12.5px;font-weight:900;">${formatWon(totalAmt)}</span>
        </div>

        <div class="ao-control-strip">
          <div class="ao-strip-group">
            <span class="ao-chip">${escapeHtml(ord.paymentType)}</span>
            <span class="ao-chip ${ord.prepaid ? 'is-paid' : ''}">
              <span class="prepay-status-label">${prepayText}</span>
            </span>
            <button type="button" class="ao-util-btn prepay-toggle-btn ${ord.prepaid ? 'is-paid' : ''}" data-ord-act="toggle-prepay" data-order-id="${escapeHtml(ord.orderId || '')}">${prepayBtnText}</button>
          </div>
          <div class="ao-strip-group">
            <button type="button" class="ao-util-btn" data-ord-act="order-memo" data-order-id="${escapeHtml(ord.orderId)}">${ord.orderMemo ? '메모·있음' : '주문메모'}</button>
            <button type="button" class="ao-util-btn" data-ord-act="print-slip" data-order-id="${escapeHtml(ord.orderId)}">전표</button>
            <button type="button" class="ao-util-btn" data-ord-act="pickup-talk" data-order-id="${escapeHtml(ord.orderId)}" ${isCanceledOrder ? 'disabled' : ''}>픽업톡</button>
          </div>
        </div>

        <div style="font-size:11px;color:#78716c;margin-bottom:6px;">접수 ${escapeHtml(formatOrderStamp(ord.createdAt))}</div>
        ${ord.memo ? `<div style="font-size:12px;color:#44403c;background:#faf9f5;padding:6px 8px;border-radius:7px;margin-bottom:8px;">요청: ${escapeHtml(ord.memo)}</div>` : ''}

        <div class="ao-items-box">
          <div class="ao-items-summary">
            <span>품목 내역</span>
            <span>총 ${totalQty}개</span>
          </div>
          ${renderItemsListHtml(ord, isCanceledOrder, isCompletedOrder, isBusy)}
        </div>

        <div class="ao-footer-actions">
          ${renderFooterActionsHtml(ord, bucket, isBusy)}
        </div>
      </div>
    `;
  }

  function renderCustomerBundleCard(bundle) {
    const ordersInBundle = bundle.orders || [];
    const waitCnt = ordersInBundle.filter((o) => getStageBucket(o.status) === '주문대기').length;
    const prepCnt = ordersInBundle.filter((o) => getStageBucket(o.status) === '준비').length;
    const doneCnt = ordersInBundle.filter((o) => getStageBucket(o.status) === '완료').length;

    let totalQty = 0;
    let totalAmt = 0;
    let remainingOnsiteAmt = 0;
    let completedAmt = 0;

    ordersInBundle.forEach((o) => {
      const bucket = getStageBucket(o.status);
      if (bucket === '취소') return;
      const qty = calcOrderActiveQty(o);
      const amt = calcOrderEffectiveAmount(o);
      totalQty += qty;
      totalAmt += amt;
      if (bucket === '완료') completedAmt += amt;
      else if (!o.prepaid) remainingOnsiteAmt += amt;
    });

    const shortCampDate = bundle.pickupYmd
      ? `${Number(bundle.pickupYmd.slice(5, 7))}/${Number(bundle.pickupYmd.slice(8, 10))} 픽업`
      : '';

    return `
      <article class="ao-card" data-bundle-key="${escapeHtml(bundle.bundleKey)}">
        <div class="ao-card-top">
          <div>
            <span class="ao-card-customer">${escapeHtml(bundle.customerName)}</span>
            ${bundle.customerPhone ? `<span class="ao-card-phone">${escapeHtml(bundle.customerPhone)}</span>` : ''}
            <span class="ao-chip" style="margin-left:6px;">${ordersInBundle.length}건</span>
          </div>
          <div class="ao-card-amount-col">
            <div class="ao-card-amount">${formatWon(totalAmt)}</div>
            <button type="button" class="ao-util-btn" style="margin-top:4px;" data-ord-act="customer-memo" data-customer-key="${escapeHtml(bundle.customerKey)}" data-customer-name="${escapeHtml(bundle.customerName)}">고객메모</button>
          </div>
        </div>

        <div class="ao-campaign-bar">
          <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            ${shortCampDate ? `<strong>${escapeHtml(shortCampDate)}</strong> · ` : ''}${escapeHtml(bundle.campaignName)}
          </span>
          <button type="button" class="campaign-jump-btn" data-ord-act="open-campaign" data-campaign-id="${escapeHtml(bundle.campaignId)}" data-campaign-url="${escapeHtml(bundle.campaignUrl)}" data-campaign-name="${escapeHtml(bundle.campaignName)}">행사보기</button>
        </div>

        <div class="ao-bundle-summary">
          <div style="display:flex;justify-content:space-between;align-items:center;font-weight:800;">
            <span>묶음 합계</span>
            <span>${totalQty}개 · ${formatWon(totalAmt)}</span>
          </div>
          <div class="ao-bundle-summary-row" style="color:#78716c;font-size:11.5px;">
            <span>대기 ${waitCnt} · 준비 ${prepCnt} · 완료 ${doneCnt}</span>
            <span>현장결제 ${formatWon(remainingOnsiteAmt)} · 완료 ${formatWon(completedAmt)}</span>
          </div>
        </div>

        ${ordersInBundle.map((o, i) => renderSubOrderInsideBundle(o, i + 1)).join('')}
      </article>
    `;
  }

  function renderSingleOrderCard(ord) {
    const bucket = getStageBucket(ord.status);
    const isCanceledOrder = bucket === '취소';
    const isCompletedOrder = bucket === '완료';
    const isPrepOrder = bucket === '준비';
    const isBusy = busyOrderIds.has(String(ord.orderId));

    let toneClass = '';
    let badgeClass = 'is-wait';
    if (isPrepOrder) { toneClass = 'state-prep'; badgeClass = 'is-prep'; }
    else if (isCompletedOrder) { toneClass = 'state-done'; badgeClass = 'is-done'; }
    else if (isCanceledOrder) { toneClass = 'state-cancel'; badgeClass = 'is-cancel'; }

    const totalQty = calcOrderActiveQty(ord);
    const totalAmt = calcOrderEffectiveAmount(ord);
    const prepayText = ord.prepaid ? '사전결제 완료' : '미결제';
    const prepayBtnText = ord.prepaid ? '미결제 전환' : '사전결제';
    const orderTypeLabel = ord.deliveryType === 'delivery' ? '배송' : '픽업';

    return `
      <article class="ao-card ${toneClass}" data-order-id="${escapeHtml(ord.orderId || '')}">
        <div class="ao-card-top">
          <div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span class="ao-badge ${badgeClass}">${escapeHtml(getStatusDisplayLabel(ord))}</span>
              <span class="ao-card-customer">${escapeHtml(ord.customerName || '고객')}</span>
            </div>
            <div style="margin-top:3px;">
              <span class="ao-card-phone" style="margin-left:0;">${escapeHtml(ord.customerPhone || '-')}</span>
            </div>
          </div>
          <div class="ao-card-amount-col">
            <div class="ao-card-amount">${formatWon(totalAmt)}</div>
            <div class="ao-card-time">${escapeHtml(formatOrderStamp(ord.createdAt))}</div>
          </div>
        </div>

        <div class="ao-campaign-bar">
          <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            <strong>${escapeHtml(formatDotShortDate(ord.pickupYmd))}</strong> · ${escapeHtml(ord.campaignName)}
          </span>
          <button type="button" class="campaign-jump-btn" data-ord-act="open-campaign" data-order-id="${escapeHtml(ord.orderId)}" data-campaign-id="${escapeHtml(ord.campaignId || '')}" data-campaign-url="${escapeHtml(ord.campaignUrl || '')}" data-campaign-name="${escapeHtml(ord.campaignName || '')}">행사보기</button>
        </div>

        <div class="ao-control-strip">
          <div class="ao-strip-group">
            <span class="ao-chip">${orderTypeLabel}</span>
            <span class="ao-chip">${escapeHtml(ord.paymentType)}</span>
            <span class="ao-chip ${ord.prepaid ? 'is-paid' : ''}">
              <span class="prepay-status-label">${prepayText}</span>
            </span>
            <button type="button" class="ao-util-btn prepay-toggle-btn ${ord.prepaid ? 'is-paid' : ''}" data-ord-act="toggle-prepay" data-order-id="${escapeHtml(ord.orderId || '')}">${prepayBtnText}</button>
          </div>
          <div class="ao-strip-group">
            <button type="button" class="ao-util-btn" data-ord-act="customer-memo" data-order-id="${escapeHtml(ord.orderId)}" data-customer-key="${escapeHtml(ord.customerPhone || ord.customerName || ord.orderId)}" data-customer-name="${escapeHtml(ord.customerName || '고객')}">고객메모</button>
            <button type="button" class="ao-util-btn" data-ord-act="order-memo" data-order-id="${escapeHtml(ord.orderId)}">${ord.orderMemo ? '메모·있음' : '주문메모'}</button>
            <button type="button" class="ao-util-btn" data-ord-act="print-slip" data-order-id="${escapeHtml(ord.orderId)}">전표</button>
            <button type="button" class="ao-util-btn" data-ord-act="pickup-talk" data-order-id="${escapeHtml(ord.orderId)}" ${isCanceledOrder ? 'disabled' : ''}>픽업톡</button>
          </div>
        </div>

        ${ord.memo ? `<div style="font-size:12px;color:#44403c;background:#f3ede2;padding:6px 9px;border-radius:8px;margin-bottom:8px;">요청사항: ${escapeHtml(ord.memo)}</div>` : ''}

        <div class="ao-items-box">
          <div class="ao-items-summary">
            <span>주문상품</span>
            <span>총 ${totalQty}개</span>
          </div>
          ${renderItemsListHtml(ord, isCanceledOrder, isCompletedOrder, isBusy)}
        </div>

        <div class="ao-footer-actions">
          ${renderFooterActionsHtml(ord, bucket, isBusy)}
        </div>
      </article>
    `;
  }

  function render() {
    ensureOrdersThemeAssets();
    ensurePrepaidFilterControl();
    syncDateRangeInputs();
    const container = getListContainer();
    if (!container) return;

    container.parentElement?.classList.add('ao-shell-wrap');
    const filtered = getFilteredOrders();
    ensureHeaderBanner(filtered);
    renderCounters(filtered);

    if (filtered.length === 0) {
      container.innerHTML = `<div class="ao-card" style="text-align:center; color:#78716c; padding:28px 16px;">검색 조건에 맞는 주문이 없습니다.</div>`;
      return;
    }

    if (!els.groupByCustomer?.checked) {
      container.innerHTML = filtered.map(renderSingleOrderCard).join('');
      return;
    }

    const bundles = getGroupedBundles(filtered);
    container.innerHTML = bundles.map(renderCustomerBundleCard).join('');
  }

  async function commitOrderChange(orderId, mutator) {
    const key = String(orderId);
    if (busyOrderIds.has(key)) return false;

    const idx = sourceOrders.findIndex((o) => String(o.orderId) === key);
    if (idx === -1) return false;

    busyOrderIds.add(key);

    const prevOrderSnapshot = {
      ...sourceOrders[idx],
      items: Array.isArray(sourceOrders[idx].items)
        ? sourceOrders[idx].items.map((it) => ({ ...it }))
        : []
    };

    const current = enrichOrder(sourceOrders[idx]);
    const nextItems = current.items.map((it) => ({ ...it }));
    const draft = {
      ...current,
      items: nextItems,
      totalPrice: Number(current.totalPrice || 0)
    };

    mutator(draft);

    const active = draft.items.filter((it) => !isItemCanceled(it));
    const calcTotal = getStageBucket(draft.status) === '취소'
      ? 0
      : active.reduce((s, it) => s + calcItemLineTotal(it, active), 0);

    const updatedOrder = {
      ...sourceOrders[idx],
      status: draft.status,
      totalPrice: calcTotal,
      items: draft.items,
      itemsSummary: draft.items.length > 0 ? buildOrderSummaryFromItems(draft.items) : sourceOrders[idx].itemsSummary,
      ...(draft.cancelBy !== undefined ? { cancelBy: draft.cancelBy } : {})
    };

    sourceOrders[idx] = updatedOrder;
    render();

    try {
      let persisted = updatedOrder;
      if (typeof onPersistOrder === 'function') {
        const res = await onPersistOrder(updatedOrder);
        if (res && typeof res === 'object') persisted = res;
      } else {
        persisted = await updateOrderViaWorker(updatedOrder);
      }
      sourceOrders[idx] = { ...updatedOrder, ...persisted };
      syncLocalOrders(sourceOrders);
      notifyStockChanged();
      return true;
    } catch (err) {
      sourceOrders[idx] = prevOrderSnapshot;
      render();
      await openActionModal({
        title: '저장 오류',
        message: err?.message || 'Workers/D1 주문 업데이트 중 오류가 발생했습니다.',
        confirmText: '확인',
        showCancel: false,
        tone: 'amber'
      });
      return false;
    } finally {
      busyOrderIds.delete(key);
      render();
    }
  }

  function printSlips(ordersList) {
    if (!ordersList || ordersList.length === 0) {
      openActionModal({ title: '안내', message: '출력할 주문이 없습니다.', confirmText: '확인', showCancel: false });
      return;
    }
    const win = window.open('', '_blank', 'width=440,height=740');
    if (!win) {
      openActionModal({ title: '안내', message: '팝업 차단을 해제해 주세요.', confirmText: '확인', showCancel: false });
      return;
    }

    const cardsHtml = ordersList.map((o) => {
      const items = Array.isArray(o.items) ? o.items : [];
      const activeItems = items.filter((it) => !isItemCanceled(it));
      const totalQty = activeItems.reduce((sum, it) => sum + Number(it.qty || 0), 0);
      const totalAmt = getStageBucket(o.status) === '취소'
        ? 0
        : activeItems.reduce((sum, it) => sum + calcItemLineTotal(it, activeItems), 0);

      const itemRows = items.length > 0
        ? items.map((it) => {
            const canceled = isItemCanceled(it);
            const lineAmt = canceled ? 0 : calcItemLineTotal(it, activeItems);
            const label = `${it.productTitle || '상품'}${it.optionName ? ` [${it.optionName}]` : ''}${canceled ? ' (취소)' : ''}`;
            return `
              <tr>
                <td style="padding:5px 2px; border-bottom:1px dotted #ccc; ${canceled ? 'text-decoration:line-through; color:#888;' : ''}">${escapeHtml(label)}</td>
                <td style="padding:5px 2px; border-bottom:1px dotted #ccc; text-align:center;">${Number(it.qty || 0)}</td>
                <td style="padding:5px 2px; border-bottom:1px dotted #ccc; text-align:right;">${Number(lineAmt).toLocaleString('ko-KR')}</td>
              </tr>
            `;
          }).join('')
        : `
          <tr>
            <td style="padding:5px 2px; border-bottom:1px dotted #ccc;">${escapeHtml(o.itemsSummary || '-')}</td>
            <td style="padding:5px 2px; border-bottom:1px dotted #ccc; text-align:center;">-</td>
            <td style="padding:5px 2px; border-bottom:1px dotted #ccc; text-align:right;">${Number(o.totalPrice || 0).toLocaleString('ko-KR')}</td>
          </tr>
        `;

      return `
        <div style="width:320px; margin:0 auto 24px; padding:16px 14px; border:1px solid #222; font-family:'Pretendard','Malgun Gothic',sans-serif; color:#111; page-break-after:always;">
          <div style="text-align:center; font-size:17px; font-weight:800; margin-bottom:12px;">우리동네주문서 주문전표</div>
          <div style="font-size:12px; line-height:1.6; border-bottom:1px dashed #666; padding-bottom:10px; margin-bottom:10px;">
            <div>주문번호: #${escapeHtml(o.orderId || '-')}</div>
            <div>행사명: ${escapeHtml(o.campaignName || '-')}</div>
            <div>수령일: ${escapeHtml(o.pickupYmd || '-')}</div>
          </div>
          <div style="font-size:11px; line-height:1.45; color:#444; border-bottom:1px dashed #666; padding-bottom:10px; margin-bottom:10px;">
            개인정보가 유/누출되지 않도록 주문을 수령하신 경우, 영수증을 파기해 주세요.
          </div>
          <div style="font-size:12px; line-height:1.6; border-bottom:1px dashed #666; padding-bottom:10px; margin-bottom:10px;">
            <div>성함: ${escapeHtml(o.customerName || '-')}</div>
            <div>연락처: ${escapeHtml(o.customerPhone || '-')}</div>
            <div>요청사항: ${escapeHtml(o.memo || '-')}</div>
          </div>
          <div style="font-size:10px; line-height:1.4; color:#666; margin-bottom:8px;">
            고객정보를 배송목적외 사용하거나 보관, 공개할 경우 법적처벌을 받을 수 있습니다.
          </div>
          <table style="width:100%; border-collapse:collapse; font-size:12px;">
            <thead>
              <tr style="border-bottom:1px solid #333;">
                <th style="text-align:left; padding:4px 2px;">메뉴명</th>
                <th style="text-align:center; padding:4px 2px; width:42px;">수량</th>
                <th style="text-align:right; padding:4px 2px; width:74px;">금액</th>
              </tr>
            </thead>
            <tbody>${itemRows}</tbody>
          </table>
          <div style="margin-top:10px; padding-top:8px; border-top:1px dashed #666; font-size:12px;">
            <div style="display:flex; justify-content:space-between;">
              <span>상품합계</span>
              <span>${totalQty}개 &nbsp;&nbsp; ${Number(totalAmt).toLocaleString('ko-KR')}</span>
            </div>
            <div style="display:flex; justify-content:space-between; font-size:15px; font-weight:800; margin-top:6px; padding-top:6px; border-top:1px solid #222;">
              <span>주문총액</span>
              <span>${Number(totalAmt).toLocaleString('ko-KR')}</span>
            </div>
          </div>
        </div>
      `;
    }).join('');

    win.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><title>주문전표</title></head><body>${cardsHtml}<script>window.onload=function(){window.print();};<\/script></body></html>`);
    win.document.close();
  }

  function exportOrdersCsv(ordersList) {
    if (!ordersList || ordersList.length === 0) {
      openActionModal({ title: '안내', message: '내보낼 주문이 없습니다.', confirmText: '확인', showCancel: false });
      return;
    }
    const headers = ['주문번호', '주문일시', '행사명', '고객명', '전화번호', '상태', '사전결제', '금액', '주문상품', '요청사항'];
    const rows = ordersList.map((o) => [
      o.orderId,
      formatOrderStamp(o.createdAt),
      o.campaignName,
      o.customerName,
      o.customerPhone,
      getStatusDisplayLabel(o),
      o.prepaid ? '사전결제 완료' : '미결제',
      Number(o.totalPrice || 0),
      o.itemsSummary || (o.items || []).map((i) => `${i.productTitle} x${i.qty}`).join(' / '),
      o.memo || ''
    ]);

    const escapeCsv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csvContent = '\uFEFF' + [headers, ...rows].map((r) => r.map(escapeCsv).join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `주문내역_${toYmdFromDate(new Date())}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleTogglePrepay(btn) {
    const orderId = String(btn.dataset.orderId || '').trim();
    if (!orderId) return;
    const ord = sourceOrders.find((o) => String(o.orderId) === orderId);
    const map = getMetaMap();
    const curPaid = map[orderId]?.prepaid !== undefined
      ? Boolean(map[orderId].prepaid)
      : Boolean(ord?.prepaid);
    const nextPaid = !curPaid;
    saveOrderMeta(orderId, { prepaid: nextPaid });
    if (ord) ord.prepaid = nextPaid;
    render();
    patchOrderMetaToWorker(orderId, { prepaid: nextPaid });
  }

  function handleOpenCampaign(btn) {
    const directUrl = (btn.dataset.campaignUrl || '').trim();
    const campId = (btn.dataset.campaignId || '').trim();
    const campName = (btn.dataset.campaignName || '').trim();

    if (campId && window.CampaignsModule && typeof window.CampaignsModule.openCampaignById === 'function') {
      const campaignTabBtn = document.querySelector('[data-menu="campaigns"], [data-tab="campaigns"], [data-target="campaigns"], #tabCampaigns');
      if (campaignTabBtn instanceof HTMLElement) {
        campaignTabBtn.click();
      }
      if (window.CampaignsModule.openCampaignById(campId)) {
        return;
      }
    }

    if (directUrl && /^https?:\/\//i.test(directUrl)) {
      window.open(directUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    const campaignTabBtn = document.querySelector('[data-menu="campaigns"], [data-tab="campaigns"], [data-target="campaigns"], #tabCampaigns');
    if (campaignTabBtn instanceof HTMLElement) {
      campaignTabBtn.click();
      return;
    }

    openActionModal({
      title: '행사 관리',
      message: `${campName || '해당 행사'} 페이지 연결 정보가 아직 없습니다.`,
      subMessage: '주문 데이터에 campaignId를 연결하면 해당 행사 관리 화면으로 바로 이동합니다.',
      confirmText: '확인',
      showCancel: false
    });
  }

  function bindEvents() {
    if (eventsBound) return;
    eventsBound = true;
    refreshEls();
    const prepaidEl = ensurePrepaidFilterControl();
    syncDateRangeInputs();

    els.dateRangeTrigger?.addEventListener('click', (e) => {
      e.stopPropagation();
      refreshEls();
      const pop = els.dateCalendarPopover;
      if (!pop) return;
      const willOpen = pop.style.display === 'none' || !pop.style.display;
      pop.style.display = willOpen ? 'block' : 'none';
      if (willOpen) {
        datePickStep = 0;
        tempRangeStart = null;
        calCursor = new Date(dateRange.start.getFullYear(), dateRange.start.getMonth(), 1);
        renderOrderCalendarPopover();
      }
    });

    document.addEventListener('click', (e) => {
      refreshEls();
      const pop = els.dateCalendarPopover;
      if (pop && pop.style.display !== 'none') {
        if (!pop.contains(e.target) && !els.dateRangeTrigger?.contains(e.target)) {
          pop.style.display = 'none';
        }
      }

      const targetEl = e.target instanceof Element ? e.target : e.target?.parentElement;
      const btn = targetEl ? targetEl.closest('button[data-ord-act]') : null;
      if (!btn) return;

      const listEl = getListContainer();
      if (!listEl || !listEl.contains(btn)) return;

      const act = btn.dataset.ordAct;
      if (act === 'toggle-prepay') {
        e.preventDefault();
        e.stopPropagation();
        handleTogglePrepay(btn);
        return;
      }

      if (act === 'open-campaign') {
        handleOpenCampaign(btn);
        return;
      }

      const orderId = String(btn.dataset.orderId || '').trim();
      if (!orderId || busyOrderIds.has(orderId)) return;
      const ord = sourceOrders.find((o) => String(o.orderId) === orderId);
      if (!ord) return;

      void (async () => {
        if (act === 'confirm-order') {
          const ok = await openActionModal({ title: '주문 확정', message: '주문확정 처리하시겠습니까?', confirmText: '확정', cancelText: '취소', tone: 'blue' });
          if (!ok) return;
          const saved = await commitOrderChange(orderId, (d) => {
            d.status = '준비';
            saveOrderMeta(orderId, { movedAt: new Date().toISOString() });
          });
          if (saved) await showProcessedPopup();
        } else if (act === 'complete-order') {
          const ok = await openActionModal({ title: '픽업 처리', message: '픽업 처리하시겠습니까?', confirmText: '픽업하기', cancelText: '취소', tone: 'blue' });
          if (!ok) return;
          const saved = await commitOrderChange(orderId, (d) => {
            d.status = '픽업완료';
            d.items.forEach((it) => {
              if (!isItemCanceled(it)) it.itemStatus = '픽업완료';
            });
            saveOrderMeta(orderId, { completedAt: new Date().toISOString() });
          });
          if (saved) await showProcessedPopup();
        } else if (act === 'restore-pickup') {
          const ok = await openActionModal({ title: '픽업 복구', message: '픽업을 복구하시겠습니까?', confirmText: '복구', cancelText: '취소', tone: 'blue' });
          if (!ok) return;
          const saved = await commitOrderChange(orderId, (d) => {
            d.status = '준비';
            d.items.forEach((it) => {
              if (it.itemStatus === '픽업완료') it.itemStatus = '주문접수';
            });
            saveOrderMeta(orderId, { completedAt: '' });
          });
          if (saved) await showProcessedPopup();
        } else if (act === 'cancel-order') {
          const ok = await openActionModal({ title: '주문 취소', message: '취소 처리하시겠습니까?', confirmText: '취소하기', cancelText: '닫기', tone: 'amber' });
          if (!ok) return;
          const saved = await commitOrderChange(orderId, (d) => {
            d.status = '전체취소';
            d.cancelBy = '매장';
            d.totalPrice = 0;
            d.items.forEach((it) => {
              if (!isItemCanceled(it)) {
                it.itemStatus = '매장취소';
                it.cancelBy = '매장';
              }
            });
            saveOrderMeta(orderId, { cancelBy: '매장', canceledAt: new Date().toISOString() });
          });
          if (saved) await showProcessedPopup();
        } else if (act === 'item-pickup') {
          const idx = Number(btn.dataset.idx);
          const targetItem = ord.items?.[idx];
          const itemLabel = targetItem ? `${targetItem.productTitle || '상품'} ${Number(targetItem.qty || 1)}개` : '선택한 상품';
          const ok = await openActionModal({ title: '픽업 처리', message: `${itemLabel}을(를) 픽업처리 하시겠습니까?`, confirmText: '픽업하기', cancelText: '취소', tone: 'blue' });
          if (!ok) return;
          const saved = await commitOrderChange(orderId, (d) => {
            if (d.items[idx]) d.items[idx].itemStatus = '픽업완료';
          });
          if (saved) await showProcessedPopup();
        } else if (act === 'item-cancel') {
          const idx = Number(btn.dataset.idx);
          const targetItem = ord.items?.[idx];
          const itemLabel = targetItem ? `${targetItem.productTitle || '상품'} ${Number(targetItem.qty || 1)}개` : '선택한 상품';
          const ok = await openActionModal({ title: '부분 취소', message: `${itemLabel}을(를) 부분 취소하시겠습니까?`, confirmText: '취소하기', cancelText: '닫기', tone: 'amber' });
          if (!ok) return;
          const saved = await commitOrderChange(orderId, (d) => {
            if (!d.items[idx]) return;
            d.items[idx].itemStatus = '매장취소';
            d.items[idx].cancelBy = '매장';
            const active = d.items.filter((it) => !isItemCanceled(it));
            if (active.length === 0) {
              d.status = '전체취소';
              d.cancelBy = '매장';
              saveOrderMeta(orderId, { cancelBy: '매장', canceledAt: new Date().toISOString() });
            } else if (d.status !== '준비' && d.status !== '픽업완료' && d.status !== '완료') {
              d.status = '부분취소';
            }
          });
          if (saved) await showProcessedPopup();
        } else if (act === 'order-memo') {
          const curMeta = getMetaMap()[orderId] || {};
          const initMemo = curMeta.orderMemo !== undefined ? curMeta.orderMemo : (ord.orderMemo || '');
          const nextMemo = await openMemoModal({ title: '메모 관리', initialValue: initMemo, placeholder: '255자까지만 입력 가능합니다.' });
          if (nextMemo !== null) {
            const trimmedMemo = nextMemo.trim();
            saveOrderMeta(orderId, { orderMemo: trimmedMemo });
            ord.orderMemo = trimmedMemo;
            render();
            patchOrderMetaToWorker(orderId, { orderMemo: trimmedMemo });
            await showProcessedPopup();
          }
        } else if (act === 'customer-memo') {
          const cKey = btn.dataset.customerKey;
          const curMap = getCustomerMemos();
          const nextMemo = await openMemoModal({ title: '고객 메모 관리', initialValue: curMap[cKey] || '', placeholder: '255자까지만 입력 가능합니다.' });
          if (nextMemo !== null) {
            saveCustomerMemo(cKey, nextMemo.trim());
            await showProcessedPopup();
          }
        } else if (act === 'print-slip') {
          printSlips([enrichOrder(ord)]);
        } else if (act === 'pickup-talk') {
          const ok = await openActionModal({
            title: '픽업요청톡 재발송',
            message: '픽업요청톡을 발송하시겠습니까?',
            subMessage: '(알림톡 비용이 발생합니다)',
            confirmText: '재발송',
            cancelText: '취소',
            tone: 'amber'
          });
          if (!ok) return;
          const msg = `[${ord.customerName || '고객'}님] 주문하신 공동구매 상품 준비되었습니다. 매장으로 편하게 픽업 와주세요! (${ord.orderId})`;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            try { await navigator.clipboard.writeText(msg); } catch (err) {}
          }
          await showProcessedPopup();
        }
      })();
    });

    els.btnDateToday?.addEventListener('click', () => {
      dateRange = getTodayRange(new Date());
      datePickStep = 0;
      tempRangeStart = null;
      syncDateRangeInputs();
      if (els.dateCalendarPopover) els.dateCalendarPopover.style.display = 'none';
      render();
    });

    els.btnClearBuyer?.addEventListener('click', () => {
      if (els.buyerInput) els.buyerInput.value = '';
      render();
    });

    els.btnSelectCampaign?.addEventListener('click', () => {
      openCampaignPickerModal();
    });

    els.btnReset?.addEventListener('click', () => {
      refreshEls();
      dateRange = getResetRange(new Date());
      calCursor = new Date(dateRange.start.getFullYear(), dateRange.start.getMonth(), 1);
      datePickStep = 0;
      tempRangeStart = null;
      selectedCampaignNames = [];
      syncDateRangeInputs();
      if (els.dateCalendarPopover) els.dateCalendarPopover.style.display = 'none';
      if (els.buyerInput) els.buyerInput.value = '';
      if (els.prodInput) els.prodInput.value = '';
      if (els.campaignInput) els.campaignInput.value = '';
      if (els.deliverySelect) els.deliverySelect.value = '전체';
      if (els.prepaidSelect) els.prepaidSelect.value = '전체';
      if (els.statusSelect) els.statusSelect.value = '전체';
      if (els.onlyMemoCheckbox) els.onlyMemoCheckbox.checked = false;
      render();
    });

    els.btnSearch?.addEventListener('click', () => {
      refreshEls();
      if (els.dateCalendarPopover) els.dateCalendarPopover.style.display = 'none';
      if (!Array.isArray(sourceOrders) || sourceOrders.length === 0) {
        try {
          const localRaw = JSON.parse(localStorage.getItem(LOCAL_ORDERS_KEY) || '[]');
          if (Array.isArray(localRaw) && localRaw.length > 0) {
            sourceOrders = localRaw.slice();
          }
        } catch (e) {}
      }
      render();
    });

    els.groupByCustomer?.addEventListener('change', render);
    els.statusSelect?.addEventListener('change', render);
    els.deliverySelect?.addEventListener('change', render);
    prepaidEl?.addEventListener('change', render);
    els.onlyMemoCheckbox?.addEventListener('change', render);

    els.counters?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-quick-status]');
      if (!btn || !els.statusSelect) return;
      els.statusSelect.value = btn.dataset.quickStatus;
      render();
    });

    els.btnPrintAll?.addEventListener('click', () => printSlips(getFilteredOrders()));
    els.btnExportCsv?.addEventListener('click', () => exportOrdersCsv(getFilteredOrders()));
  }

  function init({ onPersist } = {}) {
    onPersistOrder = onPersist || null;
    bindEvents();
    syncDateRangeInputs();
  }

  function setOrders(orders) {
    if (Array.isArray(orders) && orders.length > 0) {
      sourceOrders = orders.slice();
    } else if (!Array.isArray(sourceOrders) || sourceOrders.length === 0) {
      try {
        const localRaw = JSON.parse(localStorage.getItem(LOCAL_ORDERS_KEY) || '[]');
        sourceOrders = Array.isArray(localRaw) ? localRaw : [];
      } catch (e) {
        sourceOrders = [];
      }
    }
    render();
  }

  return {
    init,
    setOrders,
    render
  };
})();

if (typeof window !== 'undefined') {
  window.AdminOrders = AdminOrders;
}