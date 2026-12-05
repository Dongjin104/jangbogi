window.AdminDashboard = (() => {
  let latestOrders = [];
  let trendPeriod = 'daily';
  let activeTab = 'ops'; // 'ops' | 'sales' | 'activity'

  // 빠른 조회 모달 상태
  const ORDER_META_KEY = 'gonggu_order_admin_meta';
  let lookupState = {
    isOpen: false,
    query: '',
    dateMode: 'all', // 'today' | 'date' | 'all'
    selectedDate: '',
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

  function toShortDotDate(iso) {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso || '-';
    return `${String(dt.getFullYear()).slice(-2)}.${pad2(dt.getMonth() + 1)}.${pad2(dt.getDate())}. ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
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

  function getOrderDateYmd(ord) {
    const firstItem = Array.isArray(ord && ord.items) && ord.items[0] ? ord.items[0] : null;
    if (firstItem && firstItem.dateId) return String(firstItem.dateId).slice(0, 10);
    return toYmd((ord && ord.createdAt) || new Date());
  }

  function isCanceledOrder(ord) {
    const st = String((ord && ord.status) || '').trim();
    return st === '전체취소' || st === '취소' || st === '취소됨';
  }

  function isDoneOrder(ord) {
    const st = String((ord && ord.status) || '').trim();
    return st === '픽업완료' || st === '완료';
  }

  function isPendingOrder(ord) {
    const st = String((ord && ord.status) || '').trim();
    return st === '주문접수' || st === '주문대기' || st === '대기' || st === '미확인' || st === '준비';
  }

  function getNormalizedStatusLabel(ord) {
    if (isCanceledOrder(ord)) return '취소';
    if (isDoneOrder(ord)) return '완료';
    const st = String((ord && ord.status) || '').trim();
    if (st === '준비') return '준비';
    return '대기';
  }

  function getOrderItemsText(ord) {
    if (Array.isArray(ord && ord.items) && ord.items.length > 0) {
      const first = ord.items[0];
      const title = (first && (first.productTitle || first.name)) || '상품';
      const opt = first && first.optionName ? ` ${first.optionName}` : '';
      const extra = ord.items.length > 1 ? ` 외 ${ord.items.length - 1}건` : '';
      return `${title}${opt}${extra}`;
    }
    return (ord && ord.itemsSummary) || '주문 상품';
  }

  function getStoredCampaigns() {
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
          url: (c && c.url) || `${location.origin}${location.pathname.replace(/admin\.html.*$/i, '')}index.html?date=${encodeURIComponent(ymd)}`
        };
      });
    }

    const grouped = new Map();
    orders.forEach((o) => {
      const ymd = getOrderDateYmd(o) || toYmd(today);
      if (!grouped.has(ymd)) {
        grouped.set(ymd, { ymd, count: 0, amt: 0 });
      }
      const g = grouped.get(ymd);
      if (!isCanceledOrder(o)) {
        g.count += 1;
        g.amt += Number((o && o.totalPrice) || 0);
      }
    });

    if (grouped.size === 0) {
      grouped.set(toYmd(today), { ymd: toYmd(today), count: 0, amt: 0 });
    }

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
        url: `${location.origin}${location.pathname.replace(/admin\.html.*$/i, '')}index.html?date=${encodeURIComponent(g.ymd)}`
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
    const w = 340;
    const h = 136;
    const padL = 42;
    const padR = 14;
    const padT = 14;
    const padB = 24;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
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
        ${coords.map((c) => `
          <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.3" fill="#0f766e" />
        `).join('')}
        ${coords.filter((_, i) => i % Math.max(1, Math.floor(coords.length / 6)) === 0 || i === coords.length - 1).map((c) => `
          <text x="${c.x.toFixed(1)}" y="${h - 5}" text-anchor="middle" font-size="9" fill="#64748b">${c.label}</text>
        `).join('')}
      </svg>
    `;
  }

  function renderOrderBarSvg(points) {
    const w = 340;
    const h = 136;
    const padL = 32;
    const padR = 14;
    const padT = 14;
    const padB = 24;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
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
          return `
            <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, bh).toFixed(1)}" rx="3" fill="#0f172a" />
          `;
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
      if (rect.width > 120 && rect.height > 120) {
        return el;
      }
    }

    const headerEl = document.querySelector('header, .topbar, .admin-header');
    if (headerEl && headerEl.parentElement) {
      return headerEl.parentElement;
    }
    return document.body;
  }

  function ensureDashboardContainer() {
    let container = document.getElementById('view-dashboard');
    const host = findContentHost();

    if (!container) {
      container = document.createElement('section');
      container.id = 'view-dashboard';
      container.className = 'admin-view-section dash-active';
      host.prepend(container);
    } else if (host && container.parentElement !== host) {
      host.prepend(container);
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

    container.classList.remove('hidden');
    container.classList.add('dash-active');
    container.style.setProperty('display', 'block', 'important');
    container.style.setProperty('visibility', 'visible', 'important');
    container.style.setProperty('opacity', '1', 'important');
    container.style.setProperty('width', '100%', 'important');
    container.style.setProperty('min-height', '600px', 'important');
    return container;
  }

  function injectDashboardStyles() {
    const existing = document.getElementById('adminDashboardStyles');
    if (existing) existing.remove();

    const style = document.createElement('style');
    style.id = 'adminDashboardStyles';
    style.textContent = `
      #view-dashboard.dash-active { display: block !important; visibility: visible !important; opacity: 1 !important; width: 100% !important; }
      .d2-shell {
        padding: 14px 14px 40px;
        display: flex;
        flex-direction: column;
        gap: 12px;
        background: #f1f5f9;
        min-height: 75vh;
        box-sizing: border-box;
        color: #0f172a;
        font-family: -apple-system, BlinkMacSystemFont, "Pretendard", "Noto Sans KR", sans-serif;
      }

      .d2-topbar {
        background: #0f172a;
        color: #ffffff;
        border-radius: 16px;
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .d2-topbar-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .d2-brand-group { display: flex; align-items: center; gap: 8px; }
      .d2-title { margin: 0; font-size: 18px; font-weight: 800; letter-spacing: -0.02em; }
      .d2-date-chip {
        font-size: 11px;
        font-weight: 700;
        color: #99f6e4;
        background: rgba(15, 118, 110, 0.28);
        border: 1px solid rgba(94, 234, 212, 0.3);
        padding: 3px 8px;
        border-radius: 999px;
      }
      .d2-guide-btn {
        background: rgba(255, 255, 255, 0.1);
        border: 1px solid rgba(255, 255, 255, 0.2);
        color: #f8fafc;
        border-radius: 8px;
        padding: 5px 10px;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
      }
      .d2-pulse-strip {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 6px;
      }
      .d2-pulse-cell {
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 11px;
        padding: 8px 8px;
        text-align: left;
        cursor: pointer;
        color: #ffffff;
        transition: background 0.14s ease;
      }
      .d2-pulse-cell:hover { background: rgba(255, 255, 255, 0.12); }
      .d2-pulse-k { font-size: 10px; color: #94a3b8; font-weight: 600; margin-bottom: 3px; }
      .d2-pulse-v { font-size: 13px; font-weight: 800; color: #ffffff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .d2-pulse-v.alert { color: #fcd34d; }
      .d2-pulse-v.mint { color: #5eead4; }

      /* 대시보드 빠른 주문 조회 한 줄 바 */
      .d2-quick-lookup-bar {
        background: #ffffff;
        border: 1px solid #cbd5e1;
        border-radius: 14px;
        padding: 8px 8px 8px 12px;
        display: flex;
        align-items: center;
        gap: 8px;
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.05);
      }
      .d2-ql-icon {
        font-size: 14px;
        color: #0f766e;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
      }
      .d2-ql-input {
        flex: 1;
        min-width: 0;
        border: none;
        background: transparent;
        font-size: 14px;
        font-weight: 700;
        color: #0f172a;
        outline: none;
        height: 34px;
      }
      .d2-ql-input::placeholder {
        color: #94a3b8;
        font-weight: 500;
      }
      .d2-ql-btn {
        height: 36px;
        padding: 0 14px;
        border: none;
        border-radius: 10px;
        background: #0f172a;
        color: #ffffff;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
        flex-shrink: 0;
        transition: background 0.14s ease;
      }
      .d2-ql-btn:hover { background: #1e293b; }

      .d2-tab-bar {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 4px;
        background: #e2e8f0;
        padding: 4px;
        border-radius: 12px;
      }
      .d2-tab-btn {
        border: none;
        background: transparent;
        color: #475569;
        height: 36px;
        border-radius: 9px;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
        transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
      }
      .d2-tab-btn.active {
        background: #ffffff;
        color: #0f172a;
        box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
      }

      .d2-tab-pane {
        display: none;
        flex-direction: column;
        gap: 12px;
      }
      .d2-tab-pane.active {
        display: flex;
      }

      .d2-panel {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 16px;
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .d2-panel-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .d2-panel-title { margin: 0; font-size: 14px; font-weight: 800; color: #0f172a; }
      .d2-link-btn {
        border: none;
        background: transparent;
        color: #0f766e;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
        padding: 2px 4px;
      }

      .d2-nav-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 6px;
      }
      .d2-nav-tile {
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 10px;
        padding: 10px 6px;
        font-size: 12px;
        font-weight: 700;
        color: #1e293b;
        cursor: pointer;
        text-align: center;
      }
      .d2-nav-tile:hover {
        background: #0f172a;
        border-color: #0f172a;
        color: #ffffff;
      }

      .d2-row-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 10px 12px;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 12px;
        cursor: pointer;
        transition: border-color 0.14s ease, background 0.14s ease;
      }
      .d2-row-item:hover {
        border-color: #94a3b8;
        background: #f1f5f9;
      }
      .d2-row-main { min-width: 0; flex: 1; }
      .d2-row-title-line { display: flex; align-items: center; gap: 6px; margin-bottom: 3px; }
      .d2-row-title {
        font-size: 13px;
        font-weight: 800;
        color: #0f172a;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .d2-row-sub {
        font-size: 12px;
        color: #64748b;
        font-weight: 600;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .d2-dday {
        flex-shrink: 0;
        font-size: 10px;
        font-weight: 800;
        color: #0f766e;
        background: #f0fdfa;
        border: 1px solid #99f6e4;
        padding: 2px 7px;
        border-radius: 999px;
      }
      .d2-row-actions { display: flex; gap: 5px; flex-shrink: 0; }
      .d2-mini-btn {
        height: 30px;
        padding: 0 9px;
        border-radius: 8px;
        font-size: 11px;
        font-weight: 800;
        cursor: pointer;
      }
      .d2-mini-btn.ghost {
        background: #ffffff;
        border: 1px solid #cbd5e1;
        color: #0f172a;
      }
      .d2-mini-btn.dark {
        background: #0f172a;
        border: 1px solid #0f172a;
        color: #ffffff;
      }
      .d2-row-right { text-align: right; flex-shrink: 0; }
      .d2-row-amt { font-size: 13px; font-weight: 800; color: #0f172a; }
      .d2-row-time { font-size: 11px; color: #64748b; margin-top: 2px; }

      .d2-metric-grid {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 8px;
      }
      .d2-metric-box {
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 12px;
        padding: 11px 12px;
      }
      .d2-metric-k { font-size: 11px; color: #64748b; font-weight: 700; margin-bottom: 4px; }
      .d2-metric-v { font-size: 15px; font-weight: 800; color: #0f172a; }
      .d2-period-pills { display: flex; gap: 4px; }
      .d2-pill-btn {
        border: 1px solid #cbd5e1;
        background: #ffffff;
        color: #334155;
        border-radius: 8px;
        padding: 4px 9px;
        font-size: 11px;
        font-weight: 800;
        cursor: pointer;
      }
      .d2-pill-btn.active {
        background: #0f172a;
        border-color: #0f172a;
        color: #ffffff;
      }
      .d2-chart-label { font-size: 12px; font-weight: 800; margin: 6px 0 4px; }
      .d2-chart-label.teal { color: #0f766e; }
      .d2-chart-label.slate { color: #0f172a; }

      .d2-cta-btn {
        width: 100%;
        height: 42px;
        border-radius: 12px;
        border: 1px solid #0f172a;
        background: #0f172a;
        color: #ffffff;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
      }
      .d2-footer {
        text-align: center;
        color: #94a3b8;
        font-size: 11px;
        line-height: 1.5;
        padding-top: 4px;
      }

      /* 빠른 주문 조회 전용 모달 시트 */
      .ql-modal-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(15, 23, 42, 0.62);
        backdrop-filter: blur(4px);
        z-index: 99996;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 12px;
        box-sizing: border-box;
      }
      .ql-modal-sheet {
        width: 100%;
        max-width: 430px;
        height: 88dvh;
        max-height: 760px;
        background: #f8fafc;
        border-radius: 22px;
        box-shadow: 0 24px 60px rgba(15, 23, 42, 0.34);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        border: 1px solid rgba(255, 255, 255, 0.25);
      }
      .ql-sheet-header {
        background: #0f172a;
        color: #ffffff;
        padding: 14px 16px 12px;
        flex-shrink: 0;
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
      }
      .ql-header-title {
        margin: 0;
        font-size: 16px;
        font-weight: 800;
        letter-spacing: -0.02em;
      }
      .ql-count-pill {
        padding: 2px 9px;
        border-radius: 999px;
        background: rgba(94, 234, 212, 0.16);
        border: 1px solid rgba(94, 234, 212, 0.35);
        color: #5eead4;
        font-size: 12px;
        font-weight: 800;
      }
      .ql-close-btn {
        width: 32px;
        height: 32px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.18);
        background: rgba(255, 255, 255, 0.08);
        color: #ffffff;
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .ql-close-btn:hover { background: rgba(255, 255, 255, 0.18); }

      .ql-search-row {
        display: flex;
        align-items: center;
        gap: 6px;
        background: #ffffff;
        border-radius: 12px;
        padding: 4px 6px 4px 12px;
      }
      .ql-modal-input {
        flex: 1;
        min-width: 0;
        height: 36px;
        border: none;
        background: transparent;
        font-size: 15px;
        font-weight: 800;
        color: #0f172a;
        outline: none;
      }
      .ql-modal-input::placeholder {
        color: #94a3b8;
        font-weight: 500;
        font-size: 13px;
      }
      .ql-clear-btn {
        height: 30px;
        padding: 0 10px;
        border: none;
        border-radius: 8px;
        background: #f1f5f9;
        color: #475569;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
        flex-shrink: 0;
      }
      .ql-clear-btn:hover { background: #e2e8f0; color: #0f172a; }

      .ql-filter-strip {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-wrap: wrap;
      }
      .ql-chip-btn {
        height: 29px;
        padding: 0 10px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.18);
        background: rgba(255, 255, 255, 0.07);
        color: #cbd5e1;
        font-size: 11px;
        font-weight: 800;
        cursor: pointer;
      }
      .ql-chip-btn.is-active {
        background: #0f766e;
        border-color: #14b8a6;
        color: #ffffff;
      }
      .ql-date-input {
        height: 29px;
        padding: 0 8px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.22);
        background: rgba(255, 255, 255, 0.12);
        color: #ffffff;
        font-size: 11px;
        font-weight: 700;
        outline: none;
        color-scheme: dark;
      }
      .ql-status-seg {
        margin-left: auto;
        display: inline-flex;
        background: rgba(255, 255, 255, 0.08);
        padding: 2px;
        border-radius: 8px;
        gap: 2px;
      }
      .ql-seg-btn {
        height: 25px;
        padding: 0 8px;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: #94a3b8;
        font-size: 11px;
        font-weight: 800;
        cursor: pointer;
      }
      .ql-seg-btn.is-active {
        background: #ffffff;
        color: #0f172a;
      }

      .ql-list-scroll {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
        padding: 12px 14px 24px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      /* 모달 내부 주문 카드: 품목 중심 계층화 */
      .ql-order-card {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 16px;
        padding: 14px;
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.04);
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .ql-order-card.is-prep {
        background: #f4f9ff;
        border-color: #bfdbfe;
      }
      .ql-order-card.is-done {
        background: #f3fbf6;
        border-color: #bbf7d0;
      }
      .ql-order-card.is-cancel {
        background: #f8fafc;
        opacity: 0.78;
      }
      .ql-card-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 8px;
      }
      .ql-buyer-main {
        display: flex;
        align-items: baseline;
        gap: 6px;
        flex-wrap: wrap;
      }
      .ql-buyer-name {
        font-size: 16px;
        font-weight: 800;
        color: #0f172a;
      }
      .ql-buyer-phone {
        font-size: 13px;
        font-weight: 700;
        color: #475569;
      }
      .ql-card-right-meta {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      .ql-status-badge {
        padding: 3px 8px;
        border-radius: 7px;
        font-size: 11px;
        font-weight: 800;
        background: #eff6ff;
        color: #1d4ed8;
      }
      .ql-status-badge.is-prep { background: #ccfbf1; color: #0f766e; }
      .ql-status-badge.is-done { background: #dcfce7; color: #15803d; }
      .ql-status-badge.is-cancel { background: #fef3c7; color: #b45309; }
      .ql-total-price {
        font-size: 15px;
        font-weight: 800;
        color: #0f172a;
      }

      /* 1순위 강조 영역: 주문 품목 리스트 */
      .ql-items-box {
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 12px;
        padding: 10px 12px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .ql-item-row {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 8px;
        font-size: 15px;
        font-weight: 800;
        color: #0f172a;
        line-height: 1.4;
      }
      .ql-item-row.is-canceled-item {
        text-decoration: line-through;
        color: #94a3b8;
        font-weight: 600;
      }
      .ql-item-qty-pill {
        flex-shrink: 0;
        padding: 2px 8px;
        border-radius: 6px;
        background: #0f172a;
        color: #ffffff;
        font-size: 12px;
        font-weight: 800;
      }

      /* 2순위 보조 메타: 픽업일 · 결제 · 메모 · 전표 */
      .ql-meta-bar {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 5px;
        font-size: 11px;
        color: #64748b;
        font-weight: 700;
      }
      .ql-meta-tag {
        padding: 2px 7px;
        border-radius: 6px;
        background: #f1f5f9;
        color: #475569;
      }
      .ql-prepay-btn {
        padding: 2px 8px;
        border-radius: 6px;
        border: 1px solid #93c5fd;
        background: #eff6ff;
        color: #1d4ed8;
        font-size: 11px;
        font-weight: 800;
        cursor: pointer;
      }
      .ql-prepay-btn.is-paid {
        border-color: #86efac;
        background: #f0fdf4;
        color: #15803d;
      }
      .ql-memo-banner {
        background: #fffbeb;
        border: 1px solid #fde68a;
        color: #92400e;
        border-radius: 8px;
        padding: 6px 10px;
        font-size: 12px;
        font-weight: 700;
      }

      /* 하단 원터치 액션 */
      .ql-card-actions {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
      }
      .ql-act-btn {
        height: 38px;
        border-radius: 10px;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
        border: 1px solid #cbd5e1;
        background: #ffffff;
        color: #0f172a;
      }
      .ql-act-btn.primary {
        background: #0f172a;
        border-color: #0f172a;
        color: #ffffff;
      }
      .ql-act-btn.teal {
        background: #0f766e;
        border-color: #0f766e;
        color: #ffffff;
      }
      .ql-act-btn.done {
        background: #dcfce7;
        border-color: #86efac;
        color: #15803d;
        cursor: default;
      }
    `;
    document.head.appendChild(style);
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
    const hasAsciiOrText = /[a-zA-Z]/.test(rawQ);
    const todayYmd = toYmd(new Date());

    return orders.filter((ord) => {
      // 1. 날짜 조건
      const ordDate = getOrderDateYmd(ord);
      if (lookupState.dateMode === 'today') {
        if (ordDate !== todayYmd) return false;
      } else if (lookupState.dateMode === 'date' && lookupState.selectedDate) {
        if (ordDate !== lookupState.selectedDate) return false;
      } else if (lookupState.dateMode === 'range') {
        const s = lookupState.startDate;
        const e = lookupState.endDate || lookupState.startDate;
        if (s && e && (ordDate < s || ordDate > e)) return false;
      }

      // 2. 상태 조건
      if (lookupState.statusFilter === 'pending') {
        if (!isPendingOrder(ord) || isCanceledOrder(ord)) return false;
      } else if (lookupState.statusFilter === 'done') {
        if (!isDoneOrder(ord)) return false;
      }

      // 3. 검색어 조건: 비어 있거나 자음/모음 입력 중('ㄷ', 'ㅏ' 등 미완성)이면 전체 통과
      if (!q) return true;

      if (isPureDigits) {
        return Boolean(qDigits && String((ord && ord.customerPhone) || '').replace(/\D/g, '').includes(qDigits));
      }

      if (!hasCompleteHangul && !hasAsciiOrText) {
        return true;
      }

      const name = String((ord && ord.customerName) || '').toLowerCase();
      const phone = String((ord && ord.customerPhone) || '').toLowerCase();
      const memo = String((ord && (ord.memo || ord.customerMemo || ord.requestNote)) || '').toLowerCase();
      const itemsTxt = Array.isArray(ord && ord.items)
        ? ord.items.map((it) => `${it.productTitle || ''} ${it.optionName || ''}`).join(' ').toLowerCase()
        : String((ord && ord.itemsSummary) || '').toLowerCase();

      return (
        name.includes(q) ||
        phone.includes(q) ||
        itemsTxt.includes(q) ||
        memo.includes(q)
      );
    });
  }

  function renderLookupCardsHtml(orders) {
    if (!orders.length) {
      return `
        <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:36px 16px;text-align:center;color:#64748b;font-size:13px;font-weight:700;">
          조건에 일치하는 주문 내역이 없습니다.<br/>
          <span style="font-size:12px;font-weight:500;color:#94a3b8;">상단에서 번호를 수정하거나 '전체' 기간으로 확인해 보세요.</span>
        </div>
      `;
    }

    const metaMap = readOrderMetaMap();

    return orders.map((ord) => {
      const oid = String((ord && ord.orderId) || '');
      const meta = metaMap[oid] || {};
      const stLabel = getNormalizedStatusLabel(ord);
      const isDone = isDoneOrder(ord);
      const isCancel = isCanceledOrder(ord);
      const isPrep = stLabel === '준비';
      const cardStateCls = isCancel ? 'is-cancel' : (isDone ? 'is-done' : (isPrep ? 'is-prep' : ''));
      const badgeCls = isCancel ? 'is-cancel' : (isDone ? 'is-done' : (isPrep ? 'is-prep' : ''));

      const isPrepaid = Boolean(meta.prepaid || ord.prepaid || ord.isPaid);
      const deliveryType = (ord && ord.deliveryType) || '픽업';
      const pickupYmd = getOrderDateYmd(ord);
      const memoText = String(meta.customerMemo || meta.orderMemo || ord.memo || ord.customerMemo || '').trim();

      const items = Array.isArray(ord && ord.items) && ord.items.length > 0
        ? ord.items
        : [{ productTitle: (ord && ord.itemsSummary) || '주문 상품', optionName: '', qty: 1 }];

      const itemsHtml = items.map((it) => {
        const canceledIt = it.itemStatus === '취소됨';
        const title = escapeHtml(it.productTitle || it.name || '상품');
        const opt = it.optionName ? ` <span style="color:#0f766e;font-size:13px;">[${escapeHtml(it.optionName)}]</span>` : '';
        const qty = Number(it.qty || 1);
        return `
          <div class="ql-item-row ${canceledIt ? 'is-canceled-item' : ''}">
            <span>${title}${opt}</span>
            <span class="ql-item-qty-pill">${qty}개</span>
          </div>
        `;
      }).join('');

      let actionButtonsHtml = '';
      if (isCancel) {
        actionButtonsHtml = `<button type="button" class="ql-act-btn done" style="grid-column:1/-1;background:#f1f5f9;border-color:#e2e8f0;color:#64748b;" disabled>취소된 주문</button>`;
      } else if (isDone) {
        actionButtonsHtml = `
          <button type="button" class="ql-act-btn done" disabled>픽업 완료됨</button>
          <button type="button" class="ql-act-btn" data-ql-act="revert" data-oid="${escapeHtml(oid)}">대기로 되돌리기</button>
        `;
      } else {
        actionButtonsHtml = `
          <button type="button" class="ql-act-btn" data-ql-act="prep" data-oid="${escapeHtml(oid)}">${isPrep ? '준비중 ✓' : '주문확인(준비)'}</button>
          <button type="button" class="ql-act-btn teal" data-ql-act="done" data-oid="${escapeHtml(oid)}">픽업완료 처리</button>
        `;
      }

      return `
        <article class="ql-order-card ${cardStateCls}">
          <div class="ql-card-head">
            <div class="ql-buyer-main">
              <span class="ql-buyer-name">${escapeHtml((ord && ord.customerName) || '고객')}</span>
              ${ord && ord.customerPhone ? `<span class="ql-buyer-phone">${escapeHtml(ord.customerPhone)}</span>` : ''}
            </div>
            <div class="ql-card-right-meta">
              <span class="ql-status-badge ${badgeCls}">${stLabel}</span>
              <span class="ql-total-price">${won(isCancel ? 0 : (ord && ord.totalPrice))}</span>
            </div>
          </div>

          <div class="ql-items-box">
            ${itemsHtml}
          </div>

          ${memoText ? `<div class="ql-memo-banner">요청/메모: ${escapeHtml(memoText)}</div>` : ''}

          <div class="ql-meta-bar">
            <span class="ql-meta-tag">${escapeHtml(deliveryType)} · ${escapeHtml(pickupYmd || '-')}</span>
            <button type="button" class="ql-prepay-btn ${isPrepaid ? 'is-paid' : ''}" data-ql-act="togglePrepay" data-oid="${escapeHtml(oid)}">
              ${isPrepaid ? '사전결제 완료' : '미결제 (클릭시 결제)'}
            </button>
            <span style="margin-left:auto;color:#94a3b8;">${toShortDotDate(ord && ord.createdAt)}</span>
          </div>

          <div class="ql-card-actions">
            ${actionButtonsHtml}
          </div>
        </article>
      `;
    }).join('');
  }

  async function persistLookupOrderChange(orderId, patch) {
    const target = latestOrders.find((o) => String(o.orderId) === String(orderId));
    if (!target) return;

    Object.assign(target, patch);

    try {
      if (typeof saveLocalOrders === 'function') {
        saveLocalOrders(latestOrders);
      } else {
        localStorage.setItem('gonggu_orders', JSON.stringify(latestOrders));
      }
    } catch (e) {}

    if (typeof AdminOrders !== 'undefined' && typeof AdminOrders.setOrders === 'function') {
      AdminOrders.setOrders(latestOrders);
    }

    render();
    refreshLookupModalList();

    if (typeof updateOrderInSheet === 'function') {
      try {
        await updateOrderInSheet({
          orderId: target.orderId,
          status: target.status,
          totalPrice: target.totalPrice,
          items: target.items
        });
        if (window.UI && typeof UI.toast === 'function') {
          UI.toast(`'${target.status}' 상태로 반영되었습니다.`, 'success');
        }
      } catch (err) {
        if (window.UI && typeof UI.toast === 'function') {
          UI.toast('화면에는 반영됐으나 시트 동기화에 실패했습니다.', 'error');
        }
      }
    }
  }

  function refreshLookupModalList() {
    const modal = document.getElementById('dashQuickLookupModal');
    if (!modal) return;
    const matched = getFilteredLookupOrders();
    const countEl = modal.querySelector('#qlModalCountPill');
    const listEl = modal.querySelector('#qlModalListScroll');
    if (countEl) countEl.textContent = `${matched.length}건`;
    if (listEl) listEl.innerHTML = renderLookupCardsHtml(matched);
  }

  function closeLookupModal() {
    lookupState.isOpen = false;
    const modal = document.getElementById('dashQuickLookupModal');
    if (modal) modal.remove();
    document.documentElement.classList.remove('modal-scroll-locked');
    document.body.classList.remove('modal-scroll-locked');
  }

  function openLookupModal(initialQuery) {
    if (typeof initialQuery === 'string') {
      lookupState.query = initialQuery;
    }
    if (!lookupState.selectedDate) {
      lookupState.selectedDate = toYmd(new Date());
    }
    if (!lookupState.startDate) {
      lookupState.startDate = toYmd(new Date());
    }
    if (!lookupState.endDate) {
      lookupState.endDate = toYmd(new Date());
    }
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
              <h3 class="ql-header-title">고객 주문 빠른 조회</h3>
              <span id="qlModalCountPill" class="ql-count-pill">${matched.length}건</span>
            </div>
            <button type="button" id="qlBtnCloseModal" class="ql-close-btn" aria-label="닫기">&times;</button>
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

          <div class="ql-filter-strip" style="position:relative;">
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
          ${renderLookupCardsHtml(matched)}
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
          const delta = Number(navBtn.dataset.calNav || 0);
          calViewMonth += delta;
          if (calViewMonth < 0) {
            calViewMonth = 11;
            calViewYear -= 1;
          } else if (calViewMonth > 11) {
            calViewMonth = 0;
            calViewYear += 1;
          }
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
            // 1번째 클릭: 시작일 지정
            rangePickStep = 'pickingEnd';
            tempStartYmd = picked;
            syncRangeBtnLabel();
            calHost.innerHTML = renderRangeCalendarHtml();
            bindCalendarEvents();
          } else {
            // 2번째 클릭: 종료일 확정 및 정렬(역순 클릭 보정)
            let s = tempStartYmd || picked;
            let eYmd = picked;
            if (s > eYmd) {
              const tmp = s;
              s = eYmd;
              eYmd = tmp;
            }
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
      if (yNum && mNum) {
        calViewYear = yNum;
        calViewMonth = mNum - 1;
      }
      rangePickStep = 'pickingEnd';
      tempStartYmd = '';
      syncRangeBtnLabel();
      if (calHost) {
        calHost.innerHTML = renderRangeCalendarHtml();
        bindCalendarEvents();
      }
    });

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
      if (searchInput) {
        searchInput.value = '';
        searchInput.focus();
      }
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
        modal.querySelectorAll('[data-ql-datemode]').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.qlDatemode === lookupState.dateMode);
        });
        refreshLookupModalList();
      });
    });

    modal.querySelectorAll('[data-ql-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        lookupState.statusFilter = btn.dataset.qlStatus || 'all';
        modal.querySelectorAll('[data-ql-status]').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.qlStatus === lookupState.statusFilter);
        });
        refreshLookupModalList();
      });
    });

    modal.querySelector('#qlModalListScroll')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-ql-act]');
      if (!btn) return;
      const act = btn.dataset.qlAct;
      const oid = btn.dataset.oid;
      if (!oid) return;

      if (act === 'togglePrepay') {
        const metaMap = readOrderMetaMap();
        const cur = Boolean((metaMap[oid] || {}).prepaid);
        writeOrderMeta(oid, { prepaid: !cur });
        refreshLookupModalList();
        if (window.UI && typeof UI.toast === 'function') {
          UI.toast(!cur ? '사전결제 완료로 표시했습니다.' : '미결제 상태로 변경했습니다.', 'success');
        }
      } else if (act === 'prep') {
        await persistLookupOrderChange(oid, { status: '준비' });
      } else if (act === 'done') {
        await persistLookupOrderChange(oid, { status: '픽업완료' });
      } else if (act === 'revert') {
        await persistLookupOrderChange(oid, { status: '주문접수' });
      }
    });
  }

  function applyActiveTab(container) {
    if (!container) return;
    const validTabs = ['ops', 'sales', 'activity'];
    if (!validTabs.includes(activeTab)) activeTab = 'ops';

    container.querySelectorAll('[data-d2-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.d2Tab === activeTab);
    });

    container.querySelectorAll('[data-d2-pane]').forEach((pane) => {
      pane.classList.toggle('active', pane.dataset.d2Pane === activeTab);
    });
  }

  function render() {
    try {
      injectDashboardStyles();
      const container = ensureDashboardContainer();
      const orders = Array.isArray(latestOrders) ? latestOrders : [];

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
          <div class="d2-topbar-head">
            <div class="d2-brand-group">
              <h2 class="d2-title">운영 콘솔</h2>
              <span class="d2-date-chip">${monthKey} 실시간</span>
            </div>
            <button type="button" id="btnDashGuide" class="d2-guide-btn">도움말</button>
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
          <span class="d2-ql-icon" aria-hidden="true">🔍</span>
          <input
            type="text"
            id="d2QuickLookupInput"
            class="d2-ql-input"
            value="${escapeHtml(lookupState.query)}"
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
          <div class="d2-panel-head">
            <h3 class="d2-panel-title">메뉴 바로가기</h3>
          </div>
          <div class="d2-nav-grid">
            <button type="button" class="d2-nav-tile" data-dash-nav="orders">실시간주문</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="campaigns">행사 관리</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="orders">주문 관리</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="products">상품 관리</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="category">카테고리</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="phrases">판매문구</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="notices">공지사항</button>
            <button type="button" class="d2-nav-tile" data-dash-nav="billings">요금</button>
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
                  <span class="d2-dday">${c.dDayText}</span>
                  <span class="d2-row-title">${c.name}</span>
                </div>
                <div class="d2-row-sub">${c.orderCount}건 · ${won(c.amount)}</div>
              </div>
              <div class="d2-row-actions">
                <button type="button" class="d2-mini-btn ghost" data-copy-url="${c.url}">복사</button>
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
                  <div class="d2-row-title-line">
                    <span class="d2-row-title">${escapeHtml((o && o.customerName) || '고객')}</span>
                  </div>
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
          <div class="d2-panel-head">
            <h3 class="d2-panel-title">이번 달 집계 (${monthKey})</h3>
          </div>
          <div class="d2-metric-grid">
            <div class="d2-metric-box">
              <div class="d2-metric-k">총 매출</div>
              <div class="d2-metric-v">${won(monthSales)}</div>
            </div>
            <div class="d2-metric-box">
              <div class="d2-metric-k">총 주문</div>
              <div class="d2-metric-v">${monthOrderCount}건</div>
            </div>
            <div class="d2-metric-box">
              <div class="d2-metric-k">평균 단가</div>
              <div class="d2-metric-v">${won(avgOrderPrice)}</div>
            </div>
            <div class="d2-metric-box">
              <div class="d2-metric-k">취소 건수</div>
              <div class="d2-metric-v">${monthCanceled.length}건</div>
            </div>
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
            ${campaignListHtml}
            ${recentOrderListHtml}
          </div>
          <div class="d2-tab-pane ${activeTab === 'sales' ? 'active' : ''}" data-d2-pane="sales">
            ${salesBlockHtml}
          </div>
          <div class="d2-tab-pane ${activeTab === 'activity' ? 'active' : ''}" data-d2-pane="activity">
            ${campaignListHtml}
            ${recentOrderListHtml}
          </div>
          <button type="button" class="d2-cta-btn" data-dash-nav="orders">전체 주문 화면 열기</button>
          <div class="d2-footer">
            <div>매장 운영 콘솔 · 실시간 주문/행사 현황</div>
            <div>Copyright © 2026 All Rights Reserved.</div>
          </div>
        </div>
      `;

      const qlForm = container.querySelector('#d2QuickLookupForm');
      const qlInput = container.querySelector('#d2QuickLookupInput');
      qlInput?.addEventListener('input', () => {
        lookupState.query = qlInput.value;
      });
      qlForm?.addEventListener('submit', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openLookupModal(qlInput ? qlInput.value : '');
      });

      container.querySelectorAll('[data-open-customer-modal]').forEach((row) => {
        row.addEventListener('click', (e) => {
          e.stopPropagation();
          const key = row.dataset.openCustomerModal || '';
          openLookupModal(key);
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
            title: '운영 콘솔 안내',
            message: '상단 검색창에 고객명이나 뒷번호 4자리를 입력하고 조회를 누르면 품목 중심 주문 창이 바로 열립니다.'
          });
        } else if (window.UI && typeof UI.toast === 'function') {
          UI.toast('상단 검색창에 고객명이나 뒷번호 4자리를 입력해 바로 조회할 수 있습니다.', 'info');
        }
      });

      container.querySelectorAll('[data-dash-nav]').forEach((btn) => {
        if (btn.hasAttribute('data-d2-tab')) return;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const target = btn.dataset.dashNav;
          if (target && typeof switchMenu === 'function') {
            switchMenu(target);
          }
        });
      });

      container.querySelectorAll('[data-copy-url]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const url = btn.dataset.copyUrl || '';
          try {
            await navigator.clipboard.writeText(url);
            if (window.UI && typeof UI.toast === 'function') {
              UI.toast('행사 링크를 복사했습니다.', 'success');
            }
          } catch (err) {
            if (window.UI && typeof UI.toast === 'function') {
              UI.toast('링크 복사에 실패했습니다.', 'error');
            }
          }
        });
      });

      if (lookupState.isOpen) {
        refreshLookupModalList();
      }
    } catch (err) {
      console.error('[AdminDashboard render error]', err);
    }
  }

  function init() {
    render();
    setTimeout(() => {
      if (!document.querySelector('#view-dashboard .d2-shell')) {
        render();
      } else {
        ensureDashboardContainer();
        applyActiveTab(document.getElementById('view-dashboard'));
      }
    }, 250);
  }

  function setOrders(orders) {
    latestOrders = Array.isArray(orders) ? orders : [];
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
    if (document.readyState !== 'loading') {
      setTimeout(() => init(), 0);
    } else {
      document.addEventListener('DOMContentLoaded', () => init(), { once: true });
    }
  }

  return { init, setOrders, render, openLookupModal };
})();