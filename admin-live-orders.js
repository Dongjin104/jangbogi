const AdminLiveOrders = (() => {
  const LOCAL_CONFIRMED_KEY = 'admin_live_confirmed_ids_v1';
  const LOCAL_SOUND_KEY = 'admin_live_sound_enabled_v1';
  const SOUND_FILE_PATH = './sound/live-orders.mp3';
  const AUTO_REFRESH_MS = 15000;

  let state = {
    orders: [],
    confirmedSet: new Set(),
    soundEnabled: false,
    infoOpen: false,
    lastOrderIds: new Set(),
    hasInitializedOrderBaseline: false,
    lastUpdatedText: '',
    timerId: null,
    refreshing: false,
    initialized: false,
    audioEl: null
  };

  function ensureLiveFonts() {
    if (document.getElementById('liveOrdersFontLink')) return;
    const link = document.createElement('link');
    link.id = 'liveOrdersFontLink';
    link.rel = 'stylesheet';
    link.href =
      'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css';
    document.head.appendChild(link);
  }

  function formatNowTime() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function getOrdersSafe() {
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

  function loadConfirmedFromLocal() {
    try {
      const raw = JSON.parse(localStorage.getItem(LOCAL_CONFIRMED_KEY) || '[]');
      if (Array.isArray(raw)) {
        raw.forEach((id) => state.confirmedSet.add(String(id)));
      }
    } catch (e) {}
  }

  function saveConfirmedToLocal() {
    try {
      localStorage.setItem(LOCAL_CONFIRMED_KEY, JSON.stringify(Array.from(state.confirmedSet)));
    } catch (e) {}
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
      const ctx = new AudioCtx();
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

  function getApiUrlSafe() {
    if (typeof API_URL !== 'undefined' && API_URL) return API_URL;
    if (typeof GAS_URL !== 'undefined' && GAS_URL) return GAS_URL;
    if (typeof SHEET_API_URL !== 'undefined' && SHEET_API_URL) return SHEET_API_URL;
    return '';
  }

  async function syncConfirmedFromSheet() {
    const url = getApiUrlSafe();
    if (!url) return;
    try {
      const sep = url.includes('?') ? '&' : '?';
      const res = await fetch(`${url}${sep}action=getLiveConfirmed&_t=${Date.now()}`);
      const data = await res.json();
      if (data && Array.isArray(data.confirmedIds)) {
        data.confirmedIds.forEach((id) => state.confirmedSet.add(String(id)));
        saveConfirmedToLocal();
      }
    } catch (e) {}
  }

  async function persistConfirmedToSheet(orderIds) {
    const url = getApiUrlSafe();
    if (!url || !orderIds.length) return;
    try {
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'markLiveConfirmed',
          orderIds
        })
      });
    } catch (e) {}
  }

  async function refreshOrdersSilent() {
  if (state.refreshing) return;
  state.refreshing = true;
  try {
    if (typeof fetchOrdersFromSheet === 'function') {
      const fetched = await fetchOrdersFromSheet();
      if (Array.isArray(fetched)) {
        state.orders = fetched;
        if (typeof cachedOrders !== 'undefined') {
          cachedOrders = fetched;
        }
      }
    } else {
      const url = getApiUrlSafe();
      if (url) {
        const sep = url.includes('?') ? '&' : '?';
        const res = await fetch(`${url}${sep}action=getOrders&_t=${Date.now()}`);
        const data = await res.json();
        if (data && Array.isArray(data.orders)) {
          state.orders = data.orders;
          if (typeof cachedOrders !== 'undefined') {
            cachedOrders = data.orders;
          }
        }
      }
    }

    if (typeof syncConfirmedFromSheet === 'function') {
      await syncConfirmedFromSheet();
    }

    state.lastUpdatedText = formatNowTime();

    const view = document.getElementById('view-live-orders');
    if (view && window.getComputedStyle(view).display !== 'none') {
      render();
    }

    // 고객 주문 조회 모달이 열려 있는 경우 최신 주문 데이터로 다시 그리기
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
      const view = document.getElementById('view-live-orders');
      if (view && window.getComputedStyle(view).display !== 'none') {
        refreshOrdersSilent();
      }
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

  function formatOrderDateLabel(raw) {
    const d = parseOrderDate(raw);
    if (!d) return String(raw || '-');
    const pad = (n) => String(n).padStart(2, '0');
    const yy = String(d.getFullYear()).slice(-2);
    return `${yy}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatPickupSub(o) {
    const direct = o.pickupInfo || o.pickupLabel || o.pickupText || '';
    if (direct) return String(direct);

    const weekdays = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
    const pad = (n) => String(n).padStart(2, '0');

    const formatWithDateObj = (d, method = '픽업') => {
      if (!d || Number.isNaN(d.getTime())) return '';
      const yy = String(d.getFullYear()).slice(-2);
      const mm = d.getMonth() + 1;
      const dd = d.getDate();
      const wk = weekdays[d.getDay()];
      return `${method} · (${yy}-${pad(mm)}-${pad(dd)}), ${mm}월${dd}일 ${wk} ${method}`;
    };

    const method = String(o.pickupType || o.fulfillmentType || o.orderType || '픽업').trim() || '픽업';

    const rawPickupDate =
      o.pickupDate ||
      o.pickupDay ||
      o.deliveryDate ||
      (Array.isArray(o.items) && o.items[0] ? (o.items[0].pickupDate || o.items[0].deliveryDate) : '') ||
      '';

    if (rawPickupDate) {
      const d = parseOrderDate(rawPickupDate);
      const formatted = formatWithDateObj(d, method);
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
    const threeDaysAgo = Date.now() - 72 * 60 * 60 * 1000;
    const filtered = all.filter((o) => {
      const d = parseOrderDate(o.createdAt || o.orderDate || o.date || o.timestamp);
      if (!d) return true;
      return d.getTime() >= threeDaysAgo;
    });
    return filtered.sort((a, b) => {
      const da = parseOrderDate(a.createdAt || a.orderDate || a.date || a.timestamp);
      const db = parseOrderDate(b.createdAt || b.orderDate || b.date || b.timestamp);
      return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
    });
  }

  function formatOrderItems(o) {
    const items = Array.isArray(o.items) ? o.items : [];
    if (items.length > 0) {
      const first = items[0];
      const firstName = first.productTitle || first.name || first.productName || first.title || '상품';
      const extraCount = items.length - 1;
      const totalQty = items.reduce((sum, it) => sum + Number(it.qty || it.quantity || 1), 0);
      return {
        title: extraCount > 0 ? `${firstName} 외 ${extraCount}종` : firstName,
        qtyText: `${totalQty}개`
      };
    }

    if (o.itemsSummary) {
      const parts = String(o.itemsSummary).split(',').map((s) => s.trim()).filter(Boolean);
      const firstPart = parts[0] || String(o.itemsSummary);
      const extraCount = parts.length - 1;
      const qtyMatch = String(o.itemsSummary).match(/(\d+)\s*개/);
      return {
        title: extraCount > 0 ? `${firstPart} 외 ${extraCount}종` : firstPart,
        qtyText: qtyMatch ? `${qtyMatch[1]}개` : `${Number(o.quantity || o.qty || 1)}개`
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

  function render() {
    ensureLiveFonts();
    const view = ensureContainer();
    const list = getRecentOrders();
    if (!state.lastUpdatedText) {
      state.lastUpdatedText = formatNowTime();
    }

    const unconfirmed = list.filter((o) => {
      const oid = String(o.orderId || o.id || '');
      const st = String(o.status || '');
      const isCancelled = st.includes('취소');
      return oid && !state.confirmedSet.has(oid) && !isCancelled;
    });

    const currentIds = new Set(list.map((o) => String(o.orderId || o.id || '')).filter(Boolean));
    if (state.hasInitializedOrderBaseline && state.soundEnabled) {
      const hasNew = Array.from(currentIds).some((id) => !state.lastOrderIds.has(id));
      if (hasNew) {
        playOrderAlertSound();
      }
    }
    state.lastOrderIds = currentIds;
    if (currentIds.size > 0 || list.length > 0) {
      state.hasInitializedOrderBaseline = true;
    }

    view.innerHTML = `
      <div style="padding:14px 14px 36px;max-width:560px;margin:0 auto;background:#f5f4ef;min-height:100%;font-family:'Pretendard','Noto Sans KR',sans-serif;font-variant-numeric:tabular-nums;color:#141413;">
        <div style="background:#141413;color:#fff;border-radius:16px;padding:15px 16px;margin-bottom:10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
            <div>
              <div style="font-size:10px;font-weight:700;letter-spacing:0.1em;color:#e6b45c;">LIVE ORDER STREAM</div>
              <h2 style="margin:2px 0 0;font-size:21px;font-weight:800;letter-spacing:-0.03em;color:#fff;">실시간 주문</h2>
            </div>
            <div style="text-align:right;flex-shrink:0;">
              <span style="display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:999px;background:rgba(34,197,94,0.18);color:#86efac;font-size:11.5px;font-weight:700;">● 자동 갱신</span>
              <div style="font-size:11px;color:#a8a29e;margin-top:4px;">갱신 ${state.lastUpdatedText}</div>
            </div>
          </div>
          <div style="margin-top:10px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.12);font-size:12px;color:#d6d3d1;">
            최근 3일 접수 기준 · 전체 <strong style="color:#fff;">${list.length}건</strong>
          </div>
        </div>

        <div style="background:#fff;border:1px solid #e4e1d8;border-radius:14px;padding:12px 14px;margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;gap:12px;">
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;">
              <span style="font-size:13.5px;font-weight:800;color:#141413;">소리 알림</span>
              <button type="button" id="btnLiveSoundTest" style="background:none;border:none;color:#b45309;font-size:12px;font-weight:800;cursor:pointer;padding:0;white-space:nowrap;">테스트 재생</button>
            </div>
            <div style="font-size:11.5px;color:#78716c;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">화면이 열려 있을 때 새 주문 소리 안내</div>
          </div>
          <label style="position:relative;display:inline-block;width:44px;height:24px;cursor:pointer;flex-shrink:0;">
            <input type="checkbox" id="liveSoundToggle" ${state.soundEnabled ? 'checked' : ''} style="opacity:0;width:0;height:0;" />
            <span style="position:absolute;inset:0;border-radius:999px;background:${state.soundEnabled ? '#141413' : '#d4d1c7'};transition:0.18s;"></span>
            <span style="position:absolute;top:2px;left:${state.soundEnabled ? '22px' : '2px'};width:20px;height:20px;border-radius:50%;background:#fff;transition:0.18s;"></span>
          </label>
        </div>

        <div style="background:${unconfirmed.length > 0 ? '#fef3c7' : '#fff'};border:1px solid ${unconfirmed.length > 0 ? '#fde68a' : '#e4e1d8'};border-radius:14px;padding:11px 14px;margin-bottom:12px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
            <div style="display:flex;align-items:center;gap:6px;font-size:13.5px;font-weight:800;color:${unconfirmed.length > 0 ? '#92400e' : '#141413'};white-space:nowrap;">
              <span>미확인 ${unconfirmed.length}건</span>
              <button type="button" id="btnLiveInfoToggle" aria-label="미확인 안내" style="display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;border-radius:50%;border:1.5px solid currentColor;background:${state.infoOpen ? '#141413' : 'transparent'};color:${state.infoOpen ? '#fff' : 'currentColor'};font-size:10.5px;font-weight:800;font-style:italic;cursor:pointer;padding:0;">i</button>
            </div>
            <button type="button" id="btnConfirmLiveOrders" style="background:#141413;color:#fff;border:none;border-radius:9px;padding:8px 14px;font-size:12.5px;font-weight:800;cursor:pointer;white-space:nowrap;flex-shrink:0;">목록 주문 확인</button>
          </div>
          ${
            state.infoOpen
              ? `<div style="margin-top:9px;padding-top:9px;border-top:1px solid rgba(20,20,19,0.08);font-size:12px;line-height:1.45;color:#44403c;">불러온 미확인 주문만 확인 처리해요. 확인 표시는 이 기기에만 적용되고, 주문 상태(대기·준비·완료)는 바뀌지 않아요.</div>`
              : ''
          }
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          ${
            list.length
              ? list
                  .map((o) => {
                    const oid = String(o.orderId || o.id || '');
                    const st = String(o.status || '');
                    const isCancelled = st.includes('취소');
                    const isUnconf = oid && !state.confirmedSet.has(oid) && !isCancelled;
                    const itemInfo = formatOrderItems(o);
                    const dtLabel = formatOrderDateLabel(o.createdAt || o.orderDate || o.date || o.timestamp);
                    const buyer = o.customerName || o.buyerName || o.nickname || '고객';
                    const priceText = `${Number(o.totalPrice || o.amount || 0).toLocaleString()}원`;
                    const pickupSub = formatPickupSub(o);
                    const strike = isCancelled ? 'text-decoration:line-through;color:#8f8b82;' : '';

                    return `
                      <div style="background:${isCancelled ? '#faf9f5' : '#fff'};border:1px solid ${isUnconf ? '#d97706' : '#e4e1d8'};border-left:4px solid ${isCancelled ? '#a8a29e' : isUnconf ? '#d97706' : '#141413'};border-radius:13px;padding:12px 14px;${isCancelled ? 'opacity:0.65;' : ''}">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:5px;">
                          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                            <span style="font-size:12px;font-weight:700;color:#6e6b63;${strike}">${dtLabel}</span>
                            ${isCancelled ? `<span style="padding:2px 6px;border-radius:5px;background:#fee2e2;color:#991b1b;font-size:10.5px;font-weight:800;">취소됨</span>` : ''}
                            ${isUnconf ? `<span style="padding:2px 6px;border-radius:5px;background:#fef3c7;color:#92400e;font-size:10.5px;font-weight:800;">미확인</span>` : ''}
                          </div>
                          <span style="font-size:12.5px;font-weight:800;color:#292524;white-space:nowrap;${strike}">${buyer}</span>
                        </div>

                        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:6px;">
                          <div style="font-size:15px;font-weight:800;color:#141413;line-height:1.3;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${strike}">${itemInfo.title}</div>
                          <div style="font-size:16px;font-weight:900;color:#141413;white-space:nowrap;flex-shrink:0;${strike}">${priceText}</div>
                        </div>

                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:#6e6b63;">
                          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${strike}">${pickupSub}</span>
                          <span style="font-weight:800;color:#141413;background:#f5f4ef;padding:2px 8px;border-radius:6px;white-space:nowrap;flex-shrink:0;${strike}">${itemInfo.qtyText}</span>
                        </div>
                      </div>
                    `;
                  })
                  .join('')
              : `<div style="background:#fff;border:1px solid #e4e1d8;border-radius:14px;padding:30px 16px;text-align:center;color:#78716c;font-size:13px;">최근 3일 접수된 주문이 없습니다.</div>`
          }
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
      const targetIds = unconfirmed.map((o) => String(o.orderId || o.id || '')).filter(Boolean);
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
      await persistConfirmedToSheet(targetIds);
      if (typeof UI !== 'undefined' && UI.toast) {
        UI.toast(`${targetIds.length}건의 주문을 확인 처리했습니다.`, 'success');
      }
    });
  }

  function init(orders) {
    if (!state.initialized) {
      loadConfirmedFromLocal();
      loadSoundPref();
      startAutoRefresh();
      refreshOrdersSilent();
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

  return { init, setOrders, render, refresh: refreshOrdersSilent };
})();