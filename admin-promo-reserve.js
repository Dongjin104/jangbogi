(function () {
  const WORKER_API_BASE = 'https://booking-api.dongjin3808.workers.dev';
  const STORAGE_KEY = 'gonggu_promo_reservations_v1';
  const PROMO_RESERVE_RESOURCE = 'promo_reservations';
  const CAMPAIGNS_RESOURCE = 'campaigns';

  const fallbackEvents = [
    { id: 'ev_1', title: '오늘 한정 특가 행사', url: window.location.origin + '/?event=today-special' },
    { id: 'ev_2', title: '주말 공동구매 픽업전', url: window.location.origin + '/?event=weekend-pickup' },
    { id: 'ev_3', title: '신선식품 마감 임박전', url: window.location.origin + '/?event=fresh-closing' }
  ];

  let filterStartYmd = '';
  let filterEndYmd = '';
  let pickerStep = 'start'; // 'start' | 'end'
  let calendarCursor = new Date();
  let eventsBound = false;
  let isSubmittingReserve = false;

  let cachedReservations = [];
  let cachedEventItems = [];

  let modalThumbData = '';
  let modalGalleryList = [];

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isPromoHash() {
    const h = String(location.hash || '').replace(/^#/, '').trim().toLowerCase();
    return h === 'promo' || h === 'phrase' || h === 'phrases';
  }

  function getHostContainer() {
    const dash = document.getElementById('view-dashboard');
    if (dash && dash.parentElement) return dash.parentElement;
    const shell = document.querySelector('.admin-shell');
    if (shell) return shell;
    return document.body;
  }

  function formatYmd(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function formatDisplaySlash(ymd) {
    if (!ymd) return '';
    const parts = ymd.split('-');
    if (parts.length !== 3) return ymd;
    const y = parts[0];
    const m = String(Number(parts[1]));
    const d = String(Number(parts[2]));
    return `${m} / ${d} / ${y}`;
  }

  function updateRangeBoxText() {
    const el = document.getElementById('rangeDisplayText');
    if (!el) return;
    if (filterStartYmd && filterEndYmd) {
      el.textContent = `${formatDisplaySlash(filterStartYmd)} - ${formatDisplaySlash(filterEndYmd)}`;
    } else if (filterStartYmd) {
      el.textContent = `${formatDisplaySlash(filterStartYmd)} - ...`;
    } else {
      el.textContent = '날짜 범위 선택';
    }
  }

  function initDefaultDates() {
    const now = new Date();
    const start = new Date(now);
    start.setDate(start.getDate() - 15);
    const end = new Date(now);
    end.setDate(end.getDate() + 15);

    filterStartYmd = formatYmd(start);
    filterEndYmd = formatYmd(end);
    calendarCursor = new Date(now.getFullYear(), now.getMonth(), 1);
    updateRangeBoxText();

    const rDate = document.getElementById('resSendDate');
    if (rDate) rDate.value = formatYmd(now);
  }

  function ensurePromoMarkup() {
    const host = getHostContainer();
    let section = document.getElementById('view-promo');

    if (!section) {
      section = document.createElement('section');
      section.id = 'view-promo';
      section.className = 'admin-view';
      host.appendChild(section);
    } else if (section.parentElement !== host) {
      host.appendChild(section);
    }

    if (!document.getElementById('rangePickerTrigger')) {
      section.innerHTML = `
        <style>
          .pr-range-trigger {
            flex: 1;
            min-width: 0;
            background: #f3f4f6;
            border-radius: 14px;
            padding: 10px 14px;
            cursor: pointer;
            position: relative;
            user-select: none;
          }
          .pr-range-label {
            font-size: 12px;
            color: #6b7280;
            line-height: 1.2;
            margin-bottom: 4px;
          }
          .pr-range-value-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
          }
          .pr-range-value-text {
            font-size: 15px;
            font-weight: 500;
            color: #111827;
            letter-spacing: 0.2px;
            white-space: nowrap;
          }
          .pr-range-cal-icon {
            font-size: 16px;
            color: #6b7280;
            line-height: 1;
            flex-shrink: 0;
          }
          .pr-range-popover {
            display: none;
            position: absolute;
            top: calc(100% + 6px);
            left: 0;
            right: 0;
            z-index: 999;
            background: #ffffff;
            border: 1px solid #e5e7eb;
            border-radius: 14px;
            box-shadow: 0 10px 25px rgba(0, 0, 0, 0.12);
            padding: 12px;
          }
          .pr-range-popover.is-open {
            display: block;
          }
          .pr-cal-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: 8px;
          }
          .pr-cal-title {
            font-size: 14px;
            font-weight: 700;
            color: #111827;
          }
          .pr-cal-nav-btn {
            border: 1px solid #e5e7eb;
            background: #fff;
            border-radius: 8px;
            padding: 4px 10px;
            cursor: pointer;
            font-size: 13px;
            color: #111827;
          }
          .pr-cal-weekdays {
            display: grid;
            grid-template-columns: repeat(7, 1fr);
            text-align: center;
            font-size: 11px;
            color: #6b7280;
            margin-bottom: 4px;
          }
          .pr-cal-grid {
            display: grid;
            grid-template-columns: repeat(7, 1fr);
            gap: 2px;
          }
          .pr-cal-day {
            height: 32px;
            border: none;
            background: transparent;
            border-radius: 8px;
            font-size: 13px;
            color: #111827;
            cursor: pointer;
          }
          .pr-cal-day:hover {
            background: #eff6ff;
          }
          .pr-cal-day.is-muted {
            color: #cbd5e1;
          }
          .pr-cal-day.is-in-range {
            background: #dbeafe;
            color: #1d4ed8;
            border-radius: 0;
          }
          .pr-cal-day.is-start,
          .pr-cal-day.is-end {
            background: #2563eb;
            color: #ffffff;
            font-weight: 700;
            border-radius: 8px;
          }
          .pr-cal-guide {
            margin-top: 8px;
            font-size: 12px;
            color: #4b5563;
            text-align: center;
          }
        </style>

        <div class="pr-page-wrap">
          <div class="pr-head-row">
            <h2 class="pr-page-title">판매문구</h2>
            <button type="button" id="btnOpenReserveModal" class="pr-btn-primary">등록</button>
          </div>

          <div class="pr-search-row" style="align-items: stretch;">
            <div id="rangePickerTrigger" class="pr-range-trigger">
              <div class="pr-range-label">예약일</div>
              <div class="pr-range-value-row">
                <span id="rangeDisplayText" class="pr-range-value-text">12 / 2 / 2026 - 12 / 23 / 2026</span>
                <span class="pr-range-cal-icon" aria-hidden="true">📅</span>
              </div>

              <div id="rangeCalendarPopover" class="pr-range-popover">
                <div class="pr-cal-header">
                  <button type="button" id="btnPrevMonth" class="pr-cal-nav-btn">&lt;</button>
                  <span id="calMonthLabel" class="pr-cal-title"></span>
                  <button type="button" id="btnNextMonth" class="pr-cal-nav-btn">&gt;</button>
                </div>
                <div class="pr-cal-weekdays">
                  <span>일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span>토</span>
                </div>
                <div id="calDaysGrid" class="pr-cal-grid"></div>
                <div id="calGuideText" class="pr-cal-guide">시작일을 선택하세요</div>
              </div>
            </div>
            <button type="button" id="btnTodayRange" class="pr-btn-today">오늘</button>
          </div>

          <div class="pr-soft-field">
            <input type="text" id="filterReserveName" class="pr-soft-input" placeholder="예약명" />
          </div>

          <div class="pr-filter-btn-grid">
            <button type="button" id="btnResetFilter" class="pr-btn-outline-blue">초기화</button>
            <button type="button" id="btnSearchFilter" class="pr-btn-primary pr-h44">검색</button>
          </div>

          <h3 id="resultCountTitle" class="pr-result-title">검색결과 0</h3>
          <div id="reserveListContainer"></div>

          <footer class="pr-page-footer">
            <div>장보기좋은날 동천점 · 판매문구 예약 관리</div>
            <div>Copyright © 2026 All Rights Reserved.</div>
          </footer>
        </div>
      `;
    }

    if (!document.getElementById('reserveModalBackdrop')) {
      const modalWrap = document.createElement('div');
      modalWrap.innerHTML = `
        <div id="reserveModalBackdrop" class="pr-modal-backdrop" role="dialog" aria-modal="true">
          <div class="pr-modal-panel">
            <div class="pr-modal-header">
              <h3 class="pr-modal-title">판매문구 예약</h3>
              <button type="button" id="btnCloseReserveModal" class="pr-modal-close" aria-label="닫기">&times;</button>
            </div>

            <div class="pr-modal-scroll">
              <div class="pr-soft-field">
                <span class="pr-soft-label">예약명<span class="pr-req">*</span></span>
                <input type="text" id="resName" class="pr-soft-input" placeholder="예약명을 입력하세요" />
              </div>

              <div class="pr-soft-field">
                <span class="pr-soft-label">행사명<span class="pr-req">*</span></span>
                <select id="resEventSelect" class="pr-soft-select">
                  <option value="">행사를 선택하세요</option>
                </select>
              </div>

              <div class="pr-link-copy-row">
                <div class="pr-soft-field pr-flex1">
                  <span class="pr-soft-label">행사링크</span>
                  <input type="text" id="resEventLink" class="pr-soft-input" placeholder="행사 선택시 자동 입력됩니다." readonly />
                </div>
                <button type="button" id="btnCopyEventLink" class="pr-btn-outline-blue pr-h-auto">복사</button>
              </div>

              <h4 class="pr-section-sub-title">문구 예약</h4>

              <div class="pr-soft-field">
                <span class="pr-soft-label">발송일</span>
                <input type="date" id="resSendDate" class="pr-soft-input" />
              </div>

              <div class="pr-soft-field">
                <span class="pr-soft-label">발송시간</span>
                <input type="time" id="resSendTime" class="pr-soft-input" />
              </div>

              <div class="pr-soft-field">
                <div class="pr-inline-label">
                  <span class="pr-soft-label pr-m0">발송간격</span>
                  <span class="pr-chip-pill">5분 ~ 60분</span>
                </div>
                <select id="resIntervalMin" class="pr-soft-select pr-mt4">
                  <option value="5" selected>5분</option>
                  <option value="10">10분</option>
                  <option value="15">15분</option>
                  <option value="20">20분</option>
                  <option value="30">30분</option>
                  <option value="60">60분</option>
                </select>
              </div>

              <div class="pr-soft-field">
                <div class="pr-inline-label">
                  <span class="pr-soft-label pr-m0">발송횟수</span>
                  <span class="pr-chip-pill">최대 6번</span>
                </div>
                <select id="resRepeatCount" class="pr-soft-select pr-mt4">
                  <option value="1" selected>1번</option>
                  <option value="2">2번</option>
                  <option value="3">3번</option>
                  <option value="4">4번</option>
                  <option value="5">5번</option>
                  <option value="6">6번</option>
                </select>
              </div>

              <div>
                <div class="pr-field-caption">예약 리스트</div>
                <div id="resSchedulePreview" class="pr-schedule-list-box">
                  발송 날짜와 시간을 설정하면 예약 시간이 표시됩니다
                </div>
              </div>

              <div>
                <div class="pr-field-caption">대표사진</div>
                <div class="pr-thumb-upload-row">
                  <div id="resThumbPreview" class="pr-thumb-square">미리보기</div>
                  <button type="button" id="btnPickThumb" class="pr-btn-light-gray pr-btn-sm-gray">이미지 등록</button>
                  <input type="file" id="resThumbInput" accept="image/*" style="display:none;" />
                </div>
              </div>

              <div>
                <div class="pr-field-caption">상품사진 (최대 15장)</div>
                <div id="resGalleryBox" class="pr-gallery-grid-box">
                  <button type="button" id="btnPickGallery" class="pr-gallery-add-tile" title="상품사진 추가">+</button>
                </div>
                <input type="file" id="resGalleryInput" accept="image/*" multiple style="display:none;" />
              </div>

              <div>
                <div class="pr-field-caption">판매문구<span class="pr-req">*</span></div>
                <div class="pr-soft-field">
                  <textarea id="resPromoContent" class="pr-soft-textarea" placeholder="판매문구를 직접 수정해주세요."></textarea>
                </div>
              </div>

              <div class="pr-modal-footer-btns">
                <button type="button" id="btnCancelReserveModal" class="pr-btn-light-gray">취소</button>
                <button type="button" id="btnSubmitReserve" class="pr-btn-primary pr-h44">예약</button>
              </div>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(modalWrap.firstElementChild);
    }

    return section;
  }

  function renderCalendarPopover() {
    const labelEl = document.getElementById('calMonthLabel');
    const gridEl = document.getElementById('calDaysGrid');
    const guideEl = document.getElementById('calGuideText');
    if (!labelEl || !gridEl) return;

    const year = calendarCursor.getFullYear();
    const month = calendarCursor.getMonth();
    labelEl.textContent = `${year}년 ${month + 1}월`;

    if (guideEl) {
      guideEl.textContent =
        pickerStep === 'start'
          ? '첫 번째 날짜(시작일)를 선택하세요'
          : '두 번째 날짜(종료일)를 선택하세요';
    }

    const firstDay = new Date(year, month, 1);
    const startWeekday = firstDay.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const prevMonthDays = new Date(year, month, 0).getDate();

    const cells = [];

    for (let i = startWeekday - 1; i >= 0; i--) {
      const dNum = prevMonthDays - i;
      const dObj = new Date(year, month - 1, dNum);
      cells.push({ ymd: formatYmd(dObj), label: dNum, muted: true });
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const dObj = new Date(year, month, d);
      cells.push({ ymd: formatYmd(dObj), label: d, muted: false });
    }

    const remainder = cells.length % 7;
    if (remainder !== 0) {
      const addCount = 7 - remainder;
      for (let n = 1; n <= addCount; n++) {
        const dObj = new Date(year, month + 1, n);
        cells.push({ ymd: formatYmd(dObj), label: n, muted: true });
      }
    }

    gridEl.innerHTML = cells
      .map((c) => {
        const cls = ['pr-cal-day'];
        if (c.muted) cls.push('is-muted');
        if (filterStartYmd && c.ymd === filterStartYmd) cls.push('is-start');
        if (filterEndYmd && c.ymd === filterEndYmd) cls.push('is-end');
        if (filterStartYmd && filterEndYmd && c.ymd > filterStartYmd && c.ymd < filterEndYmd) {
          cls.push('is-in-range');
        }
        return `<button type="button" class="${cls.join(' ')}" data-ymd="${c.ymd}">${c.label}</button>`;
      })
      .join('');

    gridEl.querySelectorAll('.pr-cal-day').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const picked = btn.dataset.ymd;
        if (!picked) return;

        if (pickerStep === 'start') {
          filterStartYmd = picked;
          filterEndYmd = picked;
          pickerStep = 'end';
          updateRangeBoxText();
          renderCalendarPopover();
        } else {
          if (picked < filterStartYmd) {
            filterEndYmd = filterStartYmd;
            filterStartYmd = picked;
          } else {
            filterEndYmd = picked;
          }
          pickerStep = 'start';
          updateRangeBoxText();
          renderCalendarPopover();
          document.getElementById('rangeCalendarPopover')?.classList.remove('is-open');
          renderReservationList();
        }
      });
    });
  }

  function openPromoView() {
    const section = ensurePromoMarkup();
    document.querySelectorAll('.admin-view, [id^="view-"]').forEach((el) => {
      if (el.id === 'view-promo') return;
      el.classList.add('hidden');
      el.style.setProperty('display', 'none', 'important');
    });
    section.classList.remove('hidden');
    section.style.setProperty('display', 'block', 'important');
    section.style.setProperty('visibility', 'visible', 'important');
    section.style.setProperty('opacity', '1', 'important');
  }

  function hidePromoView() {
    const section = document.getElementById('view-promo');
    if (!section) return;
    section.classList.add('hidden');
    section.style.setProperty('display', 'none', 'important');
  }

  function schedulePromoStick() {
    if (!isPromoHash()) return;
    openPromoView();
    [150, 400, 900, 1800].forEach((ms) => {
      setTimeout(() => {
        if (isPromoHash()) openPromoView();
      }, ms);
    });
  }

  function normalizeReservationDoc(docId, raw) {
    const r = raw || {};
    const id = String(r.id || docId || '').trim();
    return {
      ...r,
      id,
      reserveName: String(r.reserveName || ''),
      eventTitle: String(r.eventTitle || ''),
      eventLink: String(r.eventLink || ''),
      sendDate: String(r.sendDate || ''),
      sendTime: String(r.sendTime || ''),
      intervalMin: Number(r.intervalMin || 5),
      repeatCount: Number(r.repeatCount || 1),
      scheduleSlots: Array.isArray(r.scheduleSlots) ? r.scheduleSlots : [],
      thumbUrl: String(r.thumbUrl || ''),
      galleryUrls: Array.isArray(r.galleryUrls) ? r.galleryUrls : [],
      promoContent: String(r.promoContent || ''),
      createdAt: String(r.createdAt || '')
    };
  }

  function extractRowsFromPayload(data) {
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.rows)) return data.rows;
    if (Array.isArray(data?.items)) return data.items;
    if (Array.isArray(data?.reservations)) return data.reservations;
    if (Array.isArray(data?.campaigns)) return data.campaigns;
    return [];
  }

  function loadLocalReservations() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      return Array.isArray(raw) ? raw.map((x) => normalizeReservationDoc(x.id, x)) : [];
    } catch (e) {
      return [];
    }
  }

  function saveLocalReservations(list) {
    try {
      // localStorage 용량 초과 방지를 위해 백업 시에만 대용량 base64 이미지는 제외
      const slim = (Array.isArray(list) ? list : []).slice(0, 50).map((item) => ({
        ...item,
        thumbUrl:
          typeof item?.thumbUrl === 'string' && item.thumbUrl.startsWith('data:image/')
            ? ''
            : String(item?.thumbUrl || ''),
        galleryUrls: Array.isArray(item?.galleryUrls)
          ? item.galleryUrls.filter((u) => typeof u === 'string' && !u.startsWith('data:image/'))
          : []
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(slim));
    } catch (e) {
      console.warn('[saveLocalReservations] 로컬 백업 저장 생략:', e);
    }
  }

  function loadReservations() {
    if (Array.isArray(cachedReservations) && cachedReservations.length > 0) {
      return cachedReservations.slice();
    }
    const localList = loadLocalReservations();
    cachedReservations = localList;
    return localList;
  }

  async function fetchReservationsFromWorker() {
    try {
      const res = await fetch(`${WORKER_API_BASE}/api/${PROMO_RESERVE_RESOURCE}`, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const rows = extractRowsFromPayload(data);
      const list = rows.map((r, idx) => normalizeReservationDoc(r?.id || `res_${idx}`, r));
      list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      cachedReservations = list;
      saveLocalReservations(list);
      return list;
    } catch (err) {
      console.warn('[fetchReservationsFromWorker] 조회 실패, 로컬 캐시 사용:', err);
      const fallback = loadLocalReservations();
      cachedReservations = fallback;
      return fallback;
    }
  }

  async function saveReservationToWorker(item) {
    const normalized = normalizeReservationDoc(item.id, item);
    const res = await fetch(`${WORKER_API_BASE}/api/${PROMO_RESERVE_RESOURCE}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(normalized)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    const next = [normalized, ...loadReservations().filter((r) => String(r.id) !== String(normalized.id))];
    cachedReservations = next;
    saveLocalReservations(next);
    return normalized;
  }

  async function deleteReservationFromWorker(targetId) {
    const idStr = String(targetId || '').trim();
    if (!idStr) return;
    const res = await fetch(
      `${WORKER_API_BASE}/api/${PROMO_RESERVE_RESOURCE}/${encodeURIComponent(idStr)}`,
      { method: 'DELETE' }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    const next = loadReservations().filter((r) => String(r.id) !== idStr);
    cachedReservations = next;
    saveLocalReservations(next);
  }

  function renderEventSelectOptions(items) {
    const selectEl = document.getElementById('resEventSelect');
    if (!selectEl) return;

    const list = Array.isArray(items) ? items : [];
    cachedEventItems = list;

    if (!list.length) {
      selectEl.innerHTML = `<option value="">등록된 행사가 없습니다</option>`;
      return;
    }

    selectEl.innerHTML =
      `<option value="">행사를 선택하세요</option>` +
      list
        .map(
          (ev, i) =>
            `<option value="${i}" data-url="${escapeHtml(ev.url || '')}" data-title="${escapeHtml(ev.title || '')}">${escapeHtml(ev.title || '')}</option>`
        )
        .join('');
  }

  async function loadEventsForSelect() {
    const selectEl = document.getElementById('resEventSelect');
    if (!selectEl) return;

    try {
      // 상품 전체 읽기를 피하기 위해 includeProducts=0 지정
      const res = await fetch(`${WORKER_API_BASE}/api/${CAMPAIGNS_RESOURCE}?includeProducts=0`, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      if (res.ok) {
        const data = await res.json();
        const rows = extractRowsFromPayload(data);
        const items = rows.map((raw, idx) => {
          const cid = String(raw?.campaignId || raw?.id || `camp_${idx}`).trim();
          const title = String(raw?.title || raw?.name || raw?.campaignName || `행사 ${idx + 1}`).trim();
          const url = String(
            raw?.url || raw?.shareUrl || `${window.location.origin}/?campaign=${encodeURIComponent(cid)}`
          ).trim();
          return { id: cid, title, url };
        });
        renderEventSelectOptions(items);
        return;
      }
    } catch (err) {
      console.warn('[loadEventsForSelect] Workers 행사 조회 실패, 폴백 사용:', err);
    }

    let localItems = [];
    try {
      const storedCampaigns = JSON.parse(localStorage.getItem('gonggu_campaigns_v1') || 'null');
      if (Array.isArray(storedCampaigns) && storedCampaigns.length > 0) {
        localItems = storedCampaigns.map((c, idx) => ({
          id: c.id || `camp_${idx}`,
          title: c.title || c.name || `행사 ${idx + 1}`,
          url: c.url || `${window.location.origin}/?campaign=${encodeURIComponent(c.id || idx)}`
        }));
      }
    } catch (e) {}

    renderEventSelectOptions(localItems.length ? localItems : fallbackEvents);
  }

  function computeScheduleSlots() {
    const dateStr = document.getElementById('resSendDate')?.value || '';
    const timeStr = document.getElementById('resSendTime')?.value || '';
    const intervalMin = Number(document.getElementById('resIntervalMin')?.value || 5);
    const count = Math.min(6, Math.max(1, Number(document.getElementById('resRepeatCount')?.value || 1)));
    const box = document.getElementById('resSchedulePreview');
    if (!box) return [];

    if (!dateStr || !timeStr) {
      box.innerHTML = '발송 날짜와 시간을 설정하면 예약 시간이 표시됩니다';
      return [];
    }

    const [hh, mm] = timeStr.split(':').map(Number);
    const base = new Date(`${dateStr}T00:00:00`);
    base.setHours(hh || 0, mm || 0, 0, 0);

    const slots = [];
    for (let i = 0; i < count; i++) {
      const cur = new Date(base.getTime() + i * intervalMin * 60000);
      const ymd = formatYmd(cur);
      const h2 = String(cur.getHours()).padStart(2, '0');
      const m2 = String(cur.getMinutes()).padStart(2, '0');
      slots.push(`${ymd} ${h2}:${m2}`);
    }

    box.innerHTML = slots.map((s, idx) => `<div class="pr-schedule-chip">${idx + 1}회차 · ${s}</div>`).join('');
    return slots;
  }

  function renderReservationList() {
    const container = document.getElementById('reserveListContainer');
    const titleEl = document.getElementById('resultCountTitle');
    if (!container || !titleEl) return;

    const nameQuery = (document.getElementById('filterReserveName')?.value || '').trim().toLowerCase();
    const all = loadReservations();

    const filtered = all.filter((item) => {
      const sendDate = item.sendDate || '';
      if (filterStartYmd && sendDate && sendDate < filterStartYmd) return false;
      if (filterEndYmd && sendDate && sendDate > filterEndYmd) return false;
      if (nameQuery && !String(item.reserveName || '').toLowerCase().includes(nameQuery)) return false;
      return true;
    });

    titleEl.textContent = `검색결과 ${filtered.length}`;

    if (!filtered.length) {
      container.innerHTML = `<div class="pr-empty-box">예약된 판매문구가 없습니다.</div>`;
      return;
    }

    container.innerHTML = filtered
      .map(
        (item) => `
        <div class="pr-reserve-card">
          <div class="pr-reserve-card-top">
            <span class="pr-reserve-name">${escapeHtml(item.reserveName)}</span>
            <span class="pr-reserve-badge">${Number(item.repeatCount || 1)}회 · ${Number(item.intervalMin || 5)}분간격</span>
          </div>
          <div class="pr-reserve-meta">
            행사: <strong>${escapeHtml(item.eventTitle || '-')}</strong> | 시작: ${escapeHtml(item.sendDate || '')} ${escapeHtml(item.sendTime || '')}
          </div>
          <div class="pr-reserve-preview-text">${escapeHtml(item.promoContent)}</div>
          <div class="pr-reserve-card-actions">
            <button type="button" class="pr-btn-sm-del" data-del-id="${escapeHtml(item.id)}">삭제</button>
          </div>
        </div>
      `
      )
      .join('');

    container.querySelectorAll('[data-del-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        if (!window.confirm('이 판매문구 예약을 삭제하시겠습니까?')) return;
        const targetId = btn.dataset.delId;
        btn.disabled = true;
        try {
          await deleteReservationFromWorker(targetId);
          renderReservationList();
        } catch (err) {
          console.error('[deleteReservationFromWorker] 삭제 실패:', err);
          alert('서버에서 삭제하는 중 오류가 발생했습니다.');
          btn.disabled = false;
        }
      });
    });
  }

  async function refreshAndRenderReservations() {
    await fetchReservationsFromWorker();
    renderReservationList();
  }

  window.renderPromoReservations = function () {
    renderReservationList();
    schedulePromoStick();
    refreshAndRenderReservations();
  };

  window.onAdminMenuSwitch = async function (menuKey) {
    const key = String(menuKey || '').toLowerCase();
    if (key === 'promo' || key === 'phrase' || key === 'phrases') {
      renderReservationList();
      schedulePromoStick();
      await refreshAndRenderReservations();
    } else {
      hidePromoView();
    }
  };

  function renderGalleryTiles() {
    const box = document.getElementById('resGalleryBox');
    if (!box) return;

    const tilesHtml = modalGalleryList
      .map(
        (imgUrl, idx) => `
        <div class="pr-gallery-item-tile">
          <img src="${escapeHtml(imgUrl)}" alt="상품사진 ${idx + 1}" />
          <button type="button" class="pr-gallery-remove-btn" data-gal-del="${idx}" title="삭제">&times;</button>
        </div>
      `
      )
      .join('');

    box.innerHTML = `
      ${tilesHtml}
      ${modalGalleryList.length < 15 ? `<button type="button" id="btnPickGallery" class="pr-gallery-add-tile" title="상품사진 추가">+</button>` : ''}
    `;

    box.querySelectorAll('[data-gal-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        modalGalleryList.splice(Number(btn.dataset.galDel), 1);
        renderGalleryTiles();
      });
    });
    // #btnPickGallery 클릭은 bindEventsOnce의 위임 리스너 1곳에서만 처리 (중복 오픈 방지)
  }

  function resetModalForm() {
    const resName = document.getElementById('resName');
    const resEventSelect = document.getElementById('resEventSelect');
    const resEventLink = document.getElementById('resEventLink');
    const resSendDate = document.getElementById('resSendDate');
    const resSendTime = document.getElementById('resSendTime');
    const resIntervalMin = document.getElementById('resIntervalMin');
    const resRepeatCount = document.getElementById('resRepeatCount');
    const resPromoContent = document.getElementById('resPromoContent');
    const resThumbPreview = document.getElementById('resThumbPreview');

    if (resName) resName.value = '';
    if (resEventSelect) resEventSelect.value = '';
    if (resEventLink) resEventLink.value = '';
    if (resSendDate) resSendDate.value = formatYmd(new Date());
    if (resSendTime) resSendTime.value = '';
    if (resIntervalMin) resIntervalMin.value = '5';
    if (resRepeatCount) resRepeatCount.value = '1';
    if (resPromoContent) resPromoContent.value = '';

    modalThumbData = '';
    modalGalleryList = [];
    if (resThumbPreview) resThumbPreview.innerHTML = '미리보기';
    renderGalleryTiles();
    computeScheduleSlots();
  }

  async function openModal() {
    ensurePromoMarkup();
    renderEventSelectOptions(cachedEventItems);
    resetModalForm();
    document.getElementById('reserveModalBackdrop')?.classList.add('is-open');
    document.body.classList.add('pr-modal-open');
    await loadEventsForSelect();
  }

  function closeModal() {
    document.getElementById('reserveModalBackdrop')?.classList.remove('is-open');
    document.body.classList.remove('pr-modal-open');
  }

  function readFileDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const rawUrl = String(reader.result || '');
        if (!rawUrl.startsWith('data:image/') || rawUrl.startsWith('data:image/gif')) {
          resolve(rawUrl);
          return;
        }
        const img = new Image();
        img.onload = () => {
          const maxSide = 900;
          let { width, height } = img;
          if (width > maxSide || height > maxSide) {
            if (width >= height) {
              height = Math.max(1, Math.round((height * maxSide) / width));
              width = maxSide;
            } else {
              width = Math.max(1, Math.round((width * maxSide) / height));
              height = maxSide;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.72));
        };
        img.onerror = () => resolve(rawUrl);
        img.src = rawUrl;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function bindEventsOnce() {
    if (eventsBound) return;
    eventsBound = true;

    window.addEventListener('hashchange', async () => {
      if (isPromoHash()) {
        renderReservationList();
        schedulePromoStick();
        await refreshAndRenderReservations();
      } else {
        hidePromoView();
      }
    });

    document.addEventListener('click', async (e) => {
      const popover = document.getElementById('rangeCalendarPopover');
      const trigger = document.getElementById('rangePickerTrigger');

      if (trigger && trigger.contains(e.target)) {
        if (e.target.closest('#btnPrevMonth')) {
          e.stopPropagation();
          calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() - 1, 1);
          renderCalendarPopover();
          return;
        }
        if (e.target.closest('#btnNextMonth')) {
          e.stopPropagation();
          calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() + 1, 1);
          renderCalendarPopover();
          return;
        }
        if (e.target.closest('.pr-cal-day')) {
          return;
        }
        e.stopPropagation();
        const willOpen = !popover?.classList.contains('is-open');
        if (willOpen) {
          pickerStep = 'start';
          renderCalendarPopover();
          popover?.classList.add('is-open');
        } else {
          popover?.classList.remove('is-open');
        }
        return;
      }

      popover?.classList.remove('is-open');

      if (e.target.closest('#btnOpenReserveModal')) {
        await openModal();
        return;
      }
      if (e.target.closest('#btnCloseReserveModal') || e.target.closest('#btnCancelReserveModal')) {
        closeModal();
        return;
      }
      if (e.target.id === 'reserveModalBackdrop') {
        closeModal();
        return;
      }
      if (e.target.closest('#btnTodayRange')) {
        const today = formatYmd(new Date());
        filterStartYmd = today;
        filterEndYmd = today;
        pickerStep = 'start';
        updateRangeBoxText();
        renderReservationList();
        return;
      }
      if (e.target.closest('#btnResetFilter')) {
        initDefaultDates();
        pickerStep = 'start';
        const fName = document.getElementById('filterReserveName');
        if (fName) fName.value = '';
        renderReservationList();
        return;
      }
      if (e.target.closest('#btnSearchFilter')) {
        await refreshAndRenderReservations();
        return;
      }
      if (e.target.closest('#btnCopyEventLink')) {
        const val = (document.getElementById('resEventLink')?.value || '').trim();
        if (!val) {
          alert('먼저 행사를 선택해 주세요.');
          return;
        }
        try {
          navigator.clipboard?.writeText(val);
        } catch (err) {}
        alert('행사링크가 복사되었습니다.');
        return;
      }
      if (e.target.closest('#btnPickThumb')) {
        document.getElementById('resThumbInput')?.click();
        return;
      }
      if (e.target.closest('#btnPickGallery')) {
        document.getElementById('resGalleryInput')?.click();
        return;
      }
      const submitBtn = e.target.closest('#btnSubmitReserve');
      if (submitBtn) {
        if (isSubmittingReserve) return;
        const reserveName = (document.getElementById('resName')?.value || '').trim();
        const eventSel = document.getElementById('resEventSelect');
        const eventOpt = eventSel?.selectedOptions?.[0];
        const eventTitle = eventOpt?.dataset?.title || '';
        const eventLink = (document.getElementById('resEventLink')?.value || '').trim();
        const sendDate = document.getElementById('resSendDate')?.value || '';
        const sendTime = document.getElementById('resSendTime')?.value || '';
        const intervalMin = Number(document.getElementById('resIntervalMin')?.value || 5);
        const repeatCount = Number(document.getElementById('resRepeatCount')?.value || 1);
        const promoContent = (document.getElementById('resPromoContent')?.value || '').trim();

        if (!reserveName) {
          alert('예약명을 입력해 주세요.');
          return;
        }
        if (!eventTitle) {
          alert('행사명을 선택해 주세요.');
          return;
        }
        if (!promoContent) {
          alert('판매문구를 입력해 주세요.');
          return;
        }

        const slots = computeScheduleSlots();
        const newItem = {
          id: `res_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          reserveName,
          eventTitle,
          eventLink,
          sendDate,
          sendTime,
          intervalMin,
          repeatCount,
          scheduleSlots: slots,
          thumbUrl: modalThumbData,
          galleryUrls: modalGalleryList.slice(0, 15),
          promoContent,
          createdAt: new Date().toISOString()
        };

        isSubmittingReserve = true;
        submitBtn.disabled = true;
        try {
          await saveReservationToWorker(newItem);
          renderReservationList();
          closeModal();
          alert('판매문구 예약이 등록되었습니다.');
        } catch (err) {
          console.error('[saveReservationToWorker] 저장 실패:', err);
          alert(`서버 저장 중 오류가 발생했습니다.\n${err?.message || ''}`);
        } finally {
          isSubmittingReserve = false;
          submitBtn.disabled = false;
        }
        return;
      }

      const menuBtn = e.target.closest('[data-menu], [data-view], button, a');
      if (!menuBtn) return;
      const text = String(menuBtn.textContent || '').trim();
      const mKey = String(menuBtn.dataset?.menu || menuBtn.dataset?.view || '').trim().toLowerCase();
      const isNavContainer = Boolean(
        menuBtn.closest('#drawerPanel, .d2-nav-grid, .quick-menu-bar, nav, .drawer-nav-btn')
      );

      if (mKey === 'promo' || mKey === 'phrase' || mKey === 'phrases' || (text === '판매문구' && isNavContainer)) {
        renderReservationList();
        schedulePromoStick();
        await refreshAndRenderReservations();
      } else if (menuBtn.matches('[data-menu], [data-view]')) {
        hidePromoView();
      }
    });

    document.addEventListener('change', async (e) => {
      if (e.target?.id === 'resEventSelect') {
        const opt = e.target.selectedOptions?.[0];
        const linkInput = document.getElementById('resEventLink');
        if (linkInput) linkInput.value = opt?.dataset?.url || '';
        return;
      }
      if (['resSendDate', 'resSendTime', 'resIntervalMin', 'resRepeatCount'].includes(e.target?.id)) {
        computeScheduleSlots();
        return;
      }
      if (e.target?.id === 'resThumbInput') {
        const file = e.target.files?.[0];
        if (!file) return;
        modalThumbData = await readFileDataUrl(file);
        const preview = document.getElementById('resThumbPreview');
        if (preview) preview.innerHTML = `<img src="${escapeHtml(modalThumbData)}" alt="대표사진" />`;
        e.target.value = '';
        return;
      }
      if (e.target?.id === 'resGalleryInput') {
        const files = Array.from(e.target.files || []);
        for (const f of files) {
          if (modalGalleryList.length >= 15) break;
          modalGalleryList.push(await readFileDataUrl(f));
        }
        renderGalleryTiles();
        e.target.value = '';
      }
    });
  }

  async function bootPromoModule() {
    ensurePromoMarkup();
    initDefaultDates();
    renderCalendarPopover();
    renderReservationList();
    computeScheduleSlots();
    bindEventsOnce();

    if (isPromoHash()) {
      schedulePromoStick();
    } else {
      hidePromoView();
    }

    await Promise.all([
      fetchReservationsFromWorker(),
      loadEventsForSelect()
    ]);
    renderReservationList();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootPromoModule);
  } else {
    bootPromoModule();
  }
})();