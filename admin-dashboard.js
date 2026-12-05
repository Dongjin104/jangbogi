window.AdminDashboard = (() => {
  let latestOrders = [];
  let trendPeriod = 'daily';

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
    const h = 150;
    const padL = 42;
    const padR = 14;
    const padT = 16;
    const padB = 26;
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
          <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.4" fill="#0f766e" />
        `).join('')}
        ${coords.filter((_, i) => i % Math.max(1, Math.floor(coords.length / 6)) === 0 || i === coords.length - 1).map((c) => `
          <text x="${c.x.toFixed(1)}" y="${h - 6}" text-anchor="middle" font-size="9" fill="#64748b">${c.label}</text>
        `).join('')}
      </svg>
    `;
  }

  function renderOrderBarSvg(points) {
    const w = 340;
    const h = 150;
    const padL = 32;
    const padR = 14;
    const padT = 16;
    const padB = 26;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxCount = Math.max(5, ...points.map((p) => p.count));
    const slotW = plotW / Math.max(1, points.length);
    const barW = Math.max(6, Math.min(20, slotW * 0.58));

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
            <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, bh).toFixed(1)}" rx="3" fill="#1e293b" />
          `;
        }).join('')}
        ${points.filter((_, i) => i % Math.max(1, Math.floor(points.length / 6)) === 0 || i === points.length - 1).map((p) => {
          const origIdx = points.indexOf(p);
          const cx = padL + origIdx * slotW + slotW / 2;
          return `<text x="${cx.toFixed(1)}" y="${h - 6}" text-anchor="middle" font-size="9" fill="#64748b">${p.label}</text>`;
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
      .dash-wrap { padding: 16px 16px 40px; display: flex; flex-direction: column; gap: 16px; background: #f8fafc; min-height: 70vh; box-sizing: border-box; color: #0f172a; }

      .dash-hero-banner {
        background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
        color: #ffffff;
        border-radius: 18px;
        padding: 16px;
        box-shadow: 0 10px 24px rgba(15, 23, 42, 0.14);
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .dash-hero-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .dash-title { margin: 0; font-size: 20px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em; }
      .dash-live-pill {
        background: rgba(20, 184, 166, 0.18);
        border: 1px solid rgba(94, 234, 212, 0.35);
        color: #99f6e4;
        font-size: 11px;
        font-weight: 800;
        padding: 4px 10px;
        border-radius: 999px;
      }
      .dash-hero-sub { font-size: 12px; color: #cbd5e1; margin: 0; }
      .dash-guide-btn {
        background: rgba(255, 255, 255, 0.12);
        border: 1px solid rgba(255, 255, 255, 0.22);
        color: #ffffff;
        border-radius: 9px;
        padding: 6px 11px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
      }
      .dash-guide-btn:hover { background: rgba(255, 255, 255, 0.2); }

      .dash-kpi-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
      .dash-kpi-card {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 16px;
        padding: 14px;
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.04);
      }
      .dash-kpi-label { font-size: 12px; color: #64748b; font-weight: 700; margin-bottom: 6px; }
      .dash-kpi-val { font-size: 19px; font-weight: 800; color: #0f172a; margin-bottom: 6px; letter-spacing: -0.02em; }
      .dash-kpi-sub { font-size: 11px; font-weight: 700; color: #64748b; }
      .dash-kpi-sub.warn { color: #be123c; }
      .dash-kpi-sub.amber { color: #b45309; }
      .dash-kpi-sub.pos { color: #0f766e; }

      .dash-quick-card {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 16px;
        padding: 14px;
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.04);
      }
      .dash-quick-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
      .dash-quick-btn {
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 11px;
        height: 40px;
        font-size: 13px;
        font-weight: 700;
        color: #1e293b;
        cursor: pointer;
        transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
      }
      .dash-quick-btn:hover { background: #111827; border-color: #111827; color: #ffffff; }

      .dash-card {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 16px;
        padding: 16px;
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.04);
      }
      .dash-card-title { margin: 0 0 12px; font-size: 15px; font-weight: 800; color: #0f172a; letter-spacing: -0.015em; }
      .dash-stat-row { display: flex; justify-content: space-between; align-items: center; padding: 8px 0; font-size: 13px; }
      .dash-stat-label { color: #64748b; font-weight: 600; }
      .dash-stat-val { color: #0f172a; font-weight: 800; }
      .dash-divider { border: 0; border-top: 1px solid #e2e8f0; margin: 8px 0; }

      .dash-trend-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
      .dash-period-select {
        border: 1px solid #cbd5e1;
        border-radius: 9px;
        padding: 6px 10px;
        font-size: 12px;
        font-weight: 700;
        color: #0f172a;
        background: #f8fafc;
      }
      .dash-chart-sub { font-size: 12px; font-weight: 800; margin: 10px 0 6px; letter-spacing: -0.01em; }
      .dash-chart-sub.teal { color: #0f766e; }
      .dash-chart-sub.slate { color: #1e293b; }

      .dash-section-head { display: flex; justify-content: space-between; align-items: center; margin-top: 4px; }
      .dash-section-title { margin: 0; font-size: 16px; font-weight: 800; color: #0f172a; letter-spacing: -0.015em; }
      .dash-more-link {
        background: #ffffff;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        color: #0f172a;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        padding: 5px 10px;
      }
      .dash-more-link:hover { background: #f1f5f9; }

      .dash-camp-card {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 16px;
        padding: 15px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.04);
      }
      .dash-camp-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .dash-camp-name { font-size: 15px; font-weight: 800; color: #0f172a; }
      .dash-dday-pill {
        background: #f0fdfa;
        border: 1px solid #99f6e4;
        color: #0f766e;
        font-size: 11px;
        font-weight: 800;
        padding: 3px 9px;
        border-radius: 999px;
      }
      .dash-kv-line { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; }
      .dash-kv-k { color: #64748b; font-weight: 600; }
      .dash-kv-v { color: #0f172a; font-weight: 700; text-align: right; }
      .dash-camp-btns { display: flex; gap: 8px; margin-top: 6px; }
      .dash-btn-outline {
        flex: 1;
        background: #ffffff;
        border: 1px solid #cbd5e1;
        color: #0f172a;
        border-radius: 10px;
        height: 36px;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
      }
      .dash-btn-outline:hover { background: #f1f5f9; }
      .dash-btn-primary {
        flex: 1;
        background: #111827;
        border: 1px solid #111827;
        color: #ffffff;
        border-radius: 10px;
        height: 36px;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
      }
      .dash-btn-primary:hover { background: #1f2937; }

      .dash-recent-card {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 16px;
        padding: 15px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.04);
      }
      .dash-recent-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 2px; }
      .dash-recent-customer { font-size: 14px; font-weight: 800; color: #0f172a; }
      .dash-recent-time { font-size: 11px; color: #64748b; font-weight: 600; }
      .dash-recent-amount { font-size: 14px; font-weight: 800; color: #0f766e; }

      .dash-full-btn {
        width: 100%;
        background: #111827;
        border: 1px solid #111827;
        color: #ffffff;
        border-radius: 12px;
        height: 44px;
        font-size: 14px;
        font-weight: 800;
        cursor: pointer;
      }
      .dash-full-btn:hover { background: #1f2937; }
      .dash-footer-box { text-align: center; color: #94a3b8; font-size: 11px; line-height: 1.6; padding: 10px 6px 4px; }
    `;
    document.head.appendChild(style);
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

      container.innerHTML = `
        <div class="dash-wrap">
          <div class="dash-hero-banner">
            <div class="dash-hero-top">
              <div style="display:flex; align-items:center; gap:8px;">
                <h2 class="dash-title">대시보드</h2>
                <span class="dash-live-pill">실시간 집계</span>
              </div>
              <button type="button" id="btnDashGuide" class="dash-guide-btn">안내</button>
            </div>
            <p class="dash-hero-sub">${monthKey} 기준 오늘 접수·매출 및 진행중 행사 요약</p>
          </div>

          <div class="dash-kpi-grid">
            <div class="dash-kpi-card">
              <div class="dash-kpi-label">오늘 주문</div>
              <div class="dash-kpi-val">${todayOrdersCount}건</div>
              <div class="dash-kpi-sub">오늘 접수 기준</div>
            </div>
            <div class="dash-kpi-card">
              <div class="dash-kpi-label">오늘 매출</div>
              <div class="dash-kpi-val">${won(todaySales)}</div>
              <div class="dash-kpi-sub pos">취소 제외 집계</div>
            </div>
            <div class="dash-kpi-card">
              <div class="dash-kpi-label">오늘 미처리 주문</div>
              <div class="dash-kpi-val">${todayUnprocessed}건</div>
              <div class="dash-kpi-sub amber">대기 + 준비</div>
            </div>
            <div class="dash-kpi-card">
              <div class="dash-kpi-label">진행중 행사</div>
              <div class="dash-kpi-val">${campaigns.length}개</div>
              <div class="dash-kpi-sub amber">${campaigns[0] ? `마감 ${campaigns[0].dDayText}` : '예정 없음'}</div>
            </div>
          </div>

          <div class="dash-quick-card">
            <h3 class="dash-card-title">빠른 이동</h3>
            <div class="dash-quick-grid">
              <button type="button" class="dash-quick-btn" data-dash-nav="orders">실시간주문</button>
              <button type="button" class="dash-quick-btn" data-dash-nav="campaigns">행사 관리</button>
              <button type="button" class="dash-quick-btn" data-dash-nav="orders">주문 관리</button>
              <button type="button" class="dash-quick-btn" data-dash-nav="products">상품 관리</button>
              <button type="button" class="dash-quick-btn" data-dash-nav="category">카테고리</button>
              <button type="button" class="dash-quick-btn" data-dash-nav="phrases">판매문구</button>
              <button type="button" class="dash-quick-btn" data-dash-nav="notices">공지사항</button>
              <button type="button" class="dash-quick-btn" data-dash-nav="billings">요금</button>
              <button type="button" class="dash-quick-btn" data-dash-nav="settings">설정</button>
            </div>
          </div>

          <div class="dash-card">
            <h3 class="dash-card-title">이번 달 매출</h3>
            <div class="dash-stat-row">
              <span class="dash-stat-label">총 매출</span>
              <span class="dash-stat-val">${won(monthSales)}</span>
            </div>
            <div class="dash-stat-row">
              <span class="dash-stat-label">총 주문</span>
              <span class="dash-stat-val">${monthOrderCount}건</span>
            </div>
            <div class="dash-stat-row">
              <span class="dash-stat-label">평균 단가</span>
              <span class="dash-stat-val">${won(avgOrderPrice)}</span>
            </div>
            <div class="dash-stat-row">
              <span class="dash-stat-label">취소</span>
              <span class="dash-stat-val">${monthCanceled.length}건</span>
            </div>
            <hr class="dash-divider" />
            <div class="dash-stat-row">
              <span class="dash-stat-label">집계 기준</span>
              <span class="dash-stat-val" style="color:#0f766e;">${monthKey} 실시간</span>
            </div>
          </div>

          <div class="dash-card">
            <div class="dash-trend-head">
              <h3 class="dash-card-title" style="margin:0;">매출-주문 추이</h3>
              <select id="dashTrendPeriod" class="dash-period-select">
                <option value="daily" ${trendPeriod === 'daily' ? 'selected' : ''}>일별</option>
                <option value="weekly" ${trendPeriod === 'weekly' ? 'selected' : ''}>주별</option>
                <option value="monthly" ${trendPeriod === 'monthly' ? 'selected' : ''}>월별</option>
              </select>
            </div>
            <div class="dash-chart-sub teal">매출</div>
            ${renderSalesLineSvg(trendPoints)}
            <div class="dash-chart-sub slate">주문</div>
            ${renderOrderBarSvg(trendPoints)}
          </div>

          <div class="dash-section-head">
            <h3 class="dash-section-title">진행중 행사</h3>
            <button type="button" class="dash-more-link" data-dash-nav="campaigns">더보기</button>
          </div>
          ${campaigns.map((c) => `
            <div class="dash-camp-card">
              <div class="dash-camp-top">
                <span class="dash-camp-name">${c.name}</span>
                <span class="dash-dday-pill">${c.dDayText}</span>
              </div>
              <div class="dash-kv-line"><span class="dash-kv-k">주문 현황</span><span class="dash-kv-v">${c.orderCount}건 · ${won(c.amount)}</span></div>
              <div class="dash-camp-btns">
                <button type="button" class="dash-btn-outline" data-copy-url="${c.url}">링크 복사</button>
                <button type="button" class="dash-btn-primary" data-dash-nav="campaigns">행사 이동</button>
              </div>
            </div>
          `).join('')}

          <div class="dash-section-head">
            <h3 class="dash-section-title">최근 주문</h3>
          </div>
          ${recentOrders.length === 0
            ? `<div class="dash-recent-card" style="text-align:center; color:#64748b;">최근 주문 내역이 없습니다.</div>`
            : recentOrders.map((o) => `
              <div class="dash-recent-card">
                <div class="dash-recent-head">
                  <span class="dash-recent-customer">${(o && o.customerName) || '고객'}</span>
                  <span class="dash-recent-time">${toShortDotDate(o && o.createdAt)}</span>
                </div>
                <div class="dash-kv-line"><span class="dash-kv-k">상품</span><span class="dash-kv-v">${getOrderItemsText(o)}</span></div>
                <div class="dash-kv-line"><span class="dash-kv-k">금액</span><span class="dash-recent-amount">${won(isCanceledOrder(o) ? 0 : (o && o.totalPrice))}</span></div>
              </div>
            `).join('')}

          <button type="button" class="dash-full-btn" data-dash-nav="orders">전체 주문 보기</button>

          <div class="dash-footer-box">
            <div>매장 운영 대시보드 · 실시간 주문/행사 현황</div>
            <div>Copyright © 2026 All Rights Reserved.</div>
          </div>
        </div>
      `;

      container.querySelector('#dashTrendPeriod')?.addEventListener('change', (e) => {
        trendPeriod = e.target.value || 'daily';
        render();
      });

      container.querySelector('#btnDashGuide')?.addEventListener('click', () => {
        if (window.UI && typeof UI.alert === 'function') {
          UI.alert({
            title: '대시보드',
            message: '상단 요약과 빠른 이동 메뉴로 각 관리 화면에 바로 이동할 수 있고, 오늘 주문·매출·미처리 현황과 진행중 행사·최근 주문을 한눈에 확인할 수 있습니다.'
          });
        } else if (window.UI && typeof UI.toast === 'function') {
          UI.toast('빠른 이동 메뉴와 카드에서 각 관리 화면으로 바로 이동할 수 있습니다.', 'info');
        }
      });

      container.querySelectorAll('[data-dash-nav]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = btn.dataset.dashNav;
          if (typeof switchMenu === 'function') {
            switchMenu(target);
          }
        });
      });

      container.querySelectorAll('[data-copy-url]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const url = btn.dataset.copyUrl || '';
          try {
            await navigator.clipboard.writeText(url);
            if (window.UI && typeof UI.toast === 'function') {
              UI.toast('행사 링크를 복사했습니다.', 'success');
            }
          } catch (e) {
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
      if (!document.querySelector('#view-dashboard .dash-wrap')) {
        render();
      } else {
        ensureDashboardContainer();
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