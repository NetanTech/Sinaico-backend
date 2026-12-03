const LAGOS = "Africa/Lagos";

export const STOCK_TYPES = ["received", "produced", "removed", "damaged", "expired", "corrected"];

export const PRODUCT_TYPES = {
  "Bought-in": "Bought-in",
  Manufactured: "Manufactured",
  "Raw / packaging": "Raw / packaging",
  "Raw material or packaging": "Raw / packaging",
};

export function todayISO(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: LAGOS,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function monthKey(now = new Date()) {
  return todayISO(now).slice(0, 7);
}

export function addDays(isoDate, days) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function previousMonthKey(now = new Date()) {
  const [year, month] = monthKey(now).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 2, 1));
  return date.toISOString().slice(0, 7);
}

export function roundQty(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

export function movementDelta(type, quantity) {
  const amount = roundQty(quantity);
  if (!Number.isFinite(amount) || amount === 0) {
    return null;
  }
  if (type === "corrected") return amount;
  if (amount < 0) return null;
  if (type === "received" || type === "produced") return amount;
  if (type === "removed" || type === "damaged" || type === "expired") return -amount;
  return null;
}

export function stockPosition(product, batches, settings, now = new Date()) {
  const today = todayISO(now);
  const excludeExpired = settings.excludeExpiredFromAvailable !== false;
  let onHand = roundQty(product.unassignedQty || 0);
  let expired = 0;
  let available = excludeExpired ? onHand : onHand;
  for (const batch of batches) {
    const qty = roundQty(batch.quantity || 0);
    onHand = roundQty(onHand + qty);
    const isExpired = Boolean(batch.expiryDate) && !batch.noExpiry && batch.expiryDate < today;
    if (isExpired) {
      expired = roundQty(expired + qty);
      if (!excludeExpired) available = roundQty(available + qty);
    } else {
      available = roundQty(available + qty);
    }
  }
  return { onHand: roundQty(onHand), available: roundQty(available), expired: roundQty(expired) };
}

export function isExpiring(batch, windowDays, now = new Date()) {
  if (!batch.expiryDate || batch.noExpiry) return false;
  const today = todayISO(now);
  if (batch.expiryDate < today) return false;
  if (roundQty(batch.quantity) <= 0) return false;
  return batch.expiryDate <= addDays(today, windowDays);
}

export function isExpiredBatch(batch, now = new Date()) {
  if (!batch.expiryDate || batch.noExpiry) return false;
  if (roundQty(batch.quantity) <= 0) return false;
  return batch.expiryDate < todayISO(now);
}

export function productStatuses(product, batches, settings, now = new Date()) {
  const position = stockPosition(product, batches, settings, now);
  const statuses = [];
  if (position.available <= 0) statuses.push("Out of stock");
  else if (position.available <= Number(product.minStock)) statuses.push("Low stock");
  else statuses.push("In stock");
  if (batches.some((batch) => isExpiredBatch(batch, now))) statuses.push("Expired");
  if (batches.some((batch) => isExpiring(batch, settings.expiryWindowDays, now))) statuses.push("Expiring");
  if (roundQty(product.unassignedQty) !== 0) statuses.push("Unassigned");
  return { ...position, statuses, negative: position.onHand < 0 };
}

export function barFor(available, minStock) {
  if (available <= 0) return "outOfStock";
  if (available <= Number(minStock)) return "lowStock";
  return "inStock";
}

export function nextExpiryLabel(product, batches, now = new Date()) {
  if (!product.batchTracking) return "Not tracked";
  const today = todayISO(now);
  const upcoming = batches
    .filter((batch) => batch.expiryDate && !batch.noExpiry && roundQty(batch.quantity) > 0 && batch.expiryDate >= today)
    .map((batch) => batch.expiryDate)
    .sort();
  return upcoming[0] || "—";
}

export function suggestedBatchId(batches, now = new Date()) {
  const today = todayISO(now);
  const ranked = batches
    .filter((batch) => roundQty(batch.quantity) > 0 && (batch.noExpiry || !batch.expiryDate || batch.expiryDate >= today))
    .sort((a, b) => {
      if (a.noExpiry || !a.expiryDate) return 1;
      if (b.noExpiry || !b.expiryDate) return -1;
      return a.expiryDate.localeCompare(b.expiryDate);
    });
  return ranked[0]?.id || null;
}

function alertDraft(type, product, extra) {
  return {
    type,
    productId: product.id,
    dedupeKey: extra.dedupeKey,
    quantity: extra.quantity,
    unit: extra.unit,
    batchId: extra.batchId || null,
    batchNumber: extra.batchNumber || null,
    description: extra.description,
    extraLabel: extra.extraLabel,
    extraValue: extra.extraValue,
  };
}

export function planAlerts({ product, batches, settings, openAlerts, suppressions, unit, now = new Date() }) {
  if (product.status === "archived") {
    return { resolveIds: openAlerts.map((alert) => alert.id), create: [], clearSuppressions: [] };
  }
  const position = stockPosition(product, batches, settings, now);
  const wanted = [];
  const unitName = unit || "units";

  if (position.available <= 0) {
    wanted.push(
      alertDraft("Out of stock", product, {
        dedupeKey: `out-of-stock:${product.id}`,
        quantity: position.available,
        unit: unitName,
        description:
          position.available < 0
            ? `Balance is ${position.available} ${unitName}. Minimum level is ${product.minStock} ${unitName}.`
            : `No available stock. Minimum level is ${product.minStock} ${unitName}.`,
        extraLabel: "Minimum level",
        extraValue: `${product.minStock} ${unitName}`,
      }),
    );
  } else if (position.available <= Number(product.minStock)) {
    wanted.push(
      alertDraft("Low stock", product, {
        dedupeKey: `low-stock:${product.id}`,
        quantity: position.available,
        unit: unitName,
        description: `${position.available} ${unitName} available, at or below the minimum of ${product.minStock} ${unitName}.`,
        extraLabel: "Minimum level",
        extraValue: `${product.minStock} ${unitName}`,
      }),
    );
  }

  if (position.onHand < 0) {
    wanted.push(
      alertDraft("Negative balance", product, {
        dedupeKey: `negative:${product.id}`,
        quantity: position.onHand,
        unit: unitName,
        description: `Balance is ${position.onHand} ${unitName}. It stays listed until a correction brings it to zero or above.`,
        extraLabel: "Balance",
        extraValue: `${position.onHand} ${unitName}`,
      }),
    );
  }

  for (const batch of batches) {
    if (isExpiredBatch(batch, now)) {
      wanted.push(
        alertDraft("Expired", product, {
          dedupeKey: `expired:${batch.id}`,
          quantity: roundQty(batch.quantity),
          unit: unitName,
          batchId: batch.id,
          batchNumber: batch.batchNumber,
          description: `Batch ${batch.batchNumber} expired on ${batch.expiryDate} and still holds ${roundQty(batch.quantity)} ${unitName}.`,
          extraLabel: "Expiry date",
          extraValue: batch.expiryDate,
        }),
      );
    } else if (isExpiring(batch, settings.expiryWindowDays, now)) {
      wanted.push(
        alertDraft("Expiring soon", product, {
          dedupeKey: `expiring:${batch.id}`,
          quantity: roundQty(batch.quantity),
          unit: unitName,
          batchId: batch.id,
          batchNumber: batch.batchNumber,
          description: `Batch ${batch.batchNumber} expires on ${batch.expiryDate}. ${roundQty(batch.quantity)} ${unitName} affected.`,
          extraLabel: "Expiry date",
          extraValue: batch.expiryDate,
        }),
      );
    }
  }

  const wantedKeys = new Set(wanted.map((item) => item.dedupeKey));
  const resolveIds = openAlerts.filter((alert) => !wantedKeys.has(alert.dedupeKey)).map((alert) => alert.id);
  const clearSuppressions = [...suppressions].filter((key) => !wantedKeys.has(key));
  const openKeys = new Set(openAlerts.map((alert) => alert.dedupeKey));
  const create = wanted.filter((item) => !openKeys.has(item.dedupeKey) && !suppressions.has(item.dedupeKey));
  return { resolveIds, create, clearSuppressions };
}

export function percentDelta(current, previous) {
  if (previous === 0) return current === 0 ? 0 : 100;
  return Math.round(((current - previous) / Math.abs(previous)) * 100);
}

export function suggestSku(categoryName, existingSkus) {
  const letters = String(categoryName || "PRD").replace(/[^A-Za-z]/g, "");
  const prefix = (letters.slice(0, 3) || "PRD").toUpperCase();
  const head = `SC-${prefix}-`;
  let number = 1;
  const taken = new Set(existingSkus.map((sku) => sku.toLowerCase()));
  let sku = "";
  do {
    sku = `${head}${String(number).padStart(4, "0")}`;
    number += 1;
  } while (taken.has(sku.toLowerCase()));
  return sku;
}
