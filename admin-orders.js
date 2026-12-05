const AdminOrders = (() => {
  const META_STORAGE_KEY = 'gonggu_order_admin_meta';
  const CUSTOMER_MEMO_KEY = 'gonggu_customer_memos';
  const MAX_MEMO_LEN = 255;

  let sourceOrders = [];
  let onPersistOrder = null;
  let eventsBound = false;

  // 수령일 범위 상태 (기본: 오늘 기준 -5일 ~ +7일)
  let dateRange = getResetRange(new Date());
  let calCursor = new Date(dateRange.start.getFullYear(), dateRange.start.getMonth(), 1);
  let datePickStep = 0;
  let tempRangeStart = null;

  // 선택된 행사명 목록 (비어있으면 전체 행사)
  let selectedCampaignNames = [];

  const els = {
    groupByCustomer: document.getElementById('orderGroupByCustomer'),
    dateRangeTrigger: document.getElementById('orderDateRangeTrigger'),
    dateRangeText: document.getElementById('orderDateRangeText'),
    dateCalendarPopover: document.getElementById('orderDateCalendarPopover'),
    dateFrom: document.getElementById('orderDateFrom'),
    dateTo: document.getElementById('orderDateTo'),
    btnDateToday: document.getElementById('btnOrderDateToday'),
    buyerInput: document.getElementById('orderSearchBuyer'),
    btnClearBuyer: document.getElementById('btnClearBuyerSearch'),
    prodInput: document.getElementById('orderSearchProd'),
    campaignInput: document.getElementById('orderSearchCampaign'),
    btnSelectCampaign: document.getElementById('btnSelectCampaign'),
    deliverySelect: document.getElementById('orderSearchDelivery'),
    prepaidSelect: document.getElementById('orderSearchPrepaid'),
    statusSelect: document.getElementById('orderSearchStatus'),
    onlyMemoCheckbox: document.getElementById('orderOnlyMemo'),
    btnReset: document.getElementById('btnResetOrderFilter'),
    btnSearch: document.getElementById('btnApplyOrderFilter'),
    btnRefresh: document.getElementById('btnRefreshOrdersView'),
    resultCount: document.getElementById('orderResultCountText'),
    counters: document.getElementById('orderStatusCounters'),
    btnPrintAll: document.getElementById('btnPrintAllSlips'),
    btnExportCsv: document.getElementById('btnExportOrdersCsv'),
    listContainer: document.getElementById('manageOrderList')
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
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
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
      const cellDate = new Date(y, m, day);
      const ymd = toYmdFromDate(cellDate);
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

  function ensureModalStyles() {
    if (document.getElementById('adminOrdersModalStyle')) return;
    const style = document.createElement('style');
    style.id = 'adminOrdersModalStyle';
    style.textContent = `
      .ao-modal-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(15, 23, 42, 0.52);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 99999;
        padding: 16px;
      }
      .ao-modal-box {
        width: 100%;
        max-width: 390px;
        background: #ffffff;
        border-radius: 16px;
        box-shadow: 0 20px 45px rgba(15, 23, 42, 0.25);
        overflow: hidden;
        font-family: inherit;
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
        color: #0f172a;
      }
      .ao-modal-close {
        border: none;
        background: transparent;
        font-size: 20px;
        line-height: 1;
        color: #94a3b8;
        cursor: pointer;
        padding: 2px 6px;
      }
      .ao-modal-body {
        padding: 8px 18px 20px;
        font-size: 14px;
        line-height: 1.5;
        color: #334155;
        text-align: center;
        word-break: keep-all;
      }
      .ao-modal-sub {
        margin-top: 6px;
        font-size: 12px;
        color: #64748b;
      }
      .ao-modal-textarea {
        width: 100%;
        min-height: 112px;
        box-sizing: border-box;
        border: 1px solid #cbd5e1;
        border-radius: 10px;
        padding: 10px 12px;
        font-size: 13px;
        line-height: 1.45;
        color: #0f172a;
        resize: vertical;
        outline: none;
      }
      .ao-modal-count {
        margin-top: 6px;
        text-align: right;
        font-size: 11px;
        color: #64748b;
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
        background: #f1f5f9;
        color: #475569;
      }
      .ao-btn-blue {
        background: #0075ff;
        color: #ffffff;
      }
      .ao-btn-amber {
        background: #f59e0b;
        color: #ffffff;
      }
      .ao-btn-single {
        flex: 1 1 100%;
      }
      .campaign-jump-btn {
        margin-left: 6px;
        padding: 2px 7px;
        font-size: 11px;
        font-weight: 700;
        border-radius: 6px;
        border: 1px solid #bfdbfe;
        background: #eff6ff;
        color: #1d4ed8;
        cursor: pointer;
      }
    `;
    document.head.appendChild(style);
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
    ensureModalStyles();
    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'ao-modal-backdrop';
      const confirmClass = tone === 'amber' ? 'ao-btn-amber' : 'ao-btn-blue';
      const singleClass = showCancel ? '' : 'ao-modal-btn ao-btn-single ' + confirmClass;

      backdrop.innerHTML = `
        <div class="ao-modal-box" role="dialog" aria-modal="true">
          <div class="ao-modal-header">
            <span>${title}</span>
            <button type="button" class="ao-modal-close" data-ao-close="1" aria-label="닫기">&times;</button>
          </div>
          <div class="ao-modal-body">
            <div>${message}</div>
            ${subMessage ? `<div class="ao-modal-sub">${subMessage}</div>` : ''}
          </div>
          <div class="ao-modal-footer">
            ${showCancel ? `<button type="button" class="ao-modal-btn ao-btn-cancel" data-ao-cancel="1">${cancelText}</button>` : ''}
            <button type="button" class="ao-modal-btn ${singleClass || confirmClass}" data-ao-confirm="1">${confirmText}</button>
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
    ensureModalStyles();
    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'ao-modal-backdrop';
      const safeInit = String(initialValue || '').slice(0, MAX_MEMO_LEN);

      backdrop.innerHTML = `
        <div class="ao-modal-box" role="dialog" aria-modal="true">
          <div class="ao-modal-header">
            <span>${title}</span>
            <button type="button" class="ao-modal-close" data-ao-close="1" aria-label="닫기">&times;</button>
          </div>
          <div class="ao-modal-body" style="text-align:left;">
            <textarea class="ao-modal-textarea" maxlength="${MAX_MEMO_LEN}" placeholder="${placeholder}">${safeInit}</textarea>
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
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function formatKoreanFullDate(ymd) {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '-';
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    return `${y}년 ${String(m).padStart(2, '0')}월 ${String(d).padStart(2, '0')}일 (${days[dt.getDay()]})`;
  }

  function formatDotShortDate(ymd) {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '-';
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    return `${y}.${String(m).padStart(2, '0')}.${String(d).padStart(2, '0')}(${days[dt.getDay()]})`;
  }

  function formatOrderStamp(isoOrStr) {
    if (!isoOrStr) return '-';
    const d = new Date(isoOrStr);
    if (Number.isNaN(d.getTime())) return String(isoOrStr);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${day} (${days[d.getDay()]}) ${hh}:${mm}`;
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
    if (st === '전체취소' || st === '취소') {
      return meta.cancelBy ? `취소됨(${meta.cancelBy})` : '취소됨(매장)';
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
      paymentType: meta.paymentType || '오프라인 결제',
      prepaid: Boolean(meta.prepaid),
      movedAt: meta.movedAt || '',
      completedAt: meta.completedAt || '',
      canceledAt: meta.canceledAt || '',
      orderMemo: meta.orderMemo !== undefined ? meta.orderMemo : ''
    };
  }

  function collectCampaignCatalog() {
    const todayYmd = toYmdFromDate(new Date());
    const map = new Map();

    sourceOrders.forEach((raw) => {
      const o = enrichOrder(raw);
      const name = o.campaignName;
      if (!name) return;
      if (!map.has(name)) {
        const eventDate = o.pickupYmd || todayYmd;
        const isEnded = getStageBucket(o.status) === '취소' || (eventDate && eventDate < todayYmd);
        map.set(name, {
          name,
          eventDate,
          statusText: isEnded ? '종료' : '진행중',
          isEnded
        });
      }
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
    ensureModalStyles();

    const catalog = collectCampaignCatalog();
    const today = startOfDay(new Date());

    let pickerState = {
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

          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#64748b;margin-bottom:8px;">
            <span id="cpDateSubNote"></span>
            <button type="button" id="cpBtnAllPeriod" style="border:none;background:none;color:#0075ff;font-weight:700;cursor:pointer;padding:0;">전체 기간</button>
          </div>

          <div class="camp-picker-seg">
            <button type="button" class="camp-picker-seg-btn is-active" data-cp-tab="ACTIVE">진행중</button>
            <button type="button" class="camp-picker-seg-btn" data-cp-tab="ENDED">종료</button>
            <button type="button" class="camp-picker-seg-btn" data-cp-tab="ALL">전체</button>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong id="cpSelectedCountText" style="font-size:14px;color:#0f172a;">선택 0개</strong>
            <button type="button" id="cpBtnOnlySelected" class="btn-mini-ghost">선택한 행사만 보기</button>
          </div>
          <div style="font-size:12px;color:#94a3b8;margin-bottom:10px;">탭이나 검색어를 바꿔도 선택은 유지돼요.</div>

          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span id="cpResultCountText" style="font-size:13px;font-weight:700;color:#475569;">행사 0개</span>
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
      const sDot = `${String(pickerState.startDate.getMonth() + 1).padStart(2, '0')}.${String(pickerState.startDate.getDate()).padStart(2, '0')}`;
      const eDot = `${String(pickerState.endDate.getMonth() + 1).padStart(2, '0')}.${String(pickerState.endDate.getDate()).padStart(2, '0')}`;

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
        btnOnlySel.style.borderColor = pickerState.onlySelected ? '#0075ff' : '#cbd5e1';
        btnOnlySel.style.color = pickerState.onlySelected ? '#0075ff' : '#475569';
      }
      if (btnApply) {
        btnApply.textContent = selCount > 0 ? `선택 행사 ${selCount}개 적용` : '전체 행사로 적용';
      }

      if (!filtered.length) {
        listBox.innerHTML = `<div style="text-align:center;color:#94a3b8;padding:24px 10px;font-size:13px;">표시할 행사가 없습니다.</div>`;
        return;
      }

      listBox.innerHTML = filtered.map((item) => {
        const checked = pickerState.selectedSet.has(item.name);
        return `
          <div class="camp-picker-item" data-cp-name="${item.name.replace(/"/g, '&quot;')}">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <input type="checkbox" ${checked ? 'checked' : ''} style="width:18px;height:18px;accent-color:#0075ff;pointer-events:none;" />
              <div style="min-width:0;">
                <div style="font-size:14px;font-weight:800;color:#0f172a;">${item.name}</div>
                <div style="font-size:12px;color:#64748b;margin-top:2px;">행사일 ${formatDotShortDate(item.eventDate)}</div>
              </div>
            </div>
            <span class="camp-picker-badge ${item.isEnded ? 'is-ended' : ''}">${item.statusText}</span>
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

    return sourceOrders.map(enrichOrder).filter((ord) => {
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
      els.counters.innerHTML = `
        <button type="button" class="status-stat-btn stat-wait ${curStatus === '주문대기' ? 'is-selected' : ''}" data-quick-status="주문대기">대기 ${waitCnt}건</button>
        <span class="stat-divider">|</span>
        <button type="button" class="status-stat-btn stat-prep ${curStatus === '준비' ? 'is-selected' : ''}" data-quick-status="준비">준비 ${prepCnt}건</button>
        <span class="stat-divider">|</span>
        <button type="button" class="status-stat-btn stat-done ${curStatus === '완료' ? 'is-selected' : ''}" data-quick-status="완료">완료 ${doneCnt}건</button>
        <span class="stat-divider">|</span>
        <button type="button" class="status-stat-btn stat-cancel ${curStatus === '취소' ? 'is-selected' : ''}" data-quick-status="취소">취소 ${cancelCnt}건</button>
      `;
    }
  }

  function calcOrderEffectiveAmount(ord) {
    const bucket = getStageBucket(ord.status);
    if (bucket === '취소') return 0;
    const activeItems = (ord.items || []).filter(
      (it) => it.itemStatus !== '취소됨' && it.itemStatus !== '고객취소' && it.itemStatus !== '매장취소'
    );
    if (activeItems.length > 0) {
      return activeItems.reduce((sum, it) => sum + Number(it.price || 0) * Number(it.qty || 0), 0);
    }
    return Number(ord.totalPrice || 0);
  }

  function calcOrderActiveQty(ord) {
    const bucket = getStageBucket(ord.status);
    if (bucket === '취소') return 0;
    const activeItems = (ord.items || []).filter(
      (it) => it.itemStatus !== '취소됨' && it.itemStatus !== '고객취소' && it.itemStatus !== '매장취소'
    );
    return activeItems.reduce((sum, it) => sum + Number(it.qty || 0), 0);
  }

  function renderSubOrderInsideBundle(ord, indexNum) {
    const bucket = getStageBucket(ord.status);
    const isCanceledOrder = bucket === '취소';
    const isCompletedOrder = bucket === '완료';
    const isPrepOrder = bucket === '준비';

    let subToneClass = '';
    let badgeClass = 'is-wait';
    if (isPrepOrder) {
      subToneClass = 'state-prep';
      badgeClass = 'is-prep';
    } else if (isCompletedOrder) {
      subToneClass = 'state-done';
      badgeClass = 'is-done';
    } else if (isCanceledOrder) {
      subToneClass = 'state-cancel';
      badgeClass = 'is-cancel';
    }

    const totalQty = calcOrderActiveQty(ord);
    const totalAmt = calcOrderEffectiveAmount(ord);

    const itemsHtml = (ord.items || []).length > 0
      ? ord.items.map((it, idx) => {
          const itemCanceled = it.itemStatus === '취소됨' || it.itemStatus === '고객취소' || it.itemStatus === '매장취소' || isCanceledOrder;
          const itemPicked = it.itemStatus === '픽업완료' || (isCompletedOrder && !itemCanceled);
          const lineAmt = Number(it.price || 0) * Number(it.qty || 0);
          const optPart = it.optionName ? ` [${it.optionName}]` : '';
          const textClass = itemCanceled ? 'item-strike-text' : '';

          let badgeOrBtns = '';
          if (itemCanceled) {
            const cLabel = it.itemStatus === '매장취소' ? '매장취소' : '고객취소';
            badgeOrBtns = `<span class="item-tag-cancel">${cLabel}</span>`;
          } else if (itemPicked) {
            badgeOrBtns = `<span class="item-tag-done">픽업완료</span>`;
          } else if (!isCanceledOrder) {
            badgeOrBtns = `
              <button type="button" class="item-mini-blue-btn" data-ord-act="item-pickup" data-order-id="${ord.orderId}" data-idx="${idx}">픽업하기</button>
              <button type="button" class="item-mini-amber-btn" data-ord-act="item-cancel" data-order-id="${ord.orderId}" data-idx="${idx}">취소하기</button>
            `;
          }

          return `
            <div class="order-item-line">
              <span class="${textClass}">• ${it.productTitle || '상품'}${optPart} (${Number(it.qty || 0)}개, ${formatWon(lineAmt)})</span>
              ${badgeOrBtns}
            </div>
          `;
        }).join('')
      : `<div class="order-item-line"><span>${ord.itemsSummary || '-'}</span></div>`;

    let footerButtonsHtml = '';
    if (isCanceledOrder) {
      footerButtonsHtml = `<button type="button" class="action-btn-locked-gray" disabled>${getStatusDisplayLabel(ord)}</button>`;
    } else if (isCompletedOrder) {
      footerButtonsHtml = `
        <button type="button" class="action-btn-amber" data-ord-act="restore-pickup" data-order-id="${ord.orderId}">픽업복구</button>
        <button type="button" class="action-btn-done-soft" disabled>픽업완료</button>
      `;
    } else if (isPrepOrder) {
      footerButtonsHtml = `
        <button type="button" class="action-btn-blue" data-ord-act="complete-order" data-order-id="${ord.orderId}">픽업하기</button>
        <button type="button" class="action-btn-amber" data-ord-act="cancel-order" data-order-id="${ord.orderId}">취소하기</button>
      `;
    } else {
      footerButtonsHtml = `
        <button type="button" class="action-btn-blue" data-ord-act="confirm-order" data-order-id="${ord.orderId}">주문확정</button>
        <button type="button" class="action-btn-amber" data-ord-act="cancel-order" data-order-id="${ord.orderId}">취소하기</button>
      `;
    }

    const prepayText = ord.prepaid ? '사전결제 완료' : '미결제';
    const prepayBtnText = ord.prepaid ? '미결제로 변경' : '사전결제';

    return `
      <div class="bundle-sub-card ${subToneClass}" data-order-id="${ord.orderId || ''}">
        <div class="bundle-sub-head">
          <div class="bundle-sub-badge-wrap">
            <span class="bundle-sub-title">주문 ${indexNum}</span>
            <span class="bundle-sub-badge ${badgeClass}">${getStatusDisplayLabel(ord)}</span>
          </div>
          <span class="bundle-sub-date">${formatOrderStamp(ord.createdAt)}</span>
        </div>

        <div class="card-top-toolbar" style="margin-bottom:8px;">
          <button type="button" class="card-util-btn" data-ord-act="order-memo" data-order-id="${ord.orderId}">${ord.orderMemo ? '주문 메모 (있음)' : '주문 메모'}</button>
          <button type="button" class="card-util-btn" data-ord-act="print-slip" data-order-id="${ord.orderId}">전표 출력</button>
          <button type="button" class="card-util-btn" data-ord-act="pickup-talk" data-order-id="${ord.orderId}" ${isCanceledOrder ? 'disabled' : ''}>픽업요청톡</button>
        </div>

        <div class="order-info-table">
          <div class="order-info-row">
            <span class="order-info-label">결제유형</span>
            <span class="order-info-value"><span class="soft-tag-pill">${ord.paymentType}</span></span>
          </div>
          <div class="order-info-row">
            <span class="order-info-label">사전결제</span>
            <span class="order-info-value">
              <span class="prepay-status-label">${prepayText}</span>
              <button type="button" class="prepay-toggle-btn ${ord.prepaid ? 'is-paid' : ''}" data-ord-act="toggle-prepay" data-order-id="${ord.orderId || ''}">${prepayBtnText}</button>
            </span>
          </div>
          ${ord.movedAt ? `<div class="sub-date-note">상품이동 ${formatOrderStamp(ord.movedAt)}</div>` : ''}
          ${ord.completedAt ? `
            <div class="order-info-row">
              <span class="order-info-label">완료일시</span>
              <span class="order-info-value">${formatOrderStamp(ord.completedAt)}</span>
            </div>
          ` : ''}
          ${ord.canceledAt ? `
            <div class="order-info-row">
              <span class="order-info-label">취소일시</span>
              <span class="order-info-value">${formatOrderStamp(ord.canceledAt)}</span>
            </div>
          ` : ''}
          ${ord.memo ? `
            <div class="order-info-row">
              <span class="order-info-label">요청사항</span>
              <span class="order-info-value">${ord.memo}</span>
            </div>
          ` : ''}
        </div>

        <div class="order-items-section">
          <div class="order-items-heading">주문상품 (${totalQty}개 , ${formatWon(totalAmt)})</div>
          ${itemsHtml}
        </div>

        <div class="card-footer-actions">
          ${footerButtonsHtml}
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
      if (bucket === '완료') {
        completedAmt += amt;
      } else if (!o.prepaid) {
        remainingOnsiteAmt += amt;
      }
    });

    const shortCampDate = bundle.pickupYmd
      ? `${String(Number(bundle.pickupYmd.slice(5, 7)))}/${String(Number(bundle.pickupYmd.slice(8, 10)))}(${['일','월','화','수','목','금','토'][new Date(bundle.pickupYmd).getDay()]}) 픽업`
      : '';

    const subOrdersHtml = ordersInBundle
      .map((o, i) => renderSubOrderInsideBundle(o, i + 1))
      .join('');

    return `
      <article class="customer-bundle-card" data-bundle-key="${bundle.bundleKey}">
        <div>
          <div class="bundle-head-top">
            <div class="bundle-customer-title-wrap">
              <span class="bundle-customer-name">${bundle.customerName}</span>
              <span class="bundle-count-pill">주문 ${ordersInBundle.length}건</span>
            </div>
            <button type="button" class="customer-memo-btn" data-ord-act="customer-memo" data-customer-key="${bundle.customerKey}" data-customer-name="${bundle.customerName}">고객 메모</button>
          </div>
          ${bundle.customerPhone ? `<div class="bundle-phone-sub" style="margin-top:4px;">${bundle.customerPhone}</div>` : ''}
          <div class="bundle-campaign-row" style="margin-top:8px;">
            ${shortCampDate ? `<strong>${shortCampDate}</strong>` : ''}
            <span>${bundle.campaignName}</span>
            <button type="button" class="campaign-jump-btn" data-ord-act="open-campaign" data-campaign-id="${bundle.campaignId}" data-campaign-url="${bundle.campaignUrl}" data-campaign-name="${bundle.campaignName}">행사</button>
          </div>
        </div>

        <div class="bundle-summary-box">
          <div class="bundle-status-pills">
            <span class="stat-wait">대기 ${waitCnt}</span>
            <span class="stat-prep">준비 ${prepCnt}</span>
            <span class="stat-done">완료 ${doneCnt}</span>
          </div>
          <div class="bundle-summary-line">
            <span>상품 ${totalQty}개 · 합계</span>
            <span class="bundle-summary-total-val">${formatWon(totalAmt)}</span>
          </div>
          <div class="bundle-summary-line">
            <span>남은 현장결제</span>
            <span class="bundle-unpaid-val">${formatWon(remainingOnsiteAmt)}</span>
          </div>
          <div class="bundle-summary-line">
            <span>픽업 완료</span>
            <span class="bundle-paid-val">${formatWon(completedAmt)}</span>
          </div>
        </div>

        <div class="bundle-sub-orders">
          ${subOrdersHtml}
        </div>
      </article>
    `;
  }

  function renderSingleOrderCard(ord) {
    const bucket = getStageBucket(ord.status);
    const isCanceledOrder = bucket === '취소';
    const isCompletedOrder = bucket === '완료';
    const isPrepOrder = bucket === '준비';

    let cardToneClass = '';
    if (isPrepOrder) cardToneClass = 'state-prep';
    else if (isCompletedOrder) cardToneClass = 'state-done';
    else if (isCanceledOrder) cardToneClass = 'state-cancel';

    const activeItems = ord.items.filter((it) => it.itemStatus !== '취소됨' && it.itemStatus !== '고객취소' && it.itemStatus !== '매장취소');
    const totalQty = activeItems.reduce((sum, it) => sum + Number(it.qty || 0), 0);
    const totalAmt = isCanceledOrder
      ? 0
      : (activeItems.length > 0
          ? activeItems.reduce((sum, it) => sum + Number(it.price || 0) * Number(it.qty || 0), 0)
          : Number(ord.totalPrice || 0));

    const itemsHtml = ord.items.length > 0
      ? ord.items.map((it, idx) => {
          const itemCanceled = it.itemStatus === '취소됨' || it.itemStatus === '고객취소' || it.itemStatus === '매장취소' || isCanceledOrder;
          const itemPicked = it.itemStatus === '픽업완료' || (isCompletedOrder && !itemCanceled);
          const lineAmt = Number(it.price || 0) * Number(it.qty || 0);
          const optPart = it.optionName ? ` [${it.optionName}]` : '';
          const textClass = itemCanceled ? 'item-strike-text' : '';

          let badgeOrBtns = '';
          if (itemCanceled) {
            const cLabel = it.itemStatus === '매장취소' ? '매장취소' : '고객취소';
            badgeOrBtns = `<span class="item-tag-cancel">${cLabel}</span>`;
          } else if (itemPicked) {
            badgeOrBtns = `<span class="item-tag-done">픽업완료</span>`;
          } else if (!isCanceledOrder) {
            badgeOrBtns = `
              <button type="button" class="item-mini-blue-btn" data-ord-act="item-pickup" data-order-id="${ord.orderId}" data-idx="${idx}">픽업하기</button>
              <button type="button" class="item-mini-amber-btn" data-ord-act="item-cancel" data-order-id="${ord.orderId}" data-idx="${idx}">취소하기</button>
            `;
          }

          return `
            <div class="order-item-line">
              <span class="${textClass}">• ${it.productTitle || '상품'}${optPart} (${Number(it.qty || 0)}개, ${formatWon(lineAmt)})</span>
              ${badgeOrBtns}
            </div>
          `;
        }).join('')
      : `<div class="order-item-line"><span>${ord.itemsSummary || '-'}</span></div>`;

    let footerButtonsHtml = '';
    if (isCanceledOrder) {
      footerButtonsHtml = `<button type="button" class="action-btn-locked-gray" disabled>${getStatusDisplayLabel(ord)}</button>`;
    } else if (isCompletedOrder) {
      footerButtonsHtml = `
        <button type="button" class="action-btn-amber" data-ord-act="restore-pickup" data-order-id="${ord.orderId}">픽업복구</button>
        <button type="button" class="action-btn-done-soft" disabled>픽업완료</button>
      `;
    } else if (isPrepOrder) {
      footerButtonsHtml = `
        <button type="button" class="action-btn-blue" data-ord-act="complete-order" data-order-id="${ord.orderId}">픽업하기</button>
        <button type="button" class="action-btn-amber" data-ord-act="cancel-order" data-order-id="${ord.orderId}">취소하기</button>
      `;
    } else {
      footerButtonsHtml = `
        <button type="button" class="action-btn-blue" data-ord-act="confirm-order" data-order-id="${ord.orderId}">주문확정</button>
        <button type="button" class="action-btn-amber" data-ord-act="cancel-order" data-order-id="${ord.orderId}">취소하기</button>
      `;
    }

    const prepayText = ord.prepaid ? '사전결제 완료' : '미결제';
    const prepayBtnText = ord.prepaid ? '미결제로 변경' : '사전결제';
    const orderTypeLabel = ord.deliveryType === 'delivery' ? '배송' : '픽업';

    return `
      <article class="luxury-order-card ${cardToneClass}" data-order-id="${ord.orderId || ''}">
        <div class="card-top-toolbar">
          <button type="button" class="card-util-btn" data-ord-act="order-memo" data-order-id="${ord.orderId}">${ord.orderMemo ? '주문 메모 (있음)' : '주문 메모'}</button>
          <button type="button" class="card-util-btn" data-ord-act="print-slip" data-order-id="${ord.orderId}">전표 출력</button>
          <button type="button" class="card-util-btn" data-ord-act="pickup-talk" data-order-id="${ord.orderId}" ${isCanceledOrder ? 'disabled' : ''}>픽업요청톡</button>
        </div>

        <div class="order-info-table">
          <div class="order-info-row">
            <span class="order-info-label">행사명</span>
            <span class="order-info-value">${ord.campaignName}</span>
          </div>
          <div class="order-info-row">
            <span class="order-info-label">행사일</span>
            <span class="order-info-value">
              <span>${formatKoreanFullDate(ord.pickupYmd)}</span>
              <button type="button" class="campaign-jump-btn" data-ord-act="open-campaign" data-order-id="${ord.orderId}" data-campaign-id="${ord.campaignId || ''}" data-campaign-url="${ord.campaignUrl || ''}" data-campaign-name="${ord.campaignName || ''}">행사</button>
            </span>
          </div>
          <div class="order-info-row">
            <span class="order-info-label">주문유형</span>
            <span class="order-info-value">${orderTypeLabel}</span>
          </div>
          <div class="order-info-row">
            <span class="order-info-label">결제유형</span>
            <span class="order-info-value"><span class="soft-tag-pill">${ord.paymentType}</span></span>
          </div>
          <div class="order-info-row">
            <span class="order-info-label">사전결제</span>
            <span class="order-info-value">
              <span class="prepay-status-label">${prepayText}</span>
              <button type="button" class="prepay-toggle-btn ${ord.prepaid ? 'is-paid' : ''}" data-ord-act="toggle-prepay" data-order-id="${ord.orderId || ''}">${prepayBtnText}</button>
            </span>
          </div>
          <div class="order-info-row">
            <span class="order-info-label">주문상태</span>
            <span class="order-info-value">${getStatusDisplayLabel(ord)}</span>
          </div>
          <div class="order-info-row">
            <span class="order-info-label">주문일시</span>
            <span class="order-info-value">${formatOrderStamp(ord.createdAt)}</span>
          </div>
          ${ord.movedAt ? `<div class="sub-date-note">상품이동 ${formatOrderStamp(ord.movedAt)}</div>` : ''}
          ${ord.completedAt ? `
            <div class="order-info-row">
              <span class="order-info-label">완료일시</span>
              <span class="order-info-value">${formatOrderStamp(ord.completedAt)}</span>
            </div>
          ` : ''}
          ${ord.canceledAt ? `
            <div class="order-info-row">
              <span class="order-info-label">취소일시</span>
              <span class="order-info-value">${formatOrderStamp(ord.canceledAt)}</span>
            </div>
          ` : ''}
          <div class="order-info-row">
            <span class="order-info-label">고객명</span>
            <span class="order-info-value">
              <span>${ord.customerName || '고객'}</span>
              <button type="button" class="customer-memo-btn" data-ord-act="customer-memo" data-order-id="${ord.orderId}" data-customer-key="${ord.customerPhone || ord.customerName || ord.orderId}" data-customer-name="${ord.customerName || '고객'}">고객 메모</button>
            </span>
          </div>
          <div class="order-info-row">
            <span class="order-info-label">전화번호</span>
            <span class="order-info-value">${ord.customerPhone || '-'}</span>
          </div>
          <div class="order-info-row">
            <span class="order-info-label">요청사항</span>
            <span class="order-info-value">${ord.memo || '-'}</span>
          </div>
        </div>

        <div class="order-items-section">
          <div class="order-items-heading">주문상품 (${totalQty}개 , ${formatWon(totalAmt)})</div>
          ${itemsHtml}
        </div>

        <div class="card-footer-actions">
          ${footerButtonsHtml}
        </div>
      </article>
    `;
  }

  function render() {
    ensurePrepaidFilterControl();
    syncDateRangeInputs();
    const container = getListContainer();
    if (!container) return;

    const filtered = getFilteredOrders();
    renderCounters(filtered);

    if (filtered.length === 0) {
      container.innerHTML = `<div class="luxury-filter-card" style="text-align:center; color:#64748b; padding:28px 16px;">검색 조건에 맞는 주문이 없습니다.</div>`;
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
    const idx = sourceOrders.findIndex((o) => String(o.orderId) === String(orderId));
    if (idx === -1) return;

    const current = enrichOrder(sourceOrders[idx]);
    const nextItems = current.items.map((it) => ({ ...it }));
    const draft = {
      ...current,
      items: nextItems,
      totalPrice: Number(current.totalPrice || 0)
    };

    mutator(draft);

    const active = draft.items.filter((it) => it.itemStatus !== '취소됨' && it.itemStatus !== '고객취소' && it.itemStatus !== '매장취소');
    const calcTotal = draft.status === '전체취소' || draft.status === '취소'
      ? 0
      : active.reduce((s, it) => s + Number(it.price || 0) * Number(it.qty || 0), 0);

    sourceOrders[idx] = {
      ...sourceOrders[idx],
      status: draft.status,
      totalPrice: calcTotal,
      items: draft.items
    };

    render();

    if (typeof onPersistOrder === 'function') {
      await onPersistOrder(sourceOrders[idx]);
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
      const activeItems = items.filter((it) => it.itemStatus !== '취소됨' && it.itemStatus !== '고객취소' && it.itemStatus !== '매장취소');
      const totalQty = activeItems.reduce((sum, it) => sum + Number(it.qty || 0), 0);
      const totalAmt = getStageBucket(o.status) === '취소'
        ? 0
        : activeItems.reduce((sum, it) => sum + Number(it.price || 0) * Number(it.qty || 0), 0);

      const itemRows = items.length > 0
        ? items.map((it) => {
            const isCanceled = it.itemStatus === '취소됨' || it.itemStatus === '고객취소' || it.itemStatus === '매장취소';
            const lineAmt = isCanceled ? 0 : Number(it.price || 0) * Number(it.qty || 0);
            const label = `${it.productTitle || '상품'}${it.optionName ? ` [${it.optionName}]` : ''}${isCanceled ? ' (취소)' : ''}`;
            return `
              <tr>
                <td style="padding:5px 2px; border-bottom:1px dotted #ccc; ${isCanceled ? 'text-decoration:line-through; color:#888;' : ''}">${label}</td>
                <td style="padding:5px 2px; border-bottom:1px dotted #ccc; text-align:center;">${Number(it.qty || 0)}</td>
                <td style="padding:5px 2px; border-bottom:1px dotted #ccc; text-align:right;">${Number(lineAmt).toLocaleString('ko-KR')}</td>
              </tr>
            `;
          }).join('')
        : `
          <tr>
            <td style="padding:5px 2px; border-bottom:1px dotted #ccc;">${o.itemsSummary || '-'}</td>
            <td style="padding:5px 2px; border-bottom:1px dotted #ccc; text-align:center;">-</td>
            <td style="padding:5px 2px; border-bottom:1px dotted #ccc; text-align:right;">${Number(o.totalPrice || 0).toLocaleString('ko-KR')}</td>
          </tr>
        `;

      return `
        <div style="width:320px; margin:0 auto 24px; padding:16px 14px; border:1px solid #222; font-family:'Malgun Gothic',sans-serif; color:#111; page-break-after:always;">
          <div style="text-align:center; font-size:17px; font-weight:800; margin-bottom:12px;">우리동네주문서 주문전표</div>
          <div style="font-size:12px; line-height:1.6; border-bottom:1px dashed #666; padding-bottom:10px; margin-bottom:10px;">
            <div>주문번호: #${o.orderId || '-'}</div>
            <div>행사명: ${o.campaignName || '-'}</div>
            <div>수령일: ${o.pickupYmd || '-'}</div>
          </div>
          <div style="font-size:11px; line-height:1.45; color:#444; border-bottom:1px dashed #666; padding-bottom:10px; margin-bottom:10px;">
            개인정보가 유/누출되지 않도록 주문을 수령하신 경우, 영수증을 파기해 주세요.
          </div>
          <div style="font-size:12px; line-height:1.6; border-bottom:1px dashed #666; padding-bottom:10px; margin-bottom:10px;">
            <div>성함: ${o.customerName || '-'}</div>
            <div>연락처: ${o.customerPhone || '-'}</div>
            <div>요청사항: ${o.memo || '-'}</div>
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
    a.download = `주문내역_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handlePrepayButtonClick(btn, event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    const card = btn.closest('.luxury-order-card');
    const orderId = String(btn.dataset.orderId || card?.dataset.orderId || '').trim();
    const map = getMetaMap();
    const fallbackKey = orderId || (card ? `card_${Array.from(document.querySelectorAll('.luxury-order-card')).indexOf(card)}` : '');
    const curPaid = Boolean(fallbackKey && map[fallbackKey]?.prepaid);
    const nextPaid = !curPaid;

    if (fallbackKey) {
      map[fallbackKey] = { ...(map[fallbackKey] || {}), prepaid: nextPaid };
      writeMap(META_STORAGE_KEY, map);
    }

    const row = btn.closest('.order-info-value');
    const labelSpan = row?.querySelector('.prepay-status-label') || row?.querySelector('span');
    if (labelSpan) {
      labelSpan.textContent = nextPaid ? '사전결제 완료' : '미결제';
    }
    btn.textContent = nextPaid ? '미결제로 변경' : '사전결제';
    btn.classList.toggle('is-paid', nextPaid);
  }

  if (!window.__adminOrdersDirectPrepayHook) {
    window.__adminOrdersDirectPrepayHook = true;
    document.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : e.target?.parentElement;
      const btn = target ? target.closest('button.prepay-toggle-btn, button[data-ord-act="toggle-prepay"]') : null;
      if (!btn) return;
      handlePrepayButtonClick(btn, e);
    }, true);
  }

  function handleOpenCampaign(btn) {
    const directUrl = (btn.dataset.campaignUrl || '').trim();
    const campId = (btn.dataset.campaignId || '').trim();
    const campName = (btn.dataset.campaignName || '').trim();

    if (directUrl) {
      window.open(directUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    if (campId) {
      window.open(`/merchant/campaigns/${encodeURIComponent(campId)}`, '_blank', 'noopener,noreferrer');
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
      subMessage: '주문 데이터에 campaignId 또는 campaignUrl을 연결하면 해당 행사 관리 페이지로 바로 이동합니다.',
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
      if (!pop || pop.style.display === 'none') return;
      if (!pop.contains(e.target) && !els.dateRangeTrigger?.contains(e.target)) {
        pop.style.display = 'none';
      }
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
      if (els.dateCalendarPopover) els.dateCalendarPopover.style.display = 'none';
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
      const targetSt = btn.dataset.quickStatus;
      els.statusSelect.value = els.statusSelect.value === targetSt ? '전체' : targetSt;
      render();
    });

    els.btnPrintAll?.addEventListener('click', () => printSlips(getFilteredOrders()));
    els.btnExportCsv?.addEventListener('click', () => exportOrdersCsv(getFilteredOrders()));

    document.addEventListener('click', async (e) => {
      const targetEl = e.target instanceof Element ? e.target : e.target?.parentElement;
      const btn = targetEl ? targetEl.closest('button[data-ord-act]') : null;
      if (!btn) return;

      const act = btn.dataset.ordAct;
      if (act === 'toggle-prepay') return;

      const listEl = getListContainer();
      if (listEl && !listEl.contains(btn)) return;

      if (act === 'open-campaign') {
        handleOpenCampaign(btn);
        return;
      }

      const orderId = String(btn.dataset.orderId || '').trim();
      if (!orderId) return;

      const ord = sourceOrders.find((o) => String(o.orderId) === orderId);
      if (!ord) return;

      if (act === 'confirm-order') {
        const ok = await openActionModal({ title: '주문 확정', message: '주문확정 처리하시겠습니까?', confirmText: '확정', cancelText: '취소', tone: 'blue' });
        if (!ok) return;
        await commitOrderChange(orderId, (d) => {
          d.status = '준비';
          saveOrderMeta(orderId, { movedAt: new Date().toISOString() });
        });
        await showProcessedPopup();
      } else if (act === 'complete-order') {
        const ok = await openActionModal({ title: '픽업 처리', message: '픽업 처리하시겠습니까?', confirmText: '픽업하기', cancelText: '취소', tone: 'blue' });
        if (!ok) return;
        await commitOrderChange(orderId, (d) => {
          d.status = '픽업완료';
          d.items.forEach((it) => {
            if (it.itemStatus !== '취소됨' && it.itemStatus !== '고객취소' && it.itemStatus !== '매장취소') {
              it.itemStatus = '픽업완료';
            }
          });
          saveOrderMeta(orderId, { completedAt: new Date().toISOString() });
        });
        await showProcessedPopup();
      } else if (act === 'restore-pickup') {
        const ok = await openActionModal({ title: '픽업 복구', message: '픽업을 복구하시겠습니까?', confirmText: '복구', cancelText: '취소', tone: 'blue' });
        if (!ok) return;
        await commitOrderChange(orderId, (d) => {
          d.status = '준비';
          d.items.forEach((it) => {
            if (it.itemStatus === '픽업완료') it.itemStatus = '주문접수';
          });
          saveOrderMeta(orderId, { completedAt: '' });
        });
        await showProcessedPopup();
      } else if (act === 'cancel-order') {
        const ok = await openActionModal({ title: '주문 취소', message: '취소 처리하시겠습니까?', confirmText: '취소하기', cancelText: '닫기', tone: 'amber' });
        if (!ok) return;
        await commitOrderChange(orderId, (d) => {
          d.status = '전체취소';
          d.totalPrice = 0;
          d.items.forEach((it) => { it.itemStatus = '매장취소'; });
          saveOrderMeta(orderId, { cancelBy: '매장', canceledAt: new Date().toISOString() });
        });
        await showProcessedPopup();
      } else if (act === 'item-pickup') {
        const idx = Number(btn.dataset.idx);
        const targetItem = ord.items?.[idx];
        const itemLabel = targetItem ? `${targetItem.productTitle || '상품'} ${Number(targetItem.qty || 1)}개` : '선택한 상품';
        const ok = await openActionModal({ title: '픽업 처리', message: `${itemLabel}을(를) 픽업처리 하시겠습니까?`, confirmText: '픽업하기', cancelText: '취소', tone: 'blue' });
        if (!ok) return;
        await commitOrderChange(orderId, (d) => {
          if (d.items[idx]) d.items[idx].itemStatus = '픽업완료';
        });
        await showProcessedPopup();
      } else if (act === 'item-cancel') {
        const idx = Number(btn.dataset.idx);
        const targetItem = ord.items?.[idx];
        const itemLabel = targetItem ? `${targetItem.productTitle || '상품'} ${Number(targetItem.qty || 1)}개` : '선택한 상품';
        const ok = await openActionModal({ title: '부분 취소', message: `${itemLabel}을(를) 부분 취소하시겠습니까?`, confirmText: '취소하기', cancelText: '닫기', tone: 'amber' });
        if (!ok) return;
        await commitOrderChange(orderId, (d) => {
          if (!d.items[idx]) return;
          d.items[idx].itemStatus = '매장취소';
          const active = d.items.filter((it) => it.itemStatus !== '취소됨' && it.itemStatus !== '고객취소' && it.itemStatus !== '매장취소');
          if (active.length === 0) {
            d.status = '전체취소';
            saveOrderMeta(orderId, { cancelBy: '매장', canceledAt: new Date().toISOString() });
          } else if (d.status !== '준비' && d.status !== '픽업완료' && d.status !== '완료') {
            d.status = '부분취소';
          }
        });
        await showProcessedPopup();
      } else if (act === 'order-memo') {
        const curMeta = getMetaMap()[orderId] || {};
        const nextMemo = await openMemoModal({ title: '메모 관리', initialValue: curMeta.orderMemo || '', placeholder: '255자까지만 입력 가능합니다.' });
        if (nextMemo !== null) {
          saveOrderMeta(orderId, { orderMemo: nextMemo.trim() });
          render();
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
    });
  }

  function init({ onPersist } = {}) {
    onPersistOrder = onPersist || null;
    bindEvents();
    syncDateRangeInputs();
  }

  function setOrders(orders) {
    sourceOrders = Array.isArray(orders) ? orders : [];
    render();
  }

  return {
    init,
    setOrders,
    render
  };
})();