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
    lastRenderSignature: '',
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

  function buildRenderSignature(list, unconfirmedCount) {
    const orderPart = list
      .map((o) => `${o.orderId || o.id || ''}:${o.status || ''}:${o.totalPrice || o.amount || 0}`)
      .join('|');
    const confPart = Array.from(state.confirmedSet).sort().join(',');
    return `${list.length}#${unconfirmedCount}#${state.soundEnabled ? 1 : 0}#${state.infoOpen ? 1 : 0}#${confPart}#${orderPart}`;
  }

  function render(force = false) {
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

    const nextSig = buildRenderSignature(list, unconfirmed.length);
    if (!force && state.lastRenderSignature === nextSig && view.firstElementChild) {
      const clockSpan = view.querySelector('[data-live-clock-text]');
      if (clockSpan && clockSpan.textContent !== state.lastUpdatedText) {
        clockSpan.textContent = state.lastUpdatedText;
      }
      return;
    }
    state.lastRenderSignature = nextSig;

    const hasUnconf = unconfirmed.length > 0;

    view.innerHTML = `
      <div style="padding:14px 14px 40px;max-width:560px;margin:0 auto;background:#f4efe6;min-height:100%;font-family:'Pretendard','Noto Sans KR',sans-serif;font-variant-numeric:tabular-nums;color:#181412;">

        <!-- 1. 상단 타이틀 + 2분할 요약 스트립 -->
        <div style="background:#181412;color:#fbf8f3;border-radius:16px;padding:14px 15px;margin-bottom:10px;border:1px solid rgba(228,183,117,0.22);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;">
            <div style="display:flex;align-items:baseline;gap:8px;min-width:0;">
              <h2 style="margin:0;font-size:19px;font-weight:800;letter-spacing:-0.03em;color:#fbf8f3;">실시간 주문</h2>
              <span style="font-size:11px;color:#b8a996;white-space:nowrap;">최근 3일</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
              <span style="display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:999px;background:rgba(228,183,117,0.16);color:#e4b775;font-size:11px;font-weight:700;">● 15s</span>
              <span data-live-clock-text style="font-size:11px;color:#a89b8c;">${state.lastUpdatedText}</span>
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

        <!-- 2. 조작 바 (소리 알림 + 일괄 확인) -->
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
            화면 열림 중 새 주문 시 알림 · 확인은 이 기기 기준(주문 상태 불변)
          </div>

          ${
            state.infoOpen
              ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed rgba(24,20,18,0.14);font-size:11.5px;line-height:1.45;color:#44403c;">현재 화면에 불러온 미확인 주문만 확인 처리합니다. 실제 주문 상태(대기·준비·완료)는 변경되지 않습니다.</div>`
              : ''
          }
        </div>

        <!-- 3. 주문 피드 (고객·금액 상단 / 상품·수량 중단 / 픽업·시각 하단) -->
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
                    const strike = isCancelled ? 'text-decoration:line-through;color:#8f897e;' : '';

                    const cardBg = isCancelled ? '#f7f5f0' : isUnconf ? '#fffdf8' : '#fcfaf6';
                    const cardBorder = isCancelled
                      ? 'rgba(24,20,18,0.08)'
                      : isUnconf
                      ? 'rgba(180,115,24,0.55)'
                      : 'rgba(24,20,18,0.11)';

                    const badgeHtml = isCancelled
                      ? `<span style="padding:2px 6px;border-radius:6px;background:#fee2e2;color:#991b1b;font-size:10.5px;font-weight:800;">취소</span>`
                      : isUnconf
                      ? `<span style="padding:2px 6px;border-radius:6px;background:#fef3c7;color:#92400e;font-size:10.5px;font-weight:800;">NEW</span>`
                      : `<span style="padding:2px 6px;border-radius:6px;background:#efeae0;color:#6b6359;font-size:10.5px;font-weight:700;">확인됨</span>`;

                    return `
                      <article style="background:${cardBg};border:1px solid ${cardBorder};border-radius:14px;padding:11px 13px;box-shadow:0 2px 8px rgba(24,20,18,0.03);${isCancelled ? 'opacity:0.62;' : ''}">
                        <!-- 상단: 뱃지 + 고객명 | 결제금액 -->
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:7px;border-bottom:1px solid rgba(24,20,18,0.06);">
                          <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                            ${badgeHtml}
                            <span style="font-size:13.5px;font-weight:800;color:#181412;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${strike}">${buyer}</span>
                          </div>
                          <span style="font-size:15.5px;font-weight:900;color:#181412;white-space:nowrap;flex-shrink:0;${strike}">${priceText}</span>
                        </div>

                        <!-- 중단: 상품명 + 수량 -->
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;">
                          <div style="font-size:14px;font-weight:700;color:#241c17;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${strike}">${itemInfo.title}</div>
                          <span style="font-size:11.5px;font-weight:800;color:#575046;background:#f1ece2;padding:2px 7px;border-radius:6px;white-space:nowrap;flex-shrink:0;${strike}">${itemInfo.qtyText}</span>
                        </div>

                        <!-- 하단: 픽업 정보 | 접수 일시 -->
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px;font-size:11.5px;color:#78716c;">
                          <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${strike}">${pickupSub}</span>
                          <span style="white-space:nowrap;flex-shrink:0;${strike}">${dtLabel}</span>
                        </div>
                      </article>
                    `;
                  })
                  .join('')
              : `<div style="background:#fcfaf6;border:1px solid rgba(24,20,18,0.1);border-radius:14px;padding:30px 16px;text-align:center;color:#78716c;font-size:13px;">최근 3일 접수된 주문이 없습니다.</div>`
          }
        </div>
      </div>
    `;

    view.querySelector('#btnLiveInfoToggle')?.addEventListener('click', () => {
      state.infoOpen = !state.infoOpen;
      render(true);
    });

    view.querySelector('#liveSoundToggle')?.addEventListener('change', (e) => {
      state.soundEnabled = Boolean(e.target.checked);
      saveSoundPref();
      render(true);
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
      render(true);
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
      state.initialized = true;
      if (Array.isArray(orders) && orders.length) {
        state.orders = orders;
        state.lastUpdatedText = formatNowTime();
      }
      render();
      refreshOrdersSilent();
      return;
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