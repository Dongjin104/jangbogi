import {
  fetchOrdersByCustomer,
  updateOrderTransaction,
  invalidateCampaignCache,
  invalidateOrdersCache,
  formatOrderSummary
} from './firestore-store.js';
import {
  buildProductQtyMap,
  calcCartLineTotal
} from './pricing.js';

const currentUser =
  typeof Auth !== 'undefined' && typeof Auth.requireLogin === 'function'
    ? Auth.requireLogin()
    : null;

const ORDERS_STORAGE_KEY = 'gonggu_orders';
const CAMPAIGN_CACHE_KEY = 'gonggu_campaigns_cache_v1';
const MAX_LOCAL_ORDERS = 30;
const resolvedKakaoKey =
  (typeof KAKAO_JS_KEY === 'string' && KAKAO_JS_KEY.trim())
    ? KAKAO_JS_KEY.trim()
    : 'db06049bca3d739bbf1d8d9d0cad1b5b';

if (window.Kakao) {
  try {
    if (!Kakao.isInitialized()) {
      Kakao.init(resolvedKakaoKey);
    }
  } catch (e) {}
}

const RECEIPT_STORE_INFO = {
  storeName: '장보기좋은날 동천점',
  storeAddress: '경기 용인시 수지구 손곡로 95 (동천동) 112호 장보기좋은날',
  storeContact: '장보기좋은날 동천점, 010-4253-5328'
};

const LOCKED_STATUSES = [
  '픽업완료',
  '완료',
  '전체취소',
  '취소',
  '매장취소',
  '취소(매장)',
  '취소(고객)'
];
const ORDERS_PER_PAGE = 5;

const mypageFilterState = {
  activeTab: '접수',
  searchQuery: '',
  startDate: '',
  endDate: '',
  currentPage: 1,
  allOrdersCache: [],
  productImageMap: {},
  isModalOpen: false,
  busyOrderKeys: new Set(),
  busyActions: new Set()
};

const mypageEls = {
  btnOpenMyInfo: document.getElementById('btnOpenMyInfo'),
  btnLogout: document.getElementById('btnLogout'),
  orderSearchInput: document.getElementById('orderSearchInput'),
  btnToggleDetailSearch: document.getElementById('btnToggleDetailSearch'),
  detailSearchPanel: document.getElementById('detailSearchPanel'),
  filterStartDate: document.getElementById('filterStartDate'),
  filterEndDate: document.getElementById('filterEndDate'),
  btnFilterToday: document.getElementById('btnFilterToday'),
  btnResetDetailSearch: document.getElementById('btnResetDetailSearch'),
  btnApplyDetailSearch: document.getElementById('btnApplyDetailSearch'),
  statusFilterTabs: document.getElementById('statusFilterTabs'),
  orderList: document.getElementById('myOrderList'),
  orderPagination: document.getElementById('orderPagination'),
  receiptPopupModal: document.getElementById('receiptPopupModal'),
  receiptCaptureBox: document.getElementById('receiptCaptureBox'),
  receiptStatusTag: document.getElementById('receiptStatusTag'),
  receiptGreeting: document.getElementById('receiptGreeting'),
  rcptPickupDate: document.getElementById('rcptPickupDate'),
  rcptOrderTime: document.getElementById('rcptOrderTime'),
  rcptOrderPayType: document.getElementById('rcptOrderPayType'),
  rcptStoreAddress: document.getElementById('rcptStoreAddress'),
  rcptMemo: document.getElementById('rcptMemo'),
  rcptItemsList: document.getElementById('rcptItemsList'),
  rcptTotalQty: document.getElementById('rcptTotalQty'),
  rcptTotalPrice: document.getElementById('rcptTotalPrice'),
  rcptStoreContact: document.getElementById('rcptStoreContact'),
  rcptTapGuide: document.getElementById('rcptTapGuide'),
  myInfoModal: document.getElementById('myInfoModal'),
  btnCloseMyInfoTop: document.getElementById('btnCloseMyInfoTop'),
  btnCloseMyInfoBottom: document.getElementById('btnCloseMyInfoBottom'),
  infoCustomerName: document.getElementById('infoCustomerName'),
  infoCustomerPhone: document.getElementById('infoCustomerPhone'),
  infoCustomerAddress: document.getElementById('infoCustomerAddress'),
  btnEditCustomerName: document.getElementById('btnEditCustomerName'),
  editCustomerNameBox: document.getElementById('editCustomerNameBox'),
  inputEditCustomerName: document.getElementById('inputEditCustomerName'),
  btnCancelCustomerName: document.getElementById('btnCancelCustomerName'),
  btnSaveCustomerName: document.getElementById('btnSaveCustomerName'),
  customCancelModal: document.getElementById('customCancelModal'),
  cancelModalTitle: document.getElementById('cancelModalTitle'),
  cancelModalMessage: document.getElementById('cancelModalMessage'),
  btnCloseCancelModal: document.getElementById('btnCloseCancelModal'),
  btnCancelModalClose: document.getElementById('btnCancelModalClose'),
  btnCancelModalConfirm: document.getElementById('btnCancelModalConfirm')
};

function formatWon(num) {
  return `${Number(num || 0).toLocaleString('ko-KR')}원`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatOrderDate(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  const weeks = ['일', '월', '화', '수', '목', '금', '토'];
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} (${weeks[d.getDay()]}) ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatPickupDateLabel(dateId) {
  if (!dateId) return '매장 픽업';
  const m = String(dateId).match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return dateId;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const weeks = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
  const wShort = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
  return `${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}(${wShort}) · ${Number(m[2])}월${Number(m[3])}일 ${weeks[d.getDay()]} 픽업`;
}

function getTodayYmd() {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function getCleanOptionName(item) {
  const raw = String(
    item?.optionName ??
    item?.optionTitle ??
    item?.optionValue ??
    item?.selectedOption ??
    ''
  ).trim();

  if (!raw) return '';

  const ignored = [
    '기본 구성',
    '기본구성',
    '기본옵션',
    '기본 옵션',
    '선택 안 함',
    '선택안함',
    '옵션 없음',
    '옵션없음',
    '없음',
    '단품'
  ];

  return ignored.includes(raw) ? '' : raw;
}

function formatOptionSuffix(item) {
  const cleanOpt = getCleanOptionName(item);
  return cleanOpt ? ` [${cleanOpt}]` : '';
}

function getOrderItemLineTotal(item, allItems = null, order = null) {
  if (!item || typeof item !== 'object') return 0;
  if (isCanceledItemStatus(item, order)) return calcCartLineTotal(item, null);
  const qtyMap = Array.isArray(allItems)
    ? buildProductQtyMap(allItems, (it) => isCanceledItemStatus(it, order))
    : null;
  return calcCartLineTotal(item, qtyMap);
}

function isFullOrderCanceledStatus(status) {
  const s = String(status || '').trim();
  return (
    s === '전체취소' ||
    s === '취소' ||
    s === '매장취소' ||
    s === '취소(매장)' ||
    s === '취소(고객)' ||
    s.startsWith('취소됨')
  );
}

function notifyStockChanged() {
  try {
    invalidateCampaignCache();
  } catch (_) {}
  try {
    invalidateOrdersCache();
  } catch (_) {}
  try {
    localStorage.removeItem(CAMPAIGN_CACHE_KEY);
    sessionStorage.removeItem('gonggu_worker_campaigns_cache_v1');
  } catch (_) {}
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('jangbogi_stock');
      ch.postMessage({ type: 'stock-changed', at: Date.now() });
      ch.close();
    }
  } catch (_) {}
}

function stripHeavyLocalImages(orderObj) {
  if (!orderObj || typeof orderObj !== 'object') return orderObj;
  const items = Array.isArray(orderObj.items)
    ? orderObj.items.map((it) => {
        if (!it || typeof it !== 'object') return it;
        const copy = { ...it };
        if (typeof copy.image === 'string' && copy.image.startsWith('data:image/')) {
          delete copy.image;
        }
        if (typeof copy.imageUrl === 'string' && copy.imageUrl.startsWith('data:image/')) {
          delete copy.imageUrl;
        }
        if (typeof copy.img === 'string' && copy.img.startsWith('data:image/')) {
          delete copy.img;
        }
        return copy;
      })
    : [];
  return { ...orderObj, items };
}

function getLocalOrders() {
  try {
    const raw = localStorage.getItem(ORDERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveLocalOrders(orders) {
  try {
    const seen = new Set();
    const slimList = [];
    for (const o of Array.isArray(orders) ? orders : []) {
      const oid = String(o?.orderId || o?.id || '');
      if (oid && seen.has(oid)) continue;
      if (oid) seen.add(oid);
      slimList.push(stripHeavyLocalImages(o));
      if (slimList.length >= MAX_LOCAL_ORDERS) break;
    }
    localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(slimList));
  } catch (e) {
    console.warn('[saveLocalOrders] 로컬 백업 저장 생략:', e);
  }
}

function getWorkingOrders() {
  return normalizeOrdersList(
    mypageFilterState.allOrdersCache.length > 0 ? mypageFilterState.allOrdersCache : getLocalOrders()
  );
}

function commitOrdersState(orders) {
  saveLocalOrders(orders);
  mypageFilterState.allOrdersCache = orders;
  renderMyOrders(orders);
}

function findOrderById(orderId) {
  const targetId = String(orderId);
  const fromCache = (mypageFilterState.allOrdersCache || []).find((o) => String(o.orderId) === targetId);
  if (fromCache) return fromCache;
  return getLocalOrders().find((o) => String(o.orderId) === targetId) || null;
}

function isCanceledItemStatus(item, order) {
  if (order && isFullOrderCanceledStatus(order.status)) return true;
  const st = String((item && item.itemStatus) || '').trim();
  return st === '취소됨' || st === '취소' || st === '매장취소' || st === '고객취소';
}

function getOrderSummaryMetrics(order) {
  const isCanceled = isFullOrderCanceledStatus(order.status);
  const items = Array.isArray(order.items) ? order.items : [];
  const activeQtySum = items.reduce((sum, it) => {
    if (isCanceledItemStatus(it, order)) return sum;
    return sum + Number(it.qty || 0);
  }, 0);
  const firstDateId = items.find((it) => it.dateId)?.dateId || order.pickupDate || '';
  const pickupText = formatPickupDateLabel(firstDateId);
  const deliveryLabel = order.deliveryType === 'delivery' ? '배송' : '픽업';
  return { isCanceled, activeQtySum, pickupText, deliveryLabel };
}

function populateReceiptModal(order) {
  if (!order) return;
  const { activeQtySum, pickupText, deliveryLabel } = getOrderSummaryMetrics(order);
  const customerName = order.customerName || currentUser?.name || '고객';

  if (mypageEls.receiptStatusTag) {
    mypageEls.receiptStatusTag.textContent = order.status || '주문접수 완료';
  }
  if (mypageEls.receiptGreeting) {
    mypageEls.receiptGreeting.innerHTML =
      `안녕하세요. <strong>${escapeHtml(customerName)}</strong>님.<br />` +
      `<strong>${escapeHtml(RECEIPT_STORE_INFO.storeName)}</strong>입니다.<br />` +
      `주문서를 전달드립니다.`;
  }
  if (mypageEls.rcptPickupDate) mypageEls.rcptPickupDate.textContent = pickupText;
  if (mypageEls.rcptOrderTime) mypageEls.rcptOrderTime.textContent = formatOrderDate(order.createdAt);
  if (mypageEls.rcptOrderPayType) {
    mypageEls.rcptOrderPayType.textContent = `${deliveryLabel} · ${order.paymentType || '오프라인 결제'}`;
  }
  if (mypageEls.rcptStoreAddress) mypageEls.rcptStoreAddress.textContent = RECEIPT_STORE_INFO.storeAddress;
  if (mypageEls.rcptMemo) mypageEls.rcptMemo.textContent = order.memo && String(order.memo).trim() ? String(order.memo).trim() : '-';
  if (mypageEls.rcptStoreContact) mypageEls.rcptStoreContact.textContent = RECEIPT_STORE_INFO.storeContact;

  if (mypageEls.rcptItemsList) {
    const items = Array.isArray(order.items) ? order.items : [];
    mypageEls.rcptItemsList.innerHTML = items.map((item) => {
      const itemCanceled = isCanceledItemStatus(item, order);
      const itemPrice = getOrderItemLineTotal(item, items, order);
      const optionPart = formatOptionSuffix(item);
      const statusSuffix = itemCanceled ? ' (취소됨)' : '';
      return `
        <div class="receipt-item-line ${itemCanceled ? 'is-canceled' : ''}">
          <span class="receipt-item-name">- ${escapeHtml(item.productTitle)}${escapeHtml(optionPart)}, ${item.qty}개${statusSuffix}</span>
          <span class="receipt-item-price">${formatWon(itemPrice)}</span>
        </div>
      `;
    }).join('');
  }

  if (mypageEls.rcptTotalQty) mypageEls.rcptTotalQty.textContent = `총 ${activeQtySum}개`;
  if (mypageEls.rcptTotalPrice) mypageEls.rcptTotalPrice.textContent = formatWon(order.totalPrice);
}

function openReceiptModal(orderId) {
  const order = findOrderById(orderId);
  if (!order || !mypageEls.receiptPopupModal) return;
  populateReceiptModal(order);
  if (mypageEls.receiptCaptureBox) {
    mypageEls.receiptCaptureBox.scrollTop = 0;
  }
  document.body.classList.add('modal-scroll-locked');
  mypageEls.receiptPopupModal.classList.remove('hidden');
}

function closeReceiptModal() {
  mypageEls.receiptPopupModal?.classList.add('hidden');
  document.body.classList.remove('modal-scroll-locked');
}

function buildReceiptKakaoText(order) {
  const { pickupText, deliveryLabel } = getOrderSummaryMetrics(order);
  const customerName = order.customerName || currentUser?.name || '고객';
  const memoText = order.memo && String(order.memo).trim() ? String(order.memo).trim() : '-';
  const itemLines = (order.items || []).map((item) => {
    const itemCanceled = isCanceledItemStatus(item, order);
    const optionPart = formatOptionSuffix(item);
    return `- ${item.productTitle}${optionPart}, ${item.qty}개${itemCanceled ? ' (취소됨)' : ''}`;
  });

  return [
    `주문해주셔서 감사합니다.`,
    `[공동구매 주문톡]`,
    ``,
    `안녕하세요. ${customerName}님.`,
    `${RECEIPT_STORE_INFO.storeName} 입니다.`,
    `주문서를 전달드립니다.`,
    ``,
    `※ 주문서 정보`,
    `1. 수령일 : ${pickupText}`,
    `2. 주문일시 : ${formatOrderDate(order.createdAt)}`,
    `3. 주문/결제 : ${deliveryLabel} · ${order.paymentType || '오프라인 결제'}`,
    `4. 픽업 주소지 : ${RECEIPT_STORE_INFO.storeAddress}`,
    `5. 요청사항 : ${memoText}`,
    `6. 주문 상품 : ${formatWon(order.totalPrice)}`,
    ...itemLines,
    ``,
    `※ 문의처 : ${RECEIPT_STORE_INFO.storeContact}`,
    `주문 관련 문의는 담당자에게 연락 주세요.`
  ].join('\n');
}

function ensureReceiptCopyModal() {
  let el = document.getElementById('mypageReceiptCopyModal');
  if (el) return el;

  el = document.createElement('div');
  el.id = 'mypageReceiptCopyModal';
  el.style.cssText = [
    'display:none',
    'position:fixed',
    'inset:0',
    'z-index:999999',
    'background:rgba(24,21,17,0.62)',
    'align-items:center',
    'justify-content:center',
    'padding:16px'
  ].join(';');

  el.innerHTML = `
    <div style="background:#fffdf9;border:1px solid #e5dccb;border-radius:20px;max-width:420px;width:100%;padding:20px;box-shadow:0 20px 44px rgba(0,0,0,0.24);color:#1f1b16;">
      <div style="font-size:16px;font-weight:800;margin-bottom:6px;">카톡 보관용 주문서</div>
      <div style="font-size:12.5px;color:#786f63;margin-bottom:10px;">아래 내용을 복사해 카카오톡 나와의 채팅방이나 매장에 붙여넣어 주세요.</div>
      <textarea id="mypageReceiptCopyTextarea" readonly rows="10" style="width:100%;box-sizing:border-box;border:1px solid #ddd0b7;border-radius:12px;padding:10px 12px;font-size:12.5px;line-height:1.45;background:#faf6ee;color:#1f1b16;resize:none;"></textarea>
      <div style="display:flex;gap:10px;margin-top:12px;">
        <button type="button" id="mypageReceiptCopyBtn" style="flex:1.4;height:42px;border-radius:12px;border:none;background:#1f1b16;color:#fff;font-size:13.5px;font-weight:700;cursor:pointer;">다시 복사</button>
        <button type="button" id="mypageReceiptCopyCloseBtn" style="flex:1;height:42px;border-radius:12px;border:1px solid #d6cbb8;background:#f5f1e8;color:#1f1b16;font-size:13.5px;font-weight:700;cursor:pointer;">닫기</button>
      </div>
    </div>
  `;
  document.body.appendChild(el);
  return el;
}

async function copyTextToClipboard(text) {
  let copied = false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch (_) {
      copied = false;
    }
  }

  if (!copied) {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.opacity = '0.01';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    copied = Boolean(document.execCommand && document.execCommand('copy'));
    document.body.removeChild(textarea);
  }

  return copied;
}

function openReceiptCopyFallbackModal(shareText) {
  const modal = ensureReceiptCopyModal();
  const textarea = document.getElementById('mypageReceiptCopyTextarea');
  const copyBtn = document.getElementById('mypageReceiptCopyBtn');
  const closeBtn = document.getElementById('mypageReceiptCopyCloseBtn');

  if (textarea) {
    textarea.value = shareText;
    textarea.focus();
    textarea.select();
  }
  modal.style.display = 'flex';

  const close = () => {
    modal.style.display = 'none';
    copyBtn?.removeEventListener('click', onCopy);
    closeBtn?.removeEventListener('click', close);
    modal.removeEventListener('click', onBg);
  };

  const onCopy = async () => {
    const ok = await copyTextToClipboard(shareText);
    notifyUser(ok ? '주문서를 다시 복사했습니다.' : '텍스트를 길게 눌러 복사해 주세요.', ok ? 'success' : 'info');
  };

  const onBg = (e) => {
    if (e.target === modal) close();
  };

  copyBtn?.addEventListener('click', onCopy);
  closeBtn?.addEventListener('click', close);
  modal.addEventListener('click', onBg);
}

function isRealMobileKakaoShareEnv() {
  const ua = navigator.userAgent || '';
  const isMobileUa = /Android|iPhone|iPad|iPod/i.test(ua);
  const hasTouch = (navigator.maxTouchPoints || 0) > 1;
  // 데스크톱 DevTools 기기 에뮬레이션(터치 0/1이고 Windows/Mac UA)은 제외
  const isDesktopEmulation = /Windows NT|Macintosh/i.test(ua) && !hasTouch;
  return isMobileUa && !isDesktopEmulation;
}

function sendReceiptAsTextFallback(shareText, mypageUrl) {
  if (!window.Kakao || !Kakao.isInitialized() || !Kakao.Share || typeof Kakao.Share.sendDefault !== 'function') {
    return false;
  }
  Kakao.Share.sendDefault({
    objectType: 'text',
    text: shareText,
    link: {
      mobileWebUrl: mypageUrl,
      webUrl: mypageUrl
    },
    buttonTitle: '내 주문내역 확인하기'
  });
  return true;
}

async function handleShareReceiptToKakao(orderId) {
  const lockKey = `share:${orderId}`;
  if (mypageFilterState.busyActions.has(lockKey)) return;
  mypageFilterState.busyActions.add(lockKey);

  try {
    const order = findOrderById(orderId);
    if (!order) return;

    const shareText = buildReceiptKakaoText(order);
    const mypageUrl = `${window.location.origin}/mypage`;
    const isMobile = isRealMobileKakaoShareEnv();

    if (isMobile && window.Kakao && Kakao.isInitialized() && Kakao.Share) {
      try {
        const sent = sendReceiptAsTextFallback(shareText, mypageUrl);
        if (sent) return;
      } catch (err) {}
    }

    if (isMobile && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${RECEIPT_STORE_INFO.storeName} 주문서`,
          text: shareText
        });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    const copied = await copyTextToClipboard(shareText);
    if (copied) {
      notifyUser('주문서가 복사되었습니다. 카톡 채팅방에 붙여넣어 보관해 주세요.', 'success');
    } else {
      openReceiptCopyFallbackModal(shareText);
      notifyUser('자동 복사가 막혀 주문서 창을 열었습니다. 복사해 카톡에 붙여넣어 주세요.', 'info');
    }
  } catch (err) {
    const order = findOrderById(orderId);
    if (order) {
      openReceiptCopyFallbackModal(buildReceiptKakaoText(order));
    }
    notifyUser('공유/복사 중 문제가 발생했습니다. 주문서 창에서 복사해 주세요.', 'error');
  } finally {
    setTimeout(() => mypageFilterState.busyActions.delete(lockKey), 500);
  }
}

async function handleSaveReceiptImage(orderId) {
  const lockKey = `img:${orderId}`;
  if (mypageFilterState.busyActions.has(lockKey)) return;
  mypageFilterState.busyActions.add(lockKey);

  const order = findOrderById(orderId);
  if (!order || !mypageEls.receiptCaptureBox || !mypageEls.receiptPopupModal) {
    mypageFilterState.busyActions.delete(lockKey);
    return;
  }

  populateReceiptModal(order);
  if (mypageEls.rcptTapGuide) mypageEls.rcptTapGuide.style.visibility = 'hidden';
  document.body.classList.add('modal-scroll-locked');
  mypageEls.receiptPopupModal.classList.remove('hidden');

  const prevMaxHeight = mypageEls.receiptCaptureBox.style.maxHeight;
  const prevOverflow = mypageEls.receiptCaptureBox.style.overflowY;
  mypageEls.receiptCaptureBox.style.maxHeight = 'none';
  mypageEls.receiptCaptureBox.style.overflowY = 'visible';

  try {
    if (typeof html2canvas !== 'function') {
      throw new Error('html2canvas 미로드');
    }
    const canvas = await html2canvas(mypageEls.receiptCaptureBox, {
      scale: 2,
      backgroundColor: '#fffdf9',
      useCORS: true
    });
    const link = document.createElement('a');
    link.download = `주문영수증_${order.orderId || getTodayYmd()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    notifyUser('영수증 이미지가 저장되었습니다.', 'success');
  } catch (err) {
    notifyUser('영수증 저장 중 문제가 발생했습니다.', 'error');
  } finally {
    mypageEls.receiptCaptureBox.style.maxHeight = prevMaxHeight;
    mypageEls.receiptCaptureBox.style.overflowY = prevOverflow;
    if (mypageEls.rcptTapGuide) mypageEls.rcptTapGuide.style.visibility = 'visible';
    setTimeout(() => mypageFilterState.busyActions.delete(lockKey), 600);
  }
}

function extractImageUrl(obj) {
  if (!obj || typeof obj !== 'object') return '';
  const candidates = [
    obj.imageUrl,
    obj.image,
    obj.thumbUrl,
    obj.thumbnail,
    obj.thumbnailUrl,
    obj.imgUrl,
    obj.img,
    obj.photo,
    obj.photoUrl,
    obj.pic,
    obj.src,
    obj.url,
    obj.productImage,
    obj.productImg
  ];
  for (const val of candidates) {
    const s = String(val ?? '').trim();
    if (s && (s.startsWith('http://') || s.startsWith('https://') || s.startsWith('/') || s.startsWith('data:image/'))) {
      return s;
    }
  }
  return '';
}

function collectProductsFromAny(raw, registerProd) {
  if (!raw) return;
  if (Array.isArray(raw)) {
    raw.forEach((entry) => {
      if (entry && Array.isArray(entry.products)) {
        entry.products.forEach(registerProd);
      } else if (entry && Array.isArray(entry.items)) {
        entry.items.forEach(registerProd);
      } else {
        registerProd(entry);
      }
    });
    return;
  }
  if (typeof raw === 'object') {
    const nestedArrays = [raw.products, raw.items, raw.deals, raw.campaignProducts, raw.list, raw.rows, raw.data];
    let foundNested = false;
    nestedArrays.forEach((arr) => {
      if (Array.isArray(arr)) {
        foundNested = true;
        arr.forEach(registerProd);
      }
    });
    if (!foundNested) {
      Object.values(raw).forEach((val) => {
        if (Array.isArray(val)) {
          val.forEach(registerProd);
        } else if (val && typeof val === 'object') {
          registerProd(val);
        }
      });
    }
  }
}

function loadProductImagesFromLocal() {
  const map = {};
  const registerProd = (p) => {
    if (!p || typeof p !== 'object') return;
    const img = extractImageUrl(p);
    if (!img) return;
    const id = String(p.productId || p.id || p.dealId || p.itemId || p.code || '').trim();
    const name = String(p.productTitle || p.name || p.title || p.productName || p.itemName || '').trim();
    if (id) map[`id:${id}`] = img;
    if (name) {
      map[`name:${name}`] = img;
      const cleanName = name.replace(/\s*\[[^\]]*\]\s*$/g, '').replace(/\s*\([^)]*\)\s*$/g, '').trim();
      if (cleanName) {
        map[`name:${cleanName}`] = img;
        map[`name:${cleanName.replace(/\s+/g, '')}`] = img;
      }
    }
  };

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;
    if (!/gonggu|product|deal|item|menu|catalog|order/i.test(key)) continue;
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || 'null');
      if (key === ORDERS_STORAGE_KEY && Array.isArray(parsed)) {
        parsed.forEach((o) => (o?.items || []).forEach(registerProd));
      } else {
        collectProductsFromAny(parsed, registerProd);
      }
    } catch (e) {}
  }

  mypageFilterState.productImageMap = {
    ...mypageFilterState.productImageMap,
    ...map
  };
}

function getOrderItemImageSrc(item) {
  const direct = extractImageUrl(item);
  if (direct) return direct;

  const map = mypageFilterState.productImageMap || {};
  const pid = String((item && (item.productId || item.id || item.dealId || item.itemId || item.code)) || '').trim();
  const title = String((item && (item.productTitle || item.name || item.title || item.productName || item.itemName)) || '').trim();
  const cleanTitle = title.replace(/\s*\[[^\]]*\]\s*$/g, '').replace(/\s*\([^)]*\)\s*$/g, '').trim();
  const noSpaceTitle = cleanTitle.replace(/\s+/g, '');

  if (pid && map[`id:${pid}`]) return map[`id:${pid}`];
  if (title && map[`name:${title}`]) return map[`name:${title}`];
  if (cleanTitle && map[`name:${cleanTitle}`]) return map[`name:${cleanTitle}`];
  if (noSpaceTitle && map[`name:${noSpaceTitle}`]) return map[`name:${noSpaceTitle}`];

  const lowerClean = cleanTitle.toLowerCase();
  for (const [k, v] of Object.entries(map)) {
    if (!v || !k.startsWith('name:')) continue;
    const candidateName = k.slice(5).trim();
    if (
      candidateName === cleanTitle ||
      candidateName.replace(/\s+/g, '') === noSpaceTitle ||
      candidateName.toLowerCase() === lowerClean
    ) {
      return v;
    }
  }

  return '';
}

function parseOrderItemsSafe(rawOrder, fallbackItems = []) {
  if (Array.isArray(rawOrder?.items) && rawOrder.items.length > 0) return rawOrder.items;
  if (rawOrder?.itemsJson) {
    try {
      const j = typeof rawOrder.itemsJson === 'string'
        ? JSON.parse(rawOrder.itemsJson)
        : rawOrder.itemsJson;
      if (Array.isArray(j)) return j;
    } catch (e) {}
  }
  return Array.isArray(fallbackItems) ? fallbackItems : [];
}

function normalizeOrdersList(orders) {
  return (orders || []).map((o) => {
    const parsedItems = parseOrderItemsSafe(o, []);
    const enrichedItems = parsedItems.map((it) => {
      const resolvedImg = extractImageUrl(it) || getOrderItemImageSrc(it);
      return {
        ...it,
        image: resolvedImg,
        imageUrl: resolvedImg
      };
    });
    return {
      ...o,
      memo: o.memo || '',
      items: enrichedItems
    };
  });
}

function mergeServerAndLocalOrders(serverOrders, localOrders) {
  const localMap = new Map((localOrders || []).map((o) => [String(o.orderId), o]));

  return (serverOrders || []).map((sheetOrder) => {
    const localMatch = localMap.get(String(sheetOrder.orderId));
    const parsedItems = parseOrderItemsSafe(sheetOrder, localMatch?.items || []);

    const sheetStatus = String(sheetOrder.status || '').trim();
    const sheetFullCanceled = isFullOrderCanceledStatus(sheetStatus);

    const enrichedItems = parsedItems.map((it, idx) => {
      const localIt = Array.isArray(localMatch?.items) ? localMatch.items[idx] : null;
      const resolvedImg = extractImageUrl(it) || extractImageUrl(localIt) || getOrderItemImageSrc(it);

      const sheetCanceled = isCanceledItemStatus(it, { status: sheetFullCanceled ? '전체취소' : sheetStatus });
      let resolvedItemStatus = it.itemStatus || '';
      if (sheetFullCanceled || sheetCanceled) {
        if (!isCanceledItemStatus({ itemStatus: resolvedItemStatus }, {})) {
          resolvedItemStatus = '취소됨';
        }
      }

      return {
        ...localIt,
        ...it,
        itemStatus: resolvedItemStatus,
        image: resolvedImg,
        imageUrl: resolvedImg
      };
    });

    const activeItems = enrichedItems.filter((it) => !isCanceledItemStatus(it, {}));
    const calcActiveSum = activeItems.reduce(
      (sum, it) => sum + getOrderItemLineTotal(it, activeItems),
      0
    );

    let resolvedStatus = sheetStatus || localMatch?.status || '접수';
    let resolvedTotalPrice =
      sheetOrder.totalPrice !== undefined && sheetOrder.totalPrice !== null
        ? Number(sheetOrder.totalPrice)
        : calcActiveSum;

    if (sheetFullCanceled || (enrichedItems.length > 0 && activeItems.length === 0)) {
      resolvedStatus = '전체취소';
      resolvedTotalPrice = 0;
    } else if (sheetStatus === '부분취소' || enrichedItems.some((it) => isCanceledItemStatus(it, {}))) {
      resolvedStatus = '부분취소';
      resolvedTotalPrice = calcActiveSum;
    }

    const resolvedMemo =
      sheetOrder.memo !== undefined && sheetOrder.memo !== null
        ? String(sheetOrder.memo).trim()
        : String(localMatch?.memo ?? '').trim();

    return {
      ...localMatch,
      ...sheetOrder,
      memo: resolvedMemo,
      status: resolvedStatus,
      totalPrice: resolvedTotalPrice,
      items: enrichedItems
    };
  });
}

async function fetchCustomerOrdersScoped() {
  const uid = String(currentUser?.id || '').trim();
  const phone = normalizePhoneDigits(currentUser?.phone);

  if (!uid && !phone) {
    return [];
  }

  let rows = await fetchOrdersByCustomer({ userId: uid, customerPhone: phone }).catch(() => null);
  if (Array.isArray(rows) && rows.length > 0) {
    return rows;
  }

  if (phone) {
    const byPhone = await fetchOrdersByCustomer({ customerPhone: phone }).catch(() => null);
    if (Array.isArray(byPhone) && byPhone.length > 0) {
      return byPhone;
    }
    if (rows === null) rows = byPhone;
  }

  return rows;
}

async function syncOrdersFromWorkersInBackground() {
  try {
    const remoteOrders = await fetchCustomerOrdersScoped();
    if (!Array.isArray(remoteOrders)) return;

    const localOrders = getLocalOrders();
    if (remoteOrders.length === 0 && localOrders.length > 0) {
      if (mypageFilterState.busyOrderKeys.size === 0 && !mypageFilterState.isModalOpen) {
        renderMyOrders(normalizeOrdersList(localOrders));
      }
      return;
    }

    const merged = mergeServerAndLocalOrders(remoteOrders, localOrders);
    if (mypageFilterState.busyOrderKeys.size > 0 || mypageFilterState.isModalOpen) return;

    commitOrdersState(merged);
  } catch (err) {
    console.warn('Workers 주문 동기화 실패:', err);
  }
}

async function pushOrderUpdateToWorkers(order) {
  if (!order || !order.orderId) return;
  const items = Array.isArray(order.items) ? order.items : [];
  await updateOrderTransaction({
    orderId: order.orderId,
    status: order.status,
    totalPrice: Number(order.totalPrice || 0),
    memo: order.memo || '',
    itemsSummary: formatOrderSummary(items),
    items,
    ...(order.cancelBy ? { cancelBy: order.cancelBy } : {})
  });
}

function ensureMemoEditModal() {
  let el = document.getElementById('mypageMemoEditModal');
  if (el) return el;

  el = document.createElement('div');
  el.id = 'mypageMemoEditModal';
  el.style.cssText = [
    'display:none',
    'position:fixed',
    'inset:0',
    'z-index:999998',
    'background:rgba(24,21,17,0.62)',
    'backdrop-filter:blur(3px)',
    'align-items:center',
    'justify-content:center',
    'padding:18px'
  ].join(';');

  el.innerHTML = `
    <div style="
      background:linear-gradient(180deg, #fffdf9 0%, #faf4e6 100%);
      border:1px solid #e4d8c0;
      border-radius:24px;
      max-width:400px;
      width:100%;
      padding:22px 20px 20px;
      box-shadow:0 24px 54px rgba(24,20,15,0.28);
      color:#1f1b16;
    ">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:6px;">
        <span style="
          display:inline-flex;
          align-items:center;
          padding:4px 10px;
          border-radius:999px;
          background:#f3e8d0;
          border:1px solid #e0cfa9;
          color:#875813;
          font-size:11px;
          font-weight:800;
          letter-spacing:0.04em;
        ">ORDER REQUEST</span>
        <button type="button" id="mypageMemoModalCloseX" aria-label="닫기" style="
          width:32px;
          height:32px;
          border-radius:50%;
          border:1px solid #e4dac7;
          background:#fffdf9;
          color:#5c5349;
          font-size:18px;
          line-height:1;
          cursor:pointer;
        ">×</button>
      </div>

      <div style="font-size:18px;font-weight:800;letter-spacing:-0.02em;color:#1f1b16;margin-bottom:4px;">
        요청사항 남기기
      </div>
      <div id="mypageMemoModalSubtitle" style="font-size:12.5px;color:#786f63;margin-bottom:14px;">
        픽업 시간이나 포장 시 전달할 내용을 편하게 적어주세요.
      </div>

      <div style="position:relative;margin-bottom:16px;">
        <textarea
          id="mypageMemoTextarea"
          rows="4"
          maxlength="200"
          placeholder="예) 5시 30분쯤 픽업할게요 / 봉투 넉넉히 주세요"
          style="
            width:100%;
            box-sizing:border-box;
            border-radius:16px;
            border:1.5px solid #dfd3bc;
            background:#ffffff;
            color:#1f1b16;
            font-size:14px;
            line-height:1.55;
            padding:13px 14px;
            resize:none;
            outline:none;
            font-family:inherit;
            box-shadow:inset 0 1px 3px rgba(0,0,0,0.04);
          "
        ></textarea>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-top:6px;padding:0 2px;">
          <button type="button" id="mypageMemoClearBtn" style="
            border:none;
            background:none;
            padding:2px 4px;
            color:#8a7f70;
            font-size:12px;
            font-weight:700;
            text-decoration:underline;
            cursor:pointer;
          ">내용 지우기</button>
          <span id="mypageMemoCharCount" style="font-size:11.5px;color:#8a7f70;font-weight:600;">0 / 200</span>
        </div>
      </div>

      <div style="display:flex;gap:10px;">
        <button type="button" id="mypageMemoCancelBtn" style="
          flex:1;
          height:46px;
          border-radius:14px;
          border:1px solid #d9ceb9;
          background:#f5f0e6;
          color:#3a332b;
          font-size:14px;
          font-weight:700;
          cursor:pointer;
        ">취소</button>
        <button type="button" id="mypageMemoSaveBtn" style="
          flex:1.4;
          height:46px;
          border-radius:14px;
          border:none;
          background:linear-gradient(135deg, #241f19 0%, #463722 100%);
          color:#fffdf9;
          font-size:14px;
          font-weight:800;
          cursor:pointer;
          box-shadow:0 8px 18px rgba(31,27,22,0.2);
        ">저장하기</button>
      </div>
    </div>
  `;

  document.body.appendChild(el);
  return el;
}

function openMemoEditModal(orderId) {
  const orderKey = String(orderId);
  const existingOrder = findOrderById(orderKey);
  if (!existingOrder) return;

  if (!canCancelOrder(existingOrder)) {
    notifyUser(`'${existingOrder.status}' 상태의 주문은 요청사항을 수정할 수 없습니다.`, 'error');
    return;
  }

  mypageFilterState.isModalOpen = true;
  document.body.classList.add('modal-scroll-locked');

  const modal = ensureMemoEditModal();
  const textarea = document.getElementById('mypageMemoTextarea');
  const charCount = document.getElementById('mypageMemoCharCount');
  const subtitle = document.getElementById('mypageMemoModalSubtitle');
  const clearBtn = document.getElementById('mypageMemoClearBtn');
  const cancelBtn = document.getElementById('mypageMemoCancelBtn');
  const closeX = document.getElementById('mypageMemoModalCloseX');
  const saveBtn = document.getElementById('mypageMemoSaveBtn');

  const { pickupText, deliveryLabel } = getOrderSummaryMetrics(existingOrder);
  if (subtitle) {
    subtitle.textContent = `${RECEIPT_STORE_INFO.storeName} · ${deliveryLabel} (${pickupText})`;
  }

  const initialMemo = String(existingOrder.memo || '').trim();
  if (textarea) {
    textarea.value = initialMemo;
    textarea.onfocus = () => {
      textarea.style.borderColor = '#9a6712';
    };
    textarea.onblur = () => {
      textarea.style.borderColor = '#dfd3bc';
    };
  }

  const updateCounter = () => {
    if (charCount && textarea) {
      charCount.textContent = `${textarea.value.length} / 200`;
    }
  };
  updateCounter();

  modal.style.display = 'flex';
  setTimeout(() => textarea?.focus(), 40);

  let closed = false;
  const closeModal = () => {
    if (closed) return;
    closed = true;
    modal.style.display = 'none';
    mypageFilterState.isModalOpen = false;
    document.body.classList.remove('modal-scroll-locked');
    textarea?.removeEventListener('input', updateCounter);
    clearBtn?.removeEventListener('click', onClear);
    cancelBtn?.removeEventListener('click', onCancel);
    closeX?.removeEventListener('click', onCancel);
    modal.removeEventListener('click', onBackdrop);
    saveBtn?.removeEventListener('click', onSave);
  };

  const onClear = () => {
    if (!textarea) return;
    textarea.value = '';
    updateCounter();
    textarea.focus();
  };

  const onCancel = () => closeModal();

  const onBackdrop = (e) => {
    if (e.target === modal) closeModal();
  };

  const onSave = async () => {
    if (mypageFilterState.busyOrderKeys.has(orderKey)) return;
    const nextMemo = String(textarea?.value ?? '').trim().slice(0, 200);

    mypageFilterState.busyOrderKeys.add(orderKey);
    if (saveBtn) saveBtn.disabled = true;

    const orders = getWorkingOrders();
    const targetOrder = orders.find((o) => String(o.orderId) === orderKey);
    const prevMemo = targetOrder ? targetOrder.memo : '';

    if (targetOrder) {
      targetOrder.memo = nextMemo;
      saveLocalOrders(orders);
      mypageFilterState.allOrdersCache = orders;
    }

    closeModal();
    renderMyOrders(orders);

    try {
      if (targetOrder) {
        await pushOrderUpdateToWorkers(targetOrder);
      }
      notifyUser(nextMemo ? '요청사항이 저장되었습니다.' : '요청사항이 비워졌습니다.', 'success');
    } catch (err) {
      if (targetOrder) {
        targetOrder.memo = prevMemo;
        saveLocalOrders(orders);
        mypageFilterState.allOrdersCache = orders;
      }
      notifyUser(`요청사항 저장 중 문제가 발생했습니다: ${err.message || err}`, 'error');
    } finally {
      mypageFilterState.busyOrderKeys.delete(orderKey);
      if (saveBtn) saveBtn.disabled = false;
      renderMyOrders(orders);
    }
  };

  textarea?.addEventListener('input', updateCounter);
  clearBtn?.addEventListener('click', onClear);
  cancelBtn?.addEventListener('click', onCancel);
  closeX?.addEventListener('click', onCancel);
  modal.addEventListener('click', onBackdrop);
  saveBtn?.addEventListener('click', onSave);
}

function ensureFallbackCancelModal() {
  let el = document.getElementById('autoFallbackCancelModal');
  if (el) return el;

  el = document.createElement('div');
  el.id = 'autoFallbackCancelModal';
  el.style.cssText = [
    'display:none',
    'position:fixed',
    'inset:0',
    'z-index:999999',
    'background:rgba(24,21,17,0.58)',
    'align-items:center',
    'justify-content:center',
    'padding:16px'
  ].join(';');

  el.innerHTML = `
    <div style="background:#fffdf9;border:1px solid #e5dccb;border-radius:20px;max-width:360px;width:100%;padding:22px 20px;box-shadow:0 20px 44px rgba(0,0,0,0.22);text-align:center;">
      <div id="autoFallbackCancelTitle" style="font-size:17px;font-weight:800;color:#1f1b16;margin-bottom:8px;">주문 취소</div>
      <div id="autoFallbackCancelMessage" style="font-size:13.5px;color:#5c5349;line-height:1.55;margin-bottom:18px;white-space:pre-line;">취소 처리하시겠습니까?</div>
      <div style="display:flex;gap:10px;">
        <button type="button" id="autoFallbackCancelNo" style="flex:1;height:44px;border-radius:12px;border:1px solid #d6cbb8;background:#f5f1e8;color:#1f1b16;font-size:14px;font-weight:700;cursor:pointer;">아니오</button>
        <button type="button" id="autoFallbackCancelYes" style="flex:1;height:44px;border-radius:12px;border:none;background:#1f1b16;color:#fff;font-size:14px;font-weight:700;cursor:pointer;">취소하기</button>
      </div>
    </div>
  `;
  document.body.appendChild(el);
  return el;
}

function openCustomCancelModal({ title, message, confirmLabel }) {
  return new Promise((resolve) => {
    mypageFilterState.isModalOpen = true;
    const modal = mypageEls.customCancelModal;
    const hasCustomModal = Boolean(modal && mypageEls.btnCancelModalConfirm);

    if (hasCustomModal) {
      mypageEls.btnCancelModalConfirm.disabled = false;
      if (mypageEls.cancelModalTitle) mypageEls.cancelModalTitle.textContent = title || '주문 취소';
      if (mypageEls.cancelModalMessage) mypageEls.cancelModalMessage.textContent = message || '취소 처리하시겠습니까?';
      mypageEls.btnCancelModalConfirm.textContent = confirmLabel || '취소하기';
      modal.classList.remove('hidden');

      let settled = false;
      const cleanup = (result) => {
        if (settled) return;
        settled = true;
        mypageEls.btnCancelModalConfirm.disabled = true;
        modal.classList.add('hidden');
        mypageFilterState.isModalOpen = false;
        mypageEls.btnCancelModalConfirm.removeEventListener('click', onConfirm);
        mypageEls.btnCancelModalClose?.removeEventListener('click', onClose);
        mypageEls.btnCloseCancelModal?.removeEventListener('click', onClose);
        modal.removeEventListener('click', onBackdrop);
        resolve(result);
      };

      const onConfirm = () => cleanup(true);
      const onClose = () => cleanup(false);
      const onBackdrop = (e) => {
        if (e.target === modal) cleanup(false);
      };

      mypageEls.btnCancelModalConfirm.addEventListener('click', onConfirm);
      mypageEls.btnCancelModalClose?.addEventListener('click', onClose);
      mypageEls.btnCloseCancelModal?.addEventListener('click', onClose);
      modal.addEventListener('click', onBackdrop);
      return;
    }

    const fallbackModal = ensureFallbackCancelModal();
    const titleEl = document.getElementById('autoFallbackCancelTitle');
    const msgEl = document.getElementById('autoFallbackCancelMessage');
    const noBtn = document.getElementById('autoFallbackCancelNo');
    const yesBtn = document.getElementById('autoFallbackCancelYes');

    if (titleEl) titleEl.textContent = title || '주문 취소';
    if (msgEl) msgEl.textContent = message || '취소 처리하시겠습니까?';
    if (yesBtn) {
      yesBtn.textContent = confirmLabel || '취소하기';
      yesBtn.disabled = false;
    }
    fallbackModal.style.display = 'flex';

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (yesBtn) yesBtn.disabled = true;
      fallbackModal.style.display = 'none';
      mypageFilterState.isModalOpen = false;
      yesBtn?.removeEventListener('click', onYes);
      noBtn?.removeEventListener('click', onNo);
      fallbackModal.removeEventListener('click', onBg);
      resolve(result);
    };

    const onYes = () => finish(true);
    const onNo = () => finish(false);
    const onBg = (e) => {
      if (e.target === fallbackModal) finish(false);
    };

    yesBtn?.addEventListener('click', onYes);
    noBtn?.addEventListener('click', onNo);
    fallbackModal.addEventListener('click', onBg);
  });
}

function renderMyInfoModal() {
  if (!currentUser) return;
  if (mypageEls.infoCustomerName) {
    mypageEls.infoCustomerName.textContent = currentUser.name || '단골고객';
  }
  if (mypageEls.infoCustomerPhone) {
    mypageEls.infoCustomerPhone.textContent = currentUser.phone || '-';
  }
  if (mypageEls.infoCustomerAddress) {
    mypageEls.infoCustomerAddress.textContent = currentUser.address || '-';
  }
}

function canCancelOrder(order) {
  const s = String(order?.status || '').trim();
  return !LOCKED_STATUSES.includes(s) && !s.startsWith('취소됨');
}

function getOrderStatusBucket(status) {
  const s = String(status || '').trim();
  if (s === '픽업완료' || s === '완료') return '완료';
  if (isFullOrderCanceledStatus(s)) return '취소';
  return '접수';
}

function normalizePhoneDigits(val) {
  return String(val ?? '').replace(/\D+/g, '');
}

function getUserOrders(allOrders) {
  if (!currentUser) return [];
  const uid = String(currentUser.id || '').trim();
  const uname = String(currentUser.name || '').trim();
  const uphone = normalizePhoneDigits(currentUser.phone);

  return (allOrders || []).filter((order) => {
    const oid = String(order.userId || '').trim();
    const oname = String(order.customerName || '').trim();
    const ophone = normalizePhoneDigits(order.customerPhone || order.phone);
    if (uid && oid && oid === uid) return true;
    if (uphone && ophone && ophone === uphone) return true;
    if (uname && oname && oname === uname) return true;
    return false;
  });
}

function matchesEventDateRange(order) {
  const { startDate, endDate } = mypageFilterState;
  if (!startDate && !endDate) return true;

  const itemDates = Array.isArray(order.items)
    ? order.items.map((it) => String(it.dateId || '').slice(0, 10)).filter(Boolean)
    : [];
  const targetDates = itemDates.length > 0
    ? itemDates
    : [String(order.pickupDate || order.createdAt || '').slice(0, 10)].filter(Boolean);

  return targetDates.some((d) => {
    if (startDate && d < startDate) return false;
    if (endDate && d > endDate) return false;
    return true;
  });
}

function applySearchAndCounts(userOrders) {
  const q = mypageFilterState.searchQuery.trim().toLowerCase();

  const searched = userOrders.filter((order) => {
    if (!matchesEventDateRange(order)) return false;
    if (!q) return true;

    const inOrder = String(order.orderId || '').toLowerCase().includes(q)
      || String(order.memo || '').toLowerCase().includes(q);
    const inItems = Array.isArray(order.items) && order.items.some((item) => {
      return String(item.productTitle || '').toLowerCase().includes(q)
        || getCleanOptionName(item).toLowerCase().includes(q);
    });
    return inOrder || inItems;
  });

  const counts = { 접수: 0, 완료: 0, 취소: 0, 전체: searched.length };
  searched.forEach((order) => {
    const bucket = getOrderStatusBucket(order.status);
    counts[bucket] = (counts[bucket] || 0) + 1;
  });

  Object.entries(counts).forEach(([key, count]) => {
    const el = document.getElementById(`count-${key}`);
    if (el) el.textContent = count;
  });

  document.querySelectorAll('#statusFilterTabs .status-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.status === mypageFilterState.activeTab);
  });

  return searched;
}

function renderPaginationBar(totalCount) {
  if (!mypageEls.orderPagination) return;
  const totalPages = Math.ceil(totalCount / ORDERS_PER_PAGE);
  if (totalPages <= 1) {
    mypageEls.orderPagination.innerHTML = '';
    return;
  }

  mypageEls.orderPagination.innerHTML = Array.from({ length: totalPages }, (_, idx) => {
    const pageNum = idx + 1;
    const active = pageNum === mypageFilterState.currentPage ? 'active' : '';
    return `<button type="button" class="page-btn ${active}" data-page="${pageNum}">${pageNum}</button>`;
  }).join('');
}

function renderMyOrders(allOrders) {
  if (Array.isArray(allOrders)) {
    mypageFilterState.allOrdersCache = allOrders;
  }

  const sourceOrders = Array.isArray(allOrders) ? allOrders : mypageFilterState.allOrdersCache;
  const userOrders = getUserOrders(sourceOrders);

  if (userOrders.length === 0) {
    if (mypageEls.orderPagination) mypageEls.orderPagination.innerHTML = '';
    mypageEls.orderList.innerHTML = `
      <div class="empty-card">
        <p>아직 주문하신 내역이 없습니다.</p>
        <a href="/" class="primary-order-btn full-btn" style="display:flex; align-items:center; justify-content:center; text-decoration:none;">
          오늘의 공구 상품 보러가기
        </a>
      </div>
    `;
    return;
  }

  const searchedOrders = applySearchAndCounts(userOrders);
  const filteredOrders = mypageFilterState.activeTab === '전체'
    ? searchedOrders
    : searchedOrders.filter((order) => getOrderStatusBucket(order.status) === mypageFilterState.activeTab);

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / ORDERS_PER_PAGE));
  if (mypageFilterState.currentPage > totalPages) {
    mypageFilterState.currentPage = 1;
  }

  const startIdx = (mypageFilterState.currentPage - 1) * ORDERS_PER_PAGE;
  const pageOrders = filteredOrders.slice(startIdx, startIdx + ORDERS_PER_PAGE);
  renderPaginationBar(filteredOrders.length);

  if (pageOrders.length === 0) {
    mypageEls.orderList.innerHTML = `
      <div class="empty-card">
        <p>주문 내역이 없습니다.</p>
      </div>
    `;
    return;
  }

  mypageEls.orderList.innerHTML = pageOrders.map((order) => {
    const { isCanceled, activeQtySum, pickupText, deliveryLabel } = getOrderSummaryMetrics(order);
    const isDone = order.status === '픽업완료' || order.status === '완료';
    const cancelable = canCancelOrder(order);
    const safeOrderId = escapeHtml(order.orderId);
    const isOrderBusy = mypageFilterState.busyOrderKeys.has(String(order.orderId));
    const trimmedMemo = String(order.memo || '').trim();

    let badgeClass = 'status-active';
    if (isCanceled) badgeClass = 'status-cancel';
    else if (isDone) badgeClass = 'status-done';

    const itemsHtml = (order.items || []).map((item, idx) => {
      const itemCanceled = isCanceledItemStatus(item, order);
      const itemPrice = getOrderItemLineTotal(item, order.items, order);
      const optionPart = formatOptionSuffix(item);
      const imgSrc = getOrderItemImageSrc(item);
      const safeTitle = escapeHtml(item.productTitle);
      const thumbHtml = imgSrc
        ? `<img src="${escapeHtml(imgSrc)}" alt="${safeTitle}" class="mypage-item-thumb" style="width:56px;height:56px;border-radius:12px;object-fit:cover;flex-shrink:0;" onerror="this.outerHTML='<span class=\\'mypage-item-thumb-placeholder\\'>상품</span>';" />`
        : `<span class="mypage-item-thumb-placeholder">상품</span>`;

      const itemBusy = isOrderBusy || mypageFilterState.busyOrderKeys.has(`${order.orderId}:${idx}`);

      return `
        <div class="mypage-item-row">
          ${thumbHtml}
          <div class="mypage-item-info">
            <div class="mypage-item-title ${itemCanceled ? 'canceled-text' : ''}">
              ${safeTitle}${escapeHtml(optionPart)}
            </div>
            <div class="mypage-item-meta">
              ${item.qty}개 · ${formatWon(itemPrice)}
            </div>
          </div>
          ${
            itemCanceled
              ? `<span class="item-canceled-tag">취소됨</span>`
              : cancelable
              ? `<button type="button" class="item-cancel-btn" data-action="cancel-item" data-order-id="${safeOrderId}" data-item-index="${idx}" ${itemBusy ? 'disabled aria-disabled="true"' : ''}>${itemBusy ? '처리중...' : '취소하기'}</button>`
              : ''
          }
        </div>
      `;
    }).join('');

    const memoRowHtml = cancelable
      ? `
        <div
          role="button"
          tabindex="0"
          data-action="edit-memo"
          data-order-id="${safeOrderId}"
          style="
            margin-top:10px;
            padding:10px 12px;
            border-radius:14px;
            background:#faf5ea;
            border:1px dashed #d8c8a8;
            display:flex;
            align-items:center;
            justify-content:space-between;
            gap:10px;
            cursor:pointer;
          "
        >
          <div style="min-width:0;flex:1;font-size:12.5px;line-height:1.45;color:#4a4136;">
            <span style="font-weight:800;color:#8a5a14;margin-right:6px;">요청사항</span>
            ${
              trimmedMemo
                ? `<span style="color:#1f1b16;font-weight:600;word-break:break-word;">${escapeHtml(trimmedMemo)}</span>`
                : `<span style="color:#8f8577;">요청사항 남기기 (눌러서 입력)</span>`
            }
          </div>
          <span style="
            flex-shrink:0;
            font-size:11.5px;
            font-weight:700;
            color:#785518;
            background:#fffdf9;
            border:1px solid #e2d5bc;
            border-radius:999px;
            padding:4px 9px;
          ">${trimmedMemo ? '수정' : '작성'}</span>
        </div>
      `
      : trimmedMemo
      ? `
        <div style="
          margin-top:10px;
          padding:10px 12px;
          border-radius:14px;
          background:#faf5ea;
          border:1px solid #ece3d2;
          font-size:12.5px;
          line-height:1.45;
          color:#4a4136;
        ">
          <span style="font-weight:800;color:#8a5a14;margin-right:6px;">요청사항</span>
          <span style="color:#1f1b16;font-weight:600;word-break:break-word;">${escapeHtml(trimmedMemo)}</span>
        </div>
      `
      : '';

    const fullCancelBtnHtml = cancelable
      ? `<button type="button" class="full-cancel-btn" data-action="cancel-order" data-order-id="${safeOrderId}" ${isOrderBusy ? 'disabled aria-disabled="true"' : ''}>${isOrderBusy ? '취소 처리 중...' : '전체 주문 취소'}</button>`
      : '';

    return `
      <article class="order-card ${isCanceled ? 'is-canceled' : ''}">
        <div class="order-card-top">
          <strong class="order-store-name">${escapeHtml(RECEIPT_STORE_INFO.storeName)}</strong>
          <div class="order-top-badges">
            <span class="pickup-chip">${deliveryLabel}</span>
            <span class="status-badge ${badgeClass}">${escapeHtml(order.status)}</span>
          </div>
        </div>
        <div class="order-pickup-line">${escapeHtml(pickupText)}</div>

        <div>${itemsHtml}</div>
        ${memoRowHtml}

        <div class="receipt-action-bar">
          <button type="button" class="receipt-action-btn is-primary" data-action="open-receipt" data-order-id="${safeOrderId}">
            영수증 확인
          </button>
          <button type="button" class="receipt-action-btn" data-action="share-kakao" data-order-id="${safeOrderId}">
            카톡으로 보관
          </button>
          <button type="button" class="receipt-action-btn" data-action="save-receipt-img" data-order-id="${safeOrderId}">
            영수증 저장
          </button>
        </div>

        <div class="order-card-bottom">
          <span class="order-total-label">총 ${activeQtySum}개</span>
          <strong class="order-total-val">${formatWon(order.totalPrice)}</strong>
        </div>

        ${fullCancelBtnHtml}
      </article>
    `;
  }).join('');
}

function notifyUser(message, type = 'info') {
  if (typeof window !== 'undefined' && window.UI && typeof window.UI.toast === 'function') {
    window.UI.toast(message, type);
    return;
  }
  if (typeof UI !== 'undefined' && typeof UI.toast === 'function') {
    UI.toast(message, type);
    return;
  }
  console.log(`[${type}] ${message}`);
}

async function handlePartialCancel(orderId, itemIndex) {
  const orderKey = String(orderId);
  const itemKey = `${orderKey}:${itemIndex}`;
  if (mypageFilterState.busyOrderKeys.has(orderKey) || mypageFilterState.busyOrderKeys.has(itemKey)) {
    return;
  }

  const orders = getWorkingOrders();
  const order = orders.find((o) => String(o.orderId) === orderKey);
  if (!order) return;

  if (!canCancelOrder(order)) {
    notifyUser(`'${order.status}' 상태의 주문은 직접 취소할 수 없습니다.`, 'error');
    renderMyOrders(orders);
    return;
  }

  const targetItem = order.items[itemIndex];
  if (!targetItem || isCanceledItemStatus(targetItem, order)) return;

  mypageFilterState.busyOrderKeys.add(itemKey);
  renderMyOrders(orders);

  const itemLabel = `${targetItem.productTitle || '선택 상품'}${formatOptionSuffix(targetItem)} ${targetItem.qty || 1}개`;
  const ok = await openCustomCancelModal({
    title: '상품 취소 확인',
    message: `'${itemLabel}'을(를) 취소하시겠습니까?`,
    confirmLabel: '취소하기'
  });

  if (!ok) {
    mypageFilterState.busyOrderKeys.delete(itemKey);
    renderMyOrders(orders);
    return;
  }

  mypageFilterState.busyOrderKeys.delete(itemKey);
  mypageFilterState.busyOrderKeys.add(orderKey);
  renderMyOrders(orders);

  const prevItemStatus = targetItem.itemStatus;
  const prevCancelBy = targetItem.cancelBy;
  const prevStatus = order.status;
  const prevOrderCancelBy = order.cancelBy;
  const prevTotal = order.totalPrice;

  targetItem.itemStatus = '취소됨';
  targetItem.cancelBy = '고객';

  const activeItems = order.items.filter((it) => !isCanceledItemStatus(it, {}));
  order.totalPrice = activeItems.reduce(
    (sum, it) => sum + getOrderItemLineTotal(it, activeItems),
    0
  );
  order.status = activeItems.length === 0 ? '전체취소' : '부분취소';
  if (activeItems.length === 0) {
    order.cancelBy = '고객';
  }

  try {
    await pushOrderUpdateToWorkers(order);
    notifyStockChanged();
    commitOrdersState(orders);
    notifyUser('선택하신 상품이 취소 되었습니다.', 'success');
  } catch (err) {
    targetItem.itemStatus = prevItemStatus;
    targetItem.cancelBy = prevCancelBy;
    order.status = prevStatus;
    order.cancelBy = prevOrderCancelBy;
    order.totalPrice = prevTotal;
    notifyUser(`취소 처리 중 문제가 발생했습니다: ${err.message || err}`, 'error');
  } finally {
    mypageFilterState.busyOrderKeys.delete(orderKey);
    renderMyOrders(orders);
  }
}

async function handleFullCancel(orderId) {
  const orderKey = String(orderId);
  if (mypageFilterState.busyOrderKeys.has(orderKey)) return;

  const orders = getWorkingOrders();
  const order = orders.find((o) => String(o.orderId) === orderKey);
  if (!order) return;

  if (!canCancelOrder(order)) {
    notifyUser(`'${order.status}' 상태의 주문은 직접 취소할 수 없습니다.`, 'error');
    renderMyOrders(orders);
    return;
  }

  mypageFilterState.busyOrderKeys.add(orderKey);
  renderMyOrders(orders);

  const ok = await openCustomCancelModal({
    title: '전체 주문 취소 확인',
    message: '이 주문의 모든 상품을 전체 취소하시겠습니까?',
    confirmLabel: '전체 취소하기'
  });

  if (!ok) {
    mypageFilterState.busyOrderKeys.delete(orderKey);
    renderMyOrders(orders);
    return;
  }

  const prevStatus = order.status;
  const prevCancelBy = order.cancelBy;
  const prevTotal = order.totalPrice;
  const prevItemStatuses = order.items.map((it) => ({ itemStatus: it.itemStatus, cancelBy: it.cancelBy }));

  order.status = '전체취소';
  order.cancelBy = '고객';
  order.totalPrice = 0;
  order.items.forEach((it) => {
    if (!isCanceledItemStatus(it, {})) {
      it.itemStatus = '취소됨';
      it.cancelBy = '고객';
    }
  });

  try {
    await pushOrderUpdateToWorkers(order);
    notifyStockChanged();
    commitOrdersState(orders);
    notifyUser('주문이 전체 취소 되었습니다.', 'success');
  } catch (err) {
    order.status = prevStatus;
    order.cancelBy = prevCancelBy;
    order.totalPrice = prevTotal;
    order.items.forEach((it, i) => {
      it.itemStatus = prevItemStatuses[i].itemStatus;
      it.cancelBy = prevItemStatuses[i].cancelBy;
    });
    notifyUser(`전체 취소 처리 중 문제가 발생했습니다: ${err.message || err}`, 'error');
  } finally {
    mypageFilterState.busyOrderKeys.delete(orderKey);
    renderMyOrders(orders);
  }
}

function renderOrderListSkeleton() {
  if (!mypageEls.orderList) return;
  mypageEls.orderList.innerHTML = `
    <div style="
      background: linear-gradient(180deg, #fffdf9 0%, #faf5ea 100%);
      border: 1px solid #e7decb;
      border-radius: 22px;
      padding: 24px 18px;
      box-shadow: 0 10px 28px rgba(29, 26, 22, 0.06);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 14px;
    ">
      <div style="
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 12px;
        border-radius: 999px;
        background: #f3ead6;
        border: 1px solid #e3d2af;
        color: #8a5a14;
        font-size: 11px;
        font-weight: 800;
        letter-spacing: 0.06em;
      ">
        <span>✦</span>
        <span>MY ORDER HISTORY</span>
      </div>

      <div style="
        position: relative;
        width: 68px;
        height: 68px;
        display: flex;
        align-items: center;
        justify-content: center;
      ">
        <div style="
          position: absolute;
          inset: 0;
          border-radius: 50%;
          border: 4px solid #ece3d0;
          border-top-color: #9a6712;
          border-right-color: #1d1a16;
          animation: mypageSpinRing 1s linear infinite;
        "></div>
        <div style="
          width: 44px;
          height: 44px;
          border-radius: 50%;
          background: #f5ebd6;
          border: 1px solid #e4d4b2;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 18px;
        ">🧾</div>
      </div>

      <div style="text-align: center;">
        <div style="
          font-size: 17px;
          font-weight: 800;
          color: #1d1a16;
          letter-spacing: -0.02em;
          margin-bottom: 5px;
        ">주문내역과 최신 현황을 불러오고 있습니다</div>
        <div style="
          font-size: 12.5px;
          color: #7c7468;
          line-height: 1.45;
        ">접수·픽업·취소 내역을 실시간으로 확인 중입니다.</div>
      </div>

      <div style="
        width: 100%;
        height: 6px;
        border-radius: 999px;
        background: #ece3d0;
        overflow: hidden;
      ">
        <div style="
          width: 42%;
          height: 100%;
          border-radius: 999px;
          background: linear-gradient(90deg, #1d1a16 0%, #b37b1c 100%);
          animation: mypageBarSlide 1.3s ease-in-out infinite;
        "></div>
      </div>

      <div style="
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 7px 14px;
        border-radius: 999px;
        background: #fcf8ef;
        border: 1px solid #e7d8b7;
        color: #7c5819;
        font-size: 12px;
        font-weight: 700;
      ">
        <span style="
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: #b37b1c;
          display: inline-block;
        "></span>
        <span>잠시만 기다려 주세요 · 최신 내역 반영 중</span>
      </div>

      <div style="width: 100%; display: flex; flex-direction: column; gap: 10px; margin-top: 2px;">
        <div style="
          background: #fffdf9;
          border: 1px solid #ece3d2;
          border-radius: 16px;
          padding: 14px;
          display: flex;
          flex-direction: column;
          gap: 10px;
        ">
          <div style="display: flex; align-items: center; gap: 12px;">
            <div style="width: 52px; height: 52px; border-radius: 12px; background: #efe7d6; flex-shrink: 0; animation: mypagePulse 1.4s ease-in-out infinite;"></div>
            <div style="flex: 1; display: flex; flex-direction: column; gap: 7px;">
              <div style="height: 12px; width: 62%; border-radius: 6px; background: #efe7d6; animation: mypagePulse 1.4s ease-in-out infinite;"></div>
              <div style="height: 12px; width: 84%; border-radius: 6px; background: #f4ede0; animation: mypagePulse 1.4s ease-in-out infinite;"></div>
              <div style="height: 11px; width: 42%; border-radius: 6px; background: #f4ede0; animation: mypagePulse 1.4s ease-in-out infinite;"></div>
            </div>
          </div>
          <div style="height: 24px; width: 100%; border-radius: 10px; background: #f3ece0; animation: mypagePulse 1.4s ease-in-out infinite;"></div>
        </div>

        <div style="
          background: #fffdf9;
          border: 1px solid #ece3d2;
          border-radius: 16px;
          padding: 14px;
          display: flex;
          flex-direction: column;
          gap: 10px;
        ">
          <div style="display: flex; align-items: center; gap: 12px;">
            <div style="width: 52px; height: 52px; border-radius: 12px; background: #efe7d6; flex-shrink: 0; animation: mypagePulse 1.4s ease-in-out infinite;"></div>
            <div style="flex: 1; display: flex; flex-direction: column; gap: 7px;">
              <div style="height: 12px; width: 54%; border-radius: 6px; background: #efe7d6; animation: mypagePulse 1.4s ease-in-out infinite;"></div>
              <div style="height: 12px; width: 78%; border-radius: 6px; background: #f4ede0; animation: mypagePulse 1.4s ease-in-out infinite;"></div>
            </div>
          </div>
          <div style="height: 24px; width: 100%; border-radius: 10px; background: #f3ece0; animation: mypagePulse 1.4s ease-in-out infinite;"></div>
        </div>
      </div>
    </div>
    <style>
      @keyframes mypageSpinRing {
        to { transform: rotate(360deg); }
      }
      @keyframes mypageBarSlide {
        0% { transform: translateX(-60%); }
        50% { transform: translateX(130%); }
        100% { transform: translateX(-60%); }
      }
      @keyframes mypagePulse {
        0%, 100% { opacity: 0.55; }
        50% { opacity: 1; }
      }
    </style>
  `;
}

function initMypage() {
  if (!currentUser) return;
  renderMyInfoModal();
  loadProductImagesFromLocal();

  const localOrders = normalizeOrdersList(getLocalOrders());
  if (localOrders.length > 0) {
    renderMyOrders(localOrders);
  } else {
    renderOrderListSkeleton();
  }

  syncOrdersFromWorkersInBackground();

  mypageEls.receiptPopupModal?.addEventListener('click', () => {
    closeReceiptModal();
  });

  mypageEls.receiptPopupModal?.addEventListener('touchmove', (e) => {
    if (!mypageEls.receiptCaptureBox?.contains(e.target)) {
      e.preventDefault();
    }
  }, { passive: false });

  mypageEls.btnOpenMyInfo?.addEventListener('click', () => {
    renderMyInfoModal();
    mypageEls.myInfoModal?.classList.remove('hidden');
  });

  mypageEls.btnCloseMyInfoTop?.addEventListener('click', () => {
    mypageEls.editCustomerNameBox?.classList.add('hidden');
    mypageEls.myInfoModal?.classList.add('hidden');
  });

  mypageEls.btnCloseMyInfoBottom?.addEventListener('click', () => {
    mypageEls.editCustomerNameBox?.classList.add('hidden');
    mypageEls.myInfoModal?.classList.add('hidden');
  });

  mypageEls.myInfoModal?.addEventListener('click', (e) => {
    if (e.target === mypageEls.myInfoModal) {
      mypageEls.editCustomerNameBox?.classList.add('hidden');
      mypageEls.myInfoModal.classList.add('hidden');
    }
  });

  mypageEls.btnEditCustomerName?.addEventListener('click', () => {
    if (mypageEls.inputEditCustomerName) {
      mypageEls.inputEditCustomerName.value = currentUser?.name || '';
    }
    mypageEls.editCustomerNameBox?.classList.remove('hidden');
    mypageEls.inputEditCustomerName?.focus();
  });

  mypageEls.btnCancelCustomerName?.addEventListener('click', () => {
    mypageEls.editCustomerNameBox?.classList.add('hidden');
  });

  mypageEls.btnSaveCustomerName?.addEventListener('click', () => {
    if (mypageFilterState.busyActions.has('save-name')) return;
    mypageFilterState.busyActions.add('save-name');
    try {
      const nextName = (mypageEls.inputEditCustomerName?.value || '').trim();
      if (!nextName) {
        notifyUser('고객명을 입력해주세요.', 'error');
        mypageEls.inputEditCustomerName?.focus();
        return;
      }

      const updatedUser = { ...currentUser, name: nextName };
      currentUser.name = nextName;
      if (typeof Auth !== 'undefined' && typeof Auth.setUser === 'function') {
        Auth.setUser(updatedUser);
      } else {
        try {
          const saved = JSON.parse(localStorage.getItem('gonggu_user') || '{}');
          localStorage.setItem('gonggu_user', JSON.stringify({ ...saved, name: currentUser.name }));
        } catch (e) {}
      }

      mypageEls.editCustomerNameBox?.classList.add('hidden');
      renderMyInfoModal();
      renderMyOrders();
      notifyUser('고객명이 변경되었습니다.', 'success');
    } finally {
      setTimeout(() => mypageFilterState.busyActions.delete('save-name'), 200);
    }
  });

  mypageEls.btnLogout?.addEventListener('click', async () => {
    if (mypageFilterState.busyActions.has('logout')) return;
    mypageFilterState.busyActions.add('logout');
    if (mypageEls.btnLogout) mypageEls.btnLogout.disabled = true;

    try {
      const uiHelper =
        typeof window !== 'undefined' && window.UI
          ? window.UI
          : typeof UI !== 'undefined'
            ? UI
            : null;

      const confirmed =
        uiHelper && typeof uiHelper.confirm === 'function'
          ? await uiHelper.confirm({
              title: '로그아웃',
              message: '로그아웃 하시겠습니까?',
              confirmText: '로그아웃',
              cancelText: '취소',
              danger: false
            })
          : window.confirm('로그아웃 하시겠습니까?');

      if (confirmed) {
        const authHelper =
          typeof window !== 'undefined' && window.Auth
            ? window.Auth
            : typeof Auth !== 'undefined'
              ? Auth
              : null;

        if (authHelper && typeof authHelper.logout === 'function') {
          authHelper.logout();
        } else {
          localStorage.removeItem('gonggu_user');
          sessionStorage.removeItem('gonggu_pending_kakao');
          location.href = '/login';
        }
      }
    } finally {
      if (mypageEls.btnLogout) mypageEls.btnLogout.disabled = false;
      mypageFilterState.busyActions.delete('logout');
    }
  });

  mypageEls.orderSearchInput?.addEventListener('input', (e) => {
    mypageFilterState.searchQuery = e.target.value;
    mypageFilterState.currentPage = 1;
    renderMyOrders();
  });

  mypageEls.btnToggleDetailSearch?.addEventListener('click', () => {
    const isHidden = mypageEls.detailSearchPanel?.classList.toggle('hidden');
    mypageEls.btnToggleDetailSearch.classList.toggle('active', !isHidden);
  });

  mypageEls.btnFilterToday?.addEventListener('click', () => {
    const today = getTodayYmd();
    if (mypageEls.filterStartDate) mypageEls.filterStartDate.value = today;
    if (mypageEls.filterEndDate) mypageEls.filterEndDate.value = today;
  });

  mypageEls.btnResetDetailSearch?.addEventListener('click', () => {
    mypageFilterState.searchQuery = '';
    mypageFilterState.startDate = '';
    mypageFilterState.endDate = '';
    mypageFilterState.currentPage = 1;
    if (mypageEls.orderSearchInput) mypageEls.orderSearchInput.value = '';
    if (mypageEls.filterStartDate) mypageEls.filterStartDate.value = '';
    if (mypageEls.filterEndDate) mypageEls.filterEndDate.value = '';
    renderMyOrders();
  });

  mypageEls.btnApplyDetailSearch?.addEventListener('click', () => {
    mypageFilterState.startDate = mypageEls.filterStartDate?.value || '';
    mypageFilterState.endDate = mypageEls.filterEndDate?.value || '';
    mypageFilterState.currentPage = 1;
    renderMyOrders();
  });

  mypageEls.statusFilterTabs?.addEventListener('click', (e) => {
    const tab = e.target.closest('.status-tab');
    if (!tab) return;
    mypageFilterState.activeTab = tab.dataset.status;
    mypageFilterState.currentPage = 1;
    renderMyOrders();
  });

  mypageEls.orderPagination?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-page]');
    if (!btn) return;
    mypageFilterState.currentPage = Number(btn.dataset.page) || 1;
    renderMyOrders();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  mypageEls.orderList?.addEventListener('click', (e) => {
    const actionTarget = e.target.closest('[data-action]');
    if (!actionTarget || actionTarget.disabled) return;

    const action = actionTarget.dataset.action;
    const orderId = actionTarget.dataset.orderId;

    if (action === 'edit-memo') {
      openMemoEditModal(orderId);
    } else if (action === 'cancel-item') {
      const itemIndex = Number(actionTarget.dataset.itemIndex);
      handlePartialCancel(orderId, itemIndex);
    } else if (action === 'cancel-order') {
      handleFullCancel(orderId);
    } else if (action === 'open-receipt') {
      openReceiptModal(orderId);
    } else if (action === 'share-kakao') {
      handleShareReceiptToKakao(orderId);
    } else if (action === 'save-receipt-img') {
      handleSaveReceiptImage(orderId);
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initMypage);
} else {
  initMypage();
}