export function parseOptionPriceAdj(rawAdj) {
  const s = String(rawAdj ?? '').trim();
  if (!s || s === '-' || s === '∞') return 0;
  const cleaned = s.replace(/[,원\s]/g, '');
  if (!cleaned) return 0;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

export function resolveOptionUnitPrice(basePrice, optionLike = {}) {
  const base = Math.max(0, Number(basePrice || 0));
  if (!optionLike || typeof optionLike !== 'object') return base;

  const hasExplicitPrice =
    optionLike.price !== undefined &&
    optionLike.price !== null &&
    optionLike.price !== '';

  const rawAdj =
    optionLike.priceAdj ??
    optionLike.price_adj ??
    optionLike.priceDelta ??
    optionLike.delta ??
    '';

  const hasAdj = String(rawAdj ?? '').trim() !== '' && String(rawAdj).trim() !== '-';
  const adjNum = parseOptionPriceAdj(rawAdj);

  // 차액(+3000, -500)이 명시된 경우 기본가 + 차액 우선
  if (hasAdj) {
    const str = String(rawAdj).trim();
    if (str.startsWith('+') || str.startsWith('-') || adjNum !== 0) {
      return Math.max(0, base + adjNum);
    }
    return base;
  }

  if (hasExplicitPrice) {
    const direct = Number(optionLike.price);
    if (Number.isFinite(direct) && direct >= 0) return direct;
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
      minQty: Number(d?.minQty ?? d?.min_qty ?? d?.qty ?? 0),
      unitPrice: Number(d?.unitPrice ?? d?.unit_price ?? 0)
    }))
    .filter(
      (d) =>
        Number.isFinite(d.minQty) &&
        d.minQty >= 2 &&
        Number.isFinite(d.unitPrice) &&
        d.unitPrice > 0
    )
    .sort((a, b) => a.minQty - b.minQty);
}

export function normalizeQtyDiscount(rawDiscount) {
  if (!rawDiscount || typeof rawDiscount !== 'object') return null;
  const minQty = Number(rawDiscount.minQty ?? rawDiscount.qty ?? 0);
  const unitPrice = Number(rawDiscount.unitPrice ?? 0);
  if (minQty >= 2 && unitPrice > 0) {
    return { minQty, unitPrice, unitDiscount: 0, discountRate: 0 };
  }
  const unitDiscount = Number(
    rawDiscount.unitDiscount ?? rawDiscount.discountPrice ?? rawDiscount.discountAmt ?? 0
  );
  const discountRate = Number(rawDiscount.discountRate ?? rawDiscount.rate ?? 0);
  if (minQty < 2 || (unitDiscount <= 0 && discountRate <= 0)) return null;
  return {
    minQty,
    unitPrice: 0,
    unitDiscount: Math.max(0, unitDiscount),
    discountRate: Math.max(0, discountRate)
  };
}

export function calcDiscountedUnitPrice(baseUnitPrice, qty, qd, tiers = []) {
  const unitPrice = Math.max(0, Number(baseUnitPrice || 0));
  const count = Math.max(0, Number(qty || 0));
  if (count === 0) return unitPrice;

  const normalizedTiers = normalizeQuantityDiscountsList(tiers);
  if (normalizedTiers.length > 0) {
    const matched = [...normalizedTiers]
      .filter((t) => count >= t.minQty)
      .sort((a, b) => b.minQty - a.minQty)[0];
    if (matched && matched.unitPrice < unitPrice) {
      return matched.unitPrice;
    }
    return unitPrice;
  }

  if (Array.isArray(qd) && qd.length > 0) {
    const matched = normalizeQuantityDiscountsList(qd)
      .filter((t) => count >= t.minQty)
      .sort((a, b) => b.minQty - a.minQty)[0];
    if (matched && matched.unitPrice < unitPrice) {
      return matched.unitPrice;
    }
    return unitPrice;
  }

  if (!qd || typeof qd !== 'object' || count < Number(qd.minQty || 0)) {
    return unitPrice;
  }

  let candidate = unitPrice;
  if (Number(qd.unitPrice || 0) > 0) {
    candidate = Number(qd.unitPrice);
  } else if (Number(qd.discountRate || 0) > 0) {
    candidate = Math.max(0, Math.round(unitPrice * (1 - Number(qd.discountRate) / 100)));
  } else if (Number(qd.unitDiscount || 0) > 0) {
    candidate = Math.max(0, unitPrice - Number(qd.unitDiscount));
  }

  // 역전 방지: 할인 단가가 옵션 확정 단가 이상이면 원래 단가 유지
  return candidate < unitPrice ? candidate : unitPrice;
}

export function calcLineItemTotal(unitPrice, qty, qd, tiers = []) {
  const count = Math.max(0, Number(qty || 0));
  if (count === 0) return 0;
  const finalUnit = calcDiscountedUnitPrice(unitPrice, count, qd, tiers);
  return finalUnit * count;
}