import { randomUUID } from "node:crypto";
import { conflict, notFound } from "../errors.js";

const DEFAULT_CATEGORIES = ["Cleansers", "Moisturisers", "Serums", "Toners", "Body care", "Packaging"];
const DEFAULT_UNITS = [
  ["Pieces", "pcs"],
  ["Jars", "jars"],
  ["Bars", "bars"],
  ["Bottles", "btl"],
  ["Boxes", "box"],
];
const DEFAULT_PARTNERS = [
  "Jendol Superstores",
  "Prince Mega Stores",
  "Roban Stores",
  "Trade fair",
  "Metpharmacy",
  "Medplus",
  "CJplus Awka",
  "Blenco",
  "Vanylla Stores",
  "Elizabeth store",
  "Anaka store",
  "Showroom",
  "Other Stores",
];

function clone(value) {
  return structuredClone(value);
}

export function createMemoryStore() {
  const db = {
    users: [],
    tokens: [],
    categories: [],
    units: [],
    partners: [],
    products: [],
    batches: [],
    stockUpdates: [],
    alerts: [],
    suppressions: [],
    changeLog: [],
    recipients: [],
    settings: {
      id: "default",
      defaultMinStock: 50,
      expiryWindowDays: 60,
      excludeExpiredFromAvailable: true,
    },
  };

  for (const name of DEFAULT_CATEGORIES) {
    db.categories.push({ id: randomUUID(), name, active: true, createdAt: new Date().toISOString() });
  }
  for (const [name, abbreviation] of DEFAULT_UNITS) {
    db.units.push({ id: randomUUID(), name, abbreviation, active: true, createdAt: new Date().toISOString() });
  }
  for (const name of DEFAULT_PARTNERS) {
    db.partners.push({ id: randomUUID(), name, active: true, createdAt: new Date().toISOString() });
  }

  const find = (list, id) => list.find((item) => item.id === id);

  return {
    async findUserByEmail(email) {
      return clone(db.users.find((user) => user.email === email.toLowerCase()) || null);
    },
    async findUserById(id) {
      return clone(find(db.users, id) || null);
    },
    async listUsers() {
      return clone(db.users);
    },
    async insertUser(user) {
      const row = { id: randomUUID(), tokenVersion: 0, createdAt: new Date().toISOString(), ...user, email: user.email.toLowerCase() };
      db.users.push(row);
      return clone(row);
    },
    async updateUser(id, patch) {
      const row = find(db.users, id);
      if (!row) throw notFound("That user could not be found.");
      Object.assign(row, patch, { updatedAt: new Date().toISOString() });
      return clone(row);
    },
    async countActiveAdmins(exceptId) {
      return db.users.filter((user) => user.role === "Administrator" && user.status === "active" && user.id !== exceptId).length;
    },
    async insertToken(token) {
      const row = { id: randomUUID(), createdAt: new Date().toISOString(), usedAt: null, ...token };
      db.tokens.push(row);
      return clone(row);
    },
    async findOpenToken(tokenHash, purpose) {
      const row = db.tokens.find((token) => token.tokenHash === tokenHash && token.purpose === purpose && !token.usedAt);
      return clone(row || null);
    },
    async consumeToken(id) {
      const row = find(db.tokens, id);
      if (!row || row.usedAt) throw badUse();
      row.usedAt = new Date().toISOString();
      return clone(row);
    },
    async listCategories() {
      return clone(db.categories);
    },
    async insertCategory(category) {
      const row = { id: randomUUID(), active: true, createdAt: new Date().toISOString(), ...category };
      db.categories.push(row);
      return clone(row);
    },
    async updateCategory(id, patch) {
      const row = find(db.categories, id);
      if (!row) throw notFound("That category could not be found.");
      Object.assign(row, patch);
      return clone(row);
    },
    async listUnits() {
      return clone(db.units);
    },
    async insertUnit(unit) {
      const row = { id: randomUUID(), active: true, createdAt: new Date().toISOString(), ...unit };
      db.units.push(row);
      return clone(row);
    },
    async updateUnit(id, patch) {
      const row = find(db.units, id);
      if (!row) throw notFound("That unit could not be found.");
      Object.assign(row, patch);
      return clone(row);
    },
    async listPartners() {
      return clone(db.partners);
    },
    async insertPartner(partner) {
      const row = { id: randomUUID(), active: true, createdAt: new Date().toISOString(), ...partner };
      db.partners.push(row);
      return clone(row);
    },
    async updatePartner(id, patch) {
      const row = find(db.partners, id);
      if (!row) throw notFound("That supplier or store could not be found.");
      Object.assign(row, patch);
      return clone(row);
    },
    async getSettings() {
      return clone(db.settings);
    },
    async updateSettings(patch) {
      Object.assign(db.settings, patch);
      return clone(db.settings);
    },
    async listRecipients() {
      return clone(db.recipients);
    },
    async replaceRecipients(rows) {
      db.recipients = rows.map((row) => ({ id: randomUUID(), ...row }));
      return clone(db.recipients);
    },
    async listProducts() {
      return clone(db.products);
    },
    async getProduct(id) {
      return clone(find(db.products, id) || null);
    },
    async findProductBySku(sku) {
      const row = db.products.find((product) => product.sku.toLowerCase() === sku.toLowerCase());
      return clone(row || null);
    },
    async insertProduct(product) {
      const now = new Date().toISOString();
      const row = {
        id: randomUUID(),
        unassignedQty: 0,
        version: 1,
        status: "active",
        createdAt: now,
        updatedAt: now,
        ...product,
      };
      db.products.push(row);
      return clone(row);
    },
    async listBatches(productId) {
      const rows = productId ? db.batches.filter((batch) => batch.productId === productId) : db.batches;
      return clone(rows);
    },
    async getBatch(id) {
      return clone(find(db.batches, id) || null);
    },
    async listStockUpdates(productId) {
      const rows = productId ? db.stockUpdates.filter((row) => row.productId === productId) : db.stockUpdates;
      return clone(rows);
    },
    async findRecentDuplicate(signature, sinceIso) {
      const row = [...db.stockUpdates].reverse().find((item) => item.signature === signature && item.enteredAt >= sinceIso);
      return clone(row || null);
    },
    async findByIdempotencyKey(key) {
      const row = db.stockUpdates.find((item) => item.idempotencyKey === key);
      return clone(row || null);
    },
    async listAlerts() {
      return clone(db.alerts);
    },
    async getAlert(id) {
      return clone(find(db.alerts, id) || null);
    },
    async listSuppressions() {
      return clone(db.suppressions);
    },
    async listChangeLog() {
      return clone(db.changeLog);
    },
    async commit(change) {
      const mutates = Boolean(change.productPatch || change.batches?.length || change.stockUpdate);
      let product = null;
      if (mutates) {
        product = find(db.products, change.productId);
        if (!product) throw notFound("That product could not be found.");
        if (change.expectedVersion != null && product.version !== change.expectedVersion) {
          throw conflict("Someone else updated this product. Refresh and try again.");
        }
        if (change.idempotencyKey) {
          const existing = db.stockUpdates.find((item) => item.idempotencyKey === change.idempotencyKey);
          if (existing) return { idempotent: true, product: clone(product), stockUpdate: clone(existing) };
        }
        if (change.productPatch) Object.assign(product, change.productPatch);
        product.version += 1;
        product.updatedAt = new Date().toISOString();
        for (const batch of change.batches || []) {
          const current = batch.id ? find(db.batches, batch.id) : null;
          if (current && batch.patch) Object.assign(current, batch.patch);
          else if (batch.insert) db.batches.push({ productId: product.id, quantity: 0, ...batch.insert });
        }
      }
      if (change.alertPatch) {
        const alert = find(db.alerts, change.alertPatch.id);
        if (!alert) throw notFound("That alert could not be found.");
        Object.assign(alert, change.alertPatch);
      }
      for (const id of change.resolveAlertIds || []) {
        const alert = find(db.alerts, id);
        if (alert && alert.status !== "resolved") {
          alert.status = "resolved";
          alert.resolvedAt = new Date().toISOString();
          alert.resolvedBy = change.actorId || null;
        }
      }
      for (const key of change.clearSuppressions || []) {
        db.suppressions = db.suppressions.filter((item) => item.dedupeKey !== key);
      }
      for (const key of change.addSuppressions || []) {
        if (!db.suppressions.some((item) => item.dedupeKey === key)) db.suppressions.push({ dedupeKey: key });
      }
      const createdAlerts = [];
      for (const draft of change.createAlerts || []) {
        const alert = {
          id: randomUUID(),
          status: "new",
          createdAt: new Date().toISOString(),
          acknowledgedAt: null,
          acknowledgedBy: null,
          resolvedAt: null,
          resolvedBy: null,
          ...draft,
        };
        db.alerts.push(alert);
        createdAlerts.push(alert);
      }
      if (change.log) {
        db.changeLog.push({ id: randomUUID(), createdAt: new Date().toISOString(), ...change.log });
      }
      let stockUpdate = null;
      if (change.stockUpdate && product) {
        stockUpdate = { id: randomUUID(), enteredAt: new Date().toISOString(), ...change.stockUpdate, productId: product.id };
        db.stockUpdates.push(stockUpdate);
      }
      return {
        idempotent: false,
        product: clone(product),
        stockUpdate: clone(stockUpdate),
        alerts: clone(createdAlerts),
      };
    },
  };
}

function badUse() {
  return conflict("This link has already been used.");
}
