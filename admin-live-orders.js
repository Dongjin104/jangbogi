const AdminLiveOrders = (() => {
  const LOCAL_CONFIRMED_KEY = 'admin_live_confirmed_ids_v1';
  const LOCAL_SOUND_KEY = 'admin_live_sound_enabled_v1';
  const SOUND_FILE_PATH = './sound/live-orders.mp3';
  const AUTO_REFRESH_MS = 30000;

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
      await syncConfirmedFromSheet();
      state.lastUpdatedText = formatNowTime();
      const view = document.getElementById('view-live-orders');
      if (view && window.getComputedStyle(view).display !== 'none') {
        render();
      }
    } catch (e) {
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
      <div style="padding:16px 14px 28px;max-width:640px;margin:0 auto;">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:4px;">
          <h2 style="margin:0;font-size:22px;font-weight:800;color:#111827;letter-spacing:-0.3px;">실시간 주문</h2>
          <div style="text-align:right;flex-shrink:0;">
            <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#dcfce7;color:#15803d;font-size:12px;font-weight:700;">자동 갱신 중</span>
            <div style="font-size:11px;color:#9ca3af;margin-top:4px;">마지막 갱신 ${state.lastUpdatedText}</div>
          </div>
        </div>

        <div style="font-size:13px;color:#6b7280;margin-bottom:14px;">최근 3일 접수 기준</div>

        <div style="background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:16px;margin-bottom:12px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:6px;">
            <div style="font-size:15px;font-weight:700;color:#111827;">소리 알림</div>
            <button type="button" id="btnLiveSoundTest" style="background:none;border:none;color:#2563eb;font-size:13px;font-weight:600;cursor:pointer;padding:2px 4px;white-space:nowrap;">소리 테스트</button>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <div style="font-size:12.5px;color:#6b7280;line-height:1.4;">화면을 열어둔 동안 소리로 알려드려요.</div>
            <label style="position:relative;display:inline-block;width:46px;height:26px;cursor:pointer;flex-shrink:0;">
              <input type="checkbox" id="liveSoundToggle" ${state.soundEnabled ? 'checked' : ''} style="opacity:0;width:0;height:0;" />
              <span style="position:absolute;inset:0;border-radius:999px;background:${state.soundEnabled ? '#2563eb' : '#d1d5db'};transition:0.2s;"></span>
              <span style="position:absolute;top:3px;left:${state.soundEnabled ? '23px' : '3px'};width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,0.2);transition:0.2s;"></span>
            </label>
          </div>
        </div>

        <div style="background:#eff6ff;border:1px solid #dbeafe;border-radius:14px;padding:12px 14px;margin-bottom:14px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
            <div style="display:flex;align-items:center;gap:6px;font-size:14px;font-weight:700;color:#111827;">
              <span>미확인 ${unconfirmed.length}건</span>
              <button type="button" id="btnLiveInfoToggle" aria-label="미확인 안내" style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;border:1.5px solid #111827;background:${state.infoOpen ? '#111827' : 'transparent'};color:${state.infoOpen ? '#fff' : '#111827'};font-size:11px;font-weight:800;font-style:italic;cursor:pointer;padding:0;line-height:1;">i</button>
            </div>
            <button type="button" id="btnConfirmLiveOrders" style="background:#7db2f5;color:#fff;border:none;border-radius:10px;padding:10px 16px;font-size:13px;font-weight:700;cursor:pointer;flex-shrink:0;">목록 주문 확인</button>
          </div>
          ${
            state.infoOpen
              ? `<div style="margin-top:10px;font-size:12.5px;line-height:1.45;color:#374151;">불러온 미확인 주문만 확인 처리해요. 확인 표시는 이 기기에만 적용되고, 주문 상태(대기·준비·완료)는 바뀌지 않아요.</div>`
              : ''
          }
        </div>

        <div style="display:flex;flex-direction:column;gap:10px;">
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

                    return `
                      <div style="background:${isCancelled ? '#f9fafb' : '#fff'};border:1px solid ${isUnconf ? '#93c5fd' : '#e5e7eb'};border-radius:14px;padding:14px;${isCancelled ? 'opacity:0.65;' : ''}">
                        <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;">
                          <span style="font-size:13px;font-weight:700;color:#374151;${isCancelled ? 'text-decoration:line-through;' : ''}">${dtLabel}</span>
                          ${isCancelled ? `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#e5e7eb;color:#4b5563;font-size:11px;font-weight:700;">취소됨</span>` : ''}
                          ${isUnconf ? `<span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#dbeafe;color:#1d4ed8;font-size:11px;font-weight:700;">미확인</span>` : ''}
                        </div>

                        <div style="font-size:13px;font-weight:600;color:#4b5563;margin-bottom:6px;${isCancelled ? 'text-decoration:line-through;' : ''}">${buyer}</div>

                        <div style="font-size:16px;font-weight:800;color:#111827;margin-bottom:8px;line-height:1.35;${isCancelled ? 'text-decoration:line-through;' : ''}">${itemInfo.title}</div>

                        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:4px;">
                          <span style="font-size:14px;font-weight:600;color:#4b5563;${isCancelled ? 'text-decoration:line-through;' : ''}">${itemInfo.qtyText}</span>
                          <span style="font-size:18px;font-weight:800;color:#111827;${isCancelled ? 'text-decoration:line-through;' : ''}">${priceText}</span>
                        </div>

                        <div style="font-size:12px;color:#6b7280;${isCancelled ? 'text-decoration:line-through;' : ''}">${pickupSub}</div>
                      </div>
                    `;
                  })
                  .join('')
              : `<div style="background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:32px 16px;text-align:center;color:#9ca3af;font-size:13px;">최근 3일 접수된 주문이 없습니다.</div>`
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