const SHEET_NAME_ORDERS = 'orders';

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
  'itemsJson'
];

const ORDER_STATUSES = Object.freeze({
  RECEIVED: '주문접수',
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

function getOrdersSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME_ORDERS);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME_ORDERS);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(ORDER_HEADERS);
  }
  return sheet;
}

function getHeaderIndexMap(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), ORDER_HEADERS.length);
  const headerRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const map = {};

  headerRow.forEach((colName, idx) => {
    const key = String(colName || '').trim();
    if (key) {
      map[key] = idx; // 0-based index
    }
  });

  // 혹시 헤더가 비어 있는 초기 상태면 기본 순서로 보완
  ORDER_HEADERS.forEach((key, idx) => {
    if (map[key] === undefined) {
      map[key] = idx;
    }
  });

  return map;
}

function isCanceledItem(item) {
  return Boolean(item && CANCELED_ITEM_STATUSES.includes(String(item.itemStatus || '').trim()));
}

function formatSummary(items) {
  if (!Array.isArray(items) || items.length === 0) return '';
  return items.map((it) => {
    const title = it.productTitle || '상품';
    const opt = it.optionName ? `(${it.optionName})` : '';
    const qty = Number(it.qty || 0);
    const statusTag = isCanceledItem(it) ? ' [취소됨]' : '';
    return `${title}${opt} x ${qty}개${statusTag}`;
  }).join(', ');
}

function parseItemsJson(rawJson) {
  if (!rawJson) return [];
  try {
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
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

function createOrder(data) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const sheet = getOrdersSheet();
    const colMap = getHeaderIndexMap(sheet);
    const items = Array.isArray(data.items) ? data.items : [];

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
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName('live_confirmed_orders');
  if (!sh) {
    sh = ss.insertSheet('live_confirmed_orders');
    sh.appendRow(['orderId', 'confirmedAt']);
  }
  return sh;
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
  const nowStr = Utilities.formatDate(
    new Date(),
    Session.getScriptTimeZone() || 'Asia/Seoul',
    'yyyy-MM-dd HH:mm:ss'
  );
  list.forEach((id) => {
    if (!existing.has(id)) {
      sh.appendRow([id, nowStr]);
      existing.add(id);
    }
  });
  return { ok: true, confirmedIds: Array.from(existing) };
}

const GET_HANDLERS = {
  getOrders: () => ({ ok: true, orders: readAllOrders() }),
  getLiveConfirmed: () => handleGetLiveConfirmed_()
};

const POST_HANDLERS = {
  createOrder: (data) => ({ ok: true, order: createOrder(data) }),
  updateOrder: (data) => ({ ok: true, order: updateOrder(data) }),
  markLiveConfirmed: (data) => {
    const rawIds = data && data.orderIds ? data.orderIds : [];
    const ids = Array.isArray(rawIds)
      ? rawIds
      : String(rawIds).split(',').map((s) => s.trim()).filter(Boolean);
    return handleMarkLiveConfirmed_(ids);
  }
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