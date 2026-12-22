const AdminLiveOrders = (() => {
  const WORKER_API_BASE = 'https://booking-api.dongjin3808.workers.dev';
  const CONFIRMED_DOC_ID = 'confirmed_orders';
  const LOCAL_CONFIRMED_KEY = 'admin_live_confirmed_ids_v1';
  const LOCAL_SOUND_KEY = 'admin_live_sound_enabled_v1';
  const SOUND_FILE_PATH = './sound/live-orders.mp3';
  const AUTO_REFRESH_MS = 15000;
  const RECENT_WINDOW_MS = 72 * 60 * 60 * 1000;
  const MAX_CONFIRMED_IDS = 1000;

  const state = {
    orders: [],
    confirmedSet: new Set(),
    soundEnabled: false,
    infoOpen: false,
    lastOrderIds: new Set(),
    hasInitializedOrderBaseline: false,
    hasLoadedFromServer: false,
    lastUpdatedText: '',
    timerId: null,
    refreshing: false,
    initialized: false,
    audioEl: null,
    audioCtx: null
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isFullCanceledStatus(status) {
    const st = String(status || '').trim();
    return (
      st === '전체취소' ||
      st === '취소' ||
      st === '매장취소' ||
      st === '취소(매장)' ||
      st === '취소(고객)' ||
      st.startsWith('취소됨')
    );
  }

  function isCanceledItem(it) {
    const st = String(it?.itemStatus || '').trim();
    return st === '취소됨' || st === '고객취소' || st === '매장취소' || st === '취소';
  }

  function ensureLiveFonts() {
    if (document.getElementById('liveOrdersFontLink')) return;
    const link = document.createElement('link');
    link.id = 'liveOrdersFontLink';
    link.rel = 'stylesheet';
    link.href =
      'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css';
    document.head.appendChild(link);
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatNowTime() {
    const d = new Date();
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function getOrdersSafe() {
    if (state.hasLoadedFromServer) return Array.isArray(state.orders) ? state.orders : [];
    if (Array.isArray(state.orders) && state.orders.length) return state.orders;
    if (typeof cachedOrders !== 'undefined' && Array.isArray(cachedOrders) && cachedOrders.length) {
      return cachedOrders;
    }
    if (typeof getLocalOrders === 'function') {
      const local = getLocalOrders();
      if (Array.isArray(local)) return local;
    }
    return [];
  }

  function readStorageJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeStorageJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {}
  }

  function loadConfirmedFromLocal() {
    const raw = readStorageJson(LOCAL_CONFIRMED_KEY, []);
    if (Array.isArray(raw)) {
      raw.forEach((id) => {
        const cleanId = String(id || '').trim();
        if (cleanId) state.confirmedSet.add(cleanId);
      });
    }
  }

  function saveConfirmedToLocal() {
    const trimmed = Array.from(state.confirmedSet).slice(-MAX_CONFIRMED_IDS);
    state.confirmedSet = new Set(trimmed);
    writeStorageJson(LOCAL_CONFIRMED_KEY, trimmed);
  }

  async function fetchWorkerOrders() {
    const res = await fetch(`${WORKER_API_BASE}/api/orders`, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    if (Array.isArray(data?.orders)) return data.orders;
    if (Array.isArray(data?.rows)) return data.rows;
    if (Array.isArray(data?.items)) return data.items;
    return [];
  }

  async function loadConfirmedFromWorker() {
    try {
      const res = await fetch(`${WORKER_API_BASE}/api/admin/live_confirmed`, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) return;
      const data = await res.json();
      const rows = Array.isArray(data?.rows)
        ? data.rows
        : Array.isArray(data?.items)
          ? data.items
          : [];

      rows.forEach((row) => {
        if (!row || typeof row !== 'object') return;
        if (Array.isArray(row.orderIds)) {
          row.orderIds.forEach((id) => {
            const cleanId = String(id || '').trim();
            if (cleanId) state.confirmedSet.add(cleanId);
          });
        } else if (row.orderId) {
          const cleanId = String(row.orderId).trim();
          if (cleanId) state.confirmedSet.add(cleanId);
        }
      });
      saveConfirmedToLocal();
    } catch (e) {
      console.warn('[loadConfirmedFromWorker] 확인 목록 조회 실패:', e);
    }
  }

  async function persistConfirmedToWorker(orderIds) {
    // 다른 기기에서 먼저 확인 처리한 ID를 덮어쓰지 않도록 서버 목록과 먼저 병합
    await loadConfirmedFromWorker();

    const mergedIds = Array.from(
      new Set([
        ...Array.from(state.confirmedSet),
        ...(Array.isArray(orderIds) ? orderIds.map((x) => String(x || '').trim()) : [])
      ])
    )
      .filter(Boolean)
      .slice(-MAX_CONFIRMED_IDS);

    if (!mergedIds.length) return;
    state.confirmedSet = new Set(mergedIds);
    saveConfirmedToLocal();

    try {
      const res = await fetch(`${WORKER_API_BASE}/api/admin/live_confirmed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: CONFIRMED_DOC_ID,
          docId: CONFIRMED_DOC_ID,
          orderIds: mergedIds,
          updatedAt: new Date().toISOString()
        })
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch (e) {
      console.warn('[persistConfirmedToWorker] 확인 상태 저장 실패:', e);
    }
  }

  function loadSoundPref() {
    try {
      state.soundEnabled = localStorage.getItem(LOCAL_SOUND_KEY) === '1';
    } catch (e) {
      state.soundEnabled = false;
    }
  }

  function saveSoundPref() {
    try {
      localStorage.setItem(LOCAL_SOUND_KEY, state.soundEnabled ? '1' : '0');
    } catch (e) {}
  }

  function playFallbackBeep() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!state.audioCtx || state.audioCtx.state === 'closed') {
        state.audioCtx = new AudioCtx();
      }
      if (state.audioCtx.state === 'suspended') {
        state.audioCtx.resume().catch(() => {});
      }
      const ctx = state.audioCtx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.18);
    } catch (e) {}
  }

  function playOrderAlertSound() {
    try {
      if (!state.audioEl) {
        state.audioEl = new Audio(SOUND_FILE_PATH);
        state.audioEl.preload = 'auto';
      }
      state.audioEl.currentTime = 0;
      const playPromise = state.audioEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          playFallbackBeep();
        });
      }
    } catch (e) {
      playFallbackBeep();
    }
  }

  function isLiveViewVisible() {
    if (document.hidden) return false;
    const view = document.getElementById('view-live-orders');
    if (!view) return false;
    return window.getComputedStyle(view).display !== 'none';
  }

  async function refreshOrdersSilent(options = {}) {
    const { force = false } = options;
    if (state.refreshing) return;
    if (!force && !isLiveViewVisible()) return;

    state.refreshing = true;
    try {
      const fetched = await fetchWorkerOrders();
      if (Array.isArray(fetched)) {
        state.orders = fetched;
        state.hasLoadedFromServer = true;
        if (typeof cachedOrders !== 'undefined') {
          cachedOrders = fetched;
        }
      }

      const recent = getRecentOrders();
      if (!state.hasInitializedOrderBaseline) {
        state.lastOrderIds = new Set(
          recent.map((o) => String(o.orderId || o.id || '').trim()).filter(Boolean)
        );
        state.hasInitializedOrderBaseline = true;
      } else {
        notifyIfNewOrderArrived(recent);
      }

      state.lastUpdatedText = formatNowTime();

      if (isLiveViewVisible()) {
        render();
      }

      if (typeof refreshLookupModalIfOpen === 'function') {
        refreshLookupModalIfOpen(state.orders);
      }
    } catch (e) {
      console.error('[refreshOrdersSilent] 자동 갱신 오류:', e);
    } finally {
      state.refreshing = false;
    }
  }

  function startAutoRefresh() {
    if (state.timerId) return;
    state.timerId = setInterval(() => {
      refreshOrdersSilent();
    }, AUTO_REFRESH_MS);
  }

  function parseOrderDate(raw) {
    if (!raw) return null;
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
    const str = String(raw).trim();
    const normalized = str.includes('T') ? str : str.replace(' ', 'T');
    const d = new Date(normalized);
    if (!Number.isNaN(d.getTime())) return d;
    const m = str.match(/(\d{2,4})[-./](\d{1,2})[-./](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (m) {
      const yr = Number(m[1].length === 2 ? `20${m[1]}` : m[1]);
      const mo = Number(m[2]) - 1;
      const da = Number(m[3]);
      const ho = Number(m[4] || 0);
      const mi = Number(m[5] || 0);
      return new Date(yr, mo, da, ho, mi, 0);
    }
    return null;
  }

  function getOrderTimestamp(o) {
    const d = parseOrderDate(o.createdAt || o.orderDate || o.date || o.timestamp);
    return d ? d.getTime() : 0;
  }

  function formatOrderDateLabel(raw) {
    const d = parseOrderDate(raw);
    if (!d) return String(raw || '-');
    const yy = String(d.getFullYear()).slice(-2);
    return `${yy}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function formatPickupSub(o) {
    const direct = o.pickupInfo || o.pickupLabel || o.pickupText || '';
    if (direct) return String(direct);

    const weekdays = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
    const formatWithDateObj = (d, method = '픽업') => {
      if (!d || Number.isNaN(d.getTime())) return '';
      const yy = String(d.getFullYear()).slice(-2);
      const mm = d.getMonth() + 1;
      const dd = d.getDate();
      const wk = weekdays[d.getDay()];
      return `${method} · (${yy}-${pad2(mm)}-${pad2(dd)}), ${mm}월${dd}일 ${wk} ${method}`;
    };

    const method = String(o.pickupType || o.fulfillmentType || o.orderType || '픽업').trim() || '픽업';

    const rawPickupDate =
      o.pickupDate ||
      o.pickupDay ||
      o.deliveryDate ||
      (Array.isArray(o.items) && o.items[0]
        ? (o.items[0].dateId || o.items[0].pickupDate || o.items[0].deliveryDate)
        : '') ||
      '';

    if (rawPickupDate) {
      const formatted = formatWithDateObj(parseOrderDate(rawPickupDate), method);
      if (formatted) return formatted;
    }

    if (o.memo && String(o.memo).trim()) {
      const memoStr = String(o.memo).trim();
      const dateMatch = memoStr.match(/(\d{2,4})[-./](\d{1,2})[-./](\d{1,2})/);
      if (dateMatch) {
        const yr = Number(dateMatch[1].length === 2 ? `20${dateMatch[1]}` : dateMatch[1]);
        const mm = Number(dateMatch[2]);
        const dd = Number(dateMatch[3]);
        const formatted = formatWithDateObj(new Date(yr, mm - 1, dd), method);
        if (formatted) return formatted;
      }
      const krDateMatch = memoStr.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
      if (krDateMatch) {
        const baseD = parseOrderDate(o.createdAt || o.orderDate || o.date) || new Date();
        const mm = Number(krDateMatch[1]);
        const dd = Number(krDateMatch[2]);
        const formatted = formatWithDateObj(new Date(baseD.getFullYear(), mm - 1, dd), method);
        if (formatted) return formatted;
      }
      return `${method} · ${memoStr}`;
    }

    const createdD = parseOrderDate(o.createdAt || o.orderDate || o.date || o.timestamp);
    if (createdD) {
      return formatWithDateObj(createdD, method);
    }

    return method;
  }

  function getRecentOrders() {
    const all = getOrdersSafe();
    const cutoff = Date.now() - RECENT_WINDOW_MS;
    return all
      .filter((o) => {
        const ts = getOrderTimestamp(o);
        return !ts || ts >= cutoff;
      })
      .sort((a, b) => getOrderTimestamp(b) - getOrderTimestamp(a));
  }

  function formatOrderItems(o) {
    const items = Array.isArray(o.items) ? o.items : [];
    if (items.length > 0) {
      const activeItems = items.filter((it) => !isCanceledItem(it));
      const targetItems = activeItems.length > 0 ? activeItems : items;
      const first = targetItems[0];
      const firstName = first.productTitle || first.name || first.productName || first.title || '상품';
      const extraCount = targetItems.length - 1;
      const totalQty = targetItems.reduce((sum, it) => sum + Number(it.qty || it.quantity || 1), 0);
      return {
        title: extraCount > 0 ? `${firstName} 외 ${extraCount}종` : firstName,
        qtyText: `${totalQty}개`
      };
    }

    if (o.itemsSummary) {
      const parts = String(o.itemsSummary).split(',').map((s) => s.trim()).filter(Boolean);
      const firstPart = parts[0] || String(o.itemsSummary);
      const extraCount = parts.length - 1;
      const matches = Array.from(String(o.itemsSummary).matchAll(/(\d+)\s*개/g));
      const qtySum = matches.reduce((sum, m) => sum + Number(m[1] || 0), 0);
      return {
        title: extraCount > 0 ? `${firstPart} 외 ${extraCount}종` : firstPart,
        qtyText: qtySum > 0 ? `${qtySum}개` : `${Number(o.quantity || o.qty || 1)}개`
      };
    }

    return {
      title: o.productTitle || o.productName || o.itemName || '주문 상품',
      qtyText: `${Number(o.quantity || o.qty || 1)}개`
    };
  }

  function ensureContainer() {
    let view = document.getElementById('view-live-orders');
    if (!view) {
      const host =
        document.querySelector('main.admin-main-body') ||
        document.querySelector('main') ||
        document.querySelector('.admin-body') ||
        document.body;
      view = document.createElement('section');
      view.id = 'view-live-orders';
      view.className = 'admin-view-section';
      host.appendChild(view);
    }
    return view;
  }

  function notifyIfNewOrderArrived(list) {
    const currentIds = new Set(
      list.map((o) => String(o.orderId || o.id || '').trim()).filter(Boolean)
    );

    if (state.hasInitializedOrderBaseline && state.soundEnabled) {
      const hasNew = Array.from(currentIds).some((id) => !state.lastOrderIds.has(id));
      if (hasNew) {
        playOrderAlertSound();
      }
    }

    if (state.hasLoadedFromServer) {
      state.lastOrderIds = currentIds;
      state.hasInitializedOrderBaseline = true;
    }
  }

  function renderOrderCard(o) {
    const oid = String(o.orderId || o.id || '').trim();
    const st = String(o.status || '').trim();
    const isCancelled = isFullCanceledStatus(st);
    const isPartialCancel = !isCancelled && st === '부분취소';
    const isUnconf = Boolean(oid) && !state.confirmedSet.has(oid) && !isCancelled;
    const itemInfo = formatOrderItems(o);
    const dtLabel = formatOrderDateLabel(o.createdAt || o.orderDate || o.date || o.timestamp);
    const buyer = o.customerName || o.buyerName || o.nickname || '고객';
    const priceText = `${Number(o.totalPrice || o.amount || 0).toLocaleString()}원`;
    const pickupSub = formatPickupSub(o);
    const strike = isCancelled ? 'text-decoration:line-through;color:#8f897e;' : '';

    const cardBg = isCancelled ? '#f7f5f0' : isUnconf ? '#fffdf8' : '#fcfaf6';
    const cardBorder = isCancelled
      ? 'rgba(24,20,18,0.08)'
      : isUnconf
        ? 'rgba(180,115,24,0.55)'
        : 'rgba(24,20,18,0.11)';

    const badgeHtml = isCancelled
      ? `<span style="padding:2px 6px;border-radius:6px;background:#fee2e2;color:#991b1b;font-size:10.5px;font-weight:800;">취소</span>`
      : isPartialCancel
        ? `<span style="padding:2px 6px;border-radius:6px;background:#ffedd5;color:#9a3412;font-size:10.5px;font-weight:800;">부분취소</span>`
        : isUnconf
          ? `<span style="padding:2px 6px;border-radius:6px;background:#fef3c7;color:#92400e;font-size:10.5px;font-weight:800;">NEW</span>`
          : `<span style="padding:2px 6px;border-radius:6px;background:#efeae0;color:#6b6359;font-size:10.5px;font-weight:700;">확인됨</span>`;

    return `
      <article style="background:${cardBg};border:1px solid ${cardBorder};border-radius:14px;padding:11px 13px;box-shadow:0 2px 8px rgba(24,20,18,0.03);${isCancelled ? 'opacity:0.62;' : ''}">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:7px;border-bottom:1px solid rgba(24,20,18,0.06);">
          <div style="display:flex;align-items:center;gap:6px;min-width:0;">
            ${badgeHtml}
            <span style="font-size:13.5px;font-weight:800;color:#181412;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${strike}">${escapeHtml(buyer)}</span>
          </div>
          <span style="font-size:15.5px;font-weight:900;color:#181412;white-space:nowrap;flex-shrink:0;${strike}">${escapeHtml(priceText)}</span>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;">
          <div style="font-size:14px;font-weight:700;color:#241c17;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${strike}">${escapeHtml(itemInfo.title)}</div>
          <span style="font-size:11.5px;font-weight:800;color:#575046;background:#f1ece2;padding:2px 7px;border-radius:6px;white-space:nowrap;flex-shrink:0;${strike}">${escapeHtml(itemInfo.qtyText)}</span>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px;font-size:11.5px;color:#78716c;">
          <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${strike}">${escapeHtml(pickupSub)}</span>
          <span style="white-space:nowrap;flex-shrink:0;${strike}">${escapeHtml(dtLabel)}</span>
        </div>
      </article>
    `;
  }

  function render() {
    ensureLiveFonts();
    const view = ensureContainer();
    const list = getRecentOrders();
    if (!state.lastUpdatedText) {
      state.lastUpdatedText = formatNowTime();
    }

    const unconfirmed = list.filter((o) => {
      const oid = String(o.orderId || o.id || '').trim();
      const st = String(o.status || '');
      return oid && !state.confirmedSet.has(oid) && !isFullCanceledStatus(st);
    });

    const hasUnconf = unconfirmed.length > 0;
    const feedHtml = list.length
      ? list.map(renderOrderCard).join('')
      : `<div style="background:#fcfaf6;border:1px solid rgba(24,20,18,0.1);border-radius:14px;padding:30px 16px;text-align:center;color:#78716c;font-size:13px;">최근 3일 접수된 주문이 없습니다.</div>`;

    view.innerHTML = `
      <div style="padding:14px 14px 40px;max-width:560px;margin:0 auto;background:#f4efe6;min-height:100%;font-family:'Pretendard','Noto Sans KR',sans-serif;font-variant-numeric:tabular-nums;color:#181412;">

        <div style="background:#181412;color:#fbf8f3;border-radius:16px;padding:14px 15px;margin-bottom:10px;border:1px solid rgba(228,183,117,0.22);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;">
            <div style="display:flex;align-items:baseline;gap:8px;min-width:0;">
              <h2 style="margin:0;font-size:19px;font-weight:800;letter-spacing:-0.03em;color:#fbf8f3;">실시간 주문</h2>
              <span style="font-size:11px;color:#b8a996;white-space:nowrap;">최근 3일</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
              <span style="display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:999px;background:rgba(228,183,117,0.16);color:#e4b775;font-size:11px;font-weight:700;">● 15s</span>
              <span style="font-size:11px;color:#a89b8c;">${escapeHtml(state.lastUpdatedText)}</span>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <div style="background:${hasUnconf ? 'rgba(228,183,117,0.16)' : 'rgba(255,255,255,0.05)'};border:1px solid ${hasUnconf ? 'rgba(228,183,117,0.55)' : 'rgba(255,255,255,0.08)'};border-radius:11px;padding:9px 11px;display:flex;align-items:baseline;justify-content:space-between;">
              <span style="font-size:11.5px;color:${hasUnconf ? '#e4b775' : '#b8a996'};font-weight:700;">미확인</span>
              <strong style="font-size:18px;font-weight:900;color:${hasUnconf ? '#ffd48a' : '#fbf8f3'};">${unconfirmed.length}건</strong>
            </div>
            <div style="background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.08);border-radius:11px;padding:9px 11px;display:flex;align-items:baseline;justify-content:space-between;">
              <span style="font-size:11.5px;color:#b8a996;font-weight:700;">접수 합계</span>
              <strong style="font-size:18px;font-weight:900;color:#fbf8f3;">${list.length}건</strong>
            </div>
          </div>
        </div>

        <div style="background:#fcfaf6;border:1px solid rgba(24,20,18,0.12);border-radius:14px;padding:10px 12px;margin-bottom:12px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="display:flex;align-items:center;gap:8px;min-width:0;">
              <label style="position:relative;display:inline-block;width:38px;height:22px;cursor:pointer;flex-shrink:0;">
                <input type="checkbox" id="liveSoundToggle" ${state.soundEnabled ? 'checked' : ''} style="opacity:0;width:0;height:0;" />
                <span style="position:absolute;inset:0;border-radius:999px;background:${state.soundEnabled ? '#181412' : '#d6cfc4'};transition:0.18s;"></span>
                <span style="position:absolute;top:2px;left:${state.soundEnabled ? '18px' : '2px'};width:18px;height:18px;border-radius:50%;background:#fbf8f3;transition:0.18s;"></span>
              </label>
              <span style="font-size:12.5px;font-weight:800;color:#181412;white-space:nowrap;">알림음</span>
              <button type="button" id="btnLiveSoundTest" style="background:#f3ede2;border:1px solid rgba(24,20,18,0.12);color:#7c4a12;border-radius:7px;padding:3px 7px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;">듣기</button>
            </div>

            <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
              <button type="button" id="btnLiveInfoToggle" aria-label="확인 처리 안내" style="display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;border:1px solid rgba(24,20,18,0.22);background:${state.infoOpen ? '#181412' : '#fff'};color:${state.infoOpen ? '#e4b775' : '#57534e'};font-size:11px;font-weight:800;font-style:italic;cursor:pointer;padding:0;">i</button>
              <button type="button" id="btnConfirmLiveOrders" style="background:${hasUnconf ? '#181412' : '#e7e1d6'};color:${hasUnconf ? '#e4b775' : '#78716c'};border:none;border-radius:9px;padding:7px 12px;font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap;">전체 확인</button>
            </div>
          </div>

          <div style="font-size:11px;color:#78716c;margin-top:6px;">
            화면 열림 중 새 주문 시 알림 · 확인은 기기 간 동기화(주문 상태 불변)
          </div>

          ${
            state.infoOpen
              ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed rgba(24,20,18,0.14);font-size:11.5px;line-height:1.45;color:#44403c;">현재 화면에 불러온 미확인 주문만 확인 처리합니다. 실제 주문 상태(대기·준비·완료)는 변경되지 않습니다.</div>`
              : ''
          }
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          ${feedHtml}
        </div>
      </div>
    `;

    view.querySelector('#btnLiveInfoToggle')?.addEventListener('click', () => {
      state.infoOpen = !state.infoOpen;
      render();
    });

    view.querySelector('#liveSoundToggle')?.addEventListener('change', (e) => {
      state.soundEnabled = Boolean(e.target.checked);
      saveSoundPref();
      render();
    });

    view.querySelector('#btnLiveSoundTest')?.addEventListener('click', () => {
      playOrderAlertSound();
    });

    view.querySelector('#btnConfirmLiveOrders')?.addEventListener('click', async () => {
      const targetIds = unconfirmed.map((o) => String(o.orderId || o.id || '').trim()).filter(Boolean);
      if (!targetIds.length) {
        if (typeof UI !== 'undefined' && UI.toast) {
          UI.toast('확인할 미확인 주문이 없습니다.', 'info');
        }
        return;
      }
      targetIds.forEach((id) => state.confirmedSet.add(id));
      saveConfirmedToLocal();
      state.lastUpdatedText = formatNowTime();
      render();
      await persistConfirmedToWorker(targetIds);
      if (typeof UI !== 'undefined' && UI.toast) {
        UI.toast(`${targetIds.length}건의 주문을 확인 처리했습니다.`, 'success');
      }
    });
  }

  function init(orders) {
    if (!state.initialized) {
      loadConfirmedFromLocal();
      loadSoundPref();
      loadConfirmedFromWorker().then(() => {
        if (isLiveViewVisible()) render();
      });
      startAutoRefresh();
      refreshOrdersSilent({ force: true });
      state.initialized = true;
    }
    if (Array.isArray(orders) && orders.length) {
      state.orders = orders;
      state.lastUpdatedText = formatNowTime();
    }
    render();
  }

  function setOrders(orders) {
    state.orders = Array.isArray(orders) ? orders : [];
    state.lastUpdatedText = formatNowTime();
    render();
  }

  return { init, setOrders, render, refresh: (opts) => refreshOrdersSilent({ force: true, ...(opts || {}) }) };
})();

if (typeof window !== 'undefined') {
  window.AdminLiveOrders = AdminLiveOrders;
}
