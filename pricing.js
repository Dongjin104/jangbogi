function parseMoneyNumber(rawVal) {
  if (typeof rawVal === 'number') {
    return Number.isFinite(rawVal) ? rawVal : NaN;
  }
  const s = String(rawVal ?? '')
    .trim()
    .replace(/[−–]/g, '-')
    .replace(/[,원\s]/g, '');
  if (!s || s === '-' || s === '∞') return NaN;
  const num = Number(s);
  return Number.isFinite(num) ? num : NaN;
}

export function parseOptionPriceAdj(rawAdj) {
  const num = parseMoneyNumber(rawAdj);
  return Number.isFinite(num) ? num : 0;
}

export function resolveOptionUnitPrice(basePrice, optionLike = {}) {
  const parsedBase = parseMoneyNumber(basePrice);
  const base = Number.isFinite(parsedBase) ? Math.max(0, parsedBase) : 0;
  if (!optionLike || typeof optionLike !== 'object') return base;

  const parsedDirect = parseMoneyNumber(optionLike.price);
  const hasExplicitPrice = Number.isFinite(parsedDirect) && parsedDirect >= 0;

  const rawAdj =
    optionLike.priceAdj ??
    optionLike.price_adj ??
    optionLike.priceDelta ??
    optionLike.delta ??
    '';

  const trimmedAdj = String(rawAdj ?? '').trim().replace(/[−–]/g, '-');
  const hasAdj = trimmedAdj !== '' && trimmedAdj !== '-';
  const adjNum = parseOptionPriceAdj(trimmedAdj);

  if (hasAdj) {
    if (trimmedAdj.startsWith('+') || trimmedAdj.startsWith('-') || adjNum !== 0) {
      return Math.max(0, base + adjNum);
    }
    return base;
  }

  if (hasExplicitPrice) {
    return parsedDirect;
  }

  return base;
}

export function normalizeQuantityDiscountsList(rawList) {
  let list = rawList;
  if (typeof list === 'string' && list.trim()) {
    try {
      list = JSON.parse(list);
    } catch (_) {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((d) => ({
      minQty: parseMoneyNumber(d?.minQty ?? d?.min_qty ?? d?.qty),
      unitPrice: parseMoneyNumber(d?.unitPrice ?? d?.unit_price)
    }))
    .filter(
      (d) =>
        Number.isFinite(d.minQty) &&
        d.minQty >= 2 &&
        Number.isFinite(d.unitPrice) &&
        d.unitPrice > 0
    )
    .sort((a, b) => a.minQty - b.minQty || a.unitPrice - b.unitPrice);
}

export function normalizeQtyDiscount(rawDiscount) {
  if (!rawDiscount || typeof rawDiscount !== 'object') return null;
  const minQty = parseMoneyNumber(rawDiscount.minQty ?? rawDiscount.qty);
  const parsedUnitPrice = parseMoneyNumber(rawDiscount.unitPrice);
  const unitPrice = Number.isFinite(parsedUnitPrice) ? parsedUnitPrice : 0;

  if (Number.isFinite(minQty) && minQty >= 2 && unitPrice > 0) {
    return { minQty, unitPrice, unitDiscount: 0, discountRate: 0 };
  }

  const parsedUnitDiscount = parseMoneyNumber(
    rawDiscount.unitDiscount ?? rawDiscount.discountPrice ?? rawDiscount.discountAmt
  );
  const parsedRate = parseMoneyNumber(rawDiscount.discountRate ?? rawDiscount.rate);
  const unitDiscount = Number.isFinite(parsedUnitDiscount) ? parsedUnitDiscount : 0;
  const discountRate = Number.isFinite(parsedRate) ? parsedRate : 0;

  if (!Number.isFinite(minQty) || minQty < 2 || (unitDiscount <= 0 && discountRate <= 0)) {
    return null;
  }
  return {
    minQty,
    unitPrice: 0,
    unitDiscount: Math.max(0, unitDiscount),
    discountRate: Math.max(0, discountRate)
  };
}

export function formatQtyDiscountBadge(qd, tiers = [], formatPriceFn = null) {
  const fmt =
    typeof formatPriceFn === 'function'
      ? formatPriceFn
      : (n) => `${Number(n || 0).toLocaleString('ko-KR')}원`;

  const normalizedTiers = normalizeQuantityDiscountsList(tiers);
  if (normalizedTiers.length > 0) {
    const first = normalizedTiers[0];
    if (normalizedTiers.length === 1) {
      return `${first.minQty}개 이상 개당 ${fmt(first.unitPrice)}`;
    }
    return `${first.minQty}개↑ 개당 ${fmt(first.unitPrice)} 외 ${normalizedTiers.length - 1}구간`;
  }

  if (Array.isArray(qd) && qd.length > 0) {
    const listFromQd = normalizeQuantityDiscountsList(qd);
    if (listFromQd.length > 0) {
      const first = listFromQd[0];
      if (listFromQd.length === 1) {
        return `${first.minQty}개 이상 개당 ${fmt(first.unitPrice)}`;
      }
      return `${first.minQty}개↑ 개당 ${fmt(first.unitPrice)} 외 ${listFromQd.length - 1}구간`;
    }
  }

  if (!qd || typeof qd !== 'object') return '';
  const minQty = parseMoneyNumber(qd.minQty ?? qd.qty);
  if (!Number.isFinite(minQty) || minQty < 2) return '';

  const unitPrice = parseMoneyNumber(qd.unitPrice);
  if (Number.isFinite(unitPrice) && unitPrice > 0) {
    return `${minQty}개 이상 개당 ${fmt(unitPrice)}`;
  }

  const rate = parseMoneyNumber(qd.discountRate ?? qd.rate);
  if (Number.isFinite(rate) && rate > 0) {
    return `${minQty}개 이상 ${rate}% 할인`;
  }

  const unitDiscount = parseMoneyNumber(
    qd.unitDiscount ?? qd.discountPrice ?? qd.discountAmt
  );
  if (Number.isFinite(unitDiscount) && unitDiscount > 0) {
    return `${minQty}개 이상 개당 ${fmt(unitDiscount)} 할인`;
  }

  return '';
}

export function buildProductQtyMap(items, isCanceledFn = null) {
  const map = {};
  (Array.isArray(items) ? items : []).forEach((it) => {
    if (!it || typeof it !== 'object') return;
    if (typeof isCanceledFn === 'function' && isCanceledFn(it)) return;
    const pid = String(it.productId || it.id || '').trim();
    if (!pid) return;
    const q = Number(it.qty || 0);
    if (!Number.isFinite(q) || q <= 0) return;
    map[pid] = (map[pid] || 0) + q;
  });
  return map;
}

export function calcDiscountedUnitPrice(baseUnitPrice, qty, qd, tiers = [], options = {}) {
  const parsedBase = parseMoneyNumber(baseUnitPrice);
  const unitPrice = Number.isFinite(parsedBase) ? Math.max(0, parsedBase) : 0;
  const parsedQty = Number(qty || 0);
  const count = Number.isFinite(parsedQty) ? Math.max(0, parsedQty) : 0;
  if (count === 0) return unitPrice;

  // 옵션 합산 수량(groupQty)이 넘어오면 그 수량으로 할인 구간 판정
  const rawGroupQty = Number(options?.groupQty);
  const effectiveQty = Number.isFinite(rawGroupQty) && rawGroupQty > 0 ? rawGroupQty : count;
  const adjNum = parseOptionPriceAdj(options?.priceAdj);

  const normalizedTiers = normalizeQuantityDiscountsList(tiers);
  if (normalizedTiers.length > 0) {
    const matched = [...normalizedTiers]
      .filter((t) => effectiveQty >= t.minQty)
      .sort((a, b) => b.minQty - a.minQty || a.unitPrice - b.unitPrice)[0];
    if (matched) {
      const candidate = Math.max(0, matched.unitPrice + adjNum);
      return candidate < unitPrice ? candidate : unitPrice;
    }
    return unitPrice;
  }

  if (Array.isArray(qd) && qd.length > 0) {
    const matched = normalizeQuantityDiscountsList(qd)
      .filter((t) => effectiveQty >= t.minQty)
      .sort((a, b) => b.minQty - a.minQty || a.unitPrice - b.unitPrice)[0];
    if (matched) {
      const candidate = Math.max(0, matched.unitPrice + adjNum);
      return candidate < unitPrice ? candidate : unitPrice;
    }
    return unitPrice;
  }

  const parsedMinQty = Number(qd?.minQty || 0);
  if (!qd || typeof qd !== 'object' || effectiveQty < parsedMinQty) {
    return unitPrice;
  }

  let candidate = unitPrice;
  const parsedUnitPrice = parseMoneyNumber(qd.unitPrice);
  const parsedRate = parseMoneyNumber(qd.discountRate);
  const parsedDiscount = parseMoneyNumber(qd.unitDiscount);

  if (Number.isFinite(parsedUnitPrice) && parsedUnitPrice > 0) {
    candidate = Math.max(0, parsedUnitPrice + adjNum);
  } else if (Number.isFinite(parsedRate) && parsedRate > 0) {
    candidate = Math.max(0, Math.round(unitPrice * (1 - parsedRate / 100)));
  } else if (Number.isFinite(parsedDiscount) && parsedDiscount > 0) {
    candidate = Math.max(0, unitPrice - parsedDiscount);
  }

  return candidate < unitPrice ? candidate : unitPrice;
}

export function calcLineItemTotal(unitPrice, qty, qd, tiers = [], options = {}) {
  const parsedQty = Number(qty || 0);
  const count = Number.isFinite(parsedQty) ? Math.max(0, parsedQty) : 0;
  if (count === 0) return 0;
  const finalUnit = calcDiscountedUnitPrice(unitPrice, count, qd, tiers, options);
  return finalUnit * count;
}

export function calcCartLineTotal(item, qtyMap = null) {
  if (!item || typeof item !== 'object') return 0;
  const pid = String(item.productId || item.id || '').trim();
  const groupQty = qtyMap && pid && qtyMap[pid] ? qtyMap[pid] : item.qty;
  const tiers = normalizeQuantityDiscountsList(item.quantityDiscounts || item.quantity_discounts);
  return calcLineItemTotal(item.price, item.qty, item.qtyDiscount || null, tiers, {
    groupQty,
    priceAdj: item.priceAdj ?? item.price_adj ?? 0
  });
}