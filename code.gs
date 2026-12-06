const SHEET_NAME_ORDERS = 'orders';
const SHEET_NAME_ADMIN_USERS = 'admin_users';
const SHEET_NAME_CAMPAIGNS = 'campaigns';
const SHEET_NAME_CAMPAIGN_PRODUCTS = 'campaign_products';
const SHEET_NAME_LIVE_CONFIRMED = 'live_confirmed_orders';

const KAKAO_REST_API_KEY = 'efc3848cbf8f3b13459cd0e773107535';
const KAKAO_CLIENT_SECRET = 'NEoy7XBY6bVOafQSoykUvMPWWqmFbt7Z';

const ORDER_HEADERS = [
  'orderId',
  'createdAt',
  'customerName',
  'customerPhone',
  'userId',
  'status',
  'totalPrice',
  'memo',
  'itemsSummary',
  'itemsJson',
  'campaignId',
  'campaignName',
  'pickupDate',
  'deliveryType',
  'paymentType'
];

const ADMIN_USER_HEADERS = [
  'adminId',
  'passwordHash',
  'name',
  'phone',
  'status',
  'createdAt',
  'lastLoginAt',
  'memo'
];

const CAMPAIGN_HEADERS = [
  'campaignId',
  'name',
  'pickupDate',
  'status',
  'exposed',
  'manualOrder',
  'fulfillment',
  'twoCol',
  'minOrder',
  'minOrderAmt',
  'chatOrder',
  'showSheet',
  'showStock',
  'showSold',
  'notice',
  'updatedAt'
];

const CAMPAIGN_PRODUCT_HEADERS = [
  'productId',
  'campaignId',
  'name',
  'category',
  'price',
  'stock',
  'unlimitedStock',
  'sold',
  'pending',
  'hidden',
  'soldOut',
  'image',
  'optionsJson',
  'optionDetailsJson',
  'quantityDiscountsJson',
  'promosJson',
  'maxOrderQty',
  'taxType',
  'pitch',
  'memo',
  'detailHtml',
  'sortOrder',
  'updatedAt'
];

const ORDER_STATUSES = Object.freeze({
  RECEIVED: '주문접수',
  PREP: '준비',
  PICKED_UP: '픽업완료',
  PARTIAL_CANCEL: '부분취소',
  FULL_CANCEL: '전체취소'
});

const CANCELED_ITEM_STATUSES = Object.freeze(['취소됨', '고객취소', '매장취소']);

function jsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function nowKstString_() {
  return Utilities.formatDate(
    new Date(),
    Session.getScriptTimeZone() || 'Asia/Seoul',
    'yyyy-MM-dd HH:mm:ss'
  );
}

function toBool_(v, fallback = false) {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'boolean') return v;
  const s = String(v).trim().toLowerCase();
  if (['true', '1', 'y', 'yes', 'on'].includes(s)) return true;
  if (['false', '0', 'n', 'no', 'off'].includes(s)) return false;
  return fallback;
}

function safeJsonParse_(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch (err) {
    return fallback;
  }
}

function hashPassword_(rawPassword) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(rawPassword || ''),
    Utilities.Charset.UTF_8
  );
  return bytes.map((b) => {
    const v = b < 0 ? b + 256 : b;
    return v.toString(16).padStart(2, '0');
  }).join('');
}

function getOrCreateSheet_(sheetName, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
  } else {
    const lastCol = Math.max(sheet.getLastColumn(), headers.length);
    const firstRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    let missingAdded = false;
    headers.forEach((h, idx) => {
      if (!String(firstRow[idx] || '').trim() && !firstRow.includes(h)) {
        sheet.getRange(1, idx + 1).setValue(h);
        missingAdded = true;
      }
    });
    if (missingAdded) SpreadsheetApp.flush();
  }
  return sheet;
}

function getHeaderMap_(sheet, defaultHeaders) {
  const lastCol = Math.max(sheet.getLastColumn(), defaultHeaders.length);
  const headerRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const map = {};
  headerRow.forEach((colName, idx) => {
    const key = String(colName || '').trim();
    if (key) map[key] = idx;
  });
  defaultHeaders.forEach((key, idx) => {
    if (map[key] === undefined) map[key] = idx;
  });
  return map;
}

function getAdminUsersSheet_() {
  return getOrCreateSheet_(SHEET_NAME_ADMIN_USERS, ADMIN_USER_HEADERS);
}

function getAdminHeaderMap_(sheet) {
  return getHeaderMap_(sheet, ADMIN_USER_HEADERS);
}

function verifyAdminLogin(data) {
  const inputId = String((data && data.adminId) || '').trim();
  const inputPw = String((data && data.password) || '');

  if (!inputId || !inputPw) {
    return { ok: false, message: '아이디와 비밀번호를 입력해 주세요.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const sheet = getAdminUsersSheet_();
    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) {
      return { ok: false, message: '등록된 관리자 계정이 없습니다.' };
    }

    const colMap = getAdminHeaderMap_(sheet);
    const lastCol = Math.max(sheet.getLastColumn(), ADMIN_USER_HEADERS.length);
    const range = sheet.getRange(2, 1, lastRow - 1, lastCol);
    const values = range.getValues();
    const inputHash = hashPassword_(inputPw);

    for (let i = 0; i < values.length; i++) {
      const row = values[i];
      const rowId = String(row[colMap.adminId] || '').trim();
      if (rowId !== inputId) continue;

      const rowIndex = i + 2;
      const storedPw = String(row[colMap.passwordHash] || '').trim();
      const status = String(row[colMap.status] || '').trim();
      const name = String(row[colMap.name] || '').trim() || rowId;
      const phone = String(row[colMap.phone] || '').trim();

      const isHexHash = /^[a-f0-9]{64}$/i.test(storedPw);
      const passwordMatched = isHexHash
        ? storedPw.toLowerCase() === inputHash.toLowerCase()
        : storedPw === inputPw;

      if (!passwordMatched) {
        return { ok: false, message: '아이디 또는 비밀번호가 일치하지 않습니다.' };
      }

      if (status !== '승인') {
        return {
          ok: false,
          message: status === '정지'
            ? '정지된 관리자 계정입니다. 관리자에게 문의해 주세요.'
            : '승인 대기 중인 관리자 계정입니다.'
        };
      }

      if (!isHexHash && colMap.passwordHash !== undefined) {
        sheet.getRange(rowIndex, colMap.passwordHash + 1).setValue(inputHash);
      }

      const loginTime = nowKstString_();
      if (!String(row[colMap.createdAt] || '').trim() && colMap.createdAt !== undefined) {
        sheet.getRange(rowIndex, colMap.createdAt + 1).setValue(loginTime);
      }
      if (colMap.lastLoginAt !== undefined) {
        sheet.getRange(rowIndex, colMap.lastLoginAt + 1).setValue(loginTime);
      }

      const token = Utilities.base64EncodeWebSafe(
        Utilities.computeDigest(
          Utilities.DigestAlgorithm.SHA_256,
          `${rowId}|${loginTime}|${ScriptApp.getScriptId()}`,
          Utilities.Charset.UTF_8
        )
      );

      return {
        ok: true,
        admin: {
          adminId: rowId,
          name,
          phone,
          status,
          lastLoginAt: loginTime,
          token
        }
      };
    }

    return { ok: false, message: '아이디 또는 비밀번호가 일치하지 않습니다.' };
  } finally {
    lock.releaseLock();
  }
}

function getOrdersSheet() {
  return getOrCreateSheet_(SHEET_NAME_ORDERS, ORDER_HEADERS);
}

function getHeaderIndexMap(sheet) {
  return getHeaderMap_(sheet, ORDER_HEADERS);
}

function isCanceledItem(item) {
  return Boolean(item && CANCELED_ITEM_STATUSES.includes(String(item.itemStatus || '').trim()));
}

function isOrderCanceledStatus_(status) {
  const st = String(status || '').trim();
  return st === '전체취소' || st === '취소' || st.startsWith('취소됨');
}

function formatSummary(items) {
  if (!Array.isArray(items) || items.length === 0) return '';
  return items.map((it) => {
    const title = it.productTitle || it.name || '상품';
    const opt = it.optionName ? `(${it.optionName})` : '';
    const qty = Number(it.qty || 0);
    const statusTag = isCanceledItem(it) ? ' [취소됨]' : '';
    return `${title}${opt} x ${qty}개${statusTag}`;
  }).join(', ');
}

function parseItemsJson(rawJson) {
  const parsed = safeJsonParse_(rawJson, []);
  return Array.isArray(parsed) ? parsed : [];
}

function buildOrderObjectFromRow(row, colMap) {
  const getVal = (key, fallback = '') => {
    const idx = colMap[key];
    return idx !== undefined && idx < row.length ? row[idx] : fallback;
  };

  const items = parseItemsJson(getVal('itemsJson', '[]'));

  return {
    orderId: String(getVal('orderId', '') || ''),
    createdAt: String(getVal('createdAt', '') || ''),
    customerName: String(getVal('customerName', '') || ''),
    customerPhone: String(getVal('customerPhone', '') || ''),
    userId: String(getVal('userId', '') || ''),
    status: String(getVal('status', ORDER_STATUSES.RECEIVED) || ORDER_STATUSES.RECEIVED),
    totalPrice: Number(getVal('totalPrice', 0) || 0),
    memo: String(getVal('memo', '') || ''),
    itemsSummary: String(getVal('itemsSummary', '') || ''),
    campaignId: String(getVal('campaignId', '') || ''),
    campaignName: String(getVal('campaignName', '') || ''),
    pickupDate: String(getVal('pickupDate', '') || ''),
    deliveryType: String(getVal('deliveryType', 'pickup') || 'pickup'),
    paymentType: String(getVal('paymentType', '오프라인 결제') || '오프라인 결제'),
    items
  };
}

function readAllOrders() {
  const sheet = getOrdersSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const colMap = getHeaderIndexMap(sheet);
  const lastCol = Math.max(sheet.getLastColumn(), ORDER_HEADERS.length);
  const values = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  const orders = [];

  for (let i = 0; i < values.length; i++) {
    const order = buildOrderObjectFromRow(values[i], colMap);
    if (!order.orderId) continue;
    orders.push(order);
  }

  return orders.reverse();
}

function buildProductObjectFromRow_(row, colMap) {
  const getVal = (key, fallback = '') => {
    const idx = colMap[key];
    return idx !== undefined && idx < row.length ? row[idx] : fallback;
  };
  const unlimitedStock = toBool_(getVal('unlimitedStock', false), false);
  const stock = Number(getVal('stock', 0) || 0);
  const sold = Number(getVal('sold', 0) || 0);
  const hidden = toBool_(getVal('hidden', false), false);
  const manualSoldOut = toBool_(getVal('soldOut', false), false);
  const soldOut = manualSoldOut || (!unlimitedStock && Math.max(0, stock - sold) <= 0);

  return {
    id: String(getVal('productId', '') || ''),
    productId: String(getVal('productId', '') || ''),
    campaignId: String(getVal('campaignId', '') || ''),
    name: String(getVal('name', '') || ''),
    category: String(getVal('category', '오늘공구') || '오늘공구'),
    price: Number(getVal('price', 0) || 0),
    stock,
    unlimitedStock,
    sold,
    pending: Number(getVal('pending', 0) || 0),
    hidden,
    soldOut,
    image: String(getVal('image', '') || ''),
    options: safeJsonParse_(getVal('optionsJson', '[]'), []),
    optionDetails: safeJsonParse_(getVal('optionDetailsJson', '[]'), []),
    quantityDiscounts: safeJsonParse_(getVal('quantityDiscountsJson', '[]'), []),
    promos: safeJsonParse_(getVal('promosJson', '[]'), []),
    maxOrderQty: getVal('maxOrderQty', '') === '' ? null : Number(getVal('maxOrderQty', 0)),
    taxType: String(getVal('taxType', 'TAXABLE') || 'TAXABLE'),
    pitch: String(getVal('pitch', '') || ''),
    memo: String(getVal('memo', '') || ''),
    detailHtml: String(getVal('detailHtml', '') || ''),
    sortOrder: Number(getVal('sortOrder', 0) || 0),
    updatedAt: String(getVal('updatedAt', '') || '')
  };
}

function readAllCampaignsWithProducts_() {
  const campSheet = getOrCreateSheet_(SHEET_NAME_CAMPAIGNS, CAMPAIGN_HEADERS);
  const prodSheet = getOrCreateSheet_(SHEET_NAME_CAMPAIGN_PRODUCTS, CAMPAIGN_PRODUCT_HEADERS);

  const campMap = getHeaderMap_(campSheet, CAMPAIGN_HEADERS);
  const prodMap = getHeaderMap_(prodSheet, CAMPAIGN_PRODUCT_HEADERS);

  const productsByCampaign = {};
  const prodLastRow = prodSheet.getLastRow();
  if (prodLastRow > 1) {
    const prodLastCol = Math.max(prodSheet.getLastColumn(), CAMPAIGN_PRODUCT_HEADERS.length);
    const prodRows = prodSheet.getRange(2, 1, prodLastRow - 1, prodLastCol).getValues();
    prodRows.forEach((r) => {
      const p = buildProductObjectFromRow_(r, prodMap);
      if (!p.id || !p.campaignId) return;
      if (!productsByCampaign[p.campaignId]) productsByCampaign[p.campaignId] = [];
      productsByCampaign[p.campaignId].push(p);
    });
    Object.keys(productsByCampaign).forEach((cid) => {
      productsByCampaign[cid].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
    });
  }

  const campaigns = [];
  const campLastRow = campSheet.getLastRow();
  if (campLastRow > 1) {
    const campLastCol = Math.max(campSheet.getLastColumn(), CAMPAIGN_HEADERS.length);
    const campRows = campSheet.getRange(2, 1, campLastRow - 1, campLastCol).getValues();
    campRows.forEach((r) => {
      const cid = String(r[campMap.campaignId] || '').trim();
      if (!cid) return;
      const rawDate = r[campMap.pickupDate];
      const formattedDate = (rawDate instanceof Date)
        ? Utilities.formatDate(rawDate, 'Asia/Seoul', 'yyyy-MM-dd')
        : String(rawDate || '').slice(0, 10).trim();

      campaigns.push({
        id: cid,
        campaignId: cid,
        name: String(r[campMap.name] || '').trim(),
        pickupDate: formattedDate,
        status: String(r[campMap.status] || 'ACTIVE').trim(),
        exposed: toBool_(r[campMap.exposed], true),
        manualOrder: Number(r[campMap.manualOrder] || 0),
        fulfillment: String(r[campMap.fulfillment] || 'PICKUP').trim(),
        twoCol: toBool_(r[campMap.twoCol], false),
        minOrder: toBool_(r[campMap.minOrder], false),
        minOrderAmt: Number(r[campMap.minOrderAmt] || 0),
        chatOrder: toBool_(r[campMap.chatOrder], false),
        showSheet: toBool_(r[campMap.showSheet], true),
        showStock: toBool_(r[campMap.showStock], true),
        showSold: toBool_(r[campMap.showSold], false),
        notice: String(r[campMap.notice] || ''),
        updatedAt: String(r[campMap.updatedAt] || ''),
        products: productsByCampaign[cid] || []
      });
    });
  }

  campaigns.sort((a, b) => {
    if ((a.manualOrder || 0) !== (b.manualOrder || 0)) {
      return (a.manualOrder || 0) - (b.manualOrder || 0);
    }
    return String(b.pickupDate || '').localeCompare(String(a.pickupDate || ''));
  });

  return campaigns;
}

function saveCampaign_(data) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const src = (data && typeof data.campaign === 'object' && data.campaign !== null)
      ? { ...data, ...data.campaign }
      : (data || {});

    const sheet = getOrCreateSheet_(SHEET_NAME_CAMPAIGNS, CAMPAIGN_HEADERS);
    const colMap = getHeaderMap_(sheet, CAMPAIGN_HEADERS);
    const lastCol = Math.max(sheet.getLastColumn(), CAMPAIGN_HEADERS.length);
    const campaignId = String((src.campaignId || src.id) || `c-${Date.now()}`).trim();
    const nowStr = nowKstString_();

    const rawPickup = src.pickupDate || src.dateId || '';
    const pickupDate = (rawPickup instanceof Date)
      ? Utilities.formatDate(rawPickup, 'Asia/Seoul', 'yyyy-MM-dd')
      : String(rawPickup).slice(0, 10).trim();

    const record = {
      campaignId,
      name: String(src.name || src.title || '').trim(),
      pickupDate,
      status: String(src.status || 'ACTIVE').trim(),
      exposed: toBool_(src.exposed, true),
      manualOrder: Number(src.manualOrder || 0),
      fulfillment: String(src.fulfillment || 'PICKUP').trim(),
      twoCol: toBool_(src.twoCol, false),
      minOrder: toBool_(src.minOrder, false),
      minOrderAmt: Number(src.minOrderAmt || 0),
      chatOrder: toBool_(src.chatOrder, false),
      showSheet: toBool_(src.showSheet, true),
      showStock: toBool_(src.showStock, true),
      showSold: toBool_(src.showSold, false),
      notice: String(src.notice || ''),
      updatedAt: nowStr
    };

    if (!record.name || !record.pickupDate) {
      throw new Error('행사명과 수령일(pickupDate)은 필수입니다.');
    }

    const lastRow = sheet.getLastRow();
    let targetRow = -1;
    if (lastRow > 1) {
      const vals = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
      for (let i = 0; i < vals.length; i++) {
        if (String(vals[i][colMap.campaignId] || '').trim() === campaignId) {
          targetRow = i + 2;
          break;
        }
      }
    }

    const rowArr = new Array(lastCol).fill('');
    CAMPAIGN_HEADERS.forEach((key) => {
      if (colMap[key] !== undefined) rowArr[colMap[key]] = record[key];
    });

    if (targetRow > 0) {
      sheet.getRange(targetRow, 1, 1, lastCol).setValues([rowArr]);
    } else {
      sheet.appendRow(rowArr);
    }

    if (Array.isArray(src.products)) {
      replaceCampaignProductsInternal_(campaignId, src.products);
    }

    return { ...record, id: campaignId };
  } finally {
    lock.releaseLock();
  }
}

function replaceCampaignProductsInternal_(campaignId, productsList) {
  const prodSheet = getOrCreateSheet_(SHEET_NAME_CAMPAIGN_PRODUCTS, CAMPAIGN_PRODUCT_HEADERS);
  const colMap = getHeaderMap_(prodSheet, CAMPAIGN_PRODUCT_HEADERS);
  const lastCol = Math.max(prodSheet.getLastColumn(), CAMPAIGN_PRODUCT_HEADERS.length);
  const lastRow = prodSheet.getLastRow();
  const keptRows = [];

  if (lastRow > 1) {
    const existing = prodSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    existing.forEach((r) => {
      const cid = String(r[colMap.campaignId] || '').trim();
      if (cid !== campaignId) {
        keptRows.push(r);
      }
    });
  }

  const nowStr = nowKstString_();
  (productsList || []).forEach((p, idx) => {
    const pid = String(p.id || p.productId || `p-${Date.now()}-${idx}`).trim();
    const rowArr = new Array(lastCol).fill('');
    const obj = {
      productId: pid,
      campaignId,
      name: String(p.name || '').trim(),
      category: String(p.category || '오늘공구').trim(),
      price: Number(p.price || 0),
      stock: Number(p.stock || 0),
      unlimitedStock: toBool_(p.unlimitedStock, false),
      sold: Number(p.sold || 0),
      pending: Number(p.pending || 0),
      hidden: toBool_(p.hidden, false),
      soldOut: toBool_(p.soldOut, false),
      image: String(p.image || ''),
      optionsJson: JSON.stringify(Array.isArray(p.options) ? p.options : []),
      optionDetailsJson: JSON.stringify(Array.isArray(p.optionDetails) ? p.optionDetails : []),
      quantityDiscountsJson: JSON.stringify(Array.isArray(p.quantityDiscounts) ? p.quantityDiscounts : []),
      promosJson: JSON.stringify(Array.isArray(p.promos) ? p.promos : []),
      maxOrderQty: p.maxOrderQty === null || p.maxOrderQty === undefined ? '' : Number(p.maxOrderQty),
      taxType: String(p.taxType || 'TAXABLE'),
      pitch: String(p.pitch || ''),
      memo: String(p.memo || ''),
      detailHtml: String(p.detailHtml || ''),
      sortOrder: idx,
      updatedAt: nowStr
    };
    CAMPAIGN_PRODUCT_HEADERS.forEach((key) => {
      if (colMap[key] !== undefined) rowArr[colMap[key]] = obj[key];
    });
    keptRows.push(rowArr);
  });

  if (lastRow > 1) {
    prodSheet.getRange(2, 1, lastRow - 1, lastCol).clearContent();
  }
  if (keptRows.length > 0) {
    prodSheet.getRange(2, 1, keptRows.length, lastCol).setValues(keptRows);
  }
}

function saveCampaignProduct_(data) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const prodSrc = (data && typeof data.product === 'object' && data.product !== null)
      ? { ...data, ...data.product }
      : (data || {});

    const campaignId = String((prodSrc.campaignId || (data && data.campaignId)) || '').trim();
    if (!campaignId) throw new Error('campaignId가 필요합니다.');

    const prodSheet = getOrCreateSheet_(SHEET_NAME_CAMPAIGN_PRODUCTS, CAMPAIGN_PRODUCT_HEADERS);
    const colMap = getHeaderMap_(prodSheet, CAMPAIGN_PRODUCT_HEADERS);
    const lastCol = Math.max(prodSheet.getLastColumn(), CAMPAIGN_PRODUCT_HEADERS.length);
    const pid = String((prodSrc.productId || prodSrc.id) || `p-${Date.now()}`).trim();
    const nowStr = nowKstString_();

    const obj = {
      productId: pid,
      campaignId,
      name: String(prodSrc.name || prodSrc.title || '').trim(),
      category: String(prodSrc.category || '오늘공구').trim(),
      price: Number(prodSrc.price || 0),
      stock: Number(prodSrc.stock || 0),
      unlimitedStock: toBool_(prodSrc.unlimitedStock, false),
      sold: Number(prodSrc.sold || 0),
      pending: Number(prodSrc.pending || 0),
      hidden: toBool_(prodSrc.hidden, false),
      soldOut: toBool_(prodSrc.soldOut, false),
      image: String(prodSrc.image || ''),
      optionsJson: JSON.stringify(Array.isArray(prodSrc.options) ? prodSrc.options : []),
      optionDetailsJson: JSON.stringify(Array.isArray(prodSrc.optionDetails) ? prodSrc.optionDetails : []),
      quantityDiscountsJson: JSON.stringify(Array.isArray(prodSrc.quantityDiscounts) ? prodSrc.quantityDiscounts : []),
      promosJson: JSON.stringify(Array.isArray(prodSrc.promos) ? prodSrc.promos : []),
      maxOrderQty: (prodSrc.maxOrderQty !== null && prodSrc.maxOrderQty !== undefined && prodSrc.maxOrderQty !== '')
        ? Number(prodSrc.maxOrderQty)
        : '',
      taxType: String(prodSrc.taxType || 'TAXABLE'),
      pitch: String(prodSrc.pitch || ''),
      memo: String(prodSrc.memo || ''),
      detailHtml: String(prodSrc.detailHtml || ''),
      sortOrder: Number(prodSrc.sortOrder || 0),
      updatedAt: nowStr
    };

    const lastRow = prodSheet.getLastRow();
    let targetRow = -1;
    if (lastRow > 1) {
      const vals = prodSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
      for (let i = 0; i < vals.length; i++) {
        if (String(vals[i][colMap.productId] || '').trim() === pid) {
          targetRow = i + 2;
          break;
        }
      }
    }

    const rowArr = new Array(lastCol).fill('');
    CAMPAIGN_PRODUCT_HEADERS.forEach((key) => {
      if (colMap[key] !== undefined) rowArr[colMap[key]] = obj[key];
    });

    if (targetRow > 0) {
      prodSheet.getRange(targetRow, 1, 1, lastCol).setValues([rowArr]);
    } else {
      prodSheet.appendRow(rowArr);
    }

    return { ...obj, id: pid };
  } finally {
    lock.releaseLock();
  }
}

function deleteCampaign_(data) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const campaignId = String((data && (data.campaignId || data.id)) || '').trim();
    if (!campaignId) throw new Error('campaignId가 필요합니다.');

    const campSheet = getOrCreateSheet_(SHEET_NAME_CAMPAIGNS, CAMPAIGN_HEADERS);
    const campMap = getHeaderMap_(campSheet, CAMPAIGN_HEADERS);
    const campLastCol = Math.max(campSheet.getLastColumn(), CAMPAIGN_HEADERS.length);
    const campLastRow = campSheet.getLastRow();
    if (campLastRow > 1) {
      const vals = campSheet.getRange(2, 1, campLastRow - 1, campLastCol).getValues();
      for (let i = vals.length - 1; i >= 0; i--) {
        if (String(vals[i][campMap.campaignId] || '').trim() === campaignId) {
          campSheet.deleteRow(i + 2);
        }
      }
    }

    const prodSheet = getOrCreateSheet_(SHEET_NAME_CAMPAIGN_PRODUCTS, CAMPAIGN_PRODUCT_HEADERS);
    const prodMap = getHeaderMap_(prodSheet, CAMPAIGN_PRODUCT_HEADERS);
    const prodLastCol = Math.max(prodSheet.getLastColumn(), CAMPAIGN_PRODUCT_HEADERS.length);
    const prodLastRow = prodSheet.getLastRow();
    if (prodLastRow > 1) {
      const pVals = prodSheet.getRange(2, 1, prodLastRow - 1, prodLastCol).getValues();
      for (let i = pVals.length - 1; i >= 0; i--) {
        if (String(pVals[i][prodMap.campaignId] || '').trim() === campaignId) {
          prodSheet.deleteRow(i + 2);
        }
      }
    }

    return { deletedCampaignId: campaignId };
  } finally {
    lock.releaseLock();
  }
}

function deleteCampaignProducts_(data) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ids = Array.isArray(data && data.productIds)
      ? data.productIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    if (!ids.length) return { deletedCount: 0 };

    const idSet = new Set(ids);
    const prodSheet = getOrCreateSheet_(SHEET_NAME_CAMPAIGN_PRODUCTS, CAMPAIGN_PRODUCT_HEADERS);
    const colMap = getHeaderMap_(prodSheet, CAMPAIGN_PRODUCT_HEADERS);
    const lastCol = Math.max(prodSheet.getLastColumn(), CAMPAIGN_PRODUCT_HEADERS.length);
    const lastRow = prodSheet.getLastRow();
    let deletedCount = 0;

    if (lastRow > 1) {
      const vals = prodSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
      for (let i = vals.length - 1; i >= 0; i--) {
        const pid = String(vals[i][colMap.productId] || '').trim();
        if (idSet.has(pid)) {
          prodSheet.deleteRow(i + 2);
          deletedCount += 1;
        }
      }
    }
    return { deletedCount };
  } finally {
    lock.releaseLock();
  }
}

function applyProductSoldDelta_(prodSheet, colMap, lastCol, productId, campaignId, productName, deltaSold) {
  if (!deltaSold) return { matched: false };
  const lastRow = prodSheet.getLastRow();
  if (lastRow <= 1) return { matched: false };

  const range = prodSheet.getRange(2, 1, lastRow - 1, lastCol);
  const values = range.getValues();

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const rowPid = String(row[colMap.productId] || '').trim();
    const rowCid = String(row[colMap.campaignId] || '').trim();
    const rowName = String(row[colMap.name] || '').trim();

    const matchedById = productId && rowPid === productId;
    const matchedByNameInCamp = !productId && productName && rowName === productName && (!campaignId || rowCid === campaignId);

    if (!matchedById && !matchedByNameInCamp) continue;

    const unlimited = toBool_(row[colMap.unlimitedStock], false);
    const curStock = Number(row[colMap.stock] || 0);
    const curSold = Number(row[colMap.sold] || 0);
    const nextSold = Math.max(0, curSold + deltaSold);

    if (!unlimited && deltaSold > 0) {
      const available = Math.max(0, curStock - curSold);
      if (available < deltaSold) {
        throw new Error(`'${rowName || productName || '상품'}' 재고가 부족합니다. (남은 재고: ${available}개, 요청: ${deltaSold}개)`);
      }
    }

    const rowIndex = i + 2;
    prodSheet.getRange(rowIndex, colMap.sold + 1).setValue(nextSold);
    if (!unlimited) {
      const remainAfter = Math.max(0, curStock - nextSold);
      if (colMap.soldOut !== undefined) {
        prodSheet.getRange(rowIndex, colMap.soldOut + 1).setValue(remainAfter <= 0);
      }
    }
    if (colMap.updatedAt !== undefined) {
      prodSheet.getRange(rowIndex, colMap.updatedAt + 1).setValue(nowKstString_());
    }

    return { matched: true, productId: rowPid, nextSold };
  }

  return { matched: false };
}

function createOrder(data) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const items = Array.isArray(data.items) ? data.items : [];
    const fallbackCampaignId = String(data.campaignId || (items[0] && items[0].campaignId) || '').trim();
    const fallbackCampaignName = String(data.campaignName || (items[0] && items[0].campaignName) || '').trim();
    const fallbackPickupDate = String(data.pickupDate || (items[0] && items[0].dateId) || '').trim();

    const prodSheet = getOrCreateSheet_(SHEET_NAME_CAMPAIGN_PRODUCTS, CAMPAIGN_PRODUCT_HEADERS);
    const prodMap = getHeaderMap_(prodSheet, CAMPAIGN_PRODUCT_HEADERS);
    const prodLastCol = Math.max(prodSheet.getLastColumn(), CAMPAIGN_PRODUCT_HEADERS.length);

    items.forEach((it) => {
      if (isCanceledItem(it)) return;
      const qty = Math.max(0, Number(it.qty || 0));
      if (qty <= 0) return;
      const pid = String(it.productId || it.id || '').trim();
      const cid = String(it.campaignId || fallbackCampaignId || '').trim();
      const pname = String(it.productTitle || it.name || '').trim();
      applyProductSoldDelta_(prodSheet, prodMap, prodLastCol, pid, cid, pname, qty);
    });

    const sheet = getOrdersSheet();
    const colMap = getHeaderIndexMap(sheet);

    const orderObj = {
      orderId: String(data.orderId || `ORD-${Date.now()}`),
      createdAt: String(data.createdAt || new Date().toISOString()),
      customerName: String(data.customerName || ''),
      customerPhone: String(data.customerPhone || ''),
      userId: String(data.userId || ''),
      status: String(data.status || ORDER_STATUSES.RECEIVED),
      totalPrice: Number(data.totalPrice || 0),
      memo: String(data.memo || ''),
      itemsSummary: data.itemsSummary ? String(data.itemsSummary) : formatSummary(items),
      campaignId: fallbackCampaignId,
      campaignName: fallbackCampaignName,
      pickupDate: fallbackPickupDate,
      deliveryType: String(data.deliveryType || 'pickup'),
      paymentType: String(data.paymentType || '오프라인 결제'),
      items
    };

    const lastCol = Math.max(sheet.getLastColumn(), ORDER_HEADERS.length);
    const newRow = new Array(lastCol).fill('');

    ORDER_HEADERS.forEach((key) => {
      if (colMap[key] === undefined) return;
      if (key === 'itemsJson') {
        newRow[colMap[key]] = JSON.stringify(orderObj.items);
      } else {
        newRow[colMap[key]] = orderObj[key];
      }
    });

    sheet.appendRow(newRow);
    return orderObj;
  } finally {
    lock.releaseLock();
  }
}

function updateOrder(data) {
  const targetId = String(data.orderId || '').trim();
  if (!targetId) {
    throw new Error('orderId가 필요합니다.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const sheet = getOrdersSheet();
    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) {
      throw new Error('주문을 찾을 수 없습니다.');
    }

    const colMap = getHeaderIndexMap(sheet);
    const idIdx = colMap.orderId;
    const lastCol = Math.max(sheet.getLastColumn(), ORDER_HEADERS.length);
    const range = sheet.getRange(2, 1, lastRow - 1, lastCol);
    const values = range.getValues();

    for (let i = 0; i < values.length; i++) {
      const row = values[i];
      if (String(row[idIdx] || '').trim() !== targetId) continue;

      const rowIndex = i + 2;
      const existing = buildOrderObjectFromRow(row, colMap);

      const nextStatus = data.status !== undefined ? String(data.status) : existing.status;
      const nextTotal = data.totalPrice !== undefined ? Number(data.totalPrice) : existing.totalPrice;
      const nextMemo = data.memo !== undefined ? String(data.memo) : existing.memo;
      const nextItems = Array.isArray(data.items) ? data.items : existing.items;
      const nextItemsJson = Array.isArray(data.items)
        ? JSON.stringify(nextItems)
        : String(row[colMap.itemsJson] || '[]');
      const nextSummary = data.itemsSummary !== undefined
        ? String(data.itemsSummary)
        : (Array.isArray(data.items) ? formatSummary(nextItems) : existing.itemsSummary);

      const wasOrderCanceled = isOrderCanceledStatus_(existing.status);
      const isNowOrderCanceled = isOrderCanceledStatus_(nextStatus);

      const getActiveQtyByKey = (orderItems, isWholeCanceled) => {
        const map = {};
        if (isWholeCanceled || !Array.isArray(orderItems)) return map;
        orderItems.forEach((it) => {
          if (isCanceledItem(it)) return;
          const qty = Math.max(0, Number(it.qty || 0));
          if (qty <= 0) return;
          const pid = String(it.productId || it.id || '').trim();
          const pname = String(it.productTitle || it.name || '').trim();
          const cid = String(it.campaignId || existing.campaignId || '').trim();
          const key = pid ? `ID::${pid}` : `NAME::${cid}::${pname}`;
          if (!map[key]) {
            map[key] = { productId: pid, campaignId: cid, productName: pname, qty: 0 };
          }
          map[key].qty += qty;
        });
        return map;
      };

      const prevQtyMap = getActiveQtyByKey(existing.items, wasOrderCanceled);
      const nextQtyMap = getActiveQtyByKey(nextItems, isNowOrderCanceled);
      const allKeys = new Set([...Object.keys(prevQtyMap), ...Object.keys(nextQtyMap)]);

      const prodSheet = getOrCreateSheet_(SHEET_NAME_CAMPAIGN_PRODUCTS, CAMPAIGN_PRODUCT_HEADERS);
      const prodMap = getHeaderMap_(prodSheet, CAMPAIGN_PRODUCT_HEADERS);
      const prodLastCol = Math.max(prodSheet.getLastColumn(), CAMPAIGN_PRODUCT_HEADERS.length);

      allKeys.forEach((k) => {
        const prevEntry = prevQtyMap[k] || { productId: '', campaignId: existing.campaignId, productName: '', qty: 0 };
        const nextEntry = nextQtyMap[k] || { productId: '', campaignId: existing.campaignId, productName: '', qty: 0 };
        const diffSold = nextEntry.qty - prevEntry.qty;
        if (diffSold !== 0) {
          applyProductSoldDelta_(
            prodSheet,
            prodMap,
            prodLastCol,
            nextEntry.productId || prevEntry.productId,
            nextEntry.campaignId || prevEntry.campaignId,
            nextEntry.productName || prevEntry.productName,
            diffSold
          );
        }
      });

      const updates = {
        status: nextStatus,
        totalPrice: nextTotal,
        memo: nextMemo,
        itemsSummary: nextSummary,
        itemsJson: nextItemsJson
      };

      Object.entries(updates).forEach(([key, val]) => {
        if (colMap[key] !== undefined) {
          sheet.getRange(rowIndex, colMap[key] + 1).setValue(val);
        }
      });

      return {
        orderId: targetId,
        status: nextStatus,
        totalPrice: nextTotal,
        memo: nextMemo,
        itemsSummary: nextSummary,
        items: nextItems
      };
    }

    throw new Error('해당 주문을 찾을 수 없습니다.');
  } finally {
    lock.releaseLock();
  }
}

function getLiveConfirmedSheet_() {
  return getOrCreateSheet_(SHEET_NAME_LIVE_CONFIRMED, ['orderId', 'confirmedAt']);
}

function handleGetLiveConfirmed_() {
  const sh = getLiveConfirmedSheet_();
  const values = sh.getDataRange().getValues();
  const ids = [];
  for (let i = 1; i < values.length; i++) {
    const id = String(values[i][0] || '').trim();
    if (id) ids.push(id);
  }
  return { ok: true, confirmedIds: Array.from(new Set(ids)) };
}

function handleMarkLiveConfirmed_(orderIds) {
  const list = Array.isArray(orderIds)
    ? orderIds.map((x) => String(x || '').trim()).filter(Boolean)
    : [];
  const sh = getLiveConfirmedSheet_();
  const values = sh.getDataRange().getValues();
  const existing = new Set();
  for (let i = 1; i < values.length; i++) {
    const id = String(values[i][0] || '').trim();
    if (id) existing.add(id);
  }
  const nowStr = nowKstString_();
  list.forEach((id) => {
    if (!existing.has(id)) {
      sh.appendRow([id, nowStr]);
      existing.add(id);
    }
  });
  return { ok: true, confirmedIds: Array.from(existing) };
}

function exchangeKakaoCode_(data) {
  const code = String((data && data.code) || '').trim();
  const redirectUri = String(
    (data && data.redirectUri) || 'https://jangbogi-vhsk.onrender.com/login'
  ).trim();

  if (!code) {
    return { ok: false, message: '카카오 인가코드(code)가 없습니다.' };
  }

  const payload = {
    grant_type: 'authorization_code',
    client_id: KAKAO_REST_API_KEY,
    redirect_uri: redirectUri,
    code: code
  };
  if (KAKAO_CLIENT_SECRET) {
    payload.client_secret = KAKAO_CLIENT_SECRET;
  }

  const tokenRes = UrlFetchApp.fetch('https://kauth.kakao.com/oauth/token', {
    method: 'post',
    payload: payload,
    muteHttpExceptions: true
  });

  const tokenStatus = tokenRes.getResponseCode();
  const tokenText = tokenRes.getContentText() || '{}';
  let tokenJson = {};
  try {
    tokenJson = JSON.parse(tokenText);
  } catch (e) {
    tokenJson = {};
  }

  if (tokenStatus >= 400 || !tokenJson.access_token) {
    return {
      ok: false,
      stage: 'token',
      status: tokenStatus,
      message: tokenJson.error_description || tokenJson.error || '카카오 토큰 발급 실패',
      raw: tokenText
    };
  }

  const userRes = UrlFetchApp.fetch('https://kapi.kakao.com/v2/user/me', {
    method: 'get',
    headers: {
      Authorization: `Bearer ${tokenJson.access_token}`
    },
    muteHttpExceptions: true
  });

  const userStatus = userRes.getResponseCode();
  const userText = userRes.getContentText() || '{}';
  let userJson = {};
  try {
    userJson = JSON.parse(userText);
  } catch (e) {
    userJson = {};
  }

  if (userStatus >= 400 || !userJson.id) {
    return {
      ok: false,
      stage: 'user',
      status: userStatus,
      message: userJson.msg || '카카오 회원정보 조회 실패',
      raw: userText
    };
  }

  const kakaoAccount = userJson.kakao_account || {};
  const profile = kakaoAccount.profile || {};
  const props = userJson.properties || {};
  const nickname = String(profile.nickname || props.nickname || '').trim();

  if (!nickname) {
    return {
      ok: false,
      stage: 'nickname',
      id: String(userJson.id),
      message: '카카오 응답에 닉네임이 비어 있습니다.',
      raw: userJson
    };
  }

  return {
    ok: true,
    id: String(userJson.id),
    nickname: nickname,
    name: nickname
  };
}

const GET_HANDLERS = {
  getOrders: () => ({ ok: true, orders: readAllOrders() }),
  getLiveConfirmed: () => handleGetLiveConfirmed_(),
  getCampaigns: () => ({
    ok: true,
    campaigns: readAllCampaignsWithProducts_(),
    tips: readLoadingTips_()
  })
};

function readLoadingTips_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('loading_tips');
  if (!sheet) return [];

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const values = sheet.getRange(2, 1, lastRow - 1, 2).getValues();

  return values
    .map((row) => ({
      title: String(row[0] ?? '').trim(),
      sub: String(row[1] ?? '').trim()
    }))
    .filter((tip) => tip.title || tip.sub);
}

const POST_HANDLERS = {
  adminLogin: (data) => verifyAdminLogin(data),
  createOrder: (data) => ({ ok: true, order: createOrder(data) }),
  updateOrder: (data) => ({ ok: true, order: updateOrder(data) }),
  saveCampaign: (data) => ({ ok: true, campaign: saveCampaign_(data) }),
  saveCampaignProduct: (data) => ({ ok: true, product: saveCampaignProduct_(data) }),
  deleteCampaign: (data) => ({ ok: true, ...deleteCampaign_(data) }),
  deleteCampaignProducts: (data) => ({ ok: true, ...deleteCampaignProducts_(data) }),
  markLiveConfirmed: (data) => {
    const rawIds = data && data.orderIds ? data.orderIds : [];
    const ids = Array.isArray(rawIds)
      ? rawIds
      : String(rawIds).split(',').map((s) => s.trim()).filter(Boolean);
    return handleMarkLiveConfirmed_(ids);
  },
  exchangeKakaoCode: (data) => exchangeKakaoCode_(data)
};

function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) || 'getOrders';
    const handler = GET_HANDLERS[action];
    if (!handler) {
      return jsonResponse({ ok: false, message: '지원하지 않는 요청입니다.' });
    }
    return jsonResponse(handler(e ? e.parameter : {}));
  } catch (err) {
    return jsonResponse({ ok: false, message: err.message || String(err) });
  }
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) || '{}';
    const data = JSON.parse(raw);
    const action = data.action || '';
    const handler = POST_HANDLERS[action];
    if (!handler) {
      return jsonResponse({ ok: false, message: '지원하지 않는 action입니다.' });
    }
    return jsonResponse(handler(data));
  } catch (err) {
    return jsonResponse({ ok: false, message: err.message || String(err) });
  }
}