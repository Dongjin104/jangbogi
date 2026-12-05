const currentUser = Auth.requireLogin();

const CAMPAIGN_API_URL = 'https://script.google.com/macros/s/AKfycby1gbK-xkntABPX__yqfG7NmMC_S3s36MtrTkTCGaNWduZ0L0YL6AnXd-oYopg7lFLlnQ/exec';
const CART_STORAGE_KEY = 'gonggu_cart';
const ORDERS_STORAGE_KEY = 'gonggu_orders';

const state = {
  dates: [],
  products: [],
  selectedDateId: '',
  selectedCategory: '전체',
  searchQuery: '',
  compactView: false,
  activeOptionProductId: null,
  cart: {},
  isLoadingCampaigns: true
};

const els = {
  dateTabs: document.getElementById('dateTabs'),
  selectedDateTitle: document.getElementById('selectedDateTitle'),
  pickupSub: document.querySelector('.pickup-sub'),
  categoryTabs: document.getElementById('categoryTabs'),
  productList: document.getElementById('productList'),
  btnViewToggle: document.getElementById('btnViewToggle'),
  searchBar: document.getElementById('searchBar'),
  searchInput: document.getElementById('searchInput'),
  btnOpenSearch: document.getElementById('btnOpenSearch'),
  btnClearSearch: document.getElementById('btnClearSearch'),
  cartBadge: document.getElementById('cartBadge'),
  bottomTotalPrice: document.getElementById('bottomTotalPrice'),
  btnOpenCart: document.getElementById('btnOpenCart'),
  btnGoOrder: document.getElementById('btnGoOrder'),
  btnMyInfo: document.getElementById('btnMyInfo'),
  optionModal: document.getElementById('optionModal'),
  optionModalTitle: document.getElementById('optionModalTitle'),
  optionModalBody: document.getElementById('optionModalBody'),
  btnConfirmOptionModal: document.getElementById('btnConfirmOptionModal'),
  cartModal: document.getElementById('cartModal'),
  cartBody: document.getElementById('cartBody'),
  cartItemCount: document.getElementById('cartItemCount'),
  cartModalTotal: document.getElementById('cartModalTotal'),
  btnModalOrder: document.getElementById('btnModalOrder'),
  detailModal: document.getElementById('detailModal'),
  detailTitle: document.getElementById('detailTitle'),
  detailImage: document.getElementById('detailImage'),
  detailPrice: document.getElementById('detailPrice'),
  detailDate: document.getElementById('detailDate'),
  detailDesc: document.getElementById('detailDesc'),
  infoModal: document.getElementById('infoModal'),
  indexInfoCustomerName: document.getElementById('indexInfoCustomerName'),
  indexInfoCustomerPhone: document.getElementById('indexInfoCustomerPhone'),
  indexInfoCustomerAddress: document.getElementById('indexInfoCustomerAddress'),
  btnIndexEditName: document.getElementById('btnIndexEditName'),
  indexEditNameBox: document.getElementById('indexEditNameBox'),
  indexInputEditName: document.getElementById('indexInputEditName'),
  btnIndexCancelName: document.getElementById('btnIndexCancelName'),
  btnIndexSaveName: document.getElementById('btnIndexSaveName'),
  orderCompleteModal: document.getElementById('orderCompleteModal'),
  completeOrderSub: document.getElementById('completeOrderSub'),
  btnConfirmOrderComplete: document.getElementById('btnConfirmOrderComplete'),
  btnCloseCompleteModal: document.getElementById('btnCloseCompleteModal')
};

function formatWon(num) {
  return `${Number(num || 0).toLocaleString('ko-KR')}원`;
}

function formatDateTabLabel(ymdStr) {
  const m = String(ymdStr || '').match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return ymdStr || '픽업일';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const weeks = ['일', '월', '화', '수', '목', '금', '토'];
  return `${Number(m[2])}/${Number(m[3])} (${weeks[d.getDay()]})`;
}

function formatDateFullText(ymdStr, campaignName) {
  const m = String(ymdStr || '').match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return campaignName || '픽업';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const weeks = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
  return `${Number(m[2])}월 ${Number(m[3])}일 ${weeks[d.getDay()]} 픽업`;
}

function formatEventSubText(ymdStr) {
  const m = String(ymdStr || '').match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const weeks = ['일', '월', '화', '수', '목', '금', '토'];
  return `행사일 ${m[1]}년 ${m[2]}월 ${m[3]}일 (${weeks[d.getDay()]})`;
}

function isSingleDefaultOption(product) {
  return (
    Array.isArray(product?.options) &&
    product.options.length === 1 &&
    String(product.options[0]?.name || '').trim() === '기본 구성'
  );
}

function normalizeCampaignsData(rawCampaigns) {
  const activeCampaigns = (Array.isArray(rawCampaigns) ? rawCampaigns : []).filter((c) => {
    if (!c || typeof c !== 'object') return false;
    if (c.exposed === false) return false;
    const st = String(c.status || 'ACTIVE').toUpperCase();
    return st !== 'HIDDEN' && st !== 'DRAFT' && st !== 'CLOSED' && st !== 'ENDED';
  });

  if (activeCampaigns.length === 0) {
    return { dates: [], products: [] };
  }

  const dates = [];
  const products = [];

  activeCampaigns.forEach((camp, cIdx) => {
    const campId = String(camp.id || camp.campaignId || `camp-${cIdx}`);
    const campName = String(camp.name || '공동구매 행사').trim();
    const rawDate = String(camp.pickupDate || camp.dateId || '').slice(0, 10) || `date-${cIdx}`;

    dates.push({
      id: rawDate,
      label: formatDateTabLabel(rawDate),
      fullText: formatDateFullText(rawDate, campName),
      subText: typeof formatEventSubText === 'function' ? formatEventSubText(rawDate) : `${campName} · ${rawDate}`,
      campaignId: campId,
      campaignName: campName,
      fulfillment: String(camp.fulfillment || 'PICKUP').toUpperCase(),
      minOrder: Boolean(camp.minOrder),
      minOrderAmt: Number(camp.minOrderAmt || 0),
      twoCol: Boolean(camp.twoCol),
      notice: String(camp.notice || '')
    });

    const campProducts = Array.isArray(camp.products) ? camp.products : [];
    campProducts.forEach((p, pIdx) => {
      if (!p || p.hidden) return;
      const pid = String(p.id || p.productId || `${campId}-p-${pIdx}`);
      const basePrice = Number(p.price || 0);
      const unlimited = Boolean(p.unlimitedStock);
      const stockTotal = Number(p.stock || 0);
      const soldCount = Number(p.sold || 0);
      const remainStock = unlimited ? 9999 : Math.max(0, stockTotal - soldCount);
      const isSoldOut = Boolean(p.soldOut) || (!unlimited && remainStock <= 0);

      let options = [];
      if (Array.isArray(p.optionDetails) && p.optionDetails.length > 0) {
        options = p.optionDetails.map((od, oIdx) => {
          const optStock = od.unlimitedStock
            ? 9999
            : (od.stock !== undefined ? Number(od.stock) : remainStock);
          return {
            id: `${pid}__opt${oIdx}`,
            name: String(od.name || od.label || '기본 옵션'),
            price: Number(od.price !== undefined ? od.price : basePrice),
            stock: isSoldOut ? 0 : Math.max(0, optStock),
            unlimitedStock: Boolean(od.unlimitedStock || unlimited)
          };
        });
      } else if (Array.isArray(p.options) && p.options.length > 0) {
        options = p.options.map((opt, oIdx) => {
          if (typeof opt === 'object' && opt !== null) {
            return {
              id: `${pid}__opt${oIdx}`,
              name: String(opt.name || opt.label || '기본 옵션'),
              price: Number(opt.price !== undefined ? opt.price : basePrice),
              stock: isSoldOut ? 0 : Math.max(0, opt.unlimitedStock ? 9999 : (opt.stock !== undefined ? Number(opt.stock) : remainStock)),
              unlimitedStock: Boolean(opt.unlimitedStock || unlimited)
            };
          }
          return {
            id: `${pid}__opt${oIdx}`,
            name: String(opt),
            price: basePrice,
            stock: isSoldOut ? 0 : remainStock,
            unlimitedStock: unlimited
          };
        });
      } else {
        options = [{
          id: `${pid}__opt0`,
          name: '기본 구성',
          price: basePrice,
          stock: isSoldOut ? 0 : remainStock,
          unlimitedStock: unlimited
        }];
      }

      const rawDesc = String(p.detailHtml || p.memo || p.pitch || '');
      const formattedDesc = rawDesc
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(div|p|li|tr|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

      products.push({
        id: pid,
        productId: pid,
        campaignId: campId,
        campaignName: campName,
        dateId: rawDate,
        category: String(p.category || '오늘공구').trim() || '오늘공구',
        title: String(p.name || p.title || '상품명 없음').trim(),
        image: String(p.image || '').trim() || 'https://via.placeholder.com/200x200?text=Gonggu',
        desc: formattedDesc || `${campName} 공동구매 상품입니다.`,
        soldOut: isSoldOut,
        options
      });
    });
  });

  return { dates, products };
}

async function fetchCampaignsAndProducts() {
  state.isLoadingCampaigns = true;
  if (!CAMPAIGN_API_URL) {
    state.dates = [];
    state.products = [];
    state.isLoadingCampaigns = false;
    return;
  }

  try {
    const res = await fetch(`${CAMPAIGN_API_URL}?action=getCampaigns&_t=${Date.now()}`, { cache: 'no-store' });
    const data = await res.json();
    const rawList = Array.isArray(data)
      ? data
      : (Array.isArray(data?.campaigns) ? data.campaigns : (Array.isArray(data?.data) ? data.data : []));

    const normalized = normalizeCampaignsData(rawList);
    state.dates = normalized.dates;
    state.products = normalized.products;
    if (state.dates.length > 0 && !state.dates.some((d) => d.id === state.selectedDateId)) {
      state.selectedDateId = state.dates[0].id;
    } else if (state.dates.length === 0) {
      state.selectedDateId = '';
    }
  } catch (err) {
    console.warn('행사/상품 시트 조회 실패:', err);
    state.dates = [];
    state.products = [];
    state.selectedDateId = '';
  } finally {
    state.isLoadingCampaigns = false;
  }
}

function getDateProducts(dateId) {
  return state.products.filter((p) => p.dateId === dateId);
}

function getFilteredProducts() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.products.filter((p) => {
    const matchDate = q ? true : p.dateId === state.selectedDateId;
    const matchCat = state.selectedCategory === '전체' || p.category === state.selectedCategory;
    const matchQuery = !q || p.title.toLowerCase().includes(q) || p.options.some((o) => o.name.toLowerCase().includes(q));
    return matchDate && matchCat && matchQuery;
  });
}

function renderDateTabs() {
  if (!state.dates.length) {
    els.dateTabs.innerHTML = '';
    els.selectedDateTitle.textContent = '진행 중인 공동구매 일정이 없습니다.';
    if (els.pickupSub) els.pickupSub.textContent = '';
    return;
  }

  els.dateTabs.innerHTML = state.dates.map((d) => {
    const count = getDateProducts(d.id).length;
    const active = d.id === state.selectedDateId && !state.searchQuery.trim() ? 'active' : '';
    return `
      <button type="button" class="date-tab ${active}" data-date-id="${d.id}">
        <span class="d-label">${d.label}</span>
        <span class="d-count">${count}개 상품</span>
      </button>
    `;
  }).join('');

  const current = state.dates.find((d) => d.id === state.selectedDateId);
  if (state.searchQuery.trim()) {
    els.selectedDateTitle.textContent = `"${state.searchQuery.trim()}" 검색 결과`;
    if (els.pickupSub) els.pickupSub.textContent = '';
  } else {
    els.selectedDateTitle.textContent = current ? current.fullText : '';
    if (els.pickupSub) els.pickupSub.textContent = current ? current.subText : '';
  }
}

function renderCategoryTabs() {
  const dateItems = getDateProducts(state.selectedDateId);
  const categories = ['전체', ...new Set(dateItems.map((p) => p.category))];

  if (!categories.includes(state.selectedCategory)) {
    state.selectedCategory = '전체';
  }

  els.categoryTabs.innerHTML = categories.map((cat) => {
    const count = cat === '전체' ? dateItems.length : dateItems.filter((p) => p.category === cat).length;
    const active = cat === state.selectedCategory ? 'active' : '';
    return `
      <button type="button" class="cat-tab ${active}" data-cat="${cat}">
        ${cat} ${count}
      </button>
    `;
  }).join('');
}

function formatStockLabel(optOrProduct, totalStock, unlimited) {
  if (unlimited) return '예약 가능';
  if (totalStock <= 0) return '품절';
  return `${totalStock}개 남았어요!`;
}

function renderProducts() {
  const list = getFilteredProducts();
  els.productList.classList.toggle('compact', state.compactView);

  if (state.isLoadingCampaigns && list.length === 0) {
    els.productList.innerHTML = `
      <div class="catalog-skeleton-wrap" style="
        grid-column: 1 / -1;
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
          <span>TODAY'S GROUP BUY</span>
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
            animation: catalogSpinRing 1s linear infinite;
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
          ">🛒</div>
        </div>

        <div style="text-align: center;">
          <div style="
            font-size: 17px;
            font-weight: 800;
            color: #1d1a16;
            letter-spacing: -0.02em;
            margin-bottom: 5px;
          ">오늘의 공동구매 상품을 불러오고 있습니다</div>
          <div style="
            font-size: 12.5px;
            color: #7c7468;
            line-height: 1.45;
          ">실시간 재고와 오늘의 픽업 일정을 확인 중입니다.</div>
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
            animation: catalogBarSlide 1.3s ease-in-out infinite;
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
          <span>잠시만 기다려 주세요 · 최신 상품 현황 반영 중</span>
        </div>

        <div style="width: 100%; display: flex; flex-direction: column; gap: 10px; margin-top: 2px;">
          <div style="
            background: #fffdf9;
            border: 1px solid #ece3d2;
            border-radius: 16px;
            padding: 14px;
            display: flex;
            align-items: center;
            gap: 12px;
          ">
            <div style="width: 60px; height: 60px; border-radius: 14px; background: #efe7d6; flex-shrink: 0; animation: catalogPulse 1.4s ease-in-out infinite;"></div>
            <div style="flex: 1; display: flex; flex-direction: column; gap: 7px;">
              <div style="height: 12px; width: 58%; border-radius: 6px; background: #efe7d6; animation: catalogPulse 1.4s ease-in-out infinite;"></div>
              <div style="height: 13px; width: 82%; border-radius: 6px; background: #f4ede0; animation: catalogPulse 1.4s ease-in-out infinite;"></div>
              <div style="height: 12px; width: 38%; border-radius: 6px; background: #f4ede0; animation: catalogPulse 1.4s ease-in-out infinite;"></div>
            </div>
          </div>

          <div style="
            background: #fffdf9;
            border: 1px solid #ece3d2;
            border-radius: 16px;
            padding: 14px;
            display: flex;
            align-items: center;
            gap: 12px;
          ">
            <div style="width: 60px; height: 60px; border-radius: 14px; background: #efe7d6; flex-shrink: 0; animation: catalogPulse 1.4s ease-in-out infinite;"></div>
            <div style="flex: 1; display: flex; flex-direction: column; gap: 7px;">
              <div style="height: 12px; width: 50%; border-radius: 6px; background: #efe7d6; animation: catalogPulse 1.4s ease-in-out infinite;"></div>
              <div style="height: 13px; width: 76%; border-radius: 6px; background: #f4ede0; animation: catalogPulse 1.4s ease-in-out infinite;"></div>
              <div style="height: 12px; width: 44%; border-radius: 6px; background: #f4ede0; animation: catalogPulse 1.4s ease-in-out infinite;"></div>
            </div>
          </div>
        </div>
      </div>
      <style>
        @keyframes catalogSpinRing {
          to { transform: rotate(360deg); }
        }
        @keyframes catalogBarSlide {
          0% { transform: translateX(-60%); }
          50% { transform: translateX(130%); }
          100% { transform: translateX(-60%); }
        }
        @keyframes catalogPulse {
          0%, 100% { opacity: 0.55; }
          50% { opacity: 1; }
        }
      </style>
    `;
    return;
  }

  if (list.length === 0) {
    els.productList.innerHTML = `<div class="empty-state">표시할 상품이 없습니다.</div>`;
    return;
  }

  if (state.compactView) {
    els.productList.innerHTML = list.map((product) => {
      const hasUnlimited = product.options.some((o) => o.unlimitedStock) || product.unlimitedStock;
      const totalStock = product.options.reduce((sum, o) => sum + Number(o.stock || 0), 0);
      const minPrice = Math.min(...product.options.map((o) => Number(o.price || 0)));
      const isAllSoldout = !hasUnlimited && totalStock <= 0;
      const selectedQty = product.options.reduce((sum, o) => sum + (state.cart[o.id]?.qty || 0), 0);

      return `
        <article class="product-card grid-card">
          <div class="product-main-row" data-detail-id="${product.id}">
            <img class="product-thumb" src="${product.image}" alt="${product.title}" loading="lazy" />
            <div class="product-info">
              <h3 class="product-title">${product.title}</h3>
              <div class="product-price">${formatWon(minPrice)}</div>
              <div class="product-stock ${isAllSoldout ? 'soldout' : ''}">
                ${isAllSoldout ? '품절' : (hasUnlimited ? '예약 가능' : `${totalStock}개 남았어요!`)}
              </div>
            </div>
          </div>
          ${
            isAllSoldout
              ? `<button type="button" class="option-select-btn is-soldout" disabled>품절</button>`
              : `<button type="button" class="option-select-btn ${selectedQty > 0 ? 'has-qty' : ''}" data-open-options="${product.id}">
                   ${selectedQty > 0 ? `옵션 선택 (${selectedQty}개 담김)` : '옵션 선택'}
                 </button>`
          }
        </article>
      `;
    }).join('');
    return;
  }

  els.productList.innerHTML = list.map((product) => {
    const hasUnlimited = product.options.some((o) => o.unlimitedStock) || product.unlimitedStock;
    const totalStock = product.options.reduce((sum, o) => sum + Number(o.stock || 0), 0);
    const minPrice = Math.min(...product.options.map((o) => Number(o.price || 0)));
    const isAllSoldout = !hasUnlimited && totalStock <= 0;
    const hasMultiPrice = new Set(product.options.map((o) => Number(o.price || 0))).size > 1;

    // 단일 '기본 구성' 상품은 중복 박스를 없애고 큰 수량 조절 바만 표시
    if (isSingleDefaultOption(product)) {
      const opt = product.options[0];
      const qty = state.cart[opt.id]?.qty || 0;
      const optSoldout = isAllSoldout || (!opt.unlimitedStock && Number(opt.stock || 0) <= 0);
      const canPlus = opt.unlimitedStock || qty < Number(opt.stock || 0);

      return `
        <article class="product-card">
          <div class="product-main-row" data-detail-id="${product.id}">
            <img class="product-thumb" src="${product.image}" alt="${product.title}" loading="lazy" />
            <div class="product-info">
              <h3 class="product-title">${product.title}</h3>
              <div class="product-price">${formatWon(minPrice)}</div>
              <div class="product-stock ${optSoldout ? 'soldout' : ''}">
                ${formatStockLabel(product, totalStock, hasUnlimited)}
              </div>
            </div>
          </div>
          <div class="card-quick-qty-bar">
            ${
              optSoldout
                ? `<button type="button" class="option-select-btn is-soldout" disabled>품절</button>`
                : `
                  <div class="qty-control">
                    <button type="button" class="qty-btn" data-action="minus" data-pid="${product.id}" data-oid="${opt.id}" ${qty <= 0 ? 'disabled' : ''}>-</button>
                    <span class="qty-value">${qty}개</span>
                    <button type="button" class="qty-btn" data-action="plus" data-pid="${product.id}" data-oid="${opt.id}" ${!canPlus ? 'disabled' : ''}>+</button>
                  </div>
                `
            }
          </div>
        </article>
      `;
    }

    const optionsHtml = product.options.map((opt) => {
      const qty = state.cart[opt.id]?.qty || 0;
      const optSoldout = !opt.unlimitedStock && Number(opt.stock || 0) <= 0;
      const canPlus = opt.unlimitedStock || qty < Number(opt.stock || 0);

      return `
        <div class="option-row">
          <div>
            <span class="option-name">${opt.name}</span>
            <span class="option-sub">${formatWon(opt.price)}${opt.unlimitedStock ? ' · 예약 가능' : ''}</span>
          </div>
          ${
            optSoldout
              ? `<span class="soldout-pill">품절</span>`
              : `
                <div class="qty-control">
                  <button type="button" class="qty-btn" data-action="minus" data-pid="${product.id}" data-oid="${opt.id}" ${qty <= 0 ? 'disabled' : ''}>-</button>
                  <span class="qty-value">${qty}개</span>
                  <button type="button" class="qty-btn" data-action="plus" data-pid="${product.id}" data-oid="${opt.id}" ${!canPlus ? 'disabled' : ''}>+</button>
                </div>
              `
          }
        </div>
      `;
    }).join('');

    return `
      <article class="product-card">
        <div class="product-main-row" data-detail-id="${product.id}">
          <img class="product-thumb" src="${product.image}" alt="${product.title}" loading="lazy" />
          <div class="product-info">
            <h3 class="product-title">${product.title}</h3>
            <div class="product-price">${formatWon(minPrice)}${hasMultiPrice ? '~' : ''}</div>
            <div class="product-stock ${isAllSoldout ? 'soldout' : ''}">
              ${formatStockLabel(product, totalStock, hasUnlimited)}
            </div>
          </div>
        </div>
        <div class="option-list">${optionsHtml}</div>
      </article>
    `;
  }).join('');
}

function saveCartState() {
  try {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(Object.values(state.cart)));
  } catch (e) {}
}

function updateQty(productId, optionId, delta) {
  const product = state.products.find((p) => p.id === productId);
  const option = product?.options.find((o) => o.id === optionId);
  if (!product || !option) return;

  const currentQty = state.cart[optionId]?.qty || 0;
  const nextQty = currentQty + delta;
  const maxStock = option.unlimitedStock ? 9999 : Number(option.stock || 0);

  if (nextQty <= 0) {
    delete state.cart[optionId];
  } else if (nextQty <= maxStock) {
    state.cart[optionId] = {
      productId: product.productId || product.id,
      campaignId: product.campaignId || '',
      campaignName: product.campaignName || '',
      productTitle: product.title,
      dateId: product.dateId,
      optionId: option.id,
      optionName: option.name,
      price: option.price,
      qty: nextQty,
      maxStock
    };
  }

  saveCartState();
  renderProducts();
  updateBottomBar();
  if (!els.optionModal.classList.contains('hidden') && state.activeOptionProductId === productId) {
    renderOptionModal();
  }
  if (!els.cartModal.classList.contains('hidden')) {
    renderCartModal();
  }
}

function openOptionModal(productId) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;

  state.activeOptionProductId = productId;
  els.optionModalTitle.textContent = product.title;
  renderOptionModal();
  els.optionModal.classList.remove('hidden');
}

function renderOptionModal() {
  const product = state.products.find((p) => p.id === state.activeOptionProductId);
  if (!product || !els.optionModalBody) return;

  els.optionModalBody.innerHTML = product.options.map((opt) => {
    const qty = state.cart[opt.id]?.qty || 0;
    const optSoldout = !opt.unlimitedStock && Number(opt.stock || 0) <= 0;
    const canPlus = opt.unlimitedStock || qty < Number(opt.stock || 0);
    return `
      <div class="option-row">
        <div>
          <span class="option-name">${opt.name}</span>
          <span class="option-sub">${formatWon(opt.price)} ${optSoldout ? '(품절)' : (opt.unlimitedStock ? '(예약 가능)' : `(재고: ${opt.stock}개)`)}</span>
        </div>
        ${
          optSoldout
            ? `<span class="soldout-pill">품절</span>`
            : `
              <div class="qty-control">
                <button type="button" class="qty-btn" data-action="minus" data-pid="${product.id}" data-oid="${opt.id}" ${qty <= 0 ? 'disabled' : ''}>-</button>
                <span class="qty-value">${qty}개</span>
                <button type="button" class="qty-btn" data-action="plus" data-pid="${product.id}" data-oid="${opt.id}" ${!canPlus ? 'disabled' : ''}>+</button>
              </div>
            `
        }
      </div>
    `;
  }).join('');
}

const VIEW_ICONS = {
  grid: `
    <svg class="view-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="2" />
      <rect x="14" y="3.5" width="6.5" height="6.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="2" />
      <rect x="3.5" y="14" width="6.5" height="6.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="2" />
      <rect x="14" y="14" width="6.5" height="6.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="2" />
    </svg>
  `,
  list: `
    <svg class="view-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <line x1="4" y1="6" x2="20" y2="6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
      <line x1="4" y1="12" x2="20" y2="12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
      <line x1="4" y1="18" x2="20" y2="18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
    </svg>
  `
};

function syncViewToggleButton() {
  if (!els.btnViewToggle) return;
  const label = state.compactView ? '1열 목록보기로 전환' : '2열 카드보기로 전환';
  els.btnViewToggle.innerHTML = state.compactView ? VIEW_ICONS.list : VIEW_ICONS.grid;
  els.btnViewToggle.title = label;
  els.btnViewToggle.setAttribute('aria-label', label);
  els.btnViewToggle.classList.toggle('is-grid', state.compactView);
}

function getCartSummary() {
  const items = Object.values(state.cart);
  const totalQty = items.reduce((sum, item) => sum + item.qty, 0);
  const totalPrice = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  return { items, totalQty, totalPrice };
}

function loadCartState() {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return;

    const restored = {};
    parsed.forEach((item) => {
      if (!item || !item.optionId) return;
      const product = state.products.find((p) => p.id === item.productId || p.productId === item.productId);
      const option = product?.options.find((o) => o.id === item.optionId);
      const maxStock = option
        ? (option.unlimitedStock ? 9999 : Number(option.stock || 0))
        : Number(item.maxStock || item.qty || 0);
      const safeQty = Math.min(Number(item.qty || 0), maxStock);

      if (safeQty > 0) {
        restored[item.optionId] = {
          productId: product?.productId || item.productId,
          campaignId: product?.campaignId || item.campaignId || '',
          campaignName: product?.campaignName || item.campaignName || '',
          productTitle: product?.title || item.productTitle,
          dateId: product?.dateId || item.dateId,
          optionId: item.optionId,
          optionName: option?.name || item.optionName,
          price: Number(option?.price ?? item.price ?? 0),
          qty: safeQty,
          maxStock
        };
      }
    });
    state.cart = restored;
  } catch (e) {
    state.cart = {};
  }
}

function updateBottomBar() {
  const { totalQty, totalPrice } = getCartSummary();
  els.cartBadge.textContent = totalQty;
  els.bottomTotalPrice.textContent = formatWon(totalPrice);
}

function openDetailModal(productId) {
  const product = state.products.find((p) => p.id === productId);
  const dateObj = state.dates.find((d) => d.id === product?.dateId);
  if (!product) return;

  const minPrice = Math.min(...product.options.map((o) => Number(o.price || 0)));
  els.detailTitle.textContent = product.title;
  els.detailImage.src = product.image;
  els.detailImage.alt = product.title;
  els.detailPrice.textContent = `${formatWon(minPrice)}~`;
  els.detailDate.textContent = dateObj ? `${dateObj.fullText} (${dateObj.subText})` : (product.dateId || '');
  els.detailDesc.textContent = product.desc;
  els.detailModal.classList.remove('hidden');
}

function renderCartModal() {
  const { items, totalQty, totalPrice } = getCartSummary();
  els.cartItemCount.textContent = totalQty;
  els.cartModalTotal.textContent = formatWon(totalPrice);

  if (items.length === 0) {
    els.cartBody.innerHTML = `<div class="empty-state">담은 상품이 없습니다.<br />원하시는 상품의 + 버튼을 눌러 담아주세요.</div>`;
    return;
  }

  els.cartBody.innerHTML = items.map((item) => `
    <div class="cart-item-box">
      <div>
        <div class="cart-item-title">${item.productTitle}</div>
        <div class="cart-item-sub">${item.optionName} · ${formatWon(item.price * item.qty)}</div>
      </div>
      <div class="qty-control">
        <button type="button" class="qty-btn" data-action="minus" data-pid="${item.productId}" data-oid="${item.optionId}">-</button>
        <span class="qty-value">${item.qty}개</span>
        <button type="button" class="qty-btn" data-action="plus" data-pid="${item.productId}" data-oid="${item.optionId}" ${item.qty >= item.maxStock ? 'disabled' : ''}>+</button>
      </div>
    </div>
  `).join('');
}

function saveCompletedOrderLocal(orderObj) {
  try {
    const raw = localStorage.getItem(ORDERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(parsed) ? parsed : [];
    list.unshift(orderObj);
    localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(list));
  } catch (e) {
    console.error('로컬 주문 저장 오류:', e);
  }
}

async function handleGoOrder() {
  const { items, totalQty, totalPrice } = getCartSummary();
  if (totalQty < 1) {
    await openCustomPopup({
      title: '안내',
      message: '1개 이상 상품을 담아주셔야 주문할 수 있어요.',
      confirmText: '확인'
    });
    return;
  }

  const firstItem = items[0] || {};
  const matchedDateObj =
    state.dates.find((d) => firstItem.campaignId && d.campaignId === firstItem.campaignId) ||
    state.dates.find((d) => d.id === (firstItem.dateId || state.selectedDateId));

  const minOrderEnabled = Boolean(matchedDateObj?.minOrder);
  const minOrderAmt = Number(matchedDateObj?.minOrderAmt || 0);
  const fulfillment = String(matchedDateObj?.fulfillment || 'PICKUP').toUpperCase();

  if (minOrderEnabled && minOrderAmt > 0 && fulfillment !== 'DELIVERY' && totalPrice < minOrderAmt) {
    const diffAmt = minOrderAmt - totalPrice;
    await openCustomPopup({
      title: '최소주문 금액 안내',
      message: `이 행사의 최소주문 금액은 ${formatWon(minOrderAmt)}입니다.\n현재 담은 금액은 ${formatWon(totalPrice)}이며, ${formatWon(diffAmt)} 더 담으셔야 예약할 수 있어요.`,
      confirmText: '확인'
    });
    return;
  }

  const customerName = currentUser?.name || '단골고객';
  const customerPhone = currentUser?.phone || '';
  const now = new Date();
  const orderId = `ORD-${now.getFullYear().toString().slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;

  const newOrder = {
    orderId,
    userId: currentUser?.id || customerName,
    customerName,
    customerPhone,
    campaignId: firstItem.campaignId || matchedDateObj?.campaignId || '',
    campaignName: firstItem.campaignName || matchedDateObj?.campaignName || '',
    pickupDate: firstItem.dateId || state.selectedDateId || '',
    deliveryType: 'pickup',
    address: '',
    memo: '',
    status: '주문접수',
    createdAt: now.toISOString(),
    totalPrice,
    items: items.map((item) => ({
      ...item,
      itemStatus: '주문접수'
    }))
  };

  if (els.btnGoOrder) {
    els.btnGoOrder.disabled = true;
    els.btnGoOrder.textContent = '주문 접수 중...';
  }
  if (els.btnModalOrder) {
    els.btnModalOrder.disabled = true;
  }

  try {
    if (typeof submitOrderToSheet === 'function') {
      await submitOrderToSheet(newOrder);
    }
    saveCompletedOrderLocal(newOrder);
    state.cart = {};
    localStorage.removeItem(CART_STORAGE_KEY);
    els.cartModal?.classList.add('hidden');
    els.optionModal?.classList.add('hidden');
    await fetchCampaignsAndProducts();
    renderDateTabs();
    renderCategoryTabs();
    renderProducts();
    updateBottomBar();

    if (els.completeOrderSub) {
      els.completeOrderSub.textContent = `주문번호 ${orderId} · 총 ${formatWon(totalPrice)}`;
    }
    els.orderCompleteModal?.classList.remove('hidden');
  } catch (err) {
    console.error('바로 주문 접수 오류:', err);
    await fetchCampaignsAndProducts();
    loadCartState();
    renderDateTabs();
    renderCategoryTabs();
    renderProducts();
    updateBottomBar();

    await openCustomPopup({
      title: '주문 안내',
      message: err.message || '주문 처리 중 문제가 발생했습니다. 남은 재고를 확인해 주세요.',
      confirmText: '확인'
    });
  } finally {
    if (els.btnGoOrder) {
      els.btnGoOrder.disabled = false;
      els.btnGoOrder.innerHTML = `주문하기 (<span id="bottomTotalPrice">${formatWon(getCartSummary().totalPrice)}</span>)`;
      els.bottomTotalPrice = document.getElementById('bottomTotalPrice');
    }
    if (els.btnModalOrder) {
      els.btnModalOrder.disabled = false;
    }
  }
}

function openCustomPopup({ title = '안내', message = '', confirmText = '확인', cancelText = '' }) {
  return new Promise((resolve) => {
    const modal = document.getElementById('customPopupModal');
    const titleEl = document.getElementById('customPopupTitle');
    const msgEl = document.getElementById('customPopupMessage');
    const footerEl = document.getElementById('customPopupFooter');
    const confirmBtn = document.getElementById('btnCustomPopupConfirm');
    const closeTopBtn = document.getElementById('btnCloseCustomPopupTop');

    if (!modal || !confirmBtn || !msgEl) {
      resolve(true);
      return;
    }

    if (titleEl) titleEl.textContent = title;
    msgEl.textContent = message;
    confirmBtn.textContent = confirmText;

    let cancelBtn = document.getElementById('btnCustomPopupCancel');
    if (cancelText) {
      if (footerEl) footerEl.style.gridTemplateColumns = '1fr 1fr';
      if (!cancelBtn && footerEl) {
        cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.id = 'btnCustomPopupCancel';
        cancelBtn.className = 'btn-cancel-close';
        footerEl.insertBefore(cancelBtn, confirmBtn);
      }
      if (cancelBtn) {
        cancelBtn.textContent = cancelText;
        cancelBtn.classList.remove('hidden');
      }
    } else {
      if (footerEl) footerEl.style.gridTemplateColumns = '1fr';
      if (cancelBtn) cancelBtn.classList.add('hidden');
    }

    modal.classList.remove('hidden');

    const cleanup = (result) => {
      modal.classList.add('hidden');
      confirmBtn.removeEventListener('click', onConfirm);
      cancelBtn?.removeEventListener('click', onCancel);
      closeTopBtn?.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      resolve(result);
    };

    const onConfirm = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBackdrop = (e) => {
      if (e.target === modal) cleanup(false);
    };

    confirmBtn.addEventListener('click', onConfirm);
    cancelBtn?.addEventListener('click', onCancel);
    closeTopBtn?.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
  });
}

function bindEvents() {
  els.dateTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.date-tab');
    if (!btn) return;
    state.searchQuery = '';
    els.searchInput.value = '';
    state.selectedDateId = btn.dataset.dateId;
    renderDateTabs();
    renderCategoryTabs();
    renderProducts();
  });

  els.categoryTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.cat-tab');
    if (!btn) return;
    state.selectedCategory = btn.dataset.cat;
    renderCategoryTabs();
    renderProducts();
  });

  els.btnViewToggle.addEventListener('click', () => {
    state.compactView = !state.compactView;
    syncViewToggleButton();
    renderProducts();
  });

  els.btnConfirmOptionModal?.addEventListener('click', () => {
    els.optionModal?.classList.add('hidden');
  });

  document.addEventListener('click', (e) => {
    const optionBtn = e.target.closest('[data-open-options]');
    if (optionBtn) {
      openOptionModal(optionBtn.dataset.openOptions);
      return;
    }

    const qtyBtn = e.target.closest('.qty-btn');
    if (qtyBtn) {
      const delta = qtyBtn.dataset.action === 'plus' ? 1 : -1;
      updateQty(qtyBtn.dataset.pid, qtyBtn.dataset.oid, delta);
      return;
    }

    const detailTrigger = e.target.closest('.product-main-row');
    if (detailTrigger) {
      openDetailModal(detailTrigger.dataset.detailId);
      return;
    }

    const closeBtn = e.target.closest('[data-close]');
    if (closeBtn) {
      document.getElementById(closeBtn.dataset.close)?.classList.add('hidden');
    }
  });

  els.btnOpenSearch.addEventListener('click', () => {
    els.searchBar.classList.remove('hidden');
    els.searchInput.focus();
  });

  els.btnClearSearch.addEventListener('click', () => {
    state.searchQuery = '';
    els.searchInput.value = '';
    els.searchBar.classList.add('hidden');
    renderDateTabs();
    renderCategoryTabs();
    renderProducts();
  });

  els.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderDateTabs();
    renderProducts();
  });

  els.btnOpenCart.addEventListener('click', () => {
    renderCartModal();
    els.cartModal.classList.remove('hidden');
  });

  els.btnMyInfo.addEventListener('click', () => {
    const user = (typeof currentUser !== 'undefined' && currentUser) || {};
    if (els.indexInfoCustomerName) {
      els.indexInfoCustomerName.textContent = user.name || '단골고객';
    }
    if (els.indexInfoCustomerPhone) {
      els.indexInfoCustomerPhone.textContent = user.phone || '-';
    }
    if (els.indexInfoCustomerAddress) {
      els.indexInfoCustomerAddress.textContent = user.address || '-';
    }
    els.indexEditNameBox?.classList.add('hidden');
    els.infoModal.classList.remove('hidden');
  });

  els.btnIndexEditName?.addEventListener('click', () => {
    const user = (typeof currentUser !== 'undefined' && currentUser) || {};
    if (els.indexInputEditName) {
      els.indexInputEditName.value = user.name || '';
    }
    els.indexEditNameBox?.classList.remove('hidden');
    els.indexInputEditName?.focus();
  });

  els.btnIndexCancelName?.addEventListener('click', () => {
    els.indexEditNameBox?.classList.add('hidden');
  });

  els.btnIndexSaveName?.addEventListener('click', () => {
    const nextName = (els.indexInputEditName?.value || '').trim();
    if (!nextName) return;
    if (typeof currentUser !== 'undefined' && currentUser) {
      currentUser.name = nextName;
    }
    try {
      const saved = JSON.parse(localStorage.getItem('gonggu_user') || '{}');
      localStorage.setItem('gonggu_user', JSON.stringify({ ...saved, name: nextName }));
    } catch (e) {}
    if (els.indexInfoCustomerName) {
      els.indexInfoCustomerName.textContent = nextName;
    }
    els.indexEditNameBox?.classList.add('hidden');
  });

  els.btnGoOrder.addEventListener('click', handleGoOrder);
  els.btnModalOrder.addEventListener('click', handleGoOrder);

  els.btnConfirmOrderComplete?.addEventListener('click', () => {
    location.href = 'mypage.html';
  });

  els.btnCloseCompleteModal?.addEventListener('click', () => {
    location.href = 'mypage.html';
  });
}

(async function initStorefront() {
  bindEvents();
  syncViewToggleButton();
  renderDateTabs();
  renderCategoryTabs();
  renderProducts();
  updateBottomBar();

  await fetchCampaignsAndProducts();
  loadCartState();
  renderDateTabs();
  renderCategoryTabs();
  renderProducts();
  updateBottomBar();
})();