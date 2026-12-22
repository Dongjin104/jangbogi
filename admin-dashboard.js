import {
  fetchAllOrders,
  updateOrderTransaction
} from './firestore-store.js';

window.AdminDashboard = (() => {
  const STORE_TITLE = '장보기좋은날 동천점';
  const ORDER_META_KEY = 'gonggu_order_admin_meta';
  const ADMIN_MEMBERS_API = 'https://booking-api.dongjin3808.workers.dev/api/admin/members';

  let latestOrders = [];
  let trendPeriod = 'daily';
  let activeTab = 'ops'; // 'ops' | 'sales' | 'activity'

  let rangePickStep = 'idle'; // 'idle' | 'pickingEnd'
  let tempStartYmd = '';
  let calViewYear = new Date().getFullYear();
  let calViewMonth = new Date().getMonth();

  let lookupState = {
    isOpen: false,
    query: '',
    dateMode: 'all', // 'all' | 'today' | 'range'
    startDate: '',
    endDate: '',
    statusFilter: 'all' // 'all' | 'pending' | 'done'
  };

  function won(n) {
    return `${Number(n || 0).toLocaleString('ko-KR')}원`;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toYmd(d) {
    const dt = d instanceof Date ? d : new Date(d);
    if (Number.isNaN(dt.getTime())) return '';
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }

  function formatSlashYmd(ymd) {
    if (!ymd) return '';
    const parts = String(ymd).split('-').map(Number);
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return ymd;
    return `${parts[0]}/${parts[1]}/${parts[2]}`;
  }

  function formatSlashRangeText(sYmd, eYmd) {
    if (sYmd && eYmd) return `${formatSlashYmd(sYmd)} ~ ${formatSlashYmd(eYmd)}`;
    if (sYmd) return `${formatSlashYmd(sYmd)} ~ 종료일 선택`;
    return '기간 선택';
  }

  function toShortDotDate(iso) {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso || '-';
    return `${String(dt.getFullYear()).slice(-2)}.${pad2(dt.getMonth() + 1)}.${pad2(dt.getDate())}. ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
  }

  function formatFullStamp(dt = new Date()) {
    const d = dt instanceof Date ? dt : new Date(dt);
    if (Number.isNaN(d.getTime())) return '';
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} (${days[d.getDay()]}) ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function readOrderMetaMap() {
    try {
      const raw = localStorage.getItem(ORDER_META_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function writeOrderMeta(orderId, patch) {
    if (!orderId) return;
    const all = readOrderMetaMap();
    all[orderId] = { ...(all[orderId] || {}), ...patch };
    try {
      localStorage.setItem(ORDER_META_KEY, JSON.stringify(all));
    } catch (e) {}
  }

  function parseOrderItems(ord) {
    if (Array.isArray(ord && ord.items) && ord.items.length > 0) {
      return ord.items.map((it) => ({ ...it }));
    }
    if (ord && typeof ord.itemsJson === 'string' && ord.itemsJson.trim()) {
      try {
        const parsed = JSON.parse(ord.itemsJson);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((it) => ({ ...it }));
        }
      } catch (e) {}
    }
    return [{
      productId: '',
      productTitle: (ord && ord.itemsSummary) || '주문 상품',
      optionName: '',
      qty: 1,
      price: Number((ord && ord.totalPrice) || 0),
      itemStatus: isCanceledOrder(ord) ? '취소됨' : (isDoneOrder(ord) ? '픽업완료' : '대기')
    }];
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

  function getItemLineAmount(it, allItems = null) {
    if (!it || typeof it !== 'object') return 0;
    if (typeof it.lineTotal === 'number' && Number.isFinite(it.lineTotal)) return it.lineTotal;
    const parsedPrice = parseMoneySafe(it.price);
    const unitPrice = Number.isFinite(parsedPrice) ? Math.max(0, parsedPrice) : 0;
    const parsedQty = Number(it.qty ?? 1);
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

  function isItemCanceled(it) {
    const s = String((it && it.itemStatus) || '').trim();
    return s === '취소됨' || s === '취소' || s === '매장취소' || s === '고객취소';
  }

  function isItemPicked(it) {
    const s = String((it && it.itemStatus) || '').trim();
    return s === '픽업완료' || s === '완료';
  }

  function buildSummaryFromItems(items) {
    return (Array.isArray(items) ? items : []).map((it) => {
      const title = it.productTitle || it.name || '상품';
      const opt = it.optionName ? `(${it.optionName})` : '';
      const qty = Number(it.qty || 1);
      const tag = isItemCanceled(it) ? ' [취소됨]' : '';
      return `${title}${opt} x ${qty}개${tag}`;
    }).join(', ');
  }

  function calcActiveTotal(items) {
    return items.reduce((sum, it) => {
      if (isItemCanceled(it)) return sum;
      return sum + getItemLineAmount(it, items);
    }, 0);
  }

  function getOrderDateYmd(ord) {
    const items = parseOrderItems(ord);
    const first = items[0];
    if (first && first.dateId) return String(first.dateId).slice(0, 10);
    return toYmd((ord && ord.createdAt) || new Date());
  }

  function isCanceledOrder(ord) {
    const st = String((ord && ord.status) || '').trim();
    return st === '전체취소' || st === '취소' || st === '취소됨' || st === '매장취소' || st === '취소(고객)';
  }

  function isDoneOrder(ord) {
    const st = String((ord && ord.status) || '').trim();
    return st === '픽업완료' || st === '완료';
  }

  function isPrepOrder(ord) {
    const st = String((ord && ord.status) || '').trim();
    return st === '준비';
  }

  function isPendingOrder(ord) {
    const st = String((ord && ord.status) || '').trim();
    return st === '주문접수' || st === '주문대기' || st === '대기' || st === '미확인' || st === '부분취소';
  }

  function getOrderItemsText(ord) {
    const items = parseOrderItems(ord);
    if (items.length > 0) {
      const first = items[0];
      const title = first.productTitle || first.name || '상품';
      const opt = first.optionName ? ` [${first.optionName}]` : '';
      const extra = items.length > 1 ? ` 외 ${items.length - 1}건` : '';
      return `${title}${opt}${extra}`;
    }
    return (ord && ord.itemsSummary) || '주문 상품';
  }

  function getStoredCampaigns() {
    if (Array.isArray(window.campaigns) && window.campaigns.length > 0) {
      return window.campaigns.filter((c) => String(c?.status || 'ACTIVE').toUpperCase() !== 'ENDED');
    }
    const candidates = ['gonggu_campaigns', 'admin_campaigns', 'campaigns', 'gonggu_deals'];
    for (let i = 0; i < candidates.length; i++) {
      try {
        const raw = localStorage.getItem(candidates[i]);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch (e) {}
    }
    return [];
  }

  function buildCampaignCards(orders) {
    const today = new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const stored = getStoredCampaigns();

    if (stored.length > 0) {
      return stored.slice(0, 6).map((c, idx) => {
        const ymd = String((c && (c.dateId || c.pickupDate)) || toYmd(new Date(Date.now() + (idx + 2) * 86400000))).slice(0, 10);
        const dt = new Date(`${ymd}T00:00:00`);
        const diffDays = Number.isNaN(dt.getTime()) ? idx + 1 : Math.max(0, Math.round((dt - todayStart) / 86400000));
        const matchedOrders = orders.filter((o) => !isCanceledOrder(o) && getOrderDateYmd(o) === ymd);
        const amt = matchedOrders.reduce((s, o) => s + Number((o && o.totalPrice) || 0), 0);
        return {
          id: (c && c.id) || `camp_${idx}`,
          name: (c && (c.title || c.name)) || `${ymd} 픽업`,
          dDayText: `D-${diffDays}`,
          orderCount: matchedOrders.length,
          amount: amt,
          url: (c && c.url) || `${location.origin}${location.pathname.replace(/admin\.html.*$/i, '')}?date=${encodeURIComponent(ymd)}`
        };
      });
    }

    const grouped = new Map();
    orders.forEach((o) => {
      const ymd = getOrderDateYmd(o) || toYmd(today);
      if (!grouped.has(ymd)) grouped.set(ymd, { ymd, count: 0, amt: 0 });
      const g = grouped.get(ymd);
      if (!isCanceledOrder(o)) {
        g.count += 1;
        g.amt += Number((o && o.totalPrice) || 0);
      }
    });

    if (grouped.size === 0) grouped.set(toYmd(today), { ymd: toYmd(today), count: 0, amt: 0 });

    return Array.from(grouped.values()).slice(0, 5).map((g, idx) => {
      const dt = new Date(`${g.ymd}T00:00:00`);
      const diffDays = Number.isNaN(dt.getTime()) ? idx + 1 : Math.max(0, Math.round((dt - todayStart) / 86400000));
      const parts = g.ymd.split('-');
      const label = parts.length === 3 ? `${Number(parts[1])}월${Number(parts[2])}일 픽업` : `${g.ymd} 픽업`;
      return {
        id: `camp_${g.ymd}`,
        name: label,
        dDayText: `D-${diffDays}`,
        orderCount: g.count,
        amount: g.amt,
        url: `${location.origin}${location.pathname.replace(/admin\.html.*$/i, '')}?date=${encodeURIComponent(g.ymd)}`
      };
    });
  }

  function buildTrendSeries(orders, period) {
    const now = new Date();
    const buckets = [];

    if (period === 'weekly') {
      for (let i = 6; i >= 0; i--) {
        const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i * 7);
        const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6);
        buckets.push({
          label: `${pad2(start.getMonth() + 1)}/${pad2(start.getDate())}`,
          match: (ymd) => ymd >= toYmd(start) && ymd <= toYmd(end),
          sales: 0,
          count: 0
        });
      }
    } else if (period === 'monthly') {
      for (let i = 6; i >= 0; i--) {
        const m = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const ym = `${m.getFullYear()}-${pad2(m.getMonth() + 1)}`;
        buckets.push({
          label: `${m.getMonth() + 1}월`,
          match: (ymd) => ymd.startsWith(ym),
          sales: 0,
          count: 0
        });
      }
    } else {
      for (let i = 13; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const ymd = toYmd(d);
        buckets.push({
          label: `${d.getMonth() + 1}/${d.getDate()}`,
          match: (targetYmd) => targetYmd === ymd,
          sales: 0,
          count: 0
        });
      }
    }

    orders.forEach((o) => {
      if (isCanceledOrder(o)) return;
      const ymd = toYmd((o && o.createdAt) || new Date());
      const amt = Number((o && o.totalPrice) || 0);
      buckets.forEach((b) => {
        if (b.match(ymd)) {
          b.sales += amt;
          b.count += 1;
        }
      });
    });

    return buckets;
  }

  function renderSalesLineSvg(points) {
    const w = 340, h = 136, padL = 42, padR = 14, padT = 14, padB = 24;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const maxVal = Math.max(10000, ...points.map((p) => p.sales));

    const coords = points.map((p, idx) => {
      const x = padL + (points.length === 1 ? plotW / 2 : (idx / (points.length - 1)) * plotW);
      const y = padT + plotH - (Number(p.sales || 0) / maxVal) * plotH;
      return { x, y, label: p.label, val: p.sales };
    });

    const polylinePts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const gridYs = [0, 0.5, 1].map((ratio) => padT + plotH * (1 - ratio));

    return `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%; height:auto; display:block; overflow:visible;">
        ${gridYs.map((gy, idx) => {
          const tickAmt = Math.round((maxVal * (1 - idx * 0.5)) / 10000);
          return `
            <line x1="${padL}" y1="${gy.toFixed(1)}" x2="${w - padR}" y2="${gy.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3 3" />
            <text x="${padL - 6}" y="${(gy + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#64748b">${tickAmt}만</text>
          `;
        }).join('')}
        <polyline fill="none" stroke="#0f766e" stroke-width="2.4" points="${polylinePts}" />
        ${coords.map((c) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.3" fill="#0f766e" />`).join('')}
        ${coords.filter((_, i) => i % Math.max(1, Math.floor(coords.length / 6)) === 0 || i === coords.length - 1).map((c) => `
          <text x="${c.x.toFixed(1)}" y="${h - 5}" text-anchor="middle" font-size="9" fill="#64748b">${c.label}</text>
        `).join('')}
      </svg>
    `;
  }

  function renderOrderBarSvg(points) {
    const w = 340, h = 136, padL = 32, padR = 14, padT = 14, padB = 24;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const maxCount = Math.max(5, ...points.map((p) => p.count));
    const slotW = plotW / Math.max(1, points.length);
    const barW = Math.max(6, Math.min(18, slotW * 0.56));

    return `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%; height:auto; display:block; overflow:visible;">
        <line x1="${padL}" y1="${padT}" x2="${w - padR}" y2="${padT}" stroke="#e2e8f0" stroke-dasharray="3 3" />
        <line x1="${padL}" y1="${padT + plotH / 2}" x2="${w - padR}" y2="${padT + plotH / 2}" stroke="#e2e8f0" stroke-dasharray="3 3" />
        <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="#cbd5e1" />
        <text x="${padL - 6}" y="${padT + 3}" text-anchor="end" font-size="9" fill="#64748b">${maxCount}</text>
        <text x="${padL - 6}" y="${padT + plotH / 2 + 3}" text-anchor="end" font-size="9" fill="#64748b">${Math.round(maxCount / 2)}</text>
        <text x="${padL - 6}" y="${padT + plotH + 3}" text-anchor="end" font-size="9" fill="#64748b">0</text>
        ${points.map((p, idx) => {
          const bh = (Number(p.count || 0) / maxCount) * plotH;
          const x = padL + idx * slotW + (slotW - barW) / 2;
          const y = padT + plotH - bh;
          return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, bh).toFixed(1)}" rx="3" fill="#0f172a" />`;
        }).join('')}
        ${points.filter((_, i) => i % Math.max(1, Math.floor(points.length / 6)) === 0 || i === points.length - 1).map((p) => {
          const origIdx = points.indexOf(p);
          const cx = padL + origIdx * slotW + slotW / 2;
          return `<text x="${cx.toFixed(1)}" y="${h - 5}" text-anchor="middle" font-size="9" fill="#64748b">${p.label}</text>`;
        }).join('')}
      </svg>
    `;
  }

  function findContentHost() {
    const candidates = [
      document.querySelector('main.admin-main-body'),
      document.querySelector('main'),
      document.getElementById('appMain'),
      document.querySelector('.admin-main'),
      document.querySelector('.app-content'),
      document.querySelector('.content-area')
    ].filter(Boolean);

    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      const rect = el.getBoundingClientRect();
      if (rect.width > 120 && rect.height > 120) return el;
    }

    const headerEl = document.querySelector('header, .topbar, .admin-header');
    if (headerEl && headerEl.parentElement) return headerEl.parentElement;
    return document.body;
  }

  function placeDashboardBelowHeader(container, host) {
    if (!container || !host) return;
    const headerEl =
      host.querySelector(':scope > header, :scope > .topbar, :scope > .admin-header') ||
      document.querySelector('header, .topbar, .admin-header');

    if (headerEl && headerEl.parentElement === host) {
      if (container.parentElement !== host || container.previousElementSibling !== headerEl) {
        headerEl.insertAdjacentElement('afterend', container);
      }
      return;
    }

    if (container.parentElement !== host) {
      host.prepend(container);
    }
  }

  function ensureDashboardContainer() {
    let container = document.getElementById('view-dashboard');
    const host = findContentHost();

    if (!container) {
      container = document.createElement('section');
      container.id = 'view-dashboard';
      container.className = 'admin-view-section dash-active';
      placeDashboardBelowHeader(container, host);
    } else {
      placeDashboardBelowHeader(container, host);
    }

    let anc = container.parentElement;
    while (anc && anc !== document.body && anc !== document.documentElement) {
      anc.classList.remove('hidden');
      const st = window.getComputedStyle(anc);
      if (st.display === 'none') {
        anc.style.setProperty('display', 'block', 'important');
      }
      anc = anc.parentElement;
    }

    const hashKey = String(window.location.hash || '').replace(/^#/, '').trim();
    const activeViewKey =
      (typeof currentActiveAdminView === 'string' && currentActiveAdminView.trim()) ||
      hashKey ||
      'dashboard';
    const shouldKeepDashboardVisible =
      activeViewKey === 'dashboard' || !document.getElementById(`view-${activeViewKey}`);

    if (shouldKeepDashboardVisible) {
      container.classList.remove('hidden');
      container.classList.add('dash-active');
      if (container.style.getPropertyValue('display') !== 'block') {
        container.style.setProperty('display', 'block', 'important');
      }
      if (container.style.getPropertyValue('visibility') !== 'visible') {
        container.style.setProperty('visibility', 'visible', 'important');
      }
      if (container.style.getPropertyValue('opacity') !== '1') {
        container.style.setProperty('opacity', '1', 'important');
      }
      if (container.style.getPropertyValue('width') !== '100%') {
        container.style.setProperty('width', '100%', 'important');
      }
      if (container.style.getPropertyValue('min-height') !== '600px') {
        container.style.setProperty('min-height', '600px', 'important');
      }
    }

    return container;
  }

  function injectDashboardStyles() {
    const styleId = 'd2-admin-dashboard-styles';
    let styleEl = document.getElementById(styleId);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }

    styleEl.textContent = `
    .d2-shell {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 12px;
      max-width: 680px;
      margin: 0 auto;
      box-sizing: border-box;
      color: #181412;
    }
    .d2-topbar {
      background: linear-gradient(160deg, #161311 0%, #1d1815 65%, #282019 100%);
      color: #fbf8f3;
      border: 1px solid rgba(251, 248, 243, 0.13);
      border-radius: 18px;
      padding: 15px;
      box-shadow: 0 18px 40px -22px rgba(24, 20, 18, 0.35);
    }
    .d2-topbar-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 12px;
    }
    .d2-brand-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .d2-title {
      margin: 0;
      font-size: 16px;
      font-weight: 800;
      color: #fbf8f3;
      letter-spacing: -0.02em;
    }
    .d2-date-chip {
      font-size: 11px;
      font-weight: 700;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(184, 131, 58, 0.2);
      border: 1px solid rgba(228, 183, 117, 0.35);
      color: #e4b775;
    }
    .d2-guide-btn {
      padding: 5px 11px;
      border-radius: 9px;
      border: 1px solid rgba(251, 248, 243, 0.18);
      background: rgba(251, 248, 243, 0.08);
      color: #e6dbd0;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
    }
    .d2-guide-btn:hover {
      border-color: rgba(228, 183, 117, 0.5);
      color: #fbf8f3;
    }
    .d2-pulse-strip {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
    }
    .d2-pulse-cell {
      background: #221d1a;
      border: 1px solid rgba(251, 248, 243, 0.12);
      border-radius: 12px;
      padding: 10px 8px;
      text-align: left;
      cursor: pointer;
      color: #fbf8f3;
      transition: border-color 0.15s ease, transform 0.12s ease;
    }
    .d2-pulse-cell:hover {
      border-color: rgba(228, 183, 117, 0.45);
    }
    .d2-pulse-k {
      font-size: 11px;
      color: #c2b5a8;
      margin-bottom: 4px;
    }
    .d2-pulse-v {
      font-size: 14px;
      font-weight: 800;
      color: #fbf8f3;
    }
    .d2-pulse-v.mint { color: #e4b775; }
    .d2-pulse-v.alert { color: #f3a86b; }

    .d2-quick-lookup-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      background: #fcfaf6;
      border: 1px solid rgba(24, 20, 18, 0.12);
      border-radius: 14px;
      padding: 8px 10px;
      box-shadow: 0 8px 24px -18px rgba(24, 20, 18, 0.14);
    }
    .d2-ql-input {
      flex: 1;
      min-width: 0;
      border: none;
      outline: none;
      font-size: 14px;
      color: #181412;
      background: transparent;
    }
    .d2-ql-input::placeholder {
      color: #988c80;
    }
    .d2-ql-btn {
      height: 34px;
      padding: 0 15px;
      border-radius: 10px;
      border: none;
      background: linear-gradient(135deg, #b8833a 0%, #9d6c29 100%);
      color: #ffffff;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
      white-space: nowrap;
    }
    .d2-ql-btn:hover {
      filter: brightness(1.04);
    }

    .d2-tab-bar {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
      background: #ece5d8;
      border: 1px solid rgba(24, 20, 18, 0.08);
      padding: 4px;
      border-radius: 13px;
    }
    .d2-tab-btn {
      height: 34px;
      border: none;
      border-radius: 9px;
      background: transparent;
      color: #665c53;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .d2-tab-btn.active {
      background: #fcfaf6;
      color: #181412;
      box-shadow: 0 2px 8px rgba(24, 20, 18, 0.08);
    }
    .d2-tab-pane { display: none; }
    .d2-tab-pane.active {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .d2-panel {
      background: #fcfaf6;
      border: 1px solid rgba(24, 20, 18, 0.11);
      border-radius: 18px;
      padding: 15px;
      box-sizing: border-box;
      box-shadow: 0 10px 28px -18px rgba(24, 20, 18, 0.14);
    }
    .d2-panel-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 10px;
    }
    .d2-panel-title {
      margin: 0;
      font-size: 14px;
      font-weight: 800;
      color: #181412;
      letter-spacing: -0.015em;
    }
    .d2-link-btn {
      border: none;
      background: transparent;
      color: #9d6c29;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      padding: 0;
    }
    .d2-link-btn:hover {
      text-decoration: underline;
    }
    .d2-nav-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
    }
    .d2-nav-tile {
      height: 40px;
      border-radius: 11px;
      border: 1px solid rgba(24, 20, 18, 0.1);
      background: #f7f3eb;
      color: #2b241f;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      transition: border-color 0.15s ease, background-color 0.15s ease;
    }
    .d2-nav-tile:hover {
      background: #f2eadc;
      border-color: #b8833a;
      color: #181412;
    }

    .d2-row-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 0;
      border-top: 1px solid rgba(24, 20, 18, 0.08);
      cursor: pointer;
    }
    .d2-row-item:first-of-type {
      border-top: none;
      padding-top: 2px;
    }
    .d2-row-main { min-width: 0; flex: 1; }
    .d2-row-title-line {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-bottom: 3px;
    }
    .d2-dday {
      font-size: 10px;
      font-weight: 800;
      padding: 2px 7px;
      border-radius: 6px;
      background: rgba(184, 131, 58, 0.15);
      border: 1px solid rgba(184, 131, 58, 0.28);
      color: #9d6c29;
    }
    .d2-row-title {
      font-size: 13px;
      font-weight: 700;
      color: #181412;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .d2-row-sub {
      font-size: 12px;
      color: #665c53;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .d2-row-actions {
      display: flex;
      gap: 6px;
      flex-shrink: 0;
    }
    .d2-mini-btn {
      height: 28px;
      padding: 0 10px;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
    }
    .d2-mini-btn.ghost {
      border: 1px solid rgba(24, 20, 18, 0.14);
      background: #fcfaf6;
      color: #4a4139;
    }
    .d2-mini-btn.ghost:hover {
      border-color: #b8833a;
      background: #f7f3eb;
    }
    .d2-mini-btn.dark {
      border: none;
      background: #181412;
      color: #fbf8f3;
    }
    .d2-mini-btn.dark:hover {
      background: #2c241f;
    }
    .d2-row-right { text-align: right; flex-shrink: 0; }
    .d2-row-amt { font-size: 13px; font-weight: 800; color: #181412; }
    .d2-row-time { font-size: 11px; color: #988c80; margin-top: 2px; }

    .d2-metric-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .d2-metric-box {
      background: #f7f3eb;
      border: 1px solid rgba(24, 20, 18, 0.09);
      border-radius: 12px;
      padding: 10px 12px;
    }
    .d2-metric-k { font-size: 11px; color: #665c53; margin-bottom: 4px; }
    .d2-metric-v { font-size: 15px; font-weight: 800; color: #181412; }
    .d2-period-pills { display: flex; gap: 4px; }
    .d2-pill-btn {
      height: 26px;
      padding: 0 9px;
      border-radius: 999px;
      border: 1px solid rgba(24, 20, 18, 0.14);
      background: #fcfaf6;
      color: #665c53;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
    }
    .d2-pill-btn.active {
      background: #181412;
      color: #fbf8f3;
      border-color: #181412;
    }
    .d2-chart-label { font-size: 11px; font-weight: 700; margin: 8px 0 4px; }
    .d2-chart-label.teal { color: #9d6c29; }
    .d2-chart-label.slate { color: #665c53; }

    .d2-cta-btn {
      width: 100%;
      height: 44px;
      border-radius: 13px;
      background: linear-gradient(135deg, #181412 0%, #2c241f 100%);
      color: #fbf8f3;
      border: 1px solid rgba(228, 183, 117, 0.25);
      font-size: 13px;
      font-weight: 800;
      cursor: pointer;
      box-shadow: 0 12px 24px -14px rgba(24, 20, 18, 0.45);
    }
    .d2-cta-btn:hover {
      filter: brightness(1.06);
    }
    .d2-footer {
      text-align: center;
      font-size: 11px;
      color: #988c80;
      line-height: 1.5;
      padding: 4px 0 12px;
    }

    /* 고객 주문 조회 모달 */
    .ql-modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 9999;
      background: rgba(24, 20, 18, 0.62);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12px;
      box-sizing: border-box;
    }
    .ql-modal-sheet {
      width: 100%;
      max-width: 560px;
      max-height: 90vh;
      background: #f4efe6;
      border: 1px solid rgba(24, 20, 18, 0.14);
      border-radius: 20px;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      box-shadow: 0 24px 60px rgba(24, 20, 18, 0.34);
    }
    .ql-sheet-header {
      background: linear-gradient(160deg, #161311 0%, #241d18 100%);
      color: #fbf8f3;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .ql-header-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .ql-header-title-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .ql-store-tag {
      font-size: 11px;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(251, 248, 243, 0.12);
      color: #e6dbd0;
    }
    .ql-header-title {
      margin: 0;
      font-size: 15px;
      font-weight: 800;
      color: #fbf8f3;
    }
    .ql-count-pill {
      font-size: 11px;
      font-weight: 800;
      padding: 2px 9px;
      border-radius: 999px;
      background: #b8833a;
      color: #ffffff;
    }
    .ql-close-btn {
      width: 30px;
      height: 30px;
      border-radius: 8px;
      border: 1px solid rgba(251, 248, 243, 0.2);
      background: rgba(251, 248, 243, 0.08);
      color: #fbf8f3;
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
    }
    .ql-search-row {
      display: flex;
      gap: 6px;
    }
    .ql-modal-input {
      flex: 1;
      min-width: 0;
      height: 36px;
      padding: 0 12px;
      border-radius: 10px;
      border: 1px solid rgba(24, 20, 18, 0.16);
      background: #fcfaf6;
      color: #181412;
      font-size: 13px;
      outline: none;
    }
    .ql-clear-btn {
      height: 36px;
      padding: 0 12px;
      border-radius: 10px;
      border: 1px solid rgba(251, 248, 243, 0.22);
      background: rgba(251, 248, 243, 0.12);
      color: #fbf8f3;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
    }
    .ql-filter-strip {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .ql-chip-btn {
      height: 28px;
      padding: 0 10px;
      border-radius: 8px;
      border: 1px solid rgba(251, 248, 243, 0.2);
      background: rgba(251, 248, 243, 0.08);
      color: #e6dbd0;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
    }
    .ql-chip-btn.is-active {
      background: #b8833a;
      border-color: #e4b775;
      color: #ffffff;
    }
    .ql-status-seg {
      display: inline-flex;
      border-radius: 8px;
      overflow: hidden;
      border: 1px solid rgba(251, 248, 243, 0.2);
      margin-left: auto;
    }
    .ql-seg-btn {
      height: 28px;
      padding: 0 9px;
      border: none;
      background: rgba(251, 248, 243, 0.08);
      color: #e6dbd0;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
    }
    .ql-seg-btn.is-active {
      background: #fcfaf6;
      color: #181412;
    }
    .ql-list-scroll {
      flex: 1;
      overflow-y: auto;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .ql-customer-group {
      background: #fcfaf6;
      border: 1px solid rgba(24, 20, 18, 0.12);
      border-radius: 16px;
      padding: 14px;
    }
    .ql-cust-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 4px;
    }
    .ql-cust-name-row {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .ql-cust-name {
      font-size: 15px;
      font-weight: 800;
      color: #181412;
    }
    .ql-order-cnt-badge {
      font-size: 11px;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 999px;
      background: #f0e8da;
      color: #574c43;
    }
    .ql-cust-memo-btn {
      height: 26px;
      padding: 0 9px;
      border-radius: 8px;
      border: 1px solid rgba(24, 20, 18, 0.14);
      background: #ffffff;
      color: #3d352e;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
    }
    .ql-cust-phone {
      font-size: 12px;
      color: #665c53;
      margin-bottom: 4px;
    }
    .ql-cust-pickup-line {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: #3d352e;
      margin-bottom: 10px;
      flex-wrap: wrap;
    }
    .ql-cust-pickup-date {
      font-weight: 800;
      color: #9d6c29;
    }
    .ql-event-chip {
      font-size: 10px;
      font-weight: 700;
      padding: 1px 6px;
      border-radius: 6px;
      background: rgba(184, 131, 58, 0.15);
      color: #9d6c29;
    }
    .ql-cust-summary-box {
      background: #f7f3eb;
      border: 1px solid rgba(24, 20, 18, 0.09);
      border-radius: 12px;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .ql-stat-counts {
      display: flex;
      gap: 8px;
      font-size: 11px;
      font-weight: 700;
      flex-wrap: wrap;
    }
    .ql-stat-counts .st-wait { color: #665c53; }
    .ql-stat-counts .st-prep { color: #9d6c29; }
    .ql-stat-counts .st-done { color: #3b6e4c; }
    .ql-stat-counts .st-cancel { color: #a8382b; }
    .ql-sum-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12.5px;
    }
    .ql-sum-label { color: #665c53; font-weight: 700; }
    .ql-sum-val { color: #181412; font-weight: 800; }
    .ql-sum-val.remain { color: #b86825; font-size: 13.5px; }

    .ql-single-order {
      background: #ffffff;
      border: 1px solid rgba(24, 20, 18, 0.1);
      border-radius: 14px;
      padding: 12px;
      margin-top: 10px;
      box-shadow: 0 2px 8px rgba(24, 20, 18, 0.04);
    }
    .ql-single-order.is-done {
      border-color: rgba(59, 110, 76, 0.35);
      background: #fcfdfb;
    }
    .ql-single-order.is-prep {
      border-color: rgba(184, 131, 58, 0.45);
    }
    .ql-single-order.is-cancel {
      opacity: 0.72;
      background: #f7f3eb;
    }
    .ql-ord-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 8px;
    }
    .ql-ord-title-wrap {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .ql-ord-num {
      font-size: 13px;
      font-weight: 800;
      color: #181412;
    }
    .ql-ord-badge {
      font-size: 11px;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 999px;
    }
    .ql-ord-badge.wait { background: #f0e8da; color: #574c43; }
    .ql-ord-badge.prep { background: rgba(184, 131, 58, 0.16); color: #9d6c29; }
    .ql-ord-badge.done { background: rgba(59, 110, 76, 0.15); color: #3b6e4c; }
    .ql-ord-badge.cancel { background: rgba(168, 56, 43, 0.14); color: #a8382b; }
    .ql-ord-time {
      font-size: 11px;
      color: #7c7065;
      white-space: nowrap;
    }
    .ql-sub-action-row {
      display: flex;
      gap: 6px;
      margin-bottom: 8px;
      flex-wrap: wrap;
    }
    .ql-sub-btn {
      height: 26px;
      padding: 0 9px;
      border-radius: 8px;
      border: 1px solid rgba(24, 20, 18, 0.14);
      background: #fcfaf6;
      color: #3d352e;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
    }
    .ql-kv-grid {
      display: grid;
      grid-template-columns: 74px 1fr;
      gap: 4px 8px;
      font-size: 12px;
      padding: 8px 10px;
      background: #f7f3eb;
      border-radius: 10px;
      margin-bottom: 10px;
      align-items: center;
    }
    .ql-kv-k {
      color: #665c53;
      font-weight: 600;
    }
    .ql-kv-v {
      color: #181412;
      font-weight: 700;
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      word-break: keep-all;
    }
    .ql-items-sec-title {
      font-size: 12px;
      font-weight: 800;
      color: #2b241f;
      margin-bottom: 6px;
    }
    .ql-item-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .ql-item-line {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 8px 10px;
      border: 1px solid rgba(24, 20, 18, 0.1);
      border-radius: 10px;
      background: #fcfaf6;
    }
    .ql-item-text {
      font-size: 12.5px;
      line-height: 1.45;
      font-weight: 600;
      color: #181412;
      word-break: keep-all;
      overflow-wrap: break-word;
    }
    .ql-item-text.is-canceled {
      text-decoration: line-through;
      color: #988c80;
    }
    .ql-item-tags {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      margin-left: 4px;
      vertical-align: middle;
    }
    .ql-item-tag-done {
      display: inline-flex;
      align-items: center;
      height: 18px;
      padding: 0 6px;
      border-radius: 6px;
      font-size: 10.5px;
      font-weight: 700;
      background: rgba(59, 110, 76, 0.15);
      color: #3b6e4c;
    }
    .ql-item-tag-cancel {
      display: inline-flex;
      align-items: center;
      height: 18px;
      padding: 0 6px;
      border-radius: 6px;
      font-size: 10.5px;
      font-weight: 700;
      background: rgba(168, 56, 43, 0.14);
      color: #a8382b;
    }
    .ql-item-btns {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 6px;
      flex-wrap: wrap;
    }
    .ql-prepay-btn {
      height: 26px;
      padding: 0 10px;
      border: 1px solid rgba(184, 131, 58, 0.35);
      background: rgba(184, 131, 58, 0.12);
      color: #8c5d1f;
      font-size: 11px;
      cursor: pointer;
    }
    .ql-prepay-btn.is-paid {
      border-color: rgba(59, 110, 76, 0.35);
      background: rgba(59, 110, 76, 0.14);
      color: #3b6e4c;
    }
    .ql-main-btn,
    .ql-item-cancel-btn,
    .ql-prepay-btn {
      border-radius: 9px;
      font-weight: 600;
      letter-spacing: -0.01em;
      transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease, transform 0.08s ease;
    }
    .ql-main-btn:active,
    .ql-item-cancel-btn:active,
    .ql-prepay-btn:active {
      transform: scale(0.98);
    }
    #dashQuickLookupModal .ql-main-btn[data-ql-act="confirmOrder"],
    #dashQuickLookupModal .ql-main-btn[data-ql-act="pickupOrder"],
    #dashQuickLookupModal .ql-main-btn[data-ql-act="completePickup"],
    #dashQuickLookupModal .ql-item-btns button[data-ql-act="pickItem"] {
      background: #e8f5ee !important;
      border: 1px solid #2e7d5b !important;
      color: #1b5e40 !important;
      font-weight: 700 !important;
      border-radius: 9px !important;
    }
    #dashQuickLookupModal .ql-main-btn[data-ql-act="confirmOrder"]:hover,
    #dashQuickLookupModal .ql-main-btn[data-ql-act="pickupOrder"]:hover,
    #dashQuickLookupModal .ql-main-btn[data-ql-act="completePickup"]:hover,
    #dashQuickLookupModal .ql-item-btns button[data-ql-act="pickItem"]:hover {
      background: #d7ede1 !important;
    }
    #dashQuickLookupModal .ql-main-btn[data-ql-act="cancelOrder"],
    #dashQuickLookupModal .ql-main-btn[data-ql-act="revertPickup"],
    #dashQuickLookupModal .ql-main-btn[data-ql-act="restoreOrder"],
    #dashQuickLookupModal .ql-item-cancel-btn,
    #dashQuickLookupModal .ql-item-restore-btn,
    #dashQuickLookupModal .ql-item-btns button[data-ql-act="askCancelItem"],
    #dashQuickLookupModal .ql-item-btns button[data-ql-act="unpickItem"] {
      background: #fdf0ef !important;
      border: 1px solid #c94a4a !important;
      color: #9e2a2b !important;
      font-weight: 700 !important;
      border-radius: 9px !important;
    }
    #dashQuickLookupModal .ql-main-btn[data-ql-act="cancelOrder"]:hover,
    #dashQuickLookupModal .ql-main-btn[data-ql-act="revertPickup"]:hover,
    #dashQuickLookupModal .ql-main-btn[data-ql-act="restoreOrder"]:hover,
    #dashQuickLookupModal .ql-item-cancel-btn:hover,
    #dashQuickLookupModal .ql-item-restore-btn:hover,
    #dashQuickLookupModal .ql-item-btns button[data-ql-act="askCancelItem"]:hover,
    #dashQuickLookupModal .ql-item-btns button[data-ql-act="unpickItem"]:hover {
      background: #fae0de !important;
    }
    #dashQuickLookupModal .ql-prepay-btn,
    #dashQuickLookupModal .ql-item-btns button[data-ql-act="toggleItemPrepay"] {
      background: #f4f5f7 !important;
      border: 1px solid #b8c2cc !important;
      color: #334e68 !important;
      font-weight: 600 !important;
      border-radius: 9px !important;
    }
    #dashQuickLookupModal .ql-prepay-btn:hover,
    #dashQuickLookupModal .ql-item-btns button[data-ql-act="toggleItemPrepay"]:hover {
      background: #e6ebf0 !important;
    }
    #dashQuickLookupModal button:active {
      transform: scale(0.98);
    }
    .ql-item-pick-btn {
      height: 26px;
      padding: 0 10px;
      border-radius: 8px;
      border: 1px solid rgba(157, 108, 41, 0.35);
      background: rgba(184, 131, 58, 0.14);
      color: #8c5d1f;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
    }
    .ql-item-cancel-btn {
      height: 26px;
      padding: 0 10px;
      border-radius: 8px;
      border: 1px solid rgba(184, 104, 37, 0.35);
      background: rgba(184, 104, 37, 0.1);
      color: #9e5318;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
    }
    .ql-item-restore-btn {
      height: 26px;
      padding: 0 10px;
      border-radius: 8px;
      border: 1px solid rgba(24, 20, 18, 0.14);
      background: #f7f3eb;
      color: #3d352e;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
    }
    .ql-main-actions {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
      margin-top: 10px;
    }
    .ql-main-btn {
      height: 34px;
      border-radius: 10px;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
    }
    .ql-main-btn.blue-outline {
      border: 1px solid rgba(157, 108, 41, 0.45);
      background: rgba(184, 131, 58, 0.12);
      color: #8c5d1f;
    }
    .ql-main-btn.amber-outline {
      border: 1px solid rgba(184, 104, 37, 0.4);
      background: rgba(184, 104, 37, 0.1);
      color: #9e5318;
    }
    .ql-main-btn.green-soft {
      border: 1px solid rgba(59, 110, 76, 0.38);
      background: rgba(59, 110, 76, 0.12);
      color: #3b6e4c;
    }
    .ql-confirm-backdrop,
    #qlPartialCancelPopup {
      position: fixed !important;
      inset: 0 !important;
      z-index: 10050 !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      background: rgba(24, 20, 18, 0.65) !important;
      backdrop-filter: blur(3px);
      padding: 18px !important;
      box-sizing: border-box !important;
    }
    .ql-confirm-box {
      width: 100%;
      max-width: 370px;
      background: #fcfaf6;
      border: 1px solid rgba(24, 20, 18, 0.14);
      border-radius: 20px;
      overflow: hidden;
      box-shadow: 0 24px 60px rgba(24, 20, 18, 0.38);
      box-sizing: border-box;
    }
    .ql-confirm-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 14px 18px;
      background: #161311;
      color: #fbf8f3;
      font-size: 14px;
      font-weight: 800;
      letter-spacing: -0.01em;
    }
    .ql-confirm-head button,
    .ql-confirm-head .ql-close-btn {
      width: 28px;
      height: 28px;
      border-radius: 8px;
      border: 1px solid rgba(251, 248, 243, 0.18);
      background: rgba(251, 248, 243, 0.08);
      color: #e6dbd0;
      font-size: 15px;
      line-height: 1;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .ql-confirm-body {
      padding: 18px 18px 14px;
      font-size: 13.5px;
      line-height: 1.55;
      color: #3d352e;
      font-weight: 600;
      word-break: keep-all;
      background: #f7f3eb;
      margin: 14px 16px 0;
      border-radius: 12px;
      border: 1px solid rgba(24, 20, 18, 0.1);
    }
    .ql-confirm-btns {
      display: grid;
      grid-template-columns: 1fr 1.15fr;
      gap: 10px;
      padding: 16px;
      background: #fcfaf6;
    }
    .ql-confirm-btns button {
      height: 40px;
      border-radius: 11px;
      font-size: 13px;
      font-weight: 800;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .ql-confirm-btns button:first-child {
      border: 1px solid rgba(24, 20, 18, 0.16);
      background: #ffffff;
      color: #574c43;
    }
    .ql-confirm-btns button:first-child:hover {
      background: #f2eadc;
      color: #181412;
    }
    .ql-confirm-btns button:last-child {
      border: none;
      background: linear-gradient(135deg, #b86825 0%, #9e3b2b 100%);
      color: #ffffff;
      box-shadow: 0 6px 16px rgba(158, 59, 43, 0.25);
    }
    .ql-confirm-btns button:last-child:hover {
      filter: brightness(1.05);
    }
    #qlDepositorModal {
      position: fixed !important;
      inset: 0 !important;
      z-index: 10060 !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      background: rgba(24, 20, 18, 0.65) !important;
      backdrop-filter: blur(3px);
      padding: 18px !important;
      box-sizing: border-box !important;
    }
    .ql-dep-box {
      width: 100%;
      max-width: 370px;
      background: #fcfaf6;
      border: 1px solid rgba(24, 20, 18, 0.14);
      border-radius: 20px;
      overflow: hidden;
      box-shadow: 0 24px 60px rgba(24, 20, 18, 0.38);
      box-sizing: border-box;
    }
    .ql-dep-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 14px 18px;
      background: #161311;
      color: #fbf8f3;
      font-size: 14px;
      font-weight: 800;
    }
    .ql-dep-body {
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      background: #f7f3eb;
    }
    .ql-dep-hint {
      font-size: 12px;
      line-height: 1.45;
      color: #574c43;
      font-weight: 600;
      word-break: keep-all;
    }
    .ql-dep-input {
      width: 100%;
      height: 42px;
      padding: 0 12px;
      border-radius: 11px;
      border: 1.5px solid rgba(24, 20, 18, 0.16);
      background: #ffffff;
      color: #181412;
      font-size: 14px;
      font-weight: 700;
      outline: none;
      box-sizing: border-box;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .ql-dep-input:focus {
      border-color: #b8833a;
      box-shadow: 0 0 0 3px rgba(184, 131, 58, 0.18);
    }
    .ql-dep-reset-btn {
      align-self: flex-start;
      height: 26px;
      padding: 0 10px;
      border-radius: 8px;
      border: 1px solid rgba(24, 20, 18, 0.14);
      background: #ffffff;
      color: #574c43;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
    }
    .ql-dep-reset-btn:hover {
      background: #f2eadc;
      color: #181412;
    }
    .ql-dep-btns {
      display: grid;
      grid-template-columns: 1fr 1.15fr;
      gap: 10px;
      padding: 14px 16px 16px;
      background: #fcfaf6;
      border-top: 1px solid rgba(24, 20, 18, 0.08);
    }
    .ql-dep-btns button {
      height: 40px;
      border-radius: 11px;
      font-size: 13px;
      font-weight: 800;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .ql-dep-cancel {
      border: 1px solid rgba(24, 20, 18, 0.16);
      background: #ffffff;
      color: #574c43;
    }
    .ql-dep-cancel:hover {
      background: #f2eadc;
      color: #181412;
    }
    .ql-dep-save {
      border: none;
      background: linear-gradient(135deg, #b8833a 0%, #9d6c29 100%);
      color: #ffffff;
      box-shadow: 0 6px 16px rgba(157, 108, 41, 0.28);
    }
    .ql-dep-save:hover {
      filter: brightness(1.05);
    }
  `;
  }

  function getOrderSearchFields(ord) {
    if (!ord || typeof ord !== 'object') {
      return { name: '', phone: '', memo: '', itemsTxt: '', meta: '' };
    }
    let parsedUser = null;
    if (typeof ord.user_json === 'string' && ord.user_json.trim().startsWith('{')) {
      try { parsedUser = JSON.parse(ord.user_json); } catch (_) {}
    }

    const name = [
      ord.customerName, ord.customer_name, ord.userName, ord.buyerName,
      ord.kakaoNickname, ord.kakao_nickname, ord.nickname, ord.name,
      parsedUser?.name, parsedUser?.nickname, parsedUser?.kakaoNickname
    ].filter(Boolean).join(' ').toLowerCase();

    const phone = [
      ord.customerPhone, ord.customer_phone, ord.userPhone, ord.buyerPhone,
      ord.phone, ord.tel, parsedUser?.phone, parsedUser?.mobile
    ].filter(Boolean).join(' ');

    const memo = String(ord.memo || ord.customerMemo || ord.requestNote || '').toLowerCase();
    const itemsTxt = parseOrderItems(ord)
      .map((it) => `${it.productTitle || ''} ${it.optionName || ''}`)
      .join(' ')
      .toLowerCase();

    const meta = [
      ord.orderId, ord.id, ord.userId, ord.user_id, ord.kakaoId, ord.kakao_id
    ].filter(Boolean).join(' ').toLowerCase();

    return { name, phone, memo, itemsTxt, meta };
  }

  function getFilteredLookupOrders() {
    const orders = Array.isArray(latestOrders) ? latestOrders : [];
    const modalInput = document.getElementById('qlModalSearchInput');
    const rawQ = String(modalInput ? modalInput.value : (lookupState.query || '')).trim();
    lookupState.query = rawQ;

    const q = rawQ.toLowerCase();
    const isPureDigits = /^[0-9-]+$/.test(rawQ);
    const qDigits = isPureDigits ? rawQ.replace(/\D/g, '') : '';
    const hasCompleteHangul = /[가-힣]/.test(rawQ);
    const hasAscii = /[a-zA-Z]/.test(rawQ);
    const todayYmd = toYmd(new Date());

    return orders.filter((ord) => {
      const ordDate = getOrderDateYmd(ord);
      if (lookupState.dateMode === 'today') {
        if (ordDate !== todayYmd) return false;
      } else if (lookupState.dateMode === 'range') {
        const s = lookupState.startDate;
        const e = lookupState.endDate || lookupState.startDate;
        if (s && e && (ordDate < s || ordDate > e)) return false;
      }

      if (lookupState.statusFilter === 'pending') {
        if (!isPendingOrder(ord) && !isPrepOrder(ord)) return false;
      } else if (lookupState.statusFilter === 'done') {
        if (!isDoneOrder(ord)) return false;
      }

      if (!q) return true;
      const { name, phone, memo, itemsTxt, meta } = getOrderSearchFields(ord);

      if (isPureDigits) {
        const phoneDigits = phone.replace(/\D/g, '');
        const nameDigits = name.replace(/\D/g, '');
        const metaDigits = meta.replace(/\D/g, '');
        return Boolean(
          qDigits &&
          (phoneDigits.includes(qDigits) || nameDigits.includes(qDigits) || metaDigits.includes(qDigits))
        );
      }
      if (!hasCompleteHangul && !hasAscii) return true;

      return (
        name.includes(q) ||
        phone.toLowerCase().includes(q) ||
        itemsTxt.includes(q) ||
        memo.includes(q) ||
        meta.includes(q)
      );
    });
  }

  function groupOrdersByCustomer(orders) {
    const map = new Map();
    orders.forEach((ord, idx) => {
      const name = String((ord && ord.customerName) || '고객').trim();
      const phone = String((ord && ord.customerPhone) || '').trim();
      const key = `${name}__${phone}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          customerName: name,
          customerPhone: phone,
          orders: []
        });
      }
      map.get(key).orders.push({ ord, seq: idx + 1 });
    });
    return Array.from(map.values());
  }

  function getOrderDepositorName(ord, meta = {}) {
  const nick = String(ord?.customerName || ord?.nickname || '').trim();
  const oid = String(ord?.orderId || ord?.id || ord?.docId || '').trim();
  const oidUp = oid.toUpperCase();

  let cachedOrd = null;
  if (oidUp && Array.isArray(window.cachedOrders)) {
    cachedOrd =
      window.cachedOrders.find(
        (o) => String(o?.orderId || o?.id || o?.docId || '').trim().toUpperCase() === oidUp
      ) || null;
  }

  let storageMeta = {};
  if (oid) {
    try {
      const rawMap = JSON.parse(localStorage.getItem('jangbogi_order_meta_v1') || '{}') || {};
      storageMeta =
        rawMap[oid] ||
        rawMap[oid.toLowerCase()] ||
        rawMap[oidUp] ||
        {};
    } catch (_) {}
  }

  const candidates = [
    ord?.depositorName,
    ord?.bankDepositor,
    ord?.depositor_name,
    cachedOrd?.depositorName,
    cachedOrd?.bankDepositor,
    cachedOrd?.depositor_name,
    meta?.depositorName,
    meta?.bankDepositor,
    meta?.depositor_name,
    storageMeta?.depositorName,
    storageMeta?.bankDepositor,
    storageMeta?.depositor_name,
  ];

  for (const raw of candidates) {
    const val = String(raw ?? '').trim();
    if (val && val !== '-') return val;
  }

  try {
    const lastMap = JSON.parse(localStorage.getItem('jangbogi_last_depositor_v1') || '{}') || {};
    const keys = [
      ord?.userId,
      ord?.kakaoId,
      ord?.kakao_id,
      ord?.phone4,
      nick,
    ]
      .map((k) => String(k || '').trim())
      .filter(Boolean);

    for (const k of keys) {
      const v = String(lastMap[k] || '').trim();
      if (v && v !== '-') return v;
    }
  } catch (_) {}

  return nick;
}

  function getOrderEventName(ord) {
    if (!ord || typeof ord !== 'object') return '';
    return String(
      ord.eventName ||
      ord.eventTitle ||
      ord.promoName ||
      ord.promoTitle ||
      ord.campaignName ||
      ''
    ).trim();
  }

  function getOrderEventDateLabel(ord) {
    if (!ord || typeof ord !== 'object') return '';
    const rawDate = String(
      ord.eventDate ||
      ord.pickupDate ||
      ord.pickupYmd ||
      ord.eventYmd ||
      ''
    ).trim();

    const ymd = rawDate ? (toYmd(rawDate) || rawDate) : getOrderDateYmd(ord);
    const parts = String(ymd || '').split('-');
    if (parts.length !== 3) return rawDate;

    const y = parts[0];
    const m = parts[1].padStart(2, '0');
    const d = parts[2].padStart(2, '0');
    const dowList = ['일', '월', '화', '수', '목', '금', '토'];
    const dt = new Date(`${y}-${m}-${d}T00:00:00`);
    const dow = !Number.isNaN(dt.getTime()) ? ` (${dowList[dt.getDay()]})` : '';
    return `${y}년 ${m}월 ${d}일${dow}`;
  }

  function getItemPrepayMap(meta) {
    return (meta && meta.prepaidItems && typeof meta.prepaidItems === 'object')
      ? meta.prepaidItems
      : {};
  }

  function isItemPrepaid(ord, meta, itemIdx) {
    const map = getItemPrepayMap(meta);
    if (Object.prototype.hasOwnProperty.call(map, String(itemIdx))) {
      return Boolean(map[String(itemIdx)]);
    }
    return Boolean(ord && (ord.prepaid || ord.isPaid));
  }

  function calcOrderPrepaidAmount(ord, items, meta) {
    if (!ord || isCanceledOrder(ord)) return 0;
    const map = getItemPrepayMap(meta);
    return items.reduce((sum, it, idx) => {
      if (isItemCanceled(it)) return sum;
      const paid = Object.prototype.hasOwnProperty.call(map, String(idx))
        ? Boolean(map[String(idx)])
        : Boolean(ord && (ord.prepaid || ord.isPaid));
      return sum + (paid ? getItemLineAmount(it, items) : 0);
    }, 0);
  }

  function formatOptionSuffix(rawOpt) {
    const opt = String(rawOpt ?? '').trim();
    if (!opt) return '';
    const normalized = opt.replace(/\s+/g, '');
    if (
      normalized === '기본구성' ||
      normalized === '기본옵션' ||
      normalized === '선택안함' ||
      normalized === '없음' ||
      normalized === '단품' ||
      opt === '-'
    ) {
      return '';
    }
    return ` [${opt}]`;
  }

  function getCancelSourceLabel(it, ord) {
    const oid = String((ord && ord.orderId) || '');
    const metaMap = readOrderMetaMap();
    const meta = (oid && metaMap[oid]) || {};
    const itemIdx = it && it._itemIdx !== undefined ? String(it._itemIdx) : '';

    const itemCancelByMap =
      meta && meta.itemCancelBy && typeof meta.itemCancelBy === 'object'
        ? meta.itemCancelBy
        : {};

    const rawItemStatus = String((it && it.itemStatus) || '').trim();
    const rawItemActor = String(
      (it && (it.cancelBy || it.cancelledBy || it.canceledBy || it.cancelActor || it.actor)) ||
      (itemIdx && itemCancelByMap[itemIdx]) ||
      ''
    )
      .trim()
      .toUpperCase();
    const rawOrdActor = String(
      (ord && (ord.cancelBy || ord.cancelledBy || ord.canceledBy || ord.cancelActor || ord.actor)) ||
      meta.cancelBy ||
      ''
    )
      .trim()
      .toUpperCase();
    const rawOrdStatus = String((ord && ord.status) || '').trim();

    if (
      rawItemStatus === '고객취소' ||
      rawItemActor === '고객취소' ||
      rawItemActor === '고객' ||
      rawItemActor === 'CUSTOMER' ||
      rawItemActor === 'USER' ||
      rawItemActor === 'MYPAGE' ||
      rawOrdStatus === '취소(고객)'
    ) {
      return '고객취소';
    }

    if (
      rawItemStatus === '매장취소' ||
      rawItemActor === '매장취소' ||
      rawItemActor === '매장' ||
      rawItemActor === 'ADMIN' ||
      rawItemActor === 'STORE' ||
      rawItemActor === 'MANAGER'
    ) {
      return '매장취소';
    }

    if (rawItemStatus === '취소됨' || rawItemStatus === '취소') {
      if (
        rawOrdActor === '매장취소' ||
        rawOrdActor === '매장' ||
        rawOrdActor === 'ADMIN' ||
        rawOrdActor === 'STORE' ||
        rawOrdActor === 'MANAGER'
      ) {
        return '매장취소';
      }
      return '고객취소';
    }

    return '고객취소';
  }

  function renderCustomerGroupsHtml(orders) {
    if (!orders.length) {
      return `
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:36px 16px;text-align:center;color:#64748b;font-size:13px;font-weight:700;">
        조건에 일치하는 주문 내역이 없습니다.<br/>
        <span style="font-size:12px;font-weight:500;color:#94a3b8;">상단에서 검색어를 수정하거나 '전체' 기간으로 확인해 보세요.</span>
      </div>
    `;
    }

    const metaMap = readOrderMetaMap();
    const groups = groupOrdersByCustomer(orders);

    return groups.map((grp) => {
      let waitCnt = 0, prepCnt = 0, doneCnt = 0, cancelCnt = 0;
      let activeItemCount = 0;
      let activeTotalAmount = 0;
      let prepaidAmount = 0;
      let unpaidRemainAmount = 0;

      grp.orders.forEach(({ ord }) => {
        const oid = String((ord && ord.orderId) || '');
        const meta = metaMap[oid] || {};
        const items = parseOrderItems(ord);
        const canceledOrd = isCanceledOrder(ord);
        const doneOrd = isDoneOrder(ord);
        const prepOrd = isPrepOrder(ord);

        if (canceledOrd) cancelCnt += 1;
        else if (doneOrd) doneCnt += 1;
        else if (prepOrd) prepCnt += 1;
        else waitCnt += 1;

        const ordActiveAmt = canceledOrd ? 0 : calcActiveTotal(items);
        const ordPrepaidAmt = canceledOrd ? 0 : calcOrderPrepaidAmount(ord, items, meta);
        const ordRemainAmt = Math.max(0, ordActiveAmt - ordPrepaidAmt);

        activeTotalAmount += ordActiveAmt;
        prepaidAmount += ordPrepaidAmt;
        unpaidRemainAmount += ordRemainAmt;

        if (!canceledOrd) {
          items.forEach((it) => {
            if (!isItemCanceled(it)) {
              activeItemCount += Number(it.qty || 1);
            }
          });
        }
      });

      const firstOrd = grp.orders[0] && grp.orders[0].ord;
      const firstYmd = getOrderDateYmd(firstOrd);
      const ymdParts = firstYmd ? firstYmd.split('-') : [];
      const dowList = ['일', '월', '화', '수', '목', '금', '토'];
      const parsedDt = firstYmd ? new Date(`${firstYmd}T00:00:00`) : null;
      const dowStr = parsedDt && !Number.isNaN(parsedDt.getTime()) ? `(${dowList[parsedDt.getDay()]})` : '';
      const shortPickup = ymdParts.length === 3 ? `${ymdParts[1]}/${ymdParts[2]}${dowStr} 픽업` : '픽업';
      const fullPickup = ymdParts.length === 3 ? `${Number(ymdParts[1])}월${Number(ymdParts[2])}일 ${dowStr.replace(/[()]/g, '')}요일 픽업` : '';

      const orderCardsHtml = grp.orders.map(({ ord }, idx) => {
        const oid = String((ord && ord.orderId) || '');
        const meta = metaMap[oid] || {};
        const items = parseOrderItems(ord);
        const isCancel = isCanceledOrder(ord);
        const isDone = isDoneOrder(ord);
        const isPrep = isPrepOrder(ord);
        const depositorName = getOrderDepositorName(ord, meta);
        const eventName = getOrderEventName(ord);
        const eventDateLabel = getOrderEventDateLabel(ord);
        const isEventOrder = Boolean(eventName || (ord && (ord.eventDate || ord.pickupDate || ord.eventId)));

        const cardCls = isCancel ? 'is-cancel' : (isDone ? 'is-done' : (isPrep ? 'is-prep' : ''));
        let badgeCls = 'wait', badgeText = '대기';
        if (isCancel) {
          badgeCls = 'cancel';
          badgeText = (ord && ord.status === '취소(고객)') ? '취소(고객)' : '취소(매장)';
        } else if (isDone) {
          badgeCls = 'done';
          badgeText = '완료';
        } else if (isPrep) {
          badgeCls = 'prep';
          badgeText = '준비';
        }

        const visibleQty = isCancel
          ? 0
          : items.reduce((s, it) => s + (isItemCanceled(it) ? 0 : Number(it.qty || 1)), 0);
        const visibleAmt = isCancel ? 0 : calcActiveTotal(items);
        const cardPrepaidAmt = isCancel ? 0 : calcOrderPrepaidAmount(ord, items, meta);
        const cardRemainAmt = Math.max(0, visibleAmt - cardPrepaidAmt);
        const memoText = String(meta.orderMemo || ord.memo || ord.customerMemo || '').trim();
        const doneStamp = meta.doneAt || ord.completedAt || '';
        const cancelStamp = meta.canceledAt || ord.canceledAt || '';

        const itemsHtml = items.map((it, itemIdx) => {
          const canceledIt = isCancel || isItemCanceled(it);
          const pickedIt = !canceledIt && (isDone || isItemPicked(it));
          const prepaidIt = !canceledIt && isItemPrepaid(ord, meta, itemIdx);
          const title = escapeHtml(it.productTitle || it.name || '상품');
          const optPart = formatOptionSuffix(it.optionName);
          const opt = optPart ? escapeHtml(optPart) : '';
          const qty = Number(it.qty || 1);
          const lineAmt = getItemLineAmount(it, items);
          const cancelSourceLabel = canceledIt
            ? getCancelSourceLabel({ ...it, _itemIdx: itemIdx }, ord)
            : '';
          const isCustomerCancelBadge = cancelSourceLabel === '고객취소';

          const tags = [];
          if (prepaidIt) tags.push(`<span class="ql-item-tag-done">선입금확정</span>`);
          if (canceledIt) {
            const badgeStyle = isCustomerCancelBadge
              ? 'background:rgba(37,99,235,0.12);color:#1d4ed8;border:1px solid rgba(37,99,235,0.25);'
              : '';
            tags.push(`<span class="ql-item-tag-cancel" style="${badgeStyle}">${escapeHtml(cancelSourceLabel)}</span>`);
          } else if (pickedIt) {
            tags.push(`<span class="ql-item-tag-done">픽업완료</span>`);
          }

          const tagsHtml = tags.length ? `<span class="ql-item-tags">${tags.join('')}</span>` : '';

          let btnsHtml = '';
          if (canceledIt) {
            if (!isCancel) {
              btnsHtml = `
              <button type="button" class="ql-item-restore-btn" data-ql-act="restoreItem" data-oid="${escapeHtml(oid)}" data-idx="${itemIdx}">취소복구</button>
            `;
            }
          } else if (pickedIt) {
            btnsHtml = `
            <button type="button" class="ql-prepay-btn ${prepaidIt ? 'is-paid' : ''}" data-ql-act="toggleItemPrepay" data-oid="${escapeHtml(oid)}" data-idx="${itemIdx}">${prepaidIt ? '선입금해제' : '선입금'}</button>
            <button type="button" class="ql-item-restore-btn" data-ql-act="unpickItem" data-oid="${escapeHtml(oid)}" data-idx="${itemIdx}">픽업복구</button>
          `;
          } else {
            btnsHtml = `
            <button type="button" class="ql-prepay-btn ${prepaidIt ? 'is-paid' : ''}" data-ql-act="toggleItemPrepay" data-oid="${escapeHtml(oid)}" data-idx="${itemIdx}">${prepaidIt ? '선입금해제' : '선입금'}</button>
            ${isPrep ? `<button type="button" class="ql-item-pick-btn" data-ql-act="pickItem" data-oid="${escapeHtml(oid)}" data-idx="${itemIdx}">픽업하기</button>` : ''}
            <button type="button" class="ql-item-cancel-btn" data-ql-act="askCancelItem" data-oid="${escapeHtml(oid)}" data-idx="${itemIdx}">취소하기</button>
          `;
          }

          return `
          <div class="ql-item-line">
            <div class="ql-item-text ${canceledIt ? 'is-canceled' : ''}">
- ${title}${opt} · ${qty}개 · ${won(lineAmt)}${tagsHtml}
            </div>
            ${btnsHtml ? `<div class="ql-item-btns">${btnsHtml}</div>` : ''}
          </div>
        `;
        }).join('');

        let mainBtnsHtml = '';
        if (isCancel) {
          mainBtnsHtml = `
          <button type="button" class="ql-main-btn blue-outline" style="grid-column:1/-1;" data-ql-act="restoreOrder" data-oid="${escapeHtml(oid)}">취소복구</button>
        `;
        } else if (isDone) {
          mainBtnsHtml = `
          <button type="button" class="ql-main-btn amber-outline" data-ql-act="revertPickup" data-oid="${escapeHtml(oid)}">픽업복구</button>
          <button type="button" class="ql-main-btn green-soft" disabled>픽업완료</button>
        `;
        } else if (isPrep) {
          mainBtnsHtml = `
          <button type="button" class="ql-main-btn blue-outline" data-ql-act="completePickup" data-oid="${escapeHtml(oid)}">픽업하기</button>
          <button type="button" class="ql-main-btn amber-outline" data-ql-act="cancelOrder" data-oid="${escapeHtml(oid)}">취소하기</button>
        `;
        } else {
          mainBtnsHtml = `
          <button type="button" class="ql-main-btn blue-outline" data-ql-act="confirmOrder" data-oid="${escapeHtml(oid)}">주문확정</button>
          <button type="button" class="ql-main-btn amber-outline" data-ql-act="cancelOrder" data-oid="${escapeHtml(oid)}">취소하기</button>
        `;
        }

        return `
        <div class="ql-single-order ${cardCls}">
          <div class="ql-ord-head">
            <div class="ql-ord-title-wrap">
              <span class="ql-ord-num">주문 ${idx + 1}</span>
              <span class="ql-ord-badge ${badgeCls}">${badgeText}</span>
            </div>
            <span class="ql-ord-time">${formatFullStamp(ord && ord.createdAt)}</span>
          </div>

          <div class="ql-sub-action-row">
            <button type="button" class="ql-sub-btn" data-ql-act="editOrderMemo" data-oid="${escapeHtml(oid)}">주문 메모</button>
            <button type="button" class="ql-sub-btn" data-ql-act="printSlip" data-oid="${escapeHtml(oid)}">전표 출력</button>
            <button type="button" class="ql-sub-btn" ${isCancel ? 'disabled' : ''} data-ql-act="copyNotice" data-oid="${escapeHtml(oid)}">픽업요청톡</button>
          </div>

          <div class="ql-kv-grid">
            ${eventName ? `<span class="ql-kv-k">행사명</span><span class="ql-kv-v">${escapeHtml(eventName)}</span>` : ''}
            ${eventDateLabel ? `
              <span class="ql-kv-k">행사일</span>
              <span class="ql-kv-v">
                <span>${escapeHtml(eventDateLabel)}</span>
                ${isEventOrder ? `<span class="ql-event-chip">행사</span>` : ''}
              </span>
            ` : ''}

            <span class="ql-kv-k">입금자명</span>
            <span class="ql-kv-v">
              <span>${escapeHtml(depositorName || '-')}</span>
              <button type="button" class="ql-sub-btn" style="height:22px;padding:0 7px;font-size:11px;" data-ql-act="editDepositor" data-oid="${escapeHtml(oid)}">수정</button>
            </span>

            <span class="ql-kv-k">선입금내역</span>
            <span class="ql-kv-v" style="color:#047857;">
              ${cardPrepaidAmt > 0 ? `-${won(cardPrepaidAmt)} (상품별 선입금 확인)` : '없음'}
            </span>

            <span class="ql-kv-k">현장받을돈</span>
            <span class="ql-kv-v" style="color:${cardRemainAmt === 0 ? '#15803d' : '#ea580c'};font-weight:800;">
              ${won(cardRemainAmt)}
            </span>

            ${doneStamp ? `<span class="ql-kv-k">완료일시</span><span class="ql-kv-v">${escapeHtml(doneStamp)}</span>` : ''}
            ${cancelStamp ? `<span class="ql-kv-k">취소일시</span><span class="ql-kv-v">${escapeHtml(cancelStamp)}</span>` : ''}

            <span class="ql-kv-k">요청사항</span>
            <span class="ql-kv-v">${escapeHtml(memoText || '-')}</span>
          </div>

          <div class="ql-items-sec-title">주문상품 (${visibleQty}개 · ${won(visibleAmt)})</div>
          <div class="ql-item-list">${itemsHtml}</div>

          <div class="ql-main-actions">${mainBtnsHtml}</div>
        </div>
      `;
      }).join('');

      const custMemoText = ((metaMap[`cust_${grp.key}`] || {}).custMemo || '').trim();
      const custPhoneText = String(grp.customerPhone || '').trim();

      return `
      <section class="ql-customer-group">
        <div class="ql-cust-top">
          <div class="ql-cust-name-row">
            <span class="ql-cust-name">${escapeHtml(grp.customerName)}</span>
            <span class="ql-order-cnt-badge">주문 ${grp.orders.length}건</span>
          </div>
          <button type="button" class="ql-cust-memo-btn" data-ql-act="editCustMemo" data-ckey="${escapeHtml(grp.key)}">고객 메모</button>
        </div>

        ${custPhoneText ? `<div class="ql-cust-phone">${escapeHtml(custPhoneText)}</div>` : ''}
        ${custMemoText ? `
          <div class="ql-cust-memo-text" style="display:flex;align-items:flex-start;gap:6px;margin:6px 0 8px;padding:7px 10px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;color:#1e293b;font-family:inherit;font-size:12.5px;font-weight:500;line-height:1.45;word-break:break-word;">
            <span style="flex-shrink:0;font-size:11px;font-weight:700;color:#475569;background:#e2e8f0;padding:1px 6px;border-radius:6px;line-height:1.4;">고객메모</span>
            <span style="flex:1;color:#1e293b;">${escapeHtml(custMemoText)}</span>
          </div>
        ` : ''}
        <div class="ql-cust-pickup-line">
          <span class="ql-cust-pickup-date">${escapeHtml(shortPickup)}</span>
          <span>${escapeHtml(fullPickup)}</span>
          <span class="ql-event-chip">행사</span>
        </div>

        <div class="ql-cust-summary-box">
          <div class="ql-stat-counts">
            <span class="st-wait">대기 ${waitCnt}</span>
            <span class="st-prep">준비 ${prepCnt}</span>
            <span class="st-done">완료 ${doneCnt}</span>
            <span class="st-cancel">취소 ${cancelCnt}</span>
          </div>
          <div class="ql-sum-row">
            <span class="ql-sum-label">상품 ${activeItemCount}개 · 총 합계</span>
            <span class="ql-sum-val">${won(activeTotalAmount)}</span>
          </div>
          ${prepaidAmount > 0 ? `
            <div class="ql-sum-row">
              <span class="ql-sum-label" style="color:#047857;">선입금 확인됨</span>
              <span class="ql-sum-val" style="color:#047857;">-${won(prepaidAmount)}</span>
            </div>
          ` : ''}
          <div class="ql-sum-row">
            <span class="ql-sum-label">남은 현장결제</span>
            <span class="ql-sum-val remain">${won(unpaidRemainAmount)}</span>
          </div>
        </div>

        ${orderCardsHtml}
      </section>
    `;
    }).join('');
  }

  function openPartialCancelConfirm(orderId, itemIdx) {
    const target = latestOrders.find((o) => String(o.orderId) === String(orderId));
    if (!target) return;
    const items = parseOrderItems(target);
    const it = items[itemIdx];
    if (!it) return;

    const existing = document.getElementById('qlPartialCancelPopup');
    if (existing) existing.remove();

    const baseTitle = String(it.productTitle || it.name || '상품').trim();
    const optSuffix = formatOptionSuffix(it.optionName);
    const itemTitle = escapeHtml(`${baseTitle}${optSuffix}`);
    const popup = document.createElement('div');
    popup.id = 'qlPartialCancelPopup';
    popup.className = 'ql-confirm-backdrop';
    popup.innerHTML = `
      <div class="ql-confirm-box" role="dialog" aria-modal="true" aria-label="부분 취소">
        <div class="ql-confirm-head">
          <span>부분 취소</span>
          <button type="button" id="qlPcCloseX" style="border:none;background:transparent;font-size:18px;cursor:pointer;color:#64748b;">&times;</button>
        </div>
        <div class="ql-confirm-body" style="white-space:normal;word-break:break-word;text-overflow:clip;overflow:visible;">${itemTitle}을(를) 부분 취소하시겠습니까?</div>
        <div class="ql-confirm-btns">
          <button type="button" id="qlPcCancelBtn" class="ql-c-cancel">닫기</button>
          <button type="button" id="qlPcOkBtn" class="ql-c-ok">취소하기</button>
        </div>
      </div>
    `;
    document.body.appendChild(popup);

    const closePop = () => popup.remove();
    popup.querySelector('#qlPcCloseX')?.addEventListener('click', closePop);
    popup.querySelector('#qlPcCancelBtn')?.addEventListener('click', closePop);
    popup.querySelector('#qlPcOkBtn')?.addEventListener('click', async () => {
      closePop();
      items[itemIdx] = {
        ...it,
        itemStatus: '매장취소',
        cancelBy: '매장'
      };

      const metaMap = readOrderMetaMap();
      const prevMeta = metaMap[orderId] || {};
      const nextItemCancelBy = {
        ...(prevMeta.itemCancelBy || {}),
        [String(itemIdx)]: '매장'
      };

      const allCanceled = items.every((x) => isItemCanceled(x));
      const newTotal = calcActiveTotal(items);
      const newSummary = buildSummaryFromItems(items);
      const nextStatus = allCanceled
        ? '전체취소'
        : (isDoneOrder(target) ? '완료' : (isPrepOrder(target) ? '준비' : '부분취소'));

      const metaPatch = { itemCancelBy: nextItemCancelBy };
      if (allCanceled) {
        metaPatch.canceledAt = formatFullStamp(new Date());
        metaPatch.cancelBy = '매장';
      }
      writeOrderMeta(orderId, metaPatch);

      await persistLookupOrderChange(orderId, {
        items,
        itemsJson: JSON.stringify(items),
        itemsSummary: newSummary,
        totalPrice: newTotal,
        status: nextStatus,
        cancelBy: allCanceled ? '매장' : target.cancelBy
      });
    });
  }

  async function persistLookupOrderChange(orderId, patch) {
    const target = latestOrders.find((o) => String(o.orderId) === String(orderId));
    if (!target) return;

    const prevSnapshot = {
      ...target,
      items: Array.isArray(target.items) ? target.items.map((it) => ({ ...it })) : target.items
    };

    const sheetStatusMap = {
      완료: '픽업완료',
      대기: '주문접수'
    };
    const nextPatch = { ...patch };
    if (nextPatch.status && sheetStatusMap[nextPatch.status]) {
      nextPatch.status = sheetStatusMap[nextPatch.status];
    }

    Object.assign(target, nextPatch);
    if (!target.items && Array.isArray(nextPatch.items)) {
      target.items = nextPatch.items;
    }
    window.latestOrders = latestOrders;

    const syncLocalStores = () => {
      try {
        if (typeof saveLocalOrders === 'function') {
          saveLocalOrders(latestOrders);
        } else {
          localStorage.setItem('gonggu_orders', JSON.stringify(latestOrders));
        }
      } catch (e) {}
      try {
        if (localStorage.getItem('jangbogi_orders') !== null) {
          localStorage.setItem('jangbogi_orders', JSON.stringify(latestOrders));
        }
      } catch (e) {}
    };

    syncLocalStores();
    if (typeof AdminOrders !== 'undefined' && typeof AdminOrders.setOrders === 'function') {
      AdminOrders.setOrders(latestOrders);
    }

    render();
    refreshLookupModalList();

    try {
      const payload = {
        orderId: target.orderId,
        status: target.status,
        totalPrice: target.totalPrice,
        memo: target.memo,
        items: target.items || parseOrderItems(target),
        itemsSummary: target.itemsSummary || buildSummaryFromItems(target.items || parseOrderItems(target))
      };
      if (target.cancelBy !== undefined) payload.cancelBy = target.cancelBy;
      if (target.depositorName !== undefined) payload.depositorName = target.depositorName;
      if (target.depositor_name !== undefined) payload.depositor_name = target.depositor_name;
      if (target.bankDepositor !== undefined) payload.bankDepositor = target.bankDepositor;

      const updated = await updateOrderTransaction(payload);
      if (updated && typeof updated === 'object') {
        Object.assign(target, updated);
        syncLocalStores();
      }
      try {
        localStorage.removeItem('gonggu_campaigns_cache_v1');
        sessionStorage.removeItem('gonggu_worker_campaigns_cache_v1');
        if (typeof BroadcastChannel !== 'undefined') {
          const ch = new BroadcastChannel('jangbogi_stock');
          ch.postMessage({ type: 'stock-changed', at: Date.now() });
          ch.close();
        }
      } catch (_) {}
    } catch (err) {
      // 서버 반영 실패(예: 재고 부족 409) 시 화면 상태를 이전 상태로 롤백
      Object.assign(target, prevSnapshot);
      window.latestOrders = latestOrders;
      syncLocalStores();
      if (typeof AdminOrders !== 'undefined' && typeof AdminOrders.setOrders === 'function') {
        AdminOrders.setOrders(latestOrders);
      }
      render();
      refreshLookupModalList();
      if (window.UI && typeof UI.toast === 'function') {
        UI.toast(err?.message || '주문 상태 저장에 실패했습니다.', 'error');
      }
      console.warn('[persistLookupOrderChange] 저장 실패:', err);
    }
  }

  function mergeLatestDepositorIntoOrders(orders) {
  let metaMap = {};
  let cachedOrders = [];
  try { metaMap = JSON.parse(localStorage.getItem('jangbogi_order_meta_v1') || '{}') || {}; } catch (_) {}
  try { cachedOrders = JSON.parse(localStorage.getItem('jangbogi_orders') || '[]') || []; } catch (_) {}

  const cacheById = new Map();
  if (Array.isArray(cachedOrders)) {
    for (const o of cachedOrders) {
      const k = String(o?.orderId || o?.id || o?.docId || '').trim().toUpperCase();
      if (k) cacheById.set(k, o);
    }
  }

  return (Array.isArray(orders) ? orders : []).map((o) => {
    const id = String(o?.orderId || o?.id || o?.docId || '').trim();
    const up = id.toUpperCase();
    const lo = id.toLowerCase();
    const m = metaMap[id] || metaMap[up] || metaMap[lo] || {};
    const c = cacheById.get(up) || {};

    const dep = String(
      m.depositorName || m.bankDepositor || m.depositor_name ||
      o?.depositorName || o?.bankDepositor || o?.depositor_name ||
      c.depositorName || c.bankDepositor || c.depositor_name ||
      ''
    ).trim();

    if (!dep) return o;
    return { ...o, depositorName: dep, depositor_name: dep, bankDepositor: dep };
  });
}

async function refreshLookupModalList(options = {}) {
  const modal = document.getElementById('dashQuickLookupModal');
  if (!modal) return;

  const { forceSync = false, silent = false } = options || {};

  if (forceSync) {
    try {
      const usedExternalRefresh = typeof refreshLookupOrdersFromServer === 'function'
        ? await refreshLookupOrdersFromServer()
        : false;

      if (!usedExternalRefresh) {
        const fetched = await fetchAllOrders();
        if (Array.isArray(fetched)) {
          const merged = mergeLatestDepositorIntoOrders(fetched);
          latestOrders = merged;
          if (typeof window.cachedOrders !== 'undefined') window.cachedOrders = merged;
        }
      }
    } catch (err) {
      if (!silent) console.error('[refreshLookupModalList] Firestore 새로고침 오류:', err);
    }
  }

  if (Array.isArray(latestOrders)) {
    latestOrders = mergeLatestDepositorIntoOrders(latestOrders);
    if (typeof window.cachedOrders !== 'undefined') window.cachedOrders = latestOrders;
  }

  const matched = mergeLatestDepositorIntoOrders(getFilteredLookupOrders());
  const countEl = modal.querySelector('#qlModalCountPill');
  const listEl = modal.querySelector('#qlModalListScroll');
  if (countEl) countEl.textContent = `${matched.length}건`;
  if (listEl) listEl.innerHTML = renderCustomerGroupsHtml(matched);
}

  function closeLookupModal() {
    lookupState.isOpen = false;
    const pop = document.getElementById('qlPartialCancelPopup');
    if (pop) pop.remove();
    const modal = document.getElementById('dashQuickLookupModal');
    if (modal) modal.remove();
    document.documentElement.classList.remove('modal-scroll-locked');
    document.body.classList.remove('modal-scroll-locked');
  }

  function renderRangeCalendarHtml() {
    const firstDay = new Date(calViewYear, calViewMonth, 1);
    const lastDay = new Date(calViewYear, calViewMonth + 1, 0);
    const startDow = firstDay.getDay();
    const totalDays = lastDay.getDate();

    const activeStart = rangePickStep === 'pickingEnd' ? tempStartYmd : lookupState.startDate;
    const activeEnd = rangePickStep === 'pickingEnd' ? '' : lookupState.endDate;

    const cells = [];
    for (let i = 0; i < startDow; i++) cells.push(`<span></span>`);
    for (let day = 1; day <= totalDays; day++) {
      const ymd = `${calViewYear}-${pad2(calViewMonth + 1)}-${pad2(day)}`;
      const isStart = activeStart && ymd === activeStart;
      const isEnd = activeEnd && ymd === activeEnd;
      const isBetween = activeStart && activeEnd && ymd > activeStart && ymd < activeEnd;

      let cls = 'ql-cal-day';
      if (isBetween) cls += ' in-range';
      if (isStart || isEnd) cls += ' selected';
      cells.push(`<button type="button" class="${cls}" data-pick-ymd="${ymd}">${day}</button>`);
    }

    const guideMsg = rangePickStep === 'pickingEnd'
      ? `시작일 ${formatSlashRangeText(tempStartYmd, '')} · 종료일을 선택하세요`
      : '시작일과 종료일을 차례로 2번 클릭하세요';

    return `
      <div class="ql-cal-popover">
        <div class="ql-cal-head">
          <button type="button" class="ql-cal-nav" data-cal-nav="-1">‹</button>
          <span>${calViewYear}년 ${calViewMonth + 1}월</span>
          <button type="button" class="ql-cal-nav" data-cal-nav="1">›</button>
        </div>
        <div style="font-size:11px;font-weight:700;color:#2563eb;margin-bottom:6px;text-align:center;">${guideMsg}</div>
        <div class="ql-cal-grid">
          <span class="ql-cal-dow">일</span><span class="ql-cal-dow">월</span><span class="ql-cal-dow">화</span>
          <span class="ql-cal-dow">수</span><span class="ql-cal-dow">목</span><span class="ql-cal-dow">금</span><span class="ql-cal-dow">토</span>
          ${cells.join('')}
        </div>
      </div>
    `;
  }

  function openDepositorEditModal(oid, target) {
  const existing = document.getElementById('qlDepositorModal');
  if (existing) existing.remove();

  const idStrInit = String(oid || target?.orderId || target?.id || target?.docId || '').trim();
  const upInit = idStrInit.toUpperCase();
  const loInit = idStrInit.toLowerCase();

  const metaMap = typeof readOrderMetaMap === 'function' ? (readOrderMetaMap() || {}) : {};
  const matchedMeta =
    metaMap[oid] || metaMap[idStrInit] || metaMap[upInit] || metaMap[loInit] || {};

  function getLatestDepositorForPopup(ord) {
  const idStr = String(ord?.orderId || ord?.id || ord?.docId || oid || '').trim();
  const up = idStr.toUpperCase();
  const lo = idStr.toLowerCase();
  let meta = matchedMeta || {};
  try {
    const map = JSON.parse(localStorage.getItem('jangbogi_order_meta_v1') || '{}') || {};
    meta = map[idStr] || map[up] || map[lo] || meta;
  } catch (_) {}

  return String(
    meta.depositorName || meta.bankDepositor || meta.depositor_name ||
    ord?.depositorName || ord?.bankDepositor || ord?.depositor_name ||
    (typeof getOrderDepositorName === 'function' ? getOrderDepositorName(ord, meta) : '') ||
    ord?.customerName || ord?.nickname || ''
  ).trim();
}

  const curName = getLatestDepositorForPopup(target);
  const nickName = String((target && target.customerName) || '').trim();

  const popup = document.createElement('div');
  popup.id = 'qlDepositorModal';
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-modal', 'true');
  popup.innerHTML = `
    <div class="ql-dep-box">
      <div class="ql-dep-head">
        <span>실제 계좌이체 입금자명</span>
        <button type="button" class="ql-close-btn" data-dep-close aria-label="닫기">&times;</button>
      </div>
      <div class="ql-dep-body">
        <div class="ql-dep-hint">
          은행 앱에 찍힌 실제 입금자명을 입력하세요.<br/>
          주문 닉네임(<strong>${escapeHtml(nickName || '-')}</strong>)은 그대로 유지됩니다.
        </div>
        <input
          type="text"
          id="qlDepositorInput"
          class="ql-dep-input"
          value="${escapeHtml(curName)}"
          placeholder="예: 홍길동"
          autocomplete="off"
        />
        ${nickName ? `
          <button type="button" class="ql-dep-reset-btn" data-dep-reset>
            닉네임(${escapeHtml(nickName)})으로 되돌리기
          </button>
        ` : ''}
      </div>
      <div class="ql-dep-btns">
        <button type="button" class="ql-dep-cancel" data-dep-close>취소</button>
        <button type="button" class="ql-dep-save" data-dep-save>저장하기</button>
      </div>
    </div>
  `;

  document.body.appendChild(popup);

  const input = popup.querySelector('#qlDepositorInput');
  if (input) {
    input.value = curName;
    input.focus();
    input.select();
  }

  const closePopup = () => {
    document.removeEventListener('keydown', onKeyDown);
    popup.remove();
  };

  const savePopup = async () => {
    const nextVal = String(input ? input.value : '').trim();
    const saveBtn = popup.querySelector('[data-dep-save]');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = '저장 중...';
    }

    const idStr = String(oid || target?.orderId || target?.id || target?.docId || '').trim();
    const up = idStr.toUpperCase();
    const lo = idStr.toLowerCase();
    const patchPayload = {
      depositorName: nextVal,
      depositor_name: nextVal,
      bankDepositor: nextVal,
    };

    const syncMemoryOrder = (obj) => {
      if (!obj || typeof obj !== 'object') return obj;
      const objId = String(obj.orderId || obj.id || obj.docId || '').trim().toUpperCase();
      if (!up || objId !== up) return obj;
      Object.assign(obj, patchPayload);
      return obj;
    };

    syncMemoryOrder(target);
    try {
      if (Array.isArray(latestOrders)) {
        latestOrders = latestOrders.map((o) => syncMemoryOrder({ ...o }));
      }
    } catch (_) {}
    try {
      if (Array.isArray(window.latestOrders)) {
        window.latestOrders = window.latestOrders.map((o) => syncMemoryOrder({ ...o }));
      }
    } catch (_) {}
    try {
      if (Array.isArray(window.cachedOrders)) {
        window.cachedOrders = window.cachedOrders.map((o) => syncMemoryOrder({ ...o }));
      }
    } catch (_) {}

    if (idStr) {
      try {
        const metaKey = 'jangbogi_order_meta_v1';
        const metaMapLocal = JSON.parse(localStorage.getItem(metaKey) || '{}') || {};
        [...new Set([idStr, lo, up])].forEach((k) => {
          metaMapLocal[k] = { ...(metaMapLocal[k] || {}), ...patchPayload };
        });
        localStorage.setItem(metaKey, JSON.stringify(metaMapLocal));
      } catch (_) {}

      try {
        const ordersKey = 'jangbogi_orders';
        const cachedList = JSON.parse(localStorage.getItem(ordersKey) || '[]');
        if (Array.isArray(cachedList)) {
          const nextList = cachedList.map((o) => {
            const oidCheck = String(o?.orderId || o?.id || o?.docId || '').trim().toUpperCase();
            return oidCheck === up ? { ...o, ...patchPayload } : o;
          });
          localStorage.setItem(ordersKey, JSON.stringify(nextList));
        }
      } catch (_) {}

      try {
        const lastKey = 'jangbogi_last_depositor_v1';
        const lastMap = JSON.parse(localStorage.getItem(lastKey) || '{}') || {};
        const custKey =
          target?.userId || target?.kakaoId || target?.customerPhone || target?.customerName || nickName || idStr;
        if (custKey && nextVal) {
          lastMap[String(custKey)] = nextVal;
          localStorage.setItem(lastKey, JSON.stringify(lastMap));
        }
      } catch (_) {}
    }

    try {
      if (typeof writeOrderMeta === 'function' && idStr) {
        await writeOrderMeta(idStr, patchPayload);
      }
    } catch (_) {}

    try {
      if (typeof persistLookupOrderChange === 'function') {
        await persistLookupOrderChange(idStr, patchPayload);
      } else if (typeof window.__qlSaveDepositorName === 'function') {
        await window.__qlSaveDepositorName(idStr, nextVal);
      } else if (idStr) {
        const base = String(
          window.__BOOKING_API_BASE || window.API_BASE || 'https://booking-api.dongjin3808.workers.dev'
        ).replace(/\/+$/, '');
        const isRes = /^res_/i.test(idStr);
        const url = `${base}${isRes ? '/api/reservations/' : '/api/deals-orders/'}${encodeURIComponent(idStr)}`;
        const res = await fetch(url, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patchPayload),
        });
        if (!res.ok) throw new Error(`PATCH failed: ${res.status}`);
      }
    } catch (err) {
      console.warn('[depositor-edit] server save fallback:', err);
    }

    if (window.UI && typeof UI.toast === 'function') {
      UI.toast('입금자명이 저장되었습니다.', 'success');
    }
    closePopup();
    if (typeof refreshLookupModalList === 'function') {
      await refreshLookupModalList({ forceSync: false, silent: true });
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closePopup();
    } else if (e.key === 'Enter' && document.activeElement === input) {
      e.preventDefault();
      savePopup();
    }
  };

  document.addEventListener('keydown', onKeyDown);

  popup.addEventListener('click', (e) => {
    if (e.target === popup || e.target.closest('[data-dep-close]')) {
      closePopup();
      return;
    }
    if (e.target.closest('[data-dep-reset]')) {
      if (input) {
        input.value = nickName;
        input.focus();
      }
      return;
    }
    if (e.target.closest('[data-dep-save]')) {
      savePopup();
    }
  });
}

async function refreshLookupOrdersFromServer() {
  const apiBase = String(
    window.__BOOKING_API_BASE ||
      window.API_BASE ||
      'https://booking-api.dongjin3808.workers.dev'
  ).replace(/\/+$/, '');

  const normalizeOrderList = (payload) => {
    const rawList = Array.isArray(payload)
      ? payload
      : payload?.orders || payload?.rows || payload?.items || payload?.data || [];
    if (!Array.isArray(rawList)) return null;

    return rawList.map((o) => {
      const id = String(o?.orderId || o?.id || o?.docId || '').trim();
      const depositor = String(
        o?.depositorName ?? o?.depositor_name ?? o?.bankDepositor ?? ''
      ).trim();
      return {
        ...o,
        id: o?.id || id,
        orderId: o?.orderId || id,
        docId: o?.docId || id,
        depositorName: depositor || o?.depositorName || '',
        depositor_name: depositor || o?.depositor_name || '',
        bankDepositor: depositor || o?.bankDepositor || '',
      };
    });
  };

  const applyMerge = (freshList = null) => {
    if (Array.isArray(freshList)) {
      try {
        latestOrders = freshList;
      } catch (_) {}
      window.latestOrders = freshList;
      window.cachedOrders = freshList;
      try {
        localStorage.setItem('jangbogi_orders', JSON.stringify(freshList));
      } catch (_) {}
    }

    if (typeof mergeLatestDepositorIntoOrders !== 'function') return;
    try {
      if (Array.isArray(latestOrders)) {
        latestOrders = mergeLatestDepositorIntoOrders(latestOrders);
      }
    } catch (_) {}
    if (Array.isArray(window.latestOrders)) {
      window.latestOrders = mergeLatestDepositorIntoOrders(window.latestOrders);
    }
    if (Array.isArray(window.cachedOrders)) {
      window.cachedOrders = mergeLatestDepositorIntoOrders(window.cachedOrders);
    }
  };

  // 1순위: D1 /api/deals-orders 직접 재조회 (새로 구매된 주문·상품 누락 방지)
  try {
    const res = await fetch(`${apiBase}/api/deals-orders?_ts=${Date.now()}`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const json = await res.json();
      const freshList = normalizeOrderList(json);
      if (Array.isArray(freshList)) {
        applyMerge(freshList);
        return true;
      }
    }
  } catch (err) {
    console.warn('[lookup-refresh] direct deals-orders fetch failed:', err);
  }

  // 2순위: 기존 로더 폴백
  if (typeof window.fetchOrdersFromSheet === 'function') {
    const res = await Promise.resolve(window.fetchOrdersFromSheet(false, { force: true }));
    const freshList = normalizeOrderList(res);
    applyMerge(freshList);
    return true;
  }

  const fns = [
    window.loadOrders,
    window.fetchOrders,
    window.refreshOrders,
    window.reloadOrders,
    window.loadDashboardOrders,
    window.fetchDashboardData,
  ];

  for (let i = 0; i < fns.length; i += 1) {
    if (typeof fns[i] === 'function') {
      const res = await Promise.resolve(fns[i]());
      const freshList = normalizeOrderList(res);
      applyMerge(freshList);
      return true;
    }
  }
  return false;
}

  async function openLookupModal(initialQuery) {
    if (typeof initialQuery === 'string') lookupState.query = initialQuery;
    if (!lookupState.startDate) lookupState.startDate = toYmd(new Date());
    if (!lookupState.endDate) lookupState.endDate = toYmd(new Date());
    rangePickStep = 'idle';
    tempStartYmd = '';
    lookupState.isOpen = true;

    const existing = document.getElementById('dashQuickLookupModal');
    if (existing) existing.remove();

    const matched = getFilteredLookupOrders();
    const rangeBtnText = lookupState.dateMode === 'range'
      ? formatSlashRangeText(lookupState.startDate, lookupState.endDate)
      : '기간 선택';

    const modal = document.createElement('div');
    modal.id = 'dashQuickLookupModal';
    modal.className = 'ql-modal-backdrop';
    modal.innerHTML = `
  <div class="ql-modal-sheet" role="dialog" aria-modal="true" aria-label="고객 주문 빠른 조회">
    <div class="ql-sheet-header">
      <div class="ql-header-top">
        <div class="ql-header-title-wrap">
          <span class="ql-store-tag">${escapeHtml(STORE_TITLE)}</span>
          <h3 class="ql-header-title">고객 주문 조회</h3>
          <span id="qlModalCountPill" class="ql-count-pill">${matched.length}건</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
        <button type="button" id="qlBtnRefreshOrders" class="ql-chip-btn" style="height:30px;padding:0 10px;font-size:12px;white-space:nowrap;flex-shrink:0;">새로고침</button>
        <button type="button" id="qlBtnCloseModal" class="ql-close-btn" aria-label="닫기">&times;</button>
      </div>
      </div>

      <div class="ql-search-row">
        <input
          type="text"
          id="qlModalSearchInput"
          class="ql-modal-input"
          value="${escapeHtml(lookupState.query)}"
          placeholder="고객명, 뒷번호 4자리 또는 상품명"
          autocomplete="off"
        />
        <button type="button" id="qlBtnClearSearch" class="ql-clear-btn">지우기</button>
      </div>

      <div class="ql-filter-strip">
        <button type="button" class="ql-chip-btn ${lookupState.dateMode === 'all' ? 'is-active' : ''}" data-ql-datemode="all">전체</button>
        <button type="button" class="ql-chip-btn ${lookupState.dateMode === 'today' ? 'is-active' : ''}" data-ql-datemode="today">오늘</button>
        <button type="button" id="qlBtnRangeToggle" class="ql-chip-btn ${lookupState.dateMode === 'range' ? 'is-active' : ''}">${escapeHtml(rangeBtnText)}</button>

        <div class="ql-status-seg">
          <button type="button" class="ql-seg-btn ${lookupState.statusFilter === 'all' ? 'is-active' : ''}" data-ql-status="all">전체</button>
          <button type="button" class="ql-seg-btn ${lookupState.statusFilter === 'pending' ? 'is-active' : ''}" data-ql-status="pending">미완료</button>
          <button type="button" class="ql-seg-btn ${lookupState.statusFilter === 'done' ? 'is-active' : ''}" data-ql-status="done">완료</button>
        </div>

        <div id="qlRangeCalHost" style="width:100%;"></div>
      </div>
    </div>

    <div id="qlModalListScroll" class="ql-list-scroll">
      ${renderCustomerGroupsHtml(matched)}
    </div>
  </div>
`;

    document.documentElement.classList.add('modal-scroll-locked');
    document.body.classList.add('modal-scroll-locked');
    document.body.appendChild(modal);

    const calHost = modal.querySelector('#qlRangeCalHost');
    const rangeBtn = modal.querySelector('#qlBtnRangeToggle');

    function syncRangeBtnLabel() {
      if (!rangeBtn) return;
      if (rangePickStep === 'pickingEnd' && tempStartYmd) {
        rangeBtn.textContent = formatSlashRangeText(tempStartYmd, '');
        rangeBtn.classList.add('is-active');
      } else if (lookupState.dateMode === 'range' && lookupState.startDate) {
        rangeBtn.textContent = formatSlashRangeText(lookupState.startDate, lookupState.endDate || lookupState.startDate);
        rangeBtn.classList.add('is-active');
      } else {
        rangeBtn.textContent = '기간 선택';
        rangeBtn.classList.remove('is-active');
      }
    }

    function bindCalendarEvents() {
      if (!calHost) return;
      calHost.querySelectorAll('[data-cal-nav]').forEach((navBtn) => {
        navBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          calViewMonth += Number(navBtn.dataset.calNav || 0);
          if (calViewMonth < 0) { calViewMonth = 11; calViewYear -= 1; }
          else if (calViewMonth > 11) { calViewMonth = 0; calViewYear += 1; }
          calHost.innerHTML = renderRangeCalendarHtml();
          bindCalendarEvents();
        });
      });

      calHost.querySelectorAll('[data-pick-ymd]').forEach((dayBtn) => {
        dayBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const picked = dayBtn.dataset.pickYmd;
          if (!picked) return;

          if (rangePickStep !== 'pickingEnd') {
            rangePickStep = 'pickingEnd';
            tempStartYmd = picked;
            syncRangeBtnLabel();
            calHost.innerHTML = renderRangeCalendarHtml();
            bindCalendarEvents();
          } else {
            let s = tempStartYmd || picked;
            let eYmd = picked;
            if (s > eYmd) { const t = s; s = eYmd; eYmd = t; }
            lookupState.startDate = s;
            lookupState.endDate = eYmd;
            lookupState.dateMode = 'range';
            rangePickStep = 'idle';
            tempStartYmd = '';

            modal.querySelectorAll('[data-ql-datemode]').forEach((b) => b.classList.remove('is-active'));
            syncRangeBtnLabel();
            calHost.innerHTML = '';
            refreshLookupModalList();
          }
        });
      });
    }

    rangeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (calHost && calHost.innerHTML.trim() !== '') {
        calHost.innerHTML = '';
        rangePickStep = 'idle';
        tempStartYmd = '';
        syncRangeBtnLabel();
        return;
      }
      const baseStr = lookupState.startDate || toYmd(new Date());
      const [yNum, mNum] = baseStr.split('-').map(Number);
      if (yNum && mNum) { calViewYear = yNum; calViewMonth = mNum - 1; }
      rangePickStep = 'pickingEnd';
      tempStartYmd = '';
      syncRangeBtnLabel();
      if (calHost) {
        calHost.innerHTML = renderRangeCalendarHtml();
        bindCalendarEvents();
      }
    });

    const refreshBtn = modal.querySelector('#qlBtnRefreshOrders');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        if (refreshBtn.disabled) return;
        const origText = refreshBtn.textContent;
        refreshBtn.disabled = true;
        refreshBtn.textContent = '갱신중...';
        try {
          if (typeof refreshLookupOrdersFromServer === 'function') {
            await refreshLookupOrdersFromServer();
          }
          await refreshLookupModalList({ forceSync: false });
        } finally {
          refreshBtn.disabled = false;
          refreshBtn.textContent = origText;
        }
      });
    }

    const searchInput = modal.querySelector('#qlModalSearchInput');
    if (searchInput) {
      searchInput.focus();
      const len = searchInput.value.length;
      searchInput.setSelectionRange(len, len);
      searchInput.addEventListener('input', () => {
        lookupState.query = searchInput.value;
        const dashInput = document.getElementById('d2QuickLookupInput');
        if (dashInput) dashInput.value = lookupState.query;
        refreshLookupModalList();
      });
    }

    modal.querySelector('#qlBtnCloseModal')?.addEventListener('click', closeLookupModal);

    modal.querySelector('#qlBtnClearSearch')?.addEventListener('click', () => {
      lookupState.query = '';
      if (searchInput) { searchInput.value = ''; searchInput.focus(); }
      const dashInput = document.getElementById('d2QuickLookupInput');
      if (dashInput) dashInput.value = '';
      refreshLookupModalList();
    });

    modal.querySelectorAll('[data-ql-datemode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        lookupState.dateMode = btn.dataset.qlDatemode || 'all';
        rangePickStep = 'idle';
        tempStartYmd = '';
        if (calHost) calHost.innerHTML = '';
        syncRangeBtnLabel();
        modal.querySelectorAll('[data-ql-datemode]').forEach((b) => b.classList.toggle('is-active', b.dataset.qlDatemode === lookupState.dateMode));
        refreshLookupModalList();
      });
    });

    modal.querySelectorAll('[data-ql-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        lookupState.statusFilter = btn.dataset.qlStatus || 'all';
        modal.querySelectorAll('[data-ql-status]').forEach((b) => b.classList.toggle('is-active', b.dataset.qlStatus === lookupState.statusFilter));
        refreshLookupModalList();
      });
    });

    modal.querySelector('#qlModalListScroll')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-ql-act], .ql-item-restore-btn');
      if (!btn) return;
      const act = btn.dataset.qlAct || (btn.classList.contains('ql-item-restore-btn') ? 'restoreItem' : '');
      const oid = btn.dataset.oid;

      if (act === 'editCustMemo') {
        const ckey = btn.dataset.ckey || '';
        const metaMap = readOrderMetaMap();
        const curMemo = (metaMap[`cust_${ckey}`] && metaMap[`cust_${ckey}`].custMemo) || '';

        const nextMemo = await (async () => {
          if (typeof window.openCustomInputModal === 'function') {
            return await window.openCustomInputModal({
              title: `${STORE_TITLE} 고객 메모`,
              placeholder: '고객 메모를 입력하세요',
              defaultValue: curMemo,
              confirmText: '저장',
              cancelText: '취소'
            });
          }

          return await new Promise((resolve) => {
            const existing = document.getElementById('customCustMemoModal');
            if (existing) existing.remove();

            const backdrop = document.createElement('div');
            backdrop.id = 'customCustMemoModal';
            backdrop.style.cssText = [
              'position:fixed',
              'inset:0',
              'z-index:99999',
              'display:flex',
              'align-items:center',
              'justify-content:center',
              'padding:16px',
              'background:rgba(18, 15, 12, 0.56)',
              'backdrop-filter:blur(2px)'
            ].join(';');

            backdrop.innerHTML = `
            <div style="width:100%;max-width:400px;background:#fcfaf6;color:#261f1a;border:1px solid #e4d8c5;border-radius:18px;padding:20px;box-shadow:0 18px 42px rgba(20,15,10,0.28);font-family:inherit;">
              <div style="font-size:12px;font-weight:700;color:#8a6b49;margin-bottom:4px;">${escapeHtml(STORE_TITLE || '')}</div>
              <div style="font-size:17px;font-weight:700;margin-bottom:12px;">고객 메모 입력</div>
              <textarea id="customCustMemoInput" rows="3" placeholder="고객 메모를 입력하세요" style="width:100%;box-sizing:border-box;border:1px solid #d8c8b0;border-radius:12px;padding:11px 12px;font-size:14px;line-height:1.45;background:#fffdf9;color:#261f1a;outline:none;resize:vertical;">${escapeHtml(curMemo)}</textarea>
              <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;">
                <button type="button" id="customCustMemoCancel" style="padding:10px 16px;border-radius:11px;border:1px solid #ddd0bc;background:#f3ece1;color:#4a3e33;font-size:14px;font-weight:600;cursor:pointer;">취소</button>
                <button type="button" id="customCustMemoSave" style="padding:10px 18px;border-radius:11px;border:none;background:#261f1a;color:#fbf8f3;font-size:14px;font-weight:700;cursor:pointer;">저장</button>
              </div>
            </div>
          `;

            document.body.appendChild(backdrop);

            const textarea = backdrop.querySelector('#customCustMemoInput');
            const btnCancel = backdrop.querySelector('#customCustMemoCancel');
            const btnSave = backdrop.querySelector('#customCustMemoSave');

            const cleanup = (val) => {
              backdrop.remove();
              resolve(val);
            };

            btnCancel.addEventListener('click', () => cleanup(null));
            backdrop.addEventListener('click', (ev) => {
              if (ev.target === backdrop) cleanup(null);
            });
            btnSave.addEventListener('click', () => cleanup(textarea ? textarea.value : ''));
            if (textarea) {
              textarea.focus();
              textarea.setSelectionRange(textarea.value.length, textarea.value.length);
              textarea.addEventListener('keydown', (ev) => {
                if (ev.key === 'Enter' && !ev.shiftKey) {
                  ev.preventDefault();
                  cleanup(textarea.value);
                } else if (ev.key === 'Escape') {
                  cleanup(null);
                }
              });
            }
          });
        })();

        if (nextMemo !== null) {
          writeOrderMeta(`cust_${ckey}`, { custMemo: String(nextMemo).trim() });
          refreshLookupModalList();
          if (window.UI && typeof UI.toast === 'function') {
            UI.toast('고객 메모가 저장되었습니다.', 'success');
          }
        }
        return;
      }

      if (!oid) return;
      const target = latestOrders.find((o) => String(o.orderId) === String(oid));
      if (!target) return;
      const items = parseOrderItems(target);

      if (btn.disabled) return;
      const prevBtnText = btn.textContent;
      btn.disabled = true;

      try {
        if (act === 'toggleItemPrepay') {
          const idx = Number(btn.dataset.idx);
          if (Number.isNaN(idx)) return;
          const metaMap = readOrderMetaMap();
          const meta = metaMap[oid] || {};
          const nextMap = { ...(meta.prepaidItems || {}) };
          nextMap[String(idx)] = !Boolean(nextMap[String(idx)]);
          writeOrderMeta(oid, { prepaidItems: nextMap });
          refreshLookupModalList();
        } else if (act === 'editDepositor') {
          openDepositorEditModal(oid, target);
        } else if (act === 'printSlip') {
          const summaryTxt = buildSummaryFromItems(items);
          const win = window.open('', '_blank', 'width=380,height=520');
          if (win) {
            win.document.write(`
          <html><body style="font-family:sans-serif;padding:16px;">
            <h3 style="margin:0 0 8px;">${escapeHtml(STORE_TITLE)} 주문 전표</h3>
            <div>고객: ${escapeHtml(target.customerName || '')} (${escapeHtml(target.customerPhone || '')})</div>
            <div>상품: ${escapeHtml(summaryTxt)}</div>
            <div>합계: ${won(target.totalPrice)}</div>
            <script>window.print();</script>
          </body></html>
        `);
          }
        } else if (act === 'copyNotice') {
          const msg = `[${STORE_TITLE}] ${target.customerName || '고객'}님 예약하신 상품 픽업 준비 안내드립니다.`;
          try {
            await navigator.clipboard.writeText(msg);
            if (window.UI && typeof UI.toast === 'function') UI.toast('픽업요청톡 문구를 복사했습니다.', 'success');
          } catch (err) {}
        } else if (act === 'askCancelItem') {
          const idx = Number(btn.dataset.idx);
          if (Number.isNaN(idx) || !items[idx]) return;

          if (typeof openPartialCancelConfirm === 'function') {
            openPartialCancelConfirm(oid, idx);
            return;
          }

          const itemName = items[idx].productTitle || items[idx].name || '상품';
          const ok = window.confirm(`"${itemName}" 항목을 매장취소 처리할까요?`);
          if (!ok) return;

          const nextItems = items.map((it, i) => (i === idx ? { ...it, itemStatus: '매장취소', cancelBy: '매장' } : it));
          const allCanceled = nextItems.every((it) => isItemCanceled(it));
          const metaPatch = {};
          if (allCanceled) {
            metaPatch.canceledAt = formatFullStamp(new Date());
            metaPatch.cancelBy = '매장';
          }
          writeOrderMeta(oid, metaPatch);
          await persistLookupOrderChange(oid, {
            items: nextItems,
            itemsJson: JSON.stringify(nextItems),
            itemsSummary: buildSummaryFromItems(nextItems),
            totalPrice: allCanceled ? 0 : calcActiveTotal(nextItems),
            status: allCanceled ? '전체취소' : (isDoneOrder(target) ? '완료' : (isPrepOrder(target) ? '준비' : '부분취소')),
            cancelBy: allCanceled ? '매장' : target.cancelBy
          });
        } else if (act === 'pickItem') {
          const idx = Number(btn.dataset.idx);
          if (!items[idx]) return;
          const nextItems = items.map((it, i) => (i === idx ? { ...it, itemStatus: '픽업완료' } : it));
          const allResolved = nextItems.every((x) => isItemCanceled(x) || isItemPicked(x));
          if (allResolved) {
            writeOrderMeta(oid, { doneAt: formatFullStamp(new Date()) });
          }
          await persistLookupOrderChange(oid, {
            items: nextItems,
            itemsJson: JSON.stringify(nextItems),
            itemsSummary: buildSummaryFromItems(nextItems),
            totalPrice: calcActiveTotal(nextItems),
            status: allResolved ? '완료' : '준비'
          });
        } else if (act === 'restoreItem' || act === 'unpickItem') {
          const idx = Number(btn.dataset.idx);
          if (Number.isNaN(idx) || !items[idx]) return;
          const nextItems = items.map((it, i) => (i === idx ? { ...it, itemStatus: '대기', cancelBy: '' } : it));
          const anyPicked = nextItems.some((x) => isItemPicked(x));
          const nextStatus = anyPicked ? '준비' : (isPrepOrder(target) ? '준비' : '주문접수');
          if (act === 'restoreItem') writeOrderMeta(oid, { canceledAt: '', cancelBy: '' });
          await persistLookupOrderChange(oid, {
            items: nextItems,
            itemsJson: JSON.stringify(nextItems),
            itemsSummary: buildSummaryFromItems(nextItems),
            totalPrice: calcActiveTotal(nextItems),
            status: nextStatus,
            cancelBy: ''
          });
          if (window.UI && typeof UI.toast === 'function') {
            UI.toast(act === 'unpickItem' ? '픽업 상태가 복구되었습니다.' : '취소 항목이 복구되었습니다.', 'success');
          }
        } else if (act === 'confirmOrder') {
          await persistLookupOrderChange(oid, { status: '준비' });
        } else if (act === 'completePickup') {
          const nextItems = items.map((it) => (isItemCanceled(it) ? it : { ...it, itemStatus: '픽업완료' }));
          writeOrderMeta(oid, { doneAt: formatFullStamp(new Date()) });
          await persistLookupOrderChange(oid, {
            items: nextItems,
            itemsJson: JSON.stringify(nextItems),
            itemsSummary: buildSummaryFromItems(nextItems),
            status: '완료'
          });
        } else if (act === 'revertPickup') {
          const nextItems = items.map((it) => (isItemPicked(it) ? { ...it, itemStatus: '대기' } : it));
          await persistLookupOrderChange(oid, {
            items: nextItems,
            itemsJson: JSON.stringify(nextItems),
            itemsSummary: buildSummaryFromItems(nextItems),
            status: '준비'
          });
        } else if (act === 'cancelOrder') {
          const nextItems = items.map((it) => (isItemCanceled(it) ? it : { ...it, itemStatus: '매장취소', cancelBy: '매장' }));
          writeOrderMeta(oid, { canceledAt: formatFullStamp(new Date()), cancelBy: '매장' });
          await persistLookupOrderChange(oid, {
            items: nextItems,
            itemsJson: JSON.stringify(nextItems),
            itemsSummary: buildSummaryFromItems(nextItems),
            totalPrice: 0,
            status: '전체취소',
            cancelBy: '매장'
          });
        } else if (act === 'restoreOrder') {
          const hasIdxAttr = btn.dataset.idx !== undefined && btn.dataset.idx !== '';
          const idx = hasIdxAttr ? Number(btn.dataset.idx) : NaN;

          if (!Number.isNaN(idx) && items[idx]) {
            const nextItems = items.map((it, i) => (i === idx ? { ...it, itemStatus: '대기', cancelBy: '' } : it));
            const anyPicked = nextItems.some((x) => isItemPicked(x));
            const nextStatus = anyPicked ? '준비' : (isPrepOrder(target) ? '준비' : '주문접수');
            writeOrderMeta(oid, { canceledAt: '', cancelBy: '' });
            await persistLookupOrderChange(oid, {
              items: nextItems,
              itemsJson: JSON.stringify(nextItems),
              itemsSummary: buildSummaryFromItems(nextItems),
              totalPrice: calcActiveTotal(nextItems),
              status: nextStatus,
              cancelBy: ''
            });
            if (window.UI && typeof UI.toast === 'function') {
              UI.toast('취소 항목이 복구되었습니다.', 'success');
            }
          } else {
            const nextItems = items.map((it) => ({ ...it, itemStatus: '대기', cancelBy: '' }));
            writeOrderMeta(oid, { canceledAt: '', cancelBy: '' });
            await persistLookupOrderChange(oid, {
              items: nextItems,
              itemsJson: JSON.stringify(nextItems),
              itemsSummary: buildSummaryFromItems(nextItems),
              totalPrice: calcActiveTotal(nextItems),
              status: '주문접수',
              cancelBy: ''
            });
            if (window.UI && typeof UI.toast === 'function') {
              UI.toast('주문이 복구되었습니다.', 'success');
            }
          }
        }
      } catch (err) {
        console.error('주문 처리 중 오류:', err);
        if (window.UI && typeof UI.toast === 'function') {
          UI.toast('처리 중 오류가 발생했습니다.', 'error');
        }
      } finally {
        if (btn && btn.isConnected) {
          btn.disabled = false;
          btn.textContent = prevBtnText;
        }
      }
    });

    refreshLookupModalList();
    if (searchInput) {
      searchInput.focus();
      const len = searchInput.value.length;
      searchInput.setSelectionRange(len, len);
    }
  }

  function applyActiveTab(container) {
    if (!container) return;
    const validTabs = ['ops', 'sales', 'activity'];
    if (!validTabs.includes(activeTab)) activeTab = 'ops';

    container.querySelectorAll('[data-d2-tab]').forEach((btn) => btn.classList.toggle('active', btn.dataset.d2Tab === activeTab));
    container.querySelectorAll('[data-d2-pane]').forEach((pane) => pane.classList.toggle('active', pane.dataset.d2Pane === activeTab));
  }

  let lastTypingAt = 0;

  function render() {
    try {
      injectDashboardStyles();
      const container = ensureDashboardContainer();
      const orders = Array.isArray(latestOrders) ? latestOrders : [];

      const prevActive = document.activeElement;
      const hadQuickInputFocus = Boolean(
        prevActive &&
        prevActive.id === 'd2QuickLookupInput' &&
        !lookupState.isOpen
      );
      const prevSelStart = hadQuickInputFocus && typeof prevActive.selectionStart === 'number'
        ? prevActive.selectionStart
        : null;
      const prevSelEnd = hadQuickInputFocus && typeof prevActive.selectionEnd === 'number'
        ? prevActive.selectionEnd
        : null;
      const prevTypedVal = hadQuickInputFocus ? prevActive.value : lookupState.query;

      const now = new Date();
      const todayKey = toYmd(now);
      const monthKey = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;

      const validOrders = orders.filter((o) => !isCanceledOrder(o));
      const canceledOrders = orders.filter((o) => isCanceledOrder(o));

      const todayValid = validOrders.filter((o) => toYmd((o && o.createdAt) || now) === todayKey);
      const todayOrdersCount = todayValid.length;
      const todaySales = todayValid.reduce((s, o) => s + Number((o && o.totalPrice) || 0), 0);
      const todayUnprocessed = orders.filter((o) => isPendingOrder(o) && !isCanceledOrder(o)).length;

      const monthValid = validOrders.filter((o) => toYmd((o && o.createdAt) || now).startsWith(monthKey));
      const monthCanceled = canceledOrders.filter((o) => toYmd((o && o.createdAt) || now).startsWith(monthKey));
      const monthSales = monthValid.reduce((s, o) => s + Number((o && o.totalPrice) || 0), 0);
      const monthOrderCount = monthValid.length;
      const avgOrderPrice = monthOrderCount > 0 ? Math.round(monthSales / monthOrderCount) : 0;

      const campaigns = buildCampaignCards(orders);
      const trendPoints = buildTrendSeries(orders, trendPeriod);
      const recentOrders = orders.slice(0, 6);

      const topBarHtml = `
        <div class="d2-topbar">
          <div class="d2-topbar-head" style="display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;">
            <div class="d2-brand-group" style="display:flex;align-items:center;gap:7px;min-width:0;">
              <span class="d2-date-chip" style="font-size:13.5px;font-weight:700;letter-spacing:0.01em;line-height:1.25;white-space:nowrap;">${escapeHtml(
                typeof formatLiveDateTime === "function"
                  ? formatLiveDateTime(new Date())
                  : (() => {
                      const d = new Date();
                      const pad = (n) => String(n).padStart(2, "0");
                      return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
                    })()
              )}</span>
              <span id="pe-net-status-badge" style="display:inline-flex;align-items:center;gap:5px;padding:3px 8px;border-radius:999px;background:rgba(110,231,183,0.14);border:1px solid rgba(110,231,183,0.35);color:#a7f3d0;font-size:11px;font-weight:700;letter-spacing:0.01em;white-space:nowrap;line-height:1.2;">
                <span id="pe-net-status-dot" style="width:6px;height:6px;border-radius:50%;background:#6ee7b7;box-shadow:0 0 6px rgba(110,231,183,0.75);display:inline-block;"></span>
                <span id="pe-net-status-text">원활</span>
              </span>
            </div>
            <button type="button" id="btnDashRefreshClock" aria-label="새로고침" title="새로고침" onclick="location.reload()" style="flex-shrink:0;width:30px;height:30px;border-radius:999px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.06);color:#f3ead8;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;transition:background 0.15s ease,border-color 0.15s ease;" onmouseenter="this.style.background='rgba(218,179,106,0.18)';this.style.borderColor='rgba(218,179,106,0.45)';" onmouseleave="this.style.background='rgba(255,255,255,0.06)';this.style.borderColor='rgba(255,255,255,0.16)';">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 12a9 9 0 1 1-2.64-6.36"></path>
                <polyline points="21 3 21 9 15 9"></polyline>
              </svg>
            </button>
          </div>
          <div class="d2-pulse-strip">
            <button type="button" class="d2-pulse-cell" data-dash-nav="orders">
              <div class="d2-pulse-k">오늘 주문</div>
              <div class="d2-pulse-v">${todayOrdersCount}건</div>
            </button>
            <button type="button" class="d2-pulse-cell" data-dash-nav="orders">
              <div class="d2-pulse-k">오늘 매출</div>
              <div class="d2-pulse-v mint">${won(todaySales)}</div>
            </button>
            <button type="button" class="d2-pulse-cell" data-dash-nav="orders">
              <div class="d2-pulse-k">미처리</div>
              <div class="d2-pulse-v alert">${todayUnprocessed}건</div>
            </button>
            <button type="button" class="d2-pulse-cell" data-dash-nav="campaigns">
              <div class="d2-pulse-k">진행 행사</div>
              <div class="d2-pulse-v">${campaigns.length}개</div>
            </button>
          </div>
        </div>
      `;

      const quickLookupBarHtml = `
        <form id="d2QuickLookupForm" class="d2-quick-lookup-bar" autocomplete="off">
          <span aria-hidden="true" style="color:#0f766e;font-size:14px;">🔍</span>
          <input
            type="text"
            id="d2QuickLookupInput"
            class="d2-ql-input"
            value="${escapeHtml(prevTypedVal)}"
            placeholder="고객명 · 뒷번호 4자리 바로 조회"
          />
          <button type="submit" class="d2-ql-btn">조회</button>
        </form>
      `;

      const tabBarHtml = `
        <div class="d2-tab-bar" role="tablist">
          <button type="button" class="d2-tab-btn ${activeTab === 'ops' ? 'active' : ''}" data-d2-tab="ops">오늘 운영</button>
          <button type="button" class="d2-tab-btn ${activeTab === 'sales' ? 'active' : ''}" data-d2-tab="sales">매출·추이</button>
          <button type="button" class="d2-tab-btn ${activeTab === 'activity' ? 'active' : ''}" data-d2-tab="activity">행사·주문</button>
        </div>
      `;

      const quickNavHtml = `
        <div class="d2-panel">
          <div class="d2-panel-head"><h3 class="d2-panel-title">메뉴 바로가기</h3></div>
          <div class="d2-nav-grid">
            <button type="button" class="d2-nav-tile" data-dash-nav="live-orders">실시간주문</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="campaigns">행사 관리</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="orders">주문 관리</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="products">상품 관리</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="category">카테고리</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="phrases">판매문구</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="orderOptions">주문서 선택옵션</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="donkas-settings">돈가스 예약 설정</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="settings">설정</button>
          </div>
        </div>
      `;

      const campaignListHtml = `
        <div class="d2-panel">
          <div class="d2-panel-head">
            <h3 class="d2-panel-title">진행중 행사</h3>
            <button type="button" class="d2-link-btn" data-dash-nav="campaigns">전체 보기 →</button>
          </div>
          ${campaigns.map((c) => `
            <div class="d2-row-item">
              <div class="d2-row-main">
                <div class="d2-row-title-line">
                  <span class="d2-dday">${escapeHtml(c.dDayText)}</span>
                  <span class="d2-row-title">${escapeHtml(c.name)}</span>
                </div>
                <div class="d2-row-sub">${c.orderCount}건 · ${won(c.amount)}</div>
              </div>
              <div class="d2-row-actions">
                <button type="button" class="d2-mini-btn ghost" data-copy-url="${escapeHtml(c.url)}">복사</button>
                <button type="button" class="d2-mini-btn dark" data-dash-nav="campaigns">이동</button>
              </div>
            </div>
          `).join('')}
        </div>
      `;

      const recentOrderListHtml = `
        <div class="d2-panel">
          <div class="d2-panel-head">
            <h3 class="d2-panel-title">최근 주문</h3>
            <button type="button" class="d2-link-btn" data-dash-nav="orders">주문 관리 →</button>
          </div>
          ${recentOrders.length === 0
            ? `<div class="d2-row-sub" style="text-align:center; padding:12px 0;">최근 주문 내역이 없습니다.</div>`
            : recentOrders.map((o) => `
              <div class="d2-row-item" data-open-customer-modal="${escapeHtml((o && (o.customerPhone || o.customerName)) || '')}">
                <div class="d2-row-main">
                  <div class="d2-row-title-line"><span class="d2-row-title">${escapeHtml((o && o.customerName) || '고객')}</span></div>
                  <div class="d2-row-sub">${escapeHtml(getOrderItemsText(o))}</div>
                </div>
                <div class="d2-row-right">
                  <div class="d2-row-amt">${won(isCanceledOrder(o) ? 0 : (o && o.totalPrice))}</div>
                  <div class="d2-row-time">${toShortDotDate(o && o.createdAt)}</div>
                </div>
              </div>
            `).join('')}
        </div>
      `;

      const salesBlockHtml = `
        <div class="d2-panel">
          <div class="d2-panel-head"><h3 class="d2-panel-title">이번 달 집계 (${monthKey})</h3></div>
          <div class="d2-metric-grid">
            <div class="d2-metric-box"><div class="d2-metric-k">총 매출</div><div class="d2-metric-v">${won(monthSales)}</div></div>
            <div class="d2-metric-box"><div class="d2-metric-k">총 주문</div><div class="d2-metric-v">${monthOrderCount}건</div></div>
            <div class="d2-metric-box"><div class="d2-metric-k">평균 단가</div><div class="d2-metric-v">${won(avgOrderPrice)}</div></div>
            <div class="d2-metric-box"><div class="d2-metric-k">취소 건수</div><div class="d2-metric-v">${monthCanceled.length}건</div></div>
          </div>
        </div>
        <div class="d2-panel">
          <div class="d2-panel-head">
            <h3 class="d2-panel-title">매출·주문 추이</h3>
            <div class="d2-period-pills">
              <button type="button" class="d2-pill-btn ${trendPeriod === 'daily' ? 'active' : ''}" data-period="daily">일별</button>
              <button type="button" class="d2-pill-btn ${trendPeriod === 'weekly' ? 'active' : ''}" data-period="weekly">주별</button>
              <button type="button" class="d2-pill-btn ${trendPeriod === 'monthly' ? 'active' : ''}" data-period="monthly">월별</button>
            </div>
          </div>
          <div class="d2-chart-label teal">매출 추이</div>
          ${renderSalesLineSvg(trendPoints)}
          <div class="d2-chart-label slate">주문 건수</div>
          ${renderOrderBarSvg(trendPoints)}
        </div>
      `;

      container.innerHTML = `
        <div class="d2-shell">
          ${topBarHtml}
          ${quickLookupBarHtml}
          ${tabBarHtml}
          <div class="d2-tab-pane ${activeTab === 'ops' ? 'active' : ''}" data-d2-pane="ops">
            ${quickNavHtml}
          </div>
          <div class="d2-tab-pane ${activeTab === 'sales' ? 'active' : ''}" data-d2-pane="sales">${salesBlockHtml}</div>
          <div class="d2-tab-pane ${activeTab === 'activity' ? 'active' : ''}" data-d2-pane="activity">
            ${campaignListHtml}
            ${recentOrderListHtml}
          </div>
          <button type="button" class="d2-cta-btn" data-dash-nav="orders">전체 주문 화면 열기</button>
          <div class="d2-footer">
            <div>${escapeHtml(STORE_TITLE)} 운영 콘솔 · 실시간 주문/행사 현황</div>
            <div>Copyright © 2026 All Rights Reserved.</div>
          </div>
        </div>
      `;

      const qlForm = container.querySelector('#d2QuickLookupForm');
      const qlInput = container.querySelector('#d2QuickLookupInput');
      qlInput?.addEventListener('input', () => {
        lastTypingAt = Date.now();
        lookupState.query = qlInput.value;
      });
      qlForm?.addEventListener('submit', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openLookupModal(qlInput ? qlInput.value : '');
      });

      if (hadQuickInputFocus && qlInput) {
        qlInput.focus({ preventScroll: true });
        if (prevSelStart !== null && prevSelEnd !== null) {
          try {
            qlInput.setSelectionRange(prevSelStart, prevSelEnd);
          } catch (selErr) {}
        }
      }

      container.querySelectorAll('[data-open-customer-modal]').forEach((row) => {
        row.addEventListener('click', (e) => {
          e.stopPropagation();
          openLookupModal(row.dataset.openCustomerModal || '');
        });
      });

      container.querySelectorAll('[data-d2-tab]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const nextTab = btn.dataset.d2Tab;
          if (!nextTab || activeTab === nextTab) return;
          activeTab = nextTab;
          applyActiveTab(container);
        });
      });

      container.querySelectorAll('[data-period]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          trendPeriod = btn.dataset.period || 'daily';
          render();
        });
      });

      container.querySelector('#btnDashGuide')?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (window.UI && typeof UI.alert === 'function') {
          UI.alert({
            title: `${STORE_TITLE} 운영 콘솔 안내`,
            message: '고객명이나 뒷번호 4자리로 조회한 뒤, 개별 상품 취소하기/취소복구/픽업하기/픽업복구와 주문 확정·취소·복구를 바로 처리할 수 있습니다.'
          });
        }
      });

      container.querySelectorAll('[data-dash-nav]').forEach((btn) => {
        if (btn.hasAttribute('data-d2-tab')) return;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const target = btn.dataset.dashNav;
          if (!target) return;

          if (target === 'donkas-settings') {
            window.location.href = 'donkas/donkas-settings.html';
            return;
          }

          const navFn = typeof window.switchMenu === 'function'
            ? window.switchMenu
            : (typeof switchMenu === 'function' ? switchMenu : null);
          if (navFn) navFn(target);
        });
      });

      container.querySelectorAll('[data-copy-url]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const url = btn.dataset.copyUrl || '';
          try {
            await navigator.clipboard.writeText(url);
            if (window.UI && typeof UI.toast === 'function') UI.toast('행사 링크를 복사했습니다.', 'success');
          } catch (err) {}
        });
      });

      if (lookupState.isOpen) refreshLookupModalList();
    } catch (err) {
      console.error('[AdminDashboard render error]', err);
    }
  }

  let dashboardInitScheduled = false;

  function init() {
    render();
    if (!dashboardInitScheduled) {
      dashboardInitScheduled = true;
      setTimeout(() => {
        dashboardInitScheduled = false;
        if (!document.querySelector('#view-dashboard .d2-shell')) {
          render();
        } else {
          ensureDashboardContainer();
          applyActiveTab(document.getElementById('view-dashboard'));
        }
      }, 200);
    }
  }

  function setOrders(orders) {
    latestOrders = Array.isArray(orders) ? orders : [];
    window.latestOrders = latestOrders;
    const activeEl = document.activeElement;
    const isTypingInQuickBox = Boolean(
      activeEl &&
      activeEl.id === 'd2QuickLookupInput' &&
      !lookupState.isOpen &&
      (Date.now() - lastTypingAt < 2500)
    );
    if (isTypingInQuickBox) return;
    render();
  }

  function shouldSkipAutoDashboardInit() {
    try {
      return sessionStorage.getItem('admin_last_active_view_v1') === 'live-orders';
    } catch (e) {
      return false;
    }
  }

  if (!shouldSkipAutoDashboardInit()) {
    if (document.readyState !== 'loading') setTimeout(() => init(), 0);
    else document.addEventListener('DOMContentLoaded', () => init(), { once: true });
  }

  // =========================================================================
  // 메인 설정 탭 시스템 (Cloudflare D1 /api/admin/members 연동)
  // =========================================================================
  const SETTINGS_TABS = [
    { id: 'accounts', label: '계정 승인' }
  ];

  let activeSettingsTab = 'accounts';
  let adminAccountsCache = [];
  let isLoadingAdminAccounts = false;
  let adminSessionPollTimer = null;

  function isSettingsViewActive() {
    const sec = document.getElementById('view-settings');
    if (!sec) return false;
    if (sec.classList.contains('hidden')) return false;
    return window.getComputedStyle(sec).display !== 'none';
  }

  async function hashPasswordSha256(plainText) {
    const input = String(plainText || '');
    if (!window.crypto || !window.crypto.subtle) return input;
    const enc = new TextEncoder();
    const buf = await window.crypto.subtle.digest('SHA-256', enc.encode(input));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toLowerCase();
  }

  async function requestAdminMembersApi(pathOrUrl = '', options = {}) {
    const targetUrl = pathOrUrl
      ? `${ADMIN_MEMBERS_API}/${encodeURIComponent(String(pathOrUrl))}`
      : ADMIN_MEMBERS_API;
    const res = await fetch(targetUrl, {
      cache: 'no-store',
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `관리자 계정 API 오류 (${res.status})`);
    }
    return data;
  }

  function normalizeMasterFlag(data) {
    if (!data || typeof data !== 'object') return false;
    if (
      data.isMaster === true ||
      data.master === true ||
      data.is_master === true ||
      Number(data.is_master) === 1
    ) {
      return true;
    }
    const role = String(data.role || data.grade || data.level || '').trim().toLowerCase();
    return ['master', '마스터', 'superadmin', 'super_admin', 'owner'].includes(role);
  }

  function getCurrentAdminSessionId() {
    try {
      const raw = sessionStorage.getItem('gonggu_admin_session_v1');
      if (!raw) return '';
      const parsed = JSON.parse(raw);
      return String((parsed && parsed.adminId) || '').trim();
    } catch (e) {
      return '';
    }
  }

  function syncCurrentSessionMasterFlag(isMasterVal) {
    try {
      const raw = sessionStorage.getItem('gonggu_admin_session_v1');
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.adminId) return;
      parsed.isMaster = Boolean(isMasterVal);
      parsed.role = isMasterVal ? 'master' : 'admin';
      sessionStorage.setItem('gonggu_admin_session_v1', JSON.stringify(parsed));
    } catch (e) {}
  }

  function updateCurrentSessionAdminId(nextId) {
    try {
      const cleanNext = String(nextId || '').trim();
      if (!cleanNext) return;
      const raw = sessionStorage.getItem('gonggu_admin_session_v1');
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.adminId) return;
      parsed.adminId = cleanNext;
      if (parsed.name === undefined || !String(parsed.name || '').trim()) {
        parsed.name = cleanNext;
      }
      sessionStorage.setItem('gonggu_admin_session_v1', JSON.stringify(parsed));
    } catch (e) {}
  }

  function isCurrentAdminMaster() {
    try {
      const raw = sessionStorage.getItem('gonggu_admin_session_v1');
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.isMaster === 'boolean') {
        return parsed.isMaster;
      }
      const myId = String((parsed && parsed.adminId) || '').trim();
      const matched = adminAccountsCache.find((a) => a.adminId === myId || a.docId === myId);
      return Boolean(matched && matched.isMaster);
    } catch (e) {
      return false;
    }
  }

  function renderAccountStatusBadge(status) {
    const st = String(status || '대기').trim();
    if (st === '승인') {
      return `<span style="display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:800;background:#dcfce7;color:#166534;white-space:nowrap;">승인</span>`;
    }
    if (st === '거절') {
      return `<span style="display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:800;background:#fee2e2;color:#991b1b;white-space:nowrap;">거절</span>`;
    }
    return `<span style="display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:800;background:#fef3c7;color:#92400e;white-space:nowrap;">대기</span>`;
  }

  async function loadAdminAccountsList() {
    if (isLoadingAdminAccounts) return;
    isLoadingAdminAccounts = true;
    const host = document.getElementById('settingsAccountListBox');
    if (host) {
      host.innerHTML = `<div style="padding:20px;text-align:center;color:#665c53;font-size:13px;">계정 목록을 불러오는 중...</div>`;
    }
    try {
      const data = await requestAdminMembersApi('', { method: 'GET' });
      const rows = Array.isArray(data.rows)
        ? data.rows
        : Array.isArray(data.items)
          ? data.items
          : [];

      const list = rows.map((row) => {
        const docId = String((row && (row.id || row.docId || row.adminId)) || '').trim();
        return {
          docId,
          adminId: String((row && (row.adminId || row.id)) || docId || '').trim(),
          name: String((row && row.name) || '').trim(),
          status: String((row && row.status) || '대기').trim(),
          isMaster: normalizeMasterFlag(row),
          password: row && row.password !== undefined ? String(row.password) : '',
          passwordHash: row && row.passwordHash !== undefined ? String(row.passwordHash) : '',
          requestedAt: String((row && row.requestedAt) || '').trim(),
          lastLoginAt: String((row && row.lastLoginAt) || '').trim(),
          approvedAt: String((row && row.approvedAt) || '').trim(),
          rejectedAt: String((row && row.rejectedAt) || '').trim()
        };
      });

      const orderWeight = { '대기': 0, '승인': 1, '거절': 2 };
      list.sort((a, b) => {
        const wa = Object.prototype.hasOwnProperty.call(orderWeight, a.status) ? orderWeight[a.status] : 9;
        const wb = Object.prototype.hasOwnProperty.call(orderWeight, b.status) ? orderWeight[b.status] : 9;
        if (wa !== wb) return wa - wb;
        return a.adminId.localeCompare(b.adminId, 'ko');
      });

      adminAccountsCache = list;

      const myId = getCurrentAdminSessionId();
      if (myId) {
        const me = list.find((item) => item.adminId === myId || item.docId === myId);
        if (me) {
          syncCurrentSessionMasterFlag(Boolean(me.isMaster));
        }
      }

      renderAdminAccountsListHtml();
    } catch (err) {
      console.error('[loadAdminAccountsList error]', err);
      if (host) {
        host.innerHTML = `<div style="padding:16px;text-align:center;color:#b91c1c;font-size:13px;font-weight:700;">계정 목록을 불러오지 못했습니다.</div>`;
      }
    } finally {
      isLoadingAdminAccounts = false;
    }
  }

  function renderAdminAccountsListHtml() {
    const host = document.getElementById('settingsAccountListBox');
    if (!host) return;

    const myId = getCurrentAdminSessionId();

    if (!adminAccountsCache.length) {
      host.innerHTML = `
        <div style="padding:24px 12px;text-align:center;color:#665c53;font-size:13px;background:#f7f3eb;border-radius:14px;border:1px solid rgba(24,20,18,0.08);">
          등록되거나 승인 요청된 관리자 계정이 없습니다.
        </div>
      `;
      return;
    }

    host.innerHTML = adminAccountsCache.map((acc) => {
      const isMe = Boolean(myId && (acc.adminId === myId || acc.docId === myId));
      const isMasterAcc = Boolean(acc.isMaster);
      const st = acc.status || '대기';
      const timeLabel = acc.lastLoginAt
        ? `최근접속 ${toShortDotDate(acc.lastLoginAt)}`
        : (acc.requestedAt ? `요청 ${toShortDotDate(acc.requestedAt)}` : '');

      const subParts = [];
      if (acc.name && acc.name !== acc.adminId) subParts.push(escapeHtml(acc.name));
      if (timeLabel) subParts.push(`<span style="white-space:nowrap;">${escapeHtml(timeLabel)}</span>`);
      const subTextHtml = subParts.length
        ? subParts.join(' <span style="opacity:0.45;">·</span> ')
        : '계정 상태 및 권한 관리 가능';

      return `
        <div style="display:flex;flex-direction:column;gap:10px;padding:14px;border:1px solid rgba(24,20,18,0.1);border-radius:15px;background:#ffffff;box-shadow:0 6px 18px -14px rgba(24,20,18,0.22);box-sizing:border-box;">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;">
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-bottom:4px;">
                <strong style="font-size:14.5px;font-weight:800;color:#181412;letter-spacing:-0.01em;word-break:break-all;">${escapeHtml(acc.adminId)}</strong>
                ${renderAccountStatusBadge(st)}
                ${isMasterAcc ? `<span style="display:inline-flex;align-items:center;padding:2px 7px;border-radius:999px;font-size:10.5px;font-weight:800;background:rgba(184,131,58,0.16);color:#9d6c29;white-space:nowrap;">마스터</span>` : ''}
                ${isMe ? `<span style="display:inline-flex;align-items:center;padding:2px 7px;border-radius:999px;font-size:10.5px;font-weight:700;background:#f3efe6;color:#5c5249;white-space:nowrap;">현재 로그인</span>` : ''}
              </div>
              <div style="font-size:11.5px;color:#73675c;line-height:1.45;">
                ${subTextHtml}
              </div>
            </div>

            <label style="display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:10px;background:${isMe ? '#f3efe6' : '#faf7f2'};border:1px solid rgba(24,20,18,0.09);cursor:${isMe ? 'default' : 'pointer'};font-size:11.5px;font-weight:700;color:${isMe ? '#7c7065' : '#2e2722'};user-select:none;white-space:nowrap;flex-shrink:0;">
              <input
                type="checkbox"
                data-master-check="${escapeHtml(acc.docId)}"
                ${isMasterAcc ? 'checked' : ''}
                ${isMe ? 'disabled' : ''}
                style="width:14px;height:14px;margin:0;accent-color:#b8833a;cursor:${isMe ? 'default' : 'pointer'};flex-shrink:0;"
              />
              <span style="white-space:nowrap;">${isMe ? '내 마스터 고정' : '마스터 권한'}</span>
            </label>
          </div>

          <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;padding-top:10px;border-top:1px solid rgba(24,20,18,0.07);">
            <button
              type="button"
              data-acc-act="edit"
              data-acc-id="${escapeHtml(acc.docId)}"
              style="height:32px;padding:0 6px;border-radius:9px;border:1px solid rgba(184,131,58,0.45);background:#fbf6ee;color:#9d6c29;font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap;"
            >수정</button>
            <button
              type="button"
              data-acc-act="approve"
              data-acc-id="${escapeHtml(acc.docId)}"
              ${st === '승인' ? 'disabled' : ''}
              style="height:32px;padding:0 6px;border-radius:9px;border:1px solid ${st === '승인' ? 'rgba(24,20,18,0.1)' : 'rgba(46,125,91,0.4)'};background:${st === '승인' ? '#f5f3ef' : '#edf8f2'};color:${st === '승인' ? '#a3998e' : '#1b5e40'};font-size:12px;font-weight:800;cursor:${st === '승인' ? 'default' : 'pointer'};white-space:nowrap;"
            >승인</button>
            <button
              type="button"
              data-acc-act="reject"
              data-acc-id="${escapeHtml(acc.docId)}"
              ${st === '거절' || isMe ? 'disabled' : ''}
              style="height:32px;padding:0 6px;border-radius:9px;border:1px solid ${st === '거절' || isMe ? 'rgba(24,20,18,0.1)' : 'rgba(217,119,6,0.4)'};background:${st === '거절' || isMe ? '#f5f3ef' : '#fef7e6'};color:${st === '거절' || isMe ? '#a3998e' : '#92400e'};font-size:12px;font-weight:800;cursor:${st === '거절' || isMe ? 'default' : 'pointer'};white-space:nowrap;"
            >거절</button>
            <button
              type="button"
              data-acc-act="delete"
              data-acc-id="${escapeHtml(acc.docId)}"
              ${isMe ? 'disabled' : ''}
              style="height:32px;padding:0 6px;border-radius:9px;border:1px solid ${isMe ? 'rgba(24,20,18,0.1)' : 'rgba(201,74,74,0.4)'};background:${isMe ? '#f5f3ef' : '#fdf2f2'};color:${isMe ? '#a3998e' : '#9e2a2b'};font-size:12px;font-weight:800;cursor:${isMe ? 'default' : 'pointer'};white-space:nowrap;"
            >삭제</button>
          </div>
        </div>
      `;
    }).join('');
  }

  function ensureSettingsViewContainer() {
    let sec = document.getElementById('view-settings');
    const host = findContentHost();
    if (!sec) {
      sec = document.createElement('section');
      sec.id = 'view-settings';
      sec.className = 'admin-view-section';
      if (host) host.appendChild(sec);
    } else if (host && sec.parentElement !== host) {
      host.appendChild(sec);
    }
    return sec;
  }

  function openMasterUncheckConfirm(docId) {
    const existing = document.getElementById('dkMasterUncheckModal');
    if (existing) existing.remove();

    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.id = 'dkMasterUncheckModal';
      backdrop.className = 'ql-confirm-backdrop';
      backdrop.style.zIndex = '10075';

      backdrop.innerHTML = `
        <div class="ql-confirm-box" role="dialog" aria-modal="true" aria-label="마스터 권한 해제 확인">
          <div class="ql-confirm-head">
            <span>마스터 권한 해제</span>
            <button type="button" data-mc-close aria-label="닫기">&times;</button>
          </div>
          <div class="ql-confirm-body" style="white-space:normal;word-break:break-word;text-overflow:clip;overflow:visible;">
            <div style="font-size:11px;font-weight:800;letter-spacing:0.06em;color:#b8833a;margin-bottom:4px;">MASTER PRIVILEGE</div>
            <div><strong>"${escapeHtml(docId)}"</strong> 계정의 마스터 권한을 해제하시겠습니까?<br/>해제되면 계정 승인 메뉴에 접근할 수 없습니다.</div>
          </div>
          <div class="ql-confirm-btns">
            <button type="button" data-mc-cancel>취소</button>
            <button type="button" data-mc-ok>권한 해제</button>
          </div>
        </div>
      `;

      document.body.appendChild(backdrop);

      const finish = (result) => {
        document.removeEventListener('keydown', onKeyDown);
        backdrop.remove();
        resolve(result);
      };

      const onKeyDown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        }
      };

      document.addEventListener('keydown', onKeyDown);

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop || e.target.closest('[data-mc-close]') || e.target.closest('[data-mc-cancel]')) {
          finish(false);
        } else if (e.target.closest('[data-mc-ok]')) {
          finish(true);
        }
      });
    });
  }

  function openEditAccountModal(acc) {
    const existing = document.getElementById('dkEditAccountModal');
    if (existing) existing.remove();

    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.id = 'dkEditAccountModal';
      backdrop.className = 'ql-confirm-backdrop';
      backdrop.style.zIndex = '10075';

      backdrop.innerHTML = `
        <div class="ql-confirm-box" role="dialog" aria-modal="true" aria-label="관리자 계정 수정" style="max-width:380px;width:92%;">
          <div class="ql-confirm-head">
            <span>계정 정보 수정</span>
            <button type="button" data-edit-close aria-label="닫기">&times;</button>
          </div>
          <form id="dkEditAccountForm" class="ql-confirm-body" style="display:flex;flex-direction:column;gap:10px;white-space:normal;word-break:break-word;text-overflow:clip;overflow:visible;text-align:left;">
            <div style="font-size:10.5px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#b8833a;">CREDENTIAL UPDATE</div>
            <div>
              <label for="dkEditAdminIdInput" style="display:block;font-size:12px;font-weight:700;color:#3d352e;margin-bottom:4px;">아이디</label>
              <input
                type="text"
                id="dkEditAdminIdInput"
                value="${escapeHtml(acc.adminId)}"
                autocomplete="off"
                style="width:100%;height:40px;padding:0 11px;border-radius:10px;border:1px solid rgba(24,20,18,0.16);background:#f7f3eb;color:#181412;font-size:13px;font-weight:600;box-sizing:border-box;"
              />
            </div>
            <div>
              <label for="dkEditAdminPwInput" style="display:block;font-size:12px;font-weight:700;color:#3d352e;margin-bottom:4px;">새 비밀번호 <span style="font-weight:500;color:#7c7065;">(비워두면 기존 유지)</span></label>
              <input
                type="password"
                id="dkEditAdminPwInput"
                placeholder="변경할 새 비밀번호 입력"
                autocomplete="new-password"
                style="width:100%;height:40px;padding:0 11px;border-radius:10px;border:1px solid rgba(24,20,18,0.16);background:#f7f3eb;color:#181412;font-size:13px;font-weight:600;box-sizing:border-box;"
              />
            </div>
            <div id="dkEditAccountError" style="display:none;font-size:12px;font-weight:700;color:#b91c1c;"></div>
            <div class="ql-confirm-btns" style="margin-top:4px;padding:0;justify-content:flex-end;gap:8px;">
              <button type="button" data-edit-cancel>취소</button>
              <button type="submit" data-edit-save>저장</button>
            </div>
          </form>
        </div>
      `;

      document.body.appendChild(backdrop);

      const idInput = backdrop.querySelector('#dkEditAdminIdInput');
      const pwInput = backdrop.querySelector('#dkEditAdminPwInput');
      const errBox = backdrop.querySelector('#dkEditAccountError');
      const formEl = backdrop.querySelector('#dkEditAccountForm');

      setTimeout(() => idInput?.focus(), 20);

      const finish = (payload) => {
        document.removeEventListener('keydown', onKeyDown);
        backdrop.remove();
        resolve(payload);
      };

      const onKeyDown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(null);
        }
      };

      document.addEventListener('keydown', onKeyDown);

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop || e.target.closest('[data-edit-close]') || e.target.closest('[data-edit-cancel]')) {
          finish(null);
        }
      });

      formEl?.addEventListener('submit', (e) => {
        e.preventDefault();
        const nextId = String(idInput ? idInput.value : '').trim();
        const nextPw = String(pwInput ? pwInput.value : '');

        if (!nextId) {
          if (errBox) {
            errBox.textContent = '아이디를 입력해 주세요.';
            errBox.style.display = 'block';
          }
          return;
        }

        if (nextId === acc.adminId && !nextPw) {
          if (errBox) {
            errBox.textContent = '변경할 아이디 또는 새 비밀번호를 입력해 주세요.';
            errBox.style.display = 'block';
          }
          return;
        }

        finish({ nextId, nextPw });
      });
    });
  }

  function openDeleteAccountConfirm(docId) {
    const existing = document.getElementById('dkDeleteAccountModal');
    if (existing) existing.remove();

    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.id = 'dkDeleteAccountModal';
      backdrop.className = 'ql-confirm-backdrop';
      backdrop.style.zIndex = '10070';

      backdrop.innerHTML = `
        <div class="ql-confirm-box" role="dialog" aria-modal="true" aria-label="계정 삭제 확인">
          <div class="ql-confirm-head">
            <span>관리자 계정 삭제</span>
            <button type="button" data-del-close aria-label="닫기">&times;</button>
          </div>
          <div class="ql-confirm-body" style="white-space:normal;word-break:break-word;text-overflow:clip;overflow:visible;">
            <div style="font-size:11px;font-weight:800;letter-spacing:0.06em;color:#b8833a;margin-bottom:4px;">ACCOUNT REMOVAL</div>
            <div><strong>"${escapeHtml(docId)}"</strong> 계정을 완전히 삭제하시겠습니까?<br/>삭제된 계정은 다시 로그인할 수 없습니다.</div>
          </div>
          <div class="ql-confirm-btns">
            <button type="button" data-del-cancel>취소</button>
            <button type="button" data-del-ok>삭제하기</button>
          </div>
        </div>
      `;

      document.body.appendChild(backdrop);

      const finish = (result) => {
        document.removeEventListener('keydown', onKeyDown);
        backdrop.remove();
        resolve(result);
      };

      const onKeyDown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          finish(true);
        }
      };

      document.addEventListener('keydown', onKeyDown);

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop || e.target.closest('[data-del-close]') || e.target.closest('[data-del-cancel]')) {
          finish(false);
        } else if (e.target.closest('[data-del-ok]')) {
          finish(true);
        }
      });
    });
  }

  function syncSettingsIfVisible() {
    if (isSettingsViewActive()) {
      renderSettingsView();
    }
  }

  function renderSettingsView() {
    const sec = document.getElementById('view-settings') || ensureSettingsViewContainer();
    if (!sec) return;

    sec.querySelectorAll('.page-heading-row').forEach((el) => {
      el.style.display = 'none';
    });

    const canAccessAccountsTab = isCurrentAdminMaster();
    const visibleTabs = SETTINGS_TABS.filter((t) => {
      if (t.id === 'accounts') return canAccessAccountsTab;
      return true;
    });

    if (!visibleTabs.some((t) => t.id === activeSettingsTab)) {
      activeSettingsTab = visibleTabs.length > 0 ? visibleTabs[0].id : 'accounts';
    }

    const pendingCount = canAccessAccountsTab
      ? adminAccountsCache.filter((a) => (a.status || '대기') === '대기').length
      : 0;

    const tabButtonsHtml = visibleTabs.map((t) => {
      const isAct = t.id === activeSettingsTab;
      const badgeHtml =
        t.id === 'accounts' && pendingCount > 0
          ? `<span style="margin-left:5px;padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:800;background:${isAct ? '#b8833a' : 'rgba(184,131,58,0.2)'};color:${isAct ? '#ffffff' : '#9d6c29'};">${pendingCount}</span>`
          : '';
      return `
        <button
          type="button"
          data-settings-tab="${escapeHtml(t.id)}"
          style="height:34px;padding:0 14px;border:none;border-radius:10px;font-size:12.5px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;transition:all 0.16s ease;background:${isAct ? '#161311' : 'transparent'};color:${isAct ? '#fbf8f3' : '#665c53'};box-shadow:${isAct ? '0 4px 12px rgba(22,19,17,0.18)' : 'none'};"
        >${escapeHtml(t.label)}${badgeHtml}</button>
      `;
    }).join('');

    const accountTabBodyHtml = canAccessAccountsTab
      ? `
      <div style="background:#fcfaf6;border:1px solid rgba(24,20,18,0.1);border-radius:18px;padding:16px;box-shadow:0 12px 30px -20px rgba(24,20,18,0.22);box-sizing:border-box;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px;">
          <div>
            <div style="font-size:10.5px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#b8833a;margin-bottom:2px;">ACCESS CONTROL</div>
            <h3 style="margin:0;font-size:14.5px;font-weight:800;color:#181412;">관리자 계정 직접 추가</h3>
          </div>
          <span style="font-size:11px;color:#7c7065;font-weight:600;">즉시 승인</span>
        </div>
        <form id="settingsAddAdminForm" style="display:flex;flex-direction:column;gap:8px;width:100%;box-sizing:border-box;">
          <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;width:100%;">
            <input
              type="text"
              id="newAdminIdInput"
              placeholder="아이디 입력"
              autocomplete="off"
              style="min-width:0;width:100%;height:42px;padding:0 12px;border-radius:11px;border:1px solid rgba(24,20,18,0.14);background:#f7f3eb;color:#181412;font-size:13.5px;font-weight:600;box-sizing:border-box;outline:none;"
            />
            <input
              type="password"
              id="newAdminPwInput"
              placeholder="비밀번호 입력"
              autocomplete="new-password"
              style="min-width:0;width:100%;height:42px;padding:0 12px;border-radius:11px;border:1px solid rgba(24,20,18,0.14);background:#f7f3eb;color:#181412;font-size:13.5px;font-weight:600;box-sizing:border-box;outline:none;"
            />
          </div>
          <button
            type="submit"
            style="width:100%;height:42px;border-radius:11px;border:none;background:linear-gradient(135deg,#b8833a 0%,#9d6c29 100%);color:#ffffff;font-size:13px;font-weight:800;cursor:pointer;box-shadow:0 8px 18px -8px rgba(157,108,41,0.65);"
          >승인 계정으로 등록</button>
        </form>
      </div>

      <div style="background:#fcfaf6;border:1px solid rgba(24,20,18,0.1);border-radius:18px;padding:16px;box-shadow:0 12px 30px -20px rgba(24,20,18,0.22);box-sizing:border-box;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px;">
          <div>
            <div style="font-size:10.5px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#b8833a;margin-bottom:2px;">APPROVAL QUEUE</div>
            <h3 style="margin:0;font-size:14.5px;font-weight:800;color:#181412;">로그인 승인 요청 및 계정 목록</h3>
          </div>
          <button
            type="button"
            id="btnRefreshAdminAccounts"
            style="height:30px;padding:0 11px;border-radius:999px;border:1px solid rgba(24,20,18,0.14);background:#f7f3eb;color:#3d352e;font-size:11.5px;font-weight:700;cursor:pointer;"
          >새로고침</button>
        </div>
        <div id="settingsAccountListBox" style="display:flex;flex-direction:column;gap:8px;"></div>
      </div>
    `
      : `
      <div style="background:#fcfaf6;border:1px solid rgba(24,20,18,0.1);border-radius:18px;padding:20px 16px;text-align:center;box-shadow:0 12px 30px -20px rgba(24,20,18,0.22);box-sizing:border-box;">
        <div style="font-size:10.5px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#b8833a;margin-bottom:6px;">MASTER ONLY</div>
        <div style="font-size:14px;font-weight:800;color:#181412;margin-bottom:4px;">마스터 계정 전용 화면입니다</div>
        <div style="font-size:12.5px;color:#665c53;">계정 승인 및 권한 관리는 마스터로 지정된 계정만 이용할 수 있습니다.</div>
      </div>
    `;

    let mountHost = sec.querySelector('#settingsTabMountHost');
    if (!mountHost) {
      const existingCard = sec.querySelector('.box-card');
      if (existingCard) {
        existingCard.id = 'settingsTabMountHost';
        existingCard.style.background = 'transparent';
        existingCard.style.border = 'none';
        existingCard.style.boxShadow = 'none';
        existingCard.style.padding = '0';
        existingCard.style.margin = '0';
        mountHost = existingCard;
      } else {
        sec.innerHTML = `<div id="settingsTabMountHost"></div>`;
        mountHost = sec.querySelector('#settingsTabMountHost');
      }
    }

    mountHost.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:12px;width:100%;max-width:680px;margin:0 auto;box-sizing:border-box;">
        <div style="background:linear-gradient(160deg,#161311 0%,#231c17 100%);color:#fbf8f3;border:1px solid rgba(251,248,243,0.12);border-radius:18px;padding:14px 16px;box-shadow:0 16px 34px -20px rgba(24,20,18,0.45);box-sizing:border-box;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:${tabButtonsHtml ? '10px' : '0'};">
            <div style="display:flex;align-items:center;gap:8px;">
              <span style="width:7px;height:7px;border-radius:999px;background:#e4b775;display:inline-block;"></span>
              <span style="font-size:15px;font-weight:800;letter-spacing:-0.02em;">운영 설정</span>
            </div>
            <button
              type="button"
              data-dash-nav="dashboard"
              style="height:28px;padding:0 11px;border-radius:999px;border:1px solid rgba(251,248,243,0.18);background:rgba(251,248,243,0.08);color:#e6dbd0;font-size:11.5px;font-weight:700;cursor:pointer;"
            >대시보드</button>
          </div>
          ${tabButtonsHtml ? `<div style="display:flex;gap:6px;background:#fcfaf6;padding:4px;border-radius:12px;overflow-x:auto;">${tabButtonsHtml}</div>` : ''}
        </div>

        <div data-settings-pane="accounts" style="display:${activeSettingsTab === 'accounts' ? 'flex' : 'none'};flex-direction:column;gap:12px;">
          ${accountTabBodyHtml}
        </div>
      </div>
    `;

    mountHost.querySelector('[data-dash-nav="dashboard"]')?.addEventListener('click', () => {
      const navFn = typeof window.switchMenu === 'function' ? window.switchMenu : null;
      if (navFn) navFn('dashboard');
    });

    mountHost.querySelectorAll('[data-settings-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeSettingsTab = btn.dataset.settingsTab || 'accounts';
        renderSettingsView();
      });
    });

    mountHost.querySelector('#btnRefreshAdminAccounts')?.addEventListener('click', () => {
      loadAdminAccountsList();
    });

    mountHost.querySelector('#settingsAddAdminForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!isCurrentAdminMaster()) {
        if (window.UI && typeof UI.toast === 'function') UI.toast('마스터 계정만 계정을 추가할 수 있습니다.', 'error');
        return;
      }

      const idEl = mountHost.querySelector('#newAdminIdInput');
      const pwEl = mountHost.querySelector('#newAdminPwInput');
      const cleanId = String(idEl ? idEl.value : '').trim();
      const rawPw = String(pwEl ? pwEl.value : '');

      if (!cleanId || !rawPw) {
        if (window.UI && typeof UI.toast === 'function') UI.toast('아이디와 비밀번호를 모두 입력해 주세요.', 'error');
        return;
      }

      try {
        const pwHash = await hashPasswordSha256(rawPw);
        await requestAdminMembersApi('', {
          method: 'POST',
          body: JSON.stringify({
            id: cleanId,
            adminId: cleanId,
            name: cleanId,
            passwordHash: pwHash,
            status: '승인',
            role: 'admin',
            isMaster: false,
            approvedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          })
        });

        if (idEl) idEl.value = '';
        if (pwEl) pwEl.value = '';
        if (window.UI && typeof UI.toast === 'function') UI.toast(`"${cleanId}" 계정을 승인 상태로 추가했습니다.`, 'success');
        await loadAdminAccountsList();
      } catch (err) {
        console.error('[addAdminAccount error]', err);
        if (window.UI && typeof UI.toast === 'function') UI.toast('계정 추가에 실패했습니다.', 'error');
      }
    });

    const listBox = mountHost.querySelector('#settingsAccountListBox');
    listBox?.addEventListener('change', async (e) => {
      const chk = e.target.closest('[data-master-check]');
      if (!chk) return;
      if (!isCurrentAdminMaster()) {
        chk.checked = !chk.checked;
        if (window.UI && typeof UI.toast === 'function') UI.toast('마스터 계정만 권한을 변경할 수 있습니다.', 'error');
        return;
      }

      const docId = chk.dataset.masterCheck;
      const nextMaster = Boolean(chk.checked);
      if (!docId) return;

      if (docId === getCurrentAdminSessionId() && !nextMaster) {
        chk.checked = true;
        if (window.UI && typeof UI.toast === 'function') UI.toast('현재 로그인된 계정의 마스터 권한은 직접 해제할 수 없습니다.', 'error');
        return;
      }

      if (!nextMaster) {
        const ok = await openMasterUncheckConfirm(docId);
        if (!ok) {
          chk.checked = true;
          return;
        }
      }

      chk.disabled = true;
      try {
        await requestAdminMembersApi(docId, {
          method: 'PATCH',
          body: JSON.stringify({
            isMaster: nextMaster,
            role: nextMaster ? 'master' : 'admin',
            masterUpdatedAt: new Date().toISOString()
          })
        });
        if (docId === getCurrentAdminSessionId()) {
          syncCurrentSessionMasterFlag(nextMaster);
        }
        if (window.UI && typeof UI.toast === 'function') {
          UI.toast(`"${docId}" 계정의 마스터 권한을 ${nextMaster ? '부여' : '해제'}했습니다.`, 'success');
        }
        await loadAdminAccountsList();
      } catch (err) {
        console.error('[master check error]', err);
        chk.checked = !nextMaster;
        if (window.UI && typeof UI.toast === 'function') UI.toast('마스터 권한 저장에 실패했습니다.', 'error');
      } finally {
        chk.disabled = false;
      }
    });

    listBox?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-acc-act]');
      if (!btn) return;
      if (!isCurrentAdminMaster()) {
        if (window.UI && typeof UI.toast === 'function') UI.toast('마스터 계정만 계정을 관리할 수 있습니다.', 'error');
        return;
      }

      const act = btn.dataset.accAct;
      const docId = btn.dataset.accId;
      if (!act || !docId) return;

      const targetAcc = adminAccountsCache.find((a) => a.docId === docId || a.adminId === docId);
      const myId = getCurrentAdminSessionId();

      if (act === 'edit') {
        if (!targetAcc) return;
        const editRes = await openEditAccountModal(targetAcc);
        if (!editRes) return;

        btn.disabled = true;
        try {
          const { nextId, nextPw } = editRes;
          const idChanged = nextId !== targetAcc.adminId;
          const pwChanged = Boolean(nextPw);
          const nextPwHash = pwChanged
            ? await hashPasswordSha256(nextPw)
            : (targetAcc.passwordHash || (targetAcc.password ? await hashPasswordSha256(targetAcc.password) : ''));

          if (idChanged) {
            const existsConflict = adminAccountsCache.some(
              (a) => a.docId !== targetAcc.docId && (a.adminId === nextId || a.docId === nextId)
            );
            if (existsConflict) {
              if (window.UI && typeof UI.toast === 'function') {
                UI.toast(`"${nextId}" 아이디가 이미 존재합니다.`, 'error');
              }
              btn.disabled = false;
              return;
            }

            await requestAdminMembersApi('', {
              method: 'POST',
              body: JSON.stringify({
                id: nextId,
                adminId: nextId,
                name: targetAcc.name === targetAcc.adminId || !targetAcc.name ? nextId : targetAcc.name,
                password: '',
                passwordHash: nextPwHash,
                status: targetAcc.status || '승인',
                role: targetAcc.isMaster ? 'master' : 'admin',
                isMaster: Boolean(targetAcc.isMaster),
                requestedAt: targetAcc.requestedAt || '',
                lastLoginAt: targetAcc.lastLoginAt || '',
                approvedAt: targetAcc.approvedAt || '',
                rejectedAt: targetAcc.rejectedAt || '',
                updatedAt: new Date().toISOString()
              })
            });
            await requestAdminMembersApi(targetAcc.docId, { method: 'DELETE' });

            if (myId && targetAcc.adminId === myId) {
              updateCurrentSessionAdminId(nextId);
            }
          } else {
            const patch = {
              updatedAt: new Date().toISOString()
            };
            if (pwChanged || targetAcc.password) {
              patch.password = '';
              patch.passwordHash = nextPwHash;
            }
            await requestAdminMembersApi(targetAcc.docId, {
              method: 'PATCH',
              body: JSON.stringify(patch)
            });
          }

          if (window.UI && typeof UI.toast === 'function') {
            UI.toast(`"${nextId}" 계정 정보가 수정되었습니다.`, 'success');
          }
          await loadAdminAccountsList();
        } catch (err) {
          console.error('[editAdminAccount error]', err);
          if (window.UI && typeof UI.toast === 'function') {
            UI.toast('계정 정보 수정에 실패했습니다.', 'error');
          }
        } finally {
          btn.disabled = false;
        }
        return;
      }

      if ((act === 'reject' || act === 'delete') && myId && docId === myId) {
        if (window.UI && typeof UI.toast === 'function') UI.toast('현재 로그인된 계정은 거절하거나 삭제할 수 없습니다.', 'error');
        return;
      }

      if (act === 'delete') {
        const ok = await openDeleteAccountConfirm(docId);
        if (!ok) return;
      }

      btn.disabled = true;
      try {
        if (act === 'approve') {
          await requestAdminMembersApi(docId, {
            method: 'PATCH',
            body: JSON.stringify({
              status: '승인',
              approvedAt: new Date().toISOString()
            })
          });
          if (window.UI && typeof UI.toast === 'function') UI.toast(`"${docId}" 계정을 승인했습니다.`, 'success');
        } else if (act === 'reject') {
          await requestAdminMembersApi(docId, {
            method: 'PATCH',
            body: JSON.stringify({
              status: '거절',
              rejectedAt: new Date().toISOString()
            })
          });
          if (window.UI && typeof UI.toast === 'function') UI.toast(`"${docId}" 계정을 거절했습니다.`, 'success');
        } else if (act === 'delete') {
          await requestAdminMembersApi(docId, { method: 'DELETE' });
          if (window.UI && typeof UI.toast === 'function') UI.toast(`"${docId}" 계정을 삭제했습니다.`, 'success');
        }
        await loadAdminAccountsList();
      } catch (err) {
        console.error('[account action error]', err);
        if (window.UI && typeof UI.toast === 'function') UI.toast('처리 중 오류가 발생했습니다.', 'error');
        btn.disabled = false;
      }
    });

    if (canAccessAccountsTab && activeSettingsTab === 'accounts') {
      if (adminAccountsCache.length > 0) {
        renderAdminAccountsListHtml();
      } else {
        loadAdminAccountsList();
      }
    }
  }

  function forceLogoutBlockedAdmin(reasonMsg) {
    try {
      sessionStorage.removeItem('gonggu_admin_session_v1');
    } catch (e) {}

    if (window.UI && typeof UI.toast === 'function') {
      UI.toast(reasonMsg || '관리자 권한이 해제되어 로그인 화면으로 이동합니다.', 'error');
    }

    setTimeout(() => {
      location.replace('admin-login.html');
    }, 300);
  }

  function watchCurrentAdminSession() {
    if (window.__dkAdminSessionWatcherBound) return;
    const myId = getCurrentAdminSessionId();
    if (!myId) return;

    window.__dkAdminSessionWatcherBound = true;

    const checkSessionStatus = async () => {
      if (document.hidden) return;
      const currentId = getCurrentAdminSessionId();
      if (!currentId) return;
      try {
        const data = await requestAdminMembersApi('', { method: 'GET' });
        const rows = Array.isArray(data.rows)
          ? data.rows
          : Array.isArray(data.items)
            ? data.items
            : [];
        const me = rows.find((r) => {
          if (!r || typeof r !== 'object') return false;
          const ids = [r.id, r.docId, r.adminId].map((v) => String(v || '').trim());
          return ids.includes(currentId);
        });

        if (!me) {
          forceLogoutBlockedAdmin('관리자 계정이 삭제되어 로그아웃됩니다.');
          return;
        }

        const st = String(me.status || '').trim();
        const nextMaster = normalizeMasterFlag(me);
        const prevMaster = isCurrentAdminMaster();
        syncCurrentSessionMasterFlag(nextMaster);

        if (st !== '승인') {
          forceLogoutBlockedAdmin(
            st === '거절'
              ? '관리자 승인이 거절되어 로그아웃됩니다.'
              : '승인 대기 상태가 되어 로그아웃됩니다.'
          );
          return;
        }

        if (prevMaster !== nextMaster && isSettingsViewActive()) {
          renderSettingsView();
        }
      } catch (err) {
        console.warn('[watchCurrentAdminSession]', err);
      }
    };

    checkSessionStatus();
    if (adminSessionPollTimer) clearInterval(adminSessionPollTimer);
    adminSessionPollTimer = setInterval(checkSessionStatus, 60000);
  }

  function hookSettingsMenuNavigation() {
    if (window.__dkSettingsMenuHooked) return;
    window.__dkSettingsMenuHooked = true;

    const observeSettings = () => {
      const sec = document.getElementById('view-settings');
      if (!sec || sec.dataset.dkSettingsObserved) return;
      sec.dataset.dkSettingsObserved = '1';

      const obs = new MutationObserver(() => {
        syncSettingsIfVisible();
      });
      obs.observe(sec, { attributes: true, attributeFilter: ['class', 'style'] });
    };

    observeSettings();
    syncSettingsIfVisible();
    watchCurrentAdminSession();
  }

  hookSettingsMenuNavigation();

  function showDashboard() {
    activeTab = 'ops';
    ensureDashboardContainer();
    render();
  }

  return { init, setOrders, render, showDashboard, openLookupModal };
})();

(function attachLuxuryPrepayModal() {
  if (window.__qlLuxuryPrepayAttached) return;
  window.__qlLuxuryPrepayAttached = true;

  const LAST_DEPOSITOR_KEY = "jangbogi_last_depositor_v1";
  const DEFAULT_WORKER_BASE = "https://booking-api.dongjin3808.workers.dev";

  function safeEscapeHtml(str) {
    if (typeof escapeHtml === "function") {
      try { return escapeHtml(str); } catch (_) {}
    }
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function loadDepositorMap() {
    try { return JSON.parse(localStorage.getItem(LAST_DEPOSITOR_KEY) || "{}"); }
    catch (_) { return {}; }
  }

  function saveLastDepositor(customerKey, depositorName) {
    if (!customerKey || !depositorName) return;
    const map = loadDepositorMap();
    map[String(customerKey)] = String(depositorName).trim();
    try { localStorage.setItem(LAST_DEPOSITOR_KEY, JSON.stringify(map)); } catch (_) {}
  }

  function resolveApiBaseUrl() {
    const raw =
      window.__BOOKING_API_BASE ||
      window.API_BASE ||
      window.WORKER_API_BASE ||
      DEFAULT_WORKER_BASE;
    return String(raw || "").trim().replace(/\/+$/, "");
  }

  async function saveDepositorToServer(orderId, depositorName) {
    const cleanName = String(depositorName || "").trim();
    const rawId = String(orderId || "").trim();
    if (!cleanName) return;

    if (typeof window.__qlSaveDepositorName === "function") {
      await window.__qlSaveDepositorName(rawId, cleanName);
      return;
    }

    const baseUrl = resolveApiBaseUrl();
    const orders = Array.isArray(window.latestOrders) ? window.latestOrders : [];
    const matched = orders.find(
      (o) => String(o.orderId || o.id || o.docId || "") === rawId
    );
    const targetId = String(matched?.id || matched?.orderId || matched?.docId || rawId).trim();
    if (!targetId) return;

    const payload = JSON.stringify({
      depositorName: cleanName,
      depositor_name: cleanName,
      bankDepositor: cleanName,
    });
    const headers = { "Content-Type": "application/json" };
    const encodedId = encodeURIComponent(targetId);

    const isReservationId = /^res_/i.test(targetId);
    const primaryUrl = isReservationId
      ? `${baseUrl}/api/reservations/${encodedId}`
      : `${baseUrl}/api/deals-orders/${encodedId}`;
    const fallbackUrl = isReservationId
      ? `${baseUrl}/api/deals-orders/${encodedId}`
      : `${baseUrl}/api/reservations/${encodedId}`;

    let res = await fetch(primaryUrl, { method: "PATCH", headers, body: payload });
    if (!res.ok && (res.status === 404 || res.status === 405)) {
      res = await fetch(fallbackUrl, { method: "PATCH", headers, body: payload });
    }
    if (!res.ok) {
      throw new Error(`depositor save failed (${res.status})`);
    }
  }

  function updateOrderCardDepositorDom(btn, orderId, depositorName) {
    const cleanName = String(depositorName || "").trim();
    if (!cleanName) return;

    const orderCard =
      btn?.closest(".ql-single-order, .ql-order-card, .ql-order-box, section, article") || document;

    const grids = [...new Set([
      ...(orderCard ? [...orderCard.querySelectorAll(".ql-kv-grid")] : []),
      ...document.querySelectorAll(".ql-kv-grid")
    ])];

    const targetGrids = orderId
      ? grids.filter((g) => g.querySelector(`[data-oid="${CSS.escape(String(orderId))}"]`))
      : grids;
    const listToUpdate = targetGrids.length ? targetGrids : grids;

    listToUpdate.forEach((grid) => {
      const kids = [...grid.children];
      const idx = kids.findIndex(
        (el) => el.classList?.contains("ql-kv-k") && el.textContent.trim() === "입금자명"
      );
      if (idx === -1) return;
      const valEl = kids[idx + 1];
      if (!valEl) return;

      const textNode = [...valEl.childNodes].find(
        (n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim()
      );
      if (textNode) {
        textNode.textContent = ` ${cleanName} `;
        return;
      }
      const firstSpan = valEl.querySelector("span:not([data-ql-act])");
      if (firstSpan) {
        firstSpan.textContent = cleanName;
        return;
      }
      const editBtn = valEl.querySelector('button[data-ql-act="editDepositor"]');
      if (editBtn) {
        valEl.insertBefore(document.createTextNode(`${cleanName} `), editBtn);
      } else {
        valEl.textContent = cleanName;
      }
    });

    if (orderId) {
      const idStr = String(orderId).trim();
      const up = idStr.toUpperCase();
      const lo = idStr.toLowerCase();

      try {
        const metaKey = "jangbogi_order_meta_v1";
        const map = JSON.parse(localStorage.getItem(metaKey) || "{}") || {};
        [...new Set([idStr, up, lo])].forEach((k) => {
          if (!k) return;
          map[k] = {
            ...(map[k] || {}),
            depositorName: cleanName,
            depositor_name: cleanName,
            bankDepositor: cleanName,
          };
        });
        localStorage.setItem(metaKey, JSON.stringify(map));
      } catch (_) {}

      ['gonggu_orders', 'jangbogi_orders'].forEach((ordersKey) => {
        try {
          const cachedList = JSON.parse(localStorage.getItem(ordersKey) || '[]');
          if (Array.isArray(cachedList)) {
            const nextList = cachedList.map((o) => {
              const oidCheck = String(o?.orderId || o?.id || o?.docId || '').trim().toUpperCase();
              return oidCheck === up
                ? { ...o, depositorName: cleanName, depositor_name: cleanName, bankDepositor: cleanName }
                : o;
            });
            localStorage.setItem(ordersKey, JSON.stringify(nextList));
          }
        } catch (_) {}
      });

      if (Array.isArray(window.cachedOrders)) {
        window.cachedOrders = window.cachedOrders.map((o) => {
          const oid = String(o?.orderId || o?.id || o?.docId || "").trim().toUpperCase();
          return oid === up
            ? { ...o, depositorName: cleanName, depositor_name: cleanName, bankDepositor: cleanName }
            : o;
        });
      }
    }

    if (Array.isArray(window.latestOrders)) {
      const up = String(orderId || "").trim().toUpperCase();
      const ord = window.latestOrders.find(
        (o) =>
          String(o?.orderId || o?.id || o?.docId || "").trim() === String(orderId || "").trim() ||
          (up && String(o?.orderId || o?.id || o?.docId || "").trim().toUpperCase() === up)
      );
      if (ord) {
        ord.depositorName = cleanName;
        ord.depositor_name = cleanName;
        ord.bankDepositor = cleanName;
      }
    }
  }

  function parseAmountFromText(txt) {
    const m = String(txt || "").match(/([0-9,]+)\s*원/);
    return m ? Number(m[1].replace(/,/g, "")) || 0 : 0;
  }

  function getPrepayContext(btn) {
    const orderId = btn.dataset.oid || "";
    const itemIdx = Number(btn.dataset.idx || 0);
    const orders = Array.isArray(window.latestOrders) ? window.latestOrders : [];
    const ord = orders.find((o) => String(o.orderId || o.id) === String(orderId));

    const itemLine = btn.closest(".ql-item-line");
    const orderCard = btn.closest(".ql-single-order, .ql-order-card, .ql-order-box, section, article") || document;
    const groupCard = btn.closest(".ql-cust-group, .ql-customer-group") || document;

    const domDepositor =
      orderCard.querySelector('[data-ql-act="editDepositor"]')?.previousElementSibling?.textContent?.trim() || "";
    const domNick =
      groupCard.querySelector(".ql-cust-name, h3, h4, strong")?.textContent?.trim() || "";
    const domItemText =
      itemLine?.querySelector(".ql-item-text")?.textContent?.replace(/선입금확정|픽업완료|취소.*/g, "").trim() || "";

    const custKey =
      ord?.userId || ord?.kakaoId || ord?.customerPhone || ord?.customerName || domNick || String(orderId || "");

    const map = loadDepositorMap();
    const savedInOrder = ord?.depositorName || ord?.depositor_name || ord?.bankDepositor || "";
    const savedInLocal = custKey ? map[String(custKey)] : "";
    const fallbackName =
      (domDepositor && domDepositor !== "-" ? domDepositor : "") ||
      ord?.customerName || ord?.kakaoNickname || ord?.nickname || domNick || "";

    let itemTitle = domItemText || "선택 상품";
    let itemAmt = parseAmountFromText(domItemText);

    if (ord && Array.isArray(ord.items) && ord.items[itemIdx]) {
      const it = ord.items[itemIdx];
      itemTitle = `${it.productTitle || it.name || "상품"} × ${it.qty || 1}`;
      if (itemAmt <= 0) itemAmt = Number(it.price || 0) * Number(it.qty || 1);
    }

    return {
      orderId,
      itemIdx,
      custKey,
      defaultName: String(savedInOrder || savedInLocal || fallbackName || "").trim(),
      itemTitle,
      itemAmt
    };
  }

  function injectModalStyles() {
    const style = document.getElementById("qlLuxuryPrepayStyle") || document.createElement("style");
    style.id = "qlLuxuryPrepayStyle";
    style.textContent = `
      .ql-lux-backdrop {
        position: fixed; inset: 0; z-index: 2147483640;
        background: rgba(18, 12, 8, 0.72); backdrop-filter: blur(8px);
        display: flex; align-items: center; justify-content: center; padding: 16px;
        animation: qlLuxFadeIn .18s ease-out;
      }
      .ql-lux-card {
        width: 100%; max-width: 404px; border-radius: 24px;
        background: #fbf7f0; color: #241912;
        box-shadow: 0 28px 70px rgba(15, 10, 6, 0.52), 0 0 0 1px rgba(196, 138, 58, 0.24);
        overflow: hidden; font-family: inherit;
      }
      .ql-lux-head {
        padding: 18px 20px 16px;
        background: linear-gradient(160deg, #332318 0%, #21160f 100%);
        color: #f7efe2; display: flex; align-items: flex-start; justify-content: space-between;
        border-bottom: 1px solid rgba(217, 179, 120, 0.22);
      }
      .ql-lux-eyebrow {
        font-size: 10px; font-weight: 800; letter-spacing: 0.14em; text-transform: uppercase;
        color: #ddb16d; margin-bottom: 4px;
      }
      .ql-lux-title { font-size: 17px; font-weight: 800; letter-spacing: -0.02em; color: #fffaf2; }
      .ql-lux-sub { font-size: 12px; color: rgba(247, 239, 226, 0.74); margin-top: 3px; }
      .ql-lux-close {
        width: 32px; height: 32px; border-radius: 999px;
        border: 1px solid rgba(247, 239, 226, 0.18);
        background: rgba(255, 250, 242, 0.08); color: #f7efe2;
        font-size: 15px; cursor: pointer; flex-shrink: 0;
      }
      .ql-lux-close:hover { background: rgba(255, 250, 242, 0.16); }
      .ql-lux-body { padding: 18px 20px; display: flex; flex-direction: column; gap: 14px; }
      .ql-lux-summary {
        background: #f2e8da; border: 1px solid #e3d4be; border-radius: 16px;
        padding: 13px 15px; display: flex; justify-content: space-between; align-items: center; gap: 12px;
      }
      .ql-lux-item { font-size: 13px; font-weight: 700; color: #36261b; line-height: 1.4; }
      .ql-lux-amt {
        font-size: 15px; font-weight: 800; color: #9a5b13; white-space: nowrap;
        background: #fff9f0; border: 1px solid #e6cfa9; padding: 5px 10px; border-radius: 999px;
      }
      .ql-lux-label {
        font-size: 12px; font-weight: 800; color: #4b382a; margin-bottom: 7px; display: block;
      }
      .ql-lux-input {
        width: 100%; box-sizing: border-box; height: 46px; border-radius: 14px;
        border: 1.5px solid #d7c7b2; padding: 0 14px; font-size: 15px; font-weight: 700;
        color: #241912; background: #ffffff; outline: none; transition: border-color .16s, box-shadow .16s;
      }
      .ql-lux-input:focus {
        border-color: #b5792a;
        box-shadow: 0 0 0 4px rgba(181, 121, 42, 0.16);
      }
      .ql-lux-hint { font-size: 11px; color: #786656; margin-top: 6px; line-height: 1.4; }
      .ql-lux-actions {
        display: grid; grid-template-columns: 1fr 1.45fr; gap: 10px;
        padding: 4px 20px 20px;
      }
      .ql-lux-btn {
        height: 46px; border-radius: 14px; font-size: 14px; font-weight: 800;
        cursor: pointer; border: 0; transition: transform .12s, filter .15s;
      }
      .ql-lux-btn:active { transform: scale(0.98); }
      .ql-lux-cancel {
        background: #efe6d8; color: #4b382a; border: 1px solid #dccbb4;
      }
      .ql-lux-confirm {
        background: linear-gradient(135deg, #b8792b 0%, #8c5517 100%);
        color: #fffaf2; box-shadow: 0 10px 24px rgba(140, 85, 23, 0.28);
      }
      @keyframes qlLuxFadeIn {
        from { opacity: 0; transform: translateY(8px) scale(0.985); }
        to { opacity: 1; transform: none; }
      }
    `;
    if (!style.parentNode) document.head.appendChild(style);
  }

  function openLuxuryPrepayModal({ itemTitle, itemAmt, defaultName, onConfirm }) {
    injectModalStyles();
    document.getElementById("qlLuxuryPrepayModal")?.remove();

    const backdrop = document.createElement("div");
    backdrop.id = "qlLuxuryPrepayModal";
    backdrop.className = "ql-lux-backdrop";
    backdrop.innerHTML = `
      <div class="ql-lux-card" role="dialog" aria-modal="true">
        <div class="ql-lux-head">
          <div>
            <div class="ql-lux-eyebrow">Sada-Dream Prepay</div>
            <div class="ql-lux-title">선입금 입금자 확인</div>
            <div class="ql-lux-sub">직전 입금자명이 자동 입력됩니다</div>
          </div>
          <button type="button" class="ql-lux-close" data-close="1" aria-label="닫기">✕</button>
        </div>
        <div class="ql-lux-body">
          <div class="ql-lux-summary">
            <div class="ql-lux-item">${safeEscapeHtml(itemTitle)}</div>
            <div class="ql-lux-amt">-${Number(itemAmt || 0).toLocaleString()}원</div>
          </div>
          <div>
            <label class="ql-lux-label" for="qlPrepayDepositorInput">입금자명</label>
            <input id="qlPrepayDepositorInput" class="ql-lux-input" type="text"
              value="${safeEscapeHtml(defaultName)}" placeholder="예: 홍길동 또는 동지니5333" />
            <div class="ql-lux-hint">최초엔 닉네임, 이후엔 마지막으로 저장한 입금자명이 자동으로 채워집니다.</div>
          </div>
        </div>
        <div class="ql-lux-actions">
          <button type="button" class="ql-lux-btn ql-lux-cancel" data-close="1">취소</button>
          <button type="button" class="ql-lux-btn ql-lux-confirm" id="qlPrepayConfirmBtn">선입금 확정</button>
        </div>
      </div>
    `;

    let submitting = false;
    const close = () => {
      document.removeEventListener("keydown", onKeyDown);
      backdrop.remove();
    };
    const onKeyDown = (ev) => {
      if (ev.key === "Escape" && !submitting) close();
    };
    document.addEventListener("keydown", onKeyDown);

    backdrop.addEventListener("click", (ev) => {
      if (!submitting && (ev.target.dataset.close || ev.target === backdrop)) close();
    });

    const input = backdrop.querySelector("#qlPrepayDepositorInput");
    const confirmBtn = backdrop.querySelector("#qlPrepayConfirmBtn");

    const submitConfirm = async () => {
      if (submitting) return;
      const name = String(input?.value || "").trim();
      if (!name) { input?.focus(); return; }
      submitting = true;
      confirmBtn.disabled = true;
      confirmBtn.textContent = "저장 중...";
      try {
        await onConfirm(name);
        close();
      } catch (_) {
        submitting = false;
        confirmBtn.disabled = false;
        confirmBtn.textContent = "선입금 확정";
      }
    };

    confirmBtn.addEventListener("click", submitConfirm);
    input?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        submitConfirm();
      }
    });

    document.body.appendChild(backdrop);
    setTimeout(() => { input?.focus(); input?.select(); }, 30);
  }

  document.addEventListener(
    "click",
    (e) => {
      const btn = e.target.closest('button[data-ql-act="toggleItemPrepay"]');
      if (!btn) return;
      if (btn.dataset.bypassPrepayModal === "1") {
        delete btn.dataset.bypassPrepayModal;
        return;
      }
      if (btn.classList.contains("is-paid")) return;

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const ctx = getPrepayContext(btn);
      openLuxuryPrepayModal({
        itemTitle: ctx.itemTitle,
        itemAmt: ctx.itemAmt,
        defaultName: ctx.defaultName,
        onConfirm: async (depositorName) => {
          const cleanName = String(depositorName || "").trim();
          if (!cleanName) return;

          saveLastDepositor(ctx.custKey, cleanName);
          updateOrderCardDepositorDom(btn, ctx.orderId, cleanName);

          try {
            const writeMeta =
              typeof window.writeOrderMeta === "function"
                ? window.writeOrderMeta
                : typeof window.AdminDashboard?.writeOrderMeta === "function"
                  ? window.AdminDashboard.writeOrderMeta
                  : null;
            const readMetaMap =
              typeof window.readOrderMetaMap === "function"
                ? window.readOrderMetaMap
                : typeof window.AdminDashboard?.readOrderMetaMap === "function"
                  ? window.AdminDashboard.readOrderMetaMap
                  : null;

            if (writeMeta && ctx.orderId) {
              const prevMap = readMetaMap ? readMetaMap() || {} : {};
              const prevMeta = prevMap[ctx.orderId] || {};
              await writeMeta(ctx.orderId, {
                ...prevMeta,
                depositorName: cleanName,
                depositor_name: cleanName
              });
            }
          } catch (_) {}

          try {
            await saveDepositorToServer(ctx.orderId, cleanName);
          } catch (err) {
            console.warn("[prepay-modal] depositor server sync skipped:", err);
          }

          btn.dataset.bypassPrepayModal = "1";
          btn.click();

          [80, 250, 600].forEach((ms) => {
            setTimeout(() => updateOrderCardDepositorDom(btn, ctx.orderId, cleanName), ms);
          });
        }
      });
    },
    true
  );
})();