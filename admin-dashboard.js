window.AdminDashboard = (() => {
  let latestOrders = [];
  let trendPeriod = 'daily';
  let activeTab = 'ops'; // 'ops' | 'sales' | 'activity'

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

  function getOrderDateYmd(ord) {
    const firstItem = Array.isArray(ord && ord.items) && ord.items[0] ? ord.items[0] : null;
    if (firstItem && firstItem.dateId) return String(firstItem.dateId).slice(0, 10);
    return toYmd((ord && ord.createdAt) || new Date());
  }

  function isCanceledOrder(ord) {
    const st = String((ord && ord.status) || '').trim();
    return st === '전체취소' || st === '취소' || st === '취소됨';
  }

  function isPendingOrder(ord) {
    const st = String((ord && ord.status) || '').trim();
    return st === '주문접수' || st === '대기' || st === '미확인' || st === '준비';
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
    `;
    document.head.appendChild(style);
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
              <div class="d2-row-item">
                <div class="d2-row-main">
                  <div class="d2-row-title-line">
                    <span class="d2-row-title">${(o && o.customerName) || '고객'}</span>
                  </div>
                  <div class="d2-row-sub">${getOrderItemsText(o)}</div>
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

      container.querySelector('#dashTrendPeriod')?.addEventListener('change', (e) => {
        trendPeriod = e.target.value || 'daily';
        render();
      });

      container.querySelector('#btnDashGuide')?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (window.UI && typeof UI.alert === 'function') {
          UI.alert({
            title: '운영 콘솔 안내',
            message: '상단 요약 바에서 오늘 주문·매출·미처리·행사 수를 확인하고, 탭으로 오늘 운영 / 매출·추이 / 행사·주문을 전환할 수 있습니다.'
          });
        } else if (window.UI && typeof UI.toast === 'function') {
          UI.toast('상단 요약과 탭으로 운영 현황·매출 추이·행사/주문을 전환할 수 있습니다.', 'info');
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

  return { init, setOrders, render };
})();