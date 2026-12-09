import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import {
  PRODUCT_TYPES,
  STOCK_TYPES,
  barFor,
  monthKey,
  movementDelta,
  nextExpiryLabel,
  percentDelta,
  planAlerts,
  previousMonthKey,
  productStatuses,
  roundQty,
  stockPosition,
  suggestedBatchId,
  suggestSku,
  todayISO,
} from "./domain.js";
import { badRequest, conflict, forbidden, notFound, unauthorized } from "./errors.js";
import { createMailer } from "./mail/zeptomail.js";
import { ROLES, roleAllows } from "./permissions.js";

const TOKEN_DAYS = 2;
const OTP_MINUTES = 15;

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function newToken() {
  return randomBytes(32).toString("hex");
}

function initials(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status === "active" ? "Active" : user.status === "invited" ? "Invited" : "Deactivated",
    initials: initials(user.name),
    lastActive: user.lastActiveAt || null,
  };
}

async function writeAlerts(store, actorId, product, now) {
  const [batches, alerts, suppressions, settings, units] = await Promise.all([
    store.listBatches(product.id),
    store.listAlerts(),
    store.listSuppressions(),
    store.getSettings(),
    store.listUnits(),
  ]);
  const unit = units.find((item) => item.id === product.unitId);
  const open = alerts.filter((alert) => alert.productId === product.id && alert.status !== "resolved");
  const keys = new Set(suppressions.map((item) => item.dedupeKey));
  return planAlerts({
    product,
    batches,
    settings,
    openAlerts: open,
    suppressions: keys,
    unit: unit?.abbreviation || unit?.name,
    now,
  });
}

export function createServices(store, config) {
  const mailer = createMailer(config);

  async function signToken(user) {
    return jwt.sign({ sub: user.id, role: user.role, tv: user.tokenVersion || 0 }, config.jwtSecret, {
      expiresIn: config.jwtExpiresIn,
    });
  }

  function sixDigitOtp() {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  async function notifyAlertDrafts(drafts) {
    if (!drafts?.length) return;
    const [recipients, users, products] = await Promise.all([
      store.listRecipients(),
      store.listUsers(),
      store.listProducts(),
    ]);
    const productById = new Map(products.map((item) => [item.id, item]));
    const activeUsers = users.filter((user) => user.status === "active");
    for (const alert of drafts) {
      const product = productById.get(alert.productId);
      const matches = recipients.filter((row) => row.alertType === alert.type);
      const emails = new Map();
      for (const row of matches) {
        if (row.userId) {
          const user = activeUsers.find((item) => item.id === row.userId);
          if (user) emails.set(user.email, user.name);
        } else if (row.role) {
          for (const user of activeUsers.filter((item) => item.role === row.role)) {
            emails.set(user.email, user.name);
          }
        }
      }
      for (const [email, name] of emails) {
        await mailer.sendAlert({
          to: email,
          toName: name,
          alert,
          productName: product?.name || "",
        });
      }
    }
  }

  async function applyAlertPlan(productId, expectedVersion, plan, actorId = null) {
    await store.commit({
      productId,
      expectedVersion,
      actorId,
      resolveAlertIds: plan.resolveIds,
      createAlerts: plan.create,
      clearSuppressions: plan.clearSuppressions,
    });
    await notifyAlertDrafts(plan.create);
  }

  async function requireLiveUser(userId) {
    const user = await store.findUserById(userId);
    if (!user || user.status !== "active") {
      throw unauthorized("Sign in again. This account is not active.");
    }
    return user;
  }

  async function logChange(actor, entry) {
    return {
      actorId: actor?.id || null,
      actorName: actor?.name || "System",
      ...entry,
    };
  }

  async function categoryOrThrow(id) {
    const categories = await store.listCategories();
    const category = categories.find((item) => item.id === id && item.active);
    if (!category) throw badRequest("Choose a category from the list.");
    return category;
  }

  async function unitOrThrow(id) {
    const units = await store.listUnits();
    const unit = units.find((item) => item.id === id && item.active);
    if (!unit) throw badRequest("Choose a unit of measurement from the list.");
    return unit;
  }

  async function productOrThrow(id) {
    const product = await store.getProduct(id);
    if (!product) throw notFound("That product could not be found.");
    return product;
  }

  function assertSku(sku) {
    const clean = String(sku || "").trim();
    if (!clean) throw badRequest("Enter a SKU. A product needs a unique SKU.");
    if (clean.length > 64) throw badRequest("SKU is too long.");
    return clean;
  }

  async function ensureUniqueSku(sku, exceptId) {
    const existing = await store.findProductBySku(sku);
    if (existing && existing.id !== exceptId) {
      throw conflict(`That SKU is already used by ${existing.name}. Choose a different SKU.`);
    }
  }

  function normaliseType(value) {
    const mapped = PRODUCT_TYPES[value];
    if (!mapped) throw badRequest("Choose a product type: Bought-in, Manufactured, or Raw / packaging.");
    return mapped;
  }

  async function presentProduct(product, now = new Date()) {
    const [batches, categories, units, settings] = await Promise.all([
      store.listBatches(product.id),
      store.listCategories(),
      store.listUnits(),
      store.getSettings(),
    ]);
    const category = categories.find((item) => item.id === product.categoryId);
    const unit = units.find((item) => item.id === product.unitId);
    const state = productStatuses(product, batches, settings, now);
    return {
      id: product.id,
      name: product.name,
      variant: product.variant || "",
      sku: product.sku,
      type: product.productType,
      category: category?.name || "",
      categoryId: product.categoryId,
      unit: unit?.abbreviation || unit?.name || "",
      unitName: unit?.name || "",
      unitId: product.unitId,
      available: state.available,
      onHand: state.onHand,
      expired: state.expired,
      min: product.minStock,
      bar: barFor(state.available, product.minStock),
      statuses: state.statuses,
      negative: state.negative,
      nextExpiry: nextExpiryLabel(product, batches, now),
      updated: product.updatedAt,
      created: product.createdAt,
      status: product.status === "archived" ? "Archived" : "Active",
      archived: product.status === "archived",
      batchTracking: product.batchTracking,
      version: product.version,
      suggestedBatchId: suggestedBatchId(batches, now),
      batches: batches
        .slice()
        .sort((a, b) => String(a.expiryDate || "9999").localeCompare(String(b.expiryDate || "9999")))
        .map((batch) => ({
          id: batch.id,
          batchNumber: batch.batchNumber,
          source: batch.source,
          expiryDate: batch.expiryDate,
          noExpiry: batch.noExpiry,
          manufacturedOn: batch.manufacturedOn,
          quantity: roundQty(batch.quantity),
          effectiveDate: batch.effectiveDate,
          enteredAt: batch.enteredAt,
        })),
    };
  }

  return {
    async login({ email, password }) {
      const user = await store.findUserByEmail(String(email || ""));
      if (!user) {
        await bcrypt.compare(String(password || ""), "$2a$10$abcdefghijklmnopqrstuuAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
        throw unauthorized("Those sign-in details are not correct.");
      }
      if (user.status === "deactivated") {
        throw forbidden("This account is deactivated. Ask an administrator to restore access.");
      }
      if (user.status === "invited" || !user.passwordHash) {
        throw forbidden("Finish setting your password from the invitation before signing in.");
      }
      const match = await bcrypt.compare(String(password || ""), user.passwordHash);
      if (!match) throw unauthorized("Those sign-in details are not correct.");
      await store.updateUser(user.id, { lastActiveAt: new Date().toISOString() });
      const fresh = await store.findUserById(user.id);
      return { token: await signToken(fresh), user: publicUser(fresh) };
    },

    async authenticate(header) {
      const token = String(header || "").replace(/^Bearer\s+/i, "");
      if (!token) throw unauthorized("Sign in before continuing.");
      let payload;
      try {
        payload = jwt.verify(token, config.jwtSecret);
      } catch {
        throw unauthorized("Your session has ended. Sign in again.");
      }
      const user = await requireLiveUser(payload.sub);
      if ((user.tokenVersion || 0) !== (payload.tv || 0)) {
        throw unauthorized("Your session has ended. Sign in again.");
      }
      return user;
    },

    async me(user) {
      return publicUser(user);
    },

    async requestPasswordReset(email) {
      const user = await store.findUserByEmail(String(email || "").trim().toLowerCase());
      const response = {
        message: "If that account exists, a verification code has been sent.",
      };
      if (!user || user.status === "deactivated" || user.status === "invited" || !user.passwordHash) {
        return response;
      }
      const code = sixDigitOtp();
      await store.insertToken({
        purpose: "reset_otp",
        userId: user.id,
        tokenHash: hashToken(code),
        expiresAt: new Date(Date.now() + OTP_MINUTES * 60_000).toISOString(),
      });
      await mailer.sendResetOtp({ to: user.email, name: user.name, code });
      if (config.exposeResetToken) response.code = code;
      return response;
    },

    async verifyResetOtp({ email, code }) {
      const user = await store.findUserByEmail(String(email || "").trim().toLowerCase());
      const otp = String(code || "").replace(/\D/g, "");
      if (!user || otp.length !== 6) throw badRequest("That verification code is not correct.");
      const row = await store.findOpenToken(hashToken(otp), "reset_otp");
      if (!row || row.userId !== user.id || row.expiresAt < new Date().toISOString()) {
        throw badRequest("That verification code is not correct or has expired.");
      }
      await store.consumeToken(row.id);
      const resetToken = newToken();
      await store.insertToken({
        purpose: "reset",
        userId: user.id,
        tokenHash: hashToken(resetToken),
        expiresAt: new Date(Date.now() + TOKEN_DAYS * 86400000).toISOString(),
      });
      return { resetToken, message: "Code confirmed. Choose a new password." };
    },

    async resetPassword({ token, password }) {
      await consumeCredentialToken("reset", token, password);
      return { message: "Your password is updated. You can sign in." };
    },

    async getInvitation(token) {
      if (!token) throw badRequest("This invitation link is missing or invalid.");
      const row = await store.findOpenToken(hashToken(String(token)), "invite");
      if (!row || row.expiresAt < new Date().toISOString()) {
        throw badRequest("This invitation is invalid or has expired.");
      }
      const user = await store.findUserById(row.userId);
      if (!user || user.status === "deactivated") {
        throw forbidden("This account is deactivated. Ask an administrator.");
      }
      return {
        name: user.name,
        email: user.email,
        role: user.role,
        status: user.status === "invited" ? "Invited" : publicUser(user).status,
      };
    },

    async acceptInvitation({ token, password }) {
      const user = await consumeCredentialToken("invite", token, password);
      await store.updateUser(user.id, { status: "active" });
      const fresh = await store.findUserById(user.id);
      return { token: await signToken(fresh), user: publicUser(fresh) };
    },

    async listUsers() {
      const users = await store.listUsers();
      return users.map(publicUser);
    },

    async inviteUser(actor, input) {
      const name = String(input.name || "").trim();
      const email = String(input.email || "").trim().toLowerCase();
      if (!name) throw badRequest("Enter the person's name.");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest("Enter a valid work email.");
      if (!ROLES.includes(input.role)) throw badRequest("Choose one of the four roles.");
      const existing = await store.findUserByEmail(email);
      if (existing) throw conflict("An account with that email already exists.");
      const user = await store.insertUser({
        name,
        email,
        role: input.role,
        status: "invited",
        passwordHash: null,
      });
      const token = newToken();
      await store.insertToken({
        purpose: "invite",
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
      });
      await store.commit({
        productId: null,
        logOnly: true,
        log: await logChange(actor, {
          action: "User invited",
          entityType: "user",
          entityId: user.id,
          subject: user.name,
          reason: "",
          oldValue: null,
          newValue: { email: user.email, role: user.role },
        }),
      });
      await mailer.sendInvite({ to: user.email, name: user.name, role: user.role, token });
      const response = {
        user: publicUser(user),
        message: "Invitation sent. They will get an email to set a password.",
      };
      if (config.exposeResetToken) response.token = token;
      return response;
    },

    async updateUserAccount(actor, userId, input) {
      const user = await store.findUserById(userId);
      if (!user) throw notFound("That user could not be found.");
      const patch = {};
      if (input.role != null) {
        if (!ROLES.includes(input.role)) throw badRequest("Choose one of the four roles.");
        patch.role = input.role;
      }
      if (input.status != null) {
        const status = String(input.status).toLowerCase();
        if (!["active", "deactivated"].includes(status)) throw badRequest("Status must be active or deactivated.");
        patch.status = status;
      }
      const nextRole = patch.role || user.role;
      const nextStatus = patch.status || user.status;
      const removesAdmin = user.role === "Administrator" && user.status === "active" && (nextRole !== "Administrator" || nextStatus !== "active");
      if (removesAdmin) {
        const others = await store.countActiveAdmins(user.id);
        if (others < 1) throw conflict("The last administrator cannot be removed. Assign another administrator first.");
      }
      if (patch.status === "deactivated" || patch.role) {
        patch.tokenVersion = (user.tokenVersion || 0) + 1;
      }
      const updated = await store.updateUser(user.id, patch);
      await store.commit({
        productId: null,
        logOnly: true,
        log: await logChange(actor, {
          action: patch.status === "deactivated" ? "User deactivated" : patch.status === "active" ? "User activated" : "Role changed",
          entityType: "user",
          entityId: user.id,
          subject: user.name,
          reason: "",
          oldValue: { role: user.role, status: user.status },
          newValue: { role: updated.role, status: updated.status },
        }),
      });
      return publicUser(updated);
    },

    async listProducts(query) {
      const products = await store.listProducts();
      const batches = await store.listBatches();
      const search = String(query.q || "").trim().toLowerCase();
      const filter = query.status || "All";
      const category = query.category || "";
      const includeArchived = query.archived === "1" || query.archived === "true";
      const needsOutbound = filter === "Outbound" || filter === "Expiring";
      const outboundIds = needsOutbound
        ? new Set(
            (await store.listStockUpdates())
              .filter((update) => update.type === "removed")
              .map((update) => update.productId),
          )
        : null;
      const presented = [];
      for (const product of products) {
        if (!includeArchived && product.status === "archived") continue;
        if (includeArchived && query.archivedOnly === "1" && product.status !== "archived") continue;
        const row = await presentProduct(product);
        const ownBatches = batches.filter((batch) => batch.productId === product.id);
        const haystack = `${row.name} ${row.variant} ${row.sku} ${ownBatches.map((batch) => batch.batchNumber).join(" ")}`.toLowerCase();
        if (search && !haystack.includes(search)) continue;
        if (category && row.category !== category && row.categoryId !== category) continue;
        if (filter === "Low stock" && !row.statuses.includes("Low stock")) continue;
        if (filter === "Out of stock" && !row.statuses.includes("Out of stock")) continue;
        if (filter === "Negative" && !row.negative) continue;
        if (needsOutbound && !outboundIds.has(product.id)) continue;
        if (filter === "Expired" && !row.statuses.includes("Expired")) continue;
        if (filter === "Unassigned" && !row.statuses.includes("Unassigned")) continue;
        presented.push(row);
      }
      presented.sort((a, b) => a.name.localeCompare(b.name));
      const page = Math.max(1, Number(query.page) || 1);
      const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
      const start = (page - 1) * pageSize;
      return { items: presented.slice(start, start + pageSize), total: presented.length, page, pageSize };
    },

    async suggestSku(categoryId) {
      const category = await categoryOrThrow(categoryId);
      const products = await store.listProducts();
      return { sku: suggestSku(category.name, products.map((product) => product.sku)) };
    },

    async createProduct(actor, input) {
      const name = String(input.name || "").trim();
      if (!name) throw badRequest("Enter a product name.");
      const sku = assertSku(input.sku);
      await ensureUniqueSku(sku);
      const category = await categoryOrThrow(input.categoryId);
      const unit = await unitOrThrow(input.unitId);
      const settings = await store.getSettings();
      let minStock = input.minStock == null ? settings.defaultMinStock : Number(input.minStock);
      if (!Number.isFinite(minStock) || minStock < 0) throw badRequest("Minimum stock must be zero or more.");
      if (!roleAllows(actor.role, "setMinimumStock") && minStock !== Number(settings.defaultMinStock)) {
        throw forbidden("Your role cannot set the minimum stock level.");
      }
      if (!roleAllows(actor.role, "setMinimumStock")) minStock = Number(settings.defaultMinStock);
      const product = await store.insertProduct({
        name,
        variant: String(input.variant || "").trim(),
        sku,
        categoryId: category.id,
        unitId: unit.id,
        productType: normaliseType(input.productType),
        minStock,
        batchTracking: input.batchTracking !== false,
        createdBy: actor.id,
      });
      const plan = await writeAlerts(store, actor.id, product);
      await store.commit({
        productId: product.id,
        expectedVersion: product.version,
        resolveAlertIds: plan.resolveIds,
        createAlerts: plan.create,
        clearSuppressions: plan.clearSuppressions,
        log: await logChange(actor, {
          action: "Product created",
          entityType: "product",
          entityId: product.id,
          subject: product.name,
          reason: "",
          oldValue: null,
          newValue: { name, sku, category: category.name },
        }),
      });
      await notifyAlertDrafts(plan.create);
      return presentProduct(await store.getProduct(product.id));
    },

    async getProduct(id) {
      return presentProduct(await productOrThrow(id));
    },

    async updateProduct(actor, id, input) {
      const product = await productOrThrow(id);
      if (product.status === "archived") throw conflict("Archived products cannot be edited. Restore the product first.");
      const patch = {};
      if (input.name != null) {
        const name = String(input.name).trim();
        if (!name) throw badRequest("Enter a product name.");
        patch.name = name;
      }
      if (input.variant != null) patch.variant = String(input.variant).trim();
      if (input.sku != null) {
        const sku = assertSku(input.sku);
        await ensureUniqueSku(sku, product.id);
        patch.sku = sku;
      }
      if (input.categoryId != null) patch.categoryId = (await categoryOrThrow(input.categoryId)).id;
      if (input.unitId != null) patch.unitId = (await unitOrThrow(input.unitId)).id;
      if (input.productType != null) patch.productType = normaliseType(input.productType);
      if (input.batchTracking != null) patch.batchTracking = Boolean(input.batchTracking);
      if (input.minStock != null) {
        if (!roleAllows(actor.role, "setMinimumStock")) throw forbidden("Your role cannot set the minimum stock level.");
        const minStock = Number(input.minStock);
        if (!Number.isFinite(minStock) || minStock < 0) throw badRequest("Minimum stock must be zero or more.");
        patch.minStock = minStock;
      }
      if (input.version != null && Number(input.version) !== product.version) {
        throw conflict("Someone else updated this product. Refresh and try again.");
      }
      const result = await store.commit({
        productId: product.id,
        expectedVersion: product.version,
        productPatch: patch,
        log: await logChange(actor, {
          action: "Product updated",
          entityType: "product",
          entityId: product.id,
          subject: patch.name || product.name,
          reason: "",
          oldValue: { name: product.name, sku: product.sku, minStock: product.minStock },
          newValue: patch,
        }),
      });
      const fresh = result.product;
      const plan = await writeAlerts(store, actor.id, fresh);
      if (plan.resolveIds.length || plan.create.length || plan.clearSuppressions.length) {
        await applyAlertPlan(fresh.id, fresh.version, plan, actor.id);
      }
      return presentProduct(await store.getProduct(product.id));
    },

    async archiveProduct(actor, id, reason) {
      const product = await productOrThrow(id);
      if (product.status === "archived") return presentProduct(product);
      const alerts = (await store.listAlerts()).filter((alert) => alert.productId === product.id && alert.status !== "resolved");
      await store.commit({
        productId: product.id,
        expectedVersion: product.version,
        productPatch: { status: "archived" },
        resolveAlertIds: alerts.map((alert) => alert.id),
        log: await logChange(actor, {
          action: "Product archived",
          entityType: "product",
          entityId: product.id,
          subject: product.name,
          reason: String(reason || ""),
          oldValue: { status: "active" },
          newValue: { status: "archived" },
        }),
      });
      return presentProduct(await store.getProduct(id));
    },

    async restoreProduct(actor, id) {
      const product = await productOrThrow(id);
      if (product.status !== "archived") return presentProduct(product);
      const result = await store.commit({
        productId: product.id,
        expectedVersion: product.version,
        productPatch: { status: "active" },
        log: await logChange(actor, {
          action: "Product restored",
          entityType: "product",
          entityId: product.id,
          subject: product.name,
          reason: "",
          oldValue: { status: "archived" },
          newValue: { status: "active" },
        }),
      });
      const plan = await writeAlerts(store, actor.id, result.product);
      await applyAlertPlan(product.id, result.product.version, plan, actor.id);
      return presentProduct(await store.getProduct(id));
    },

    async addBatch(actor, productId, input) {
      const product = await productOrThrow(productId);
      if (!product.batchTracking) throw conflict("Turn on batch tracking before adding a batch.");
      if (product.status === "archived") throw conflict("Archived products cannot be changed.");
      const batchNumber = String(input.batchNumber || "").trim();
      if (!batchNumber) throw badRequest("Enter a batch or lot number.");
      const existing = (await store.listBatches(product.id)).find(
        (batch) => batch.batchNumber.toLowerCase() === batchNumber.toLowerCase(),
      );
      if (existing) throw conflict(`Batch ${batchNumber} already exists on this product.`);
      const expiry = normaliseExpiry(input);
      const id = randomUUID();
      const now = new Date().toISOString();
      const insert = {
        id,
        productId: product.id,
        batchNumber,
        expiryDate: expiry.expiryDate,
        noExpiry: expiry.noExpiry,
        manufacturedOn: input.manufacturedOn || null,
        source: input.source === "Produced in-house" || input.source === "produced" ? "Produced in-house" : "Received",
        quantity: 0,
        effectiveDate: input.effectiveDate || todayISO(),
        enteredAt: now,
        createdBy: actor.id,
      };
      await store.commit({
        productId: product.id,
        expectedVersion: product.version,
        batches: [{ insert }],
        log: await logChange(actor, {
          action: "Batch added",
          entityType: "batch",
          entityId: id,
          subject: `${product.name} · ${batchNumber}`,
          reason: String(input.reason || ""),
          oldValue: null,
          newValue: { batchNumber, expiryDate: insert.expiryDate, effectiveDate: insert.effectiveDate, enteredAt: now },
        }),
      });
      return presentProduct(await store.getProduct(product.id));
    },

    async recordStock(actor, productId, input, idempotencyKey) {
      const product = await productOrThrow(productId);
      if (product.status === "archived") throw conflict("Archived products cannot take stock updates.");
      const type = String(input.type || "");
      if (!STOCK_TYPES.includes(type)) {
        throw badRequest("Choose a stock update type: received, produced, removed, damaged, expired, or corrected.");
      }
      const reason = String(input.reason || "").trim();
      if (!reason) throw badRequest("Enter a reason for this stock update.");
      const delta = movementDelta(type, input.quantity);
      if (delta == null) throw badRequest("Enter a quantity. Corrected updates use a positive or negative number, and cannot be zero.");
      if (idempotencyKey) {
        const prior = await store.findByIdempotencyKey(idempotencyKey);
        if (prior) return { duplicate: true, ...(await presentProduct(product)) };
      }
      const signature = `${actor.id}|${product.id}|${type}|${delta}|${reason}|${input.batchId || ""}|${input.effectiveDate || ""}`;
      const since = new Date(Date.now() - 10000).toISOString();
      const recent = await store.findRecentDuplicate(signature, since);
      if (recent) return { duplicate: true, ...(await presentProduct(product)) };

      const batches = await store.listBatches(product.id);
      let batchId = input.batchId || null;
      let createdBatch = null;
      if (!product.batchTracking) {
        if (batchId || input.batch) throw badRequest("This product does not track batches. Leave the batch blank.");
      } else if (input.batch) {
        const batchNumber = String(input.batch.batchNumber || "").trim();
        if (!batchNumber) throw badRequest("Enter a batch or lot number.");
        if (batches.some((batch) => batch.batchNumber.toLowerCase() === batchNumber.toLowerCase())) {
          throw conflict(`Batch ${batchNumber} already exists on this product.`);
        }
        const expiry = normaliseExpiry(input.batch);
        batchId = randomUUID();
        createdBatch = {
          id: batchId,
          productId: product.id,
          batchNumber,
          expiryDate: expiry.expiryDate,
          noExpiry: expiry.noExpiry,
          manufacturedOn: input.batch.manufacturedOn || null,
          source: type === "produced" ? "Produced in-house" : "Received",
          quantity: 0,
          effectiveDate: input.effectiveDate || todayISO(),
          enteredAt: new Date().toISOString(),
          createdBy: actor.id,
        };
      } else if (batchId) {
        const batch = batches.find((item) => item.id === batchId);
        if (!batch) throw badRequest("That batch is not on this product.");
      }

      const positionBefore = stockPosition(product, batches, await store.getSettings());
      const patch = {};
      const batchWrites = [];
      if (createdBatch) batchWrites.push({ insert: createdBatch });
      if (batchId) {
        const current = createdBatch ? 0 : roundQty(batches.find((batch) => batch.id === batchId).quantity);
        batchWrites.push({ id: batchId, patch: { quantity: roundQty(current + delta) } });
      } else {
        patch.unassignedQty = roundQty((product.unassignedQty || 0) + delta);
      }

      const committed = await store.commit({
        productId: product.id,
        expectedVersion: input.version != null ? Number(input.version) : product.version,
        idempotencyKey: idempotencyKey || null,
        productPatch: patch,
        batches: batchWrites,
        stockUpdate: {
          type,
          quantity: delta,
          reason,
          batchId,
          effectiveDate: input.effectiveDate || todayISO(),
          actorId: actor.id,
          actorName: actor.name,
          idempotencyKey: idempotencyKey || null,
          signature,
        },
        log: await logChange(actor, {
          action: `Stock ${type}`,
          entityType: "stock",
          entityId: product.id,
          subject: product.name,
          reason,
          oldValue: { onHand: positionBefore.onHand },
          newValue: { quantity: delta, batchId, effectiveDate: input.effectiveDate || todayISO() },
        }),
      });
      if (committed.idempotent) return { duplicate: true, ...(await presentProduct(product)) };
      const plan = await writeAlerts(store, actor.id, committed.product);
      await applyAlertPlan(product.id, committed.product.version, plan, actor.id);
      const presented = await presentProduct(await store.getProduct(product.id));
      return {
        ...presented,
        negativeNotice: presented.negative
          ? "The balance is now negative. A negative-stock alert is open until it is corrected."
          : null,
      };
    },

    async assignUnassigned(actor, productId, batchId, input) {
      const product = await productOrThrow(productId);
      const reason = String(input.reason || "").trim();
      if (!reason) throw badRequest("Enter a reason for assigning this stock to a batch.");
      const quantity = roundQty(input.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) throw badRequest("Enter how much stock to assign.");
      if (roundQty(product.unassignedQty) < quantity) {
        throw badRequest("That is more than the unassigned quantity.");
      }
      const batch = (await store.listBatches(product.id)).find((item) => item.id === batchId);
      if (!batch) throw badRequest("That batch is not on this product.");
      const result = await store.commit({
        productId: product.id,
        expectedVersion: product.version,
        productPatch: { unassignedQty: roundQty(product.unassignedQty - quantity) },
        batches: [{ id: batch.id, patch: { quantity: roundQty(batch.quantity + quantity) } }],
        log: await logChange(actor, {
          action: "Stock assigned to batch",
          entityType: "batch",
          entityId: batch.id,
          subject: `${product.name} · ${batch.batchNumber}`,
          reason,
          oldValue: { unassigned: product.unassignedQty, batch: batch.quantity },
          newValue: { unassigned: roundQty(product.unassignedQty - quantity), batch: roundQty(batch.quantity + quantity) },
        }),
      });
      const plan = await writeAlerts(store, actor.id, result.product);
      await applyAlertPlan(product.id, result.product.version, plan, actor.id);
      return presentProduct(await store.getProduct(product.id));
    },

    async exportCsv(query) {
      const { items } = await this.listProducts({ ...query, page: 1, pageSize: 100 });
      const header = ["Name", "Variant", "SKU", "Type", "Category", "Available", "Unit", "Minimum", "Status", "Next expiry"];
      const lines = [header.join(",")];
      for (const row of items) {
        lines.push(
          [row.name, row.variant, row.sku, row.type, row.category, row.available, row.unit, row.min, row.statuses.join("|"), row.nextExpiry]
            .map(csvCell)
            .join(","),
        );
      }
      return lines.join("\n");
    },

    async listAlerts(query) {
      const alerts = await store.listAlerts();
      const products = await store.listProducts();
      const tab = query.tab || "open";
      const type = query.type || "";
      const rows = [];
      for (const alert of alerts) {
        if (type && alert.type !== type) continue;
        if (tab === "resolved" && alert.status !== "resolved") continue;
        if (tab !== "resolved" && alert.status === "resolved") continue;
        if (tab === "new" && alert.status !== "new") continue;
        if (tab === "acknowledged" && alert.status !== "acknowledged") continue;
        const product = products.find((item) => item.id === alert.productId);
        rows.push(presentAlert(alert, product));
      }
      rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return rows;
    },

    async acknowledgeAlert(actor, id) {
      const alert = await store.getAlert(id);
      if (!alert) throw notFound("That alert could not be found.");
      if (alert.status === "resolved") throw conflict("Resolved alerts stay in history and cannot be acknowledged.");
      if (alert.status === "acknowledged") return presentAlert(alert, await store.getProduct(alert.productId));
      await store.commit({
        productId: alert.productId,
        alertPatch: { id, status: "acknowledged", acknowledgedAt: new Date().toISOString(), acknowledgedBy: actor.id, acknowledgedByName: actor.name },
      });
      return presentAlert(await store.getAlert(id), await store.getProduct(alert.productId));
    },

    async acknowledgeAll(actor) {
      const alerts = (await store.listAlerts()).filter((alert) => alert.status === "new");
      for (const alert of alerts) {
        await store.commit({
          productId: alert.productId,
          alertPatch: { id: alert.id, status: "acknowledged", acknowledgedAt: new Date().toISOString(), acknowledgedBy: actor.id, acknowledgedByName: actor.name },
        });
      }
      return { acknowledged: alerts.length };
    },

    async resolveAlert(actor, id) {
      const alert = await store.getAlert(id);
      if (!alert) throw notFound("That alert could not be found.");
      if (alert.status === "resolved") return presentAlert(alert, await store.getProduct(alert.productId));
      await store.commit({
        productId: alert.productId,
        resolveAlertIds: [id],
        addSuppressions: [alert.dedupeKey],
        actorId: actor.id,
        log: await logChange(actor, {
          action: "Alert resolved",
          entityType: "alert",
          entityId: alert.id,
          subject: alert.type,
          reason: "",
          oldValue: { status: alert.status },
          newValue: { status: "resolved" },
        }),
      });
      return presentAlert(await store.getAlert(id), await store.getProduct(alert.productId));
    },

    async overview(now = new Date()) {
      const products = (await store.listProducts()).filter((product) => product.status !== "archived");
      const settings = await store.getSettings();
      const batches = await store.listBatches();
      const alerts = await store.listAlerts();
      const updates = await store.listStockUpdates();
      const users = await store.listUsers();
      let outOfStock = 0;
      let expiring = 0;
      let lowStock = 0;
      let negative = 0;
      const negativeBalances = [];
      const unassigned = [];
      const expiryWatch = [];
      for (const product of products) {
        const own = batches.filter((batch) => batch.productId === product.id);
        const row = await presentProduct(product, now);
        if (row.statuses.includes("Out of stock")) outOfStock += 1;
        if (row.statuses.includes("Expiring")) expiring += 1;
        if (row.statuses.includes("Low stock")) lowStock += 1;
        if (row.negative) {
          negative += 1;
          negativeBalances.push({ product: product.name, qty: row.onHand, unit: row.unit, since: product.updatedAt });
        }
        if (roundQty(product.unassignedQty) !== 0) {
          unassigned.push({ product: product.name, qty: roundQty(product.unassignedQty), unit: row.unit });
        }
        for (const batch of own) {
          if (roundQty(batch.quantity) <= 0 || !batch.expiryDate || batch.noExpiry) continue;
          const today = todayISO(now);
          if (batch.expiryDate <= addDaysSafe(today, settings.expiryWindowDays)) {
            expiryWatch.push({
              product: product.name,
              batchNumber: batch.batchNumber,
              expiryDate: batch.expiryDate,
              quantity: roundQty(batch.quantity),
              unit: row.unit,
              expired: batch.expiryDate < today,
            });
          }
        }
      }
      const thisMonth = monthKey(now);
      const lastMonth = previousMonthKey(now);
      const damagedNow = sumType(updates, "damaged", thisMonth);
      const damagedPrev = sumType(updates, "damaged", lastMonth);
      const metrics = [
        metric("Active products", products.length, null),
        metric("Out of stock", outOfStock, null),
        metric("Expiring soon", expiring, null),
        metric("Damaged", damagedNow, percentDelta(damagedNow, damagedPrev)),
        metric("Returned", 0, 0),
      ];
      const openAlerts = alerts
        .filter((alert) => alert.status !== "resolved")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 8)
        .map((alert) => presentAlert(alert, products.find((product) => product.id === alert.productId)));
      const recentChanges = (await store.listChangeLog())
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 8)
        .map((entry) => ({
          id: entry.id,
          actor: entry.actorName,
          initials: initials(entry.actorName || ""),
          action: entry.action,
          subject: entry.subject,
          reason: entry.reason,
          oldValue: entry.oldValue,
          newValue: entry.newValue,
          createdAt: entry.createdAt,
        }));
      return {
        metrics,
        counts: { active: products.length, outOfStock, lowStock, negative, expiring, unassigned: unassigned.length },
        openAlerts,
        recentChanges,
        negativeBalances,
        stockWithoutBatch: unassigned,
        expiryWatch: expiryWatch.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)),
        note: "Returned stays at 0. Core stock updates have no returned type.",
      };
    },

    async listChangeLog(query) {
      const search = String(query.q || "").trim().toLowerCase();
      const rows = (await store.listChangeLog())
        .filter((entry) => {
          if (!search) return true;
          return `${entry.action} ${entry.subject} ${entry.reason}`.toLowerCase().includes(search);
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return rows;
    },

    async getSettings() {
      const [settings, categories, units, recipients, users, products] = await Promise.all([
        store.getSettings(),
        store.listCategories(),
        store.listUnits(),
        store.listRecipients(),
        store.listUsers(),
        store.listProducts(),
      ]);
      let partners = [];
      try {
        partners = await store.listPartners();
      } catch (error) {
        console.error("Could not load partners. Run migration_partners.sql if the table is missing.", error);
      }
      return {
        defaultMinStock: settings.defaultMinStock,
        expiryWindowDays: settings.expiryWindowDays,
        excludeExpiredFromAvailable: settings.excludeExpiredFromAvailable,
        categories: categories.map((category) => ({
          id: category.id,
          name: category.name,
          active: category.active,
          productCount: products.filter((product) => product.categoryId === category.id && product.status !== "archived").length,
        })),
        units: units.map((unit) => ({
          id: unit.id,
          name: unit.name,
          abbreviation: unit.abbreviation,
          active: unit.active,
          productCount: products.filter((product) => product.unitId === unit.id && product.status !== "archived").length,
        })),
        partners: partners.map((partner) => ({
          id: partner.id,
          name: partner.name,
          active: partner.active,
          productCount: 0,
        })),
        recipients: recipients.map((recipient) => ({
          alertType: recipient.alertType,
          role: recipient.role || null,
          userId: recipient.userId || null,
          userName: users.find((user) => user.id === recipient.userId)?.name || null,
        })),
      };
    },

    async listPartners() {
      try {
        const partners = await store.listPartners();
        return partners
          .filter((partner) => partner.active !== false)
          .map((partner) => ({ id: partner.id, name: partner.name }))
          .sort((a, b) => a.name.localeCompare(b.name));
      } catch (error) {
        console.error("Could not load partners. Run migration_partners.sql if the table is missing.", error);
        return [];
      }
    },

    async updateSettings(actor, input) {
      const patch = {};
      if (input.defaultMinStock != null) {
        const value = Number(input.defaultMinStock);
        if (!Number.isFinite(value) || value < 0) throw badRequest("Default minimum stock must be zero or more.");
        patch.defaultMinStock = value;
      }
      if (input.expiryWindowDays != null) {
        const value = Number(input.expiryWindowDays);
        if (!Number.isInteger(value) || value < 1 || value > 3650) throw badRequest("Expiry window must be a number of days.");
        patch.expiryWindowDays = value;
      }
      if (input.excludeExpiredFromAvailable != null) patch.excludeExpiredFromAvailable = Boolean(input.excludeExpiredFromAvailable);
      const before = await store.getSettings();
      const settings = await store.updateSettings(patch);
      await store.commit({
        productId: null,
        logOnly: true,
        log: await logChange(actor, {
          action: "Settings updated",
          entityType: "settings",
          entityId: "default",
          subject: "Stock and expiry",
          reason: "",
          oldValue: before,
          newValue: patch,
        }),
      });
      if (input.expiryWindowDays != null || input.excludeExpiredFromAvailable != null) {
        const products = await store.listProducts();
        for (const product of products) {
          if (product.status === "archived") continue;
          const plan = await writeAlerts(store, actor.id, product);
          if (plan.resolveIds.length || plan.create.length || plan.clearSuppressions.length) {
            const fresh = await store.getProduct(product.id);
            await applyAlertPlan(product.id, fresh.version, plan, actor.id);
          }
        }
      }
      return this.getSettings();
    },

    async saveRecipients(actor, recipients) {
      if (!Array.isArray(recipients)) throw badRequest("Send the recipient list.");
      const allowed = ["Low stock", "Out of stock", "Negative balance", "Expiring soon", "Expired"];
      const users = await store.listUsers();
      const rows = recipients.map((recipient) => {
        if (!allowed.includes(recipient.alertType)) throw badRequest("That alert type is not used in this version.");
        if (recipient.role && !ROLES.includes(recipient.role)) throw badRequest("Choose a role from the list.");
        if (recipient.userId && !users.some((user) => user.id === recipient.userId)) {
          throw badRequest("That person is not a user.");
        }
        if (!recipient.role && !recipient.userId) throw badRequest("Each recipient needs a person or a role.");
        return { alertType: recipient.alertType, role: recipient.role || null, userId: recipient.userId || null };
      });
      await store.replaceRecipients(rows);
      await store.commit({
        productId: null,
        logOnly: true,
        log: await logChange(actor, {
          action: "Alert recipients updated",
          entityType: "settings",
          entityId: "recipients",
          subject: "Alert recipients",
          reason: "",
          oldValue: null,
          newValue: { count: rows.length },
        }),
      });
      return this.getSettings();
    },

    async createCategory(actor, name) {
      const clean = String(name || "").trim();
      if (!clean) throw badRequest("Enter a category name.");
      const categories = await store.listCategories();
      if (categories.some((category) => category.name.toLowerCase() === clean.toLowerCase())) {
        throw conflict("That category already exists.");
      }
      const category = await store.insertCategory({ name: clean });
      await store.commit({
        productId: null,
        logOnly: true,
        log: await logChange(actor, {
          action: "Category created",
          entityType: "category",
          entityId: category.id,
          subject: clean,
          reason: "",
          oldValue: null,
          newValue: { name: clean },
        }),
      });
      return category;
    },

    async updateCategory(actor, id, input) {
      const categories = await store.listCategories();
      const current = categories.find((category) => category.id === id);
      if (!current) throw notFound("That category could not be found.");
      const patch = {};
      if (input.name != null) patch.name = String(input.name).trim();
      if (input.active != null) patch.active = Boolean(input.active);
      if (patch.name === "") throw badRequest("Enter a category name.");
      const updated = await store.updateCategory(id, patch);
      await store.commit({
        productId: null,
        logOnly: true,
        log: await logChange(actor, {
          action: "Category updated",
          entityType: "category",
          entityId: id,
          subject: updated.name,
          reason: "",
          oldValue: { name: current.name, active: current.active },
          newValue: patch,
        }),
      });
      return updated;
    },

    async createUnit(actor, input) {
      const name = String(input.name || "").trim();
      const abbreviation = String(input.abbreviation || "").trim();
      if (!name || !abbreviation) throw badRequest("Enter a unit name and an abbreviation.");
      const unit = await store.insertUnit({ name, abbreviation });
      await store.commit({
        productId: null,
        logOnly: true,
        log: await logChange(actor, {
          action: "Unit created",
          entityType: "unit",
          entityId: unit.id,
          subject: name,
          reason: "",
          oldValue: null,
          newValue: { name, abbreviation },
        }),
      });
      return unit;
    },

    async updateUnit(actor, id, input) {
      const units = await store.listUnits();
      const current = units.find((unit) => unit.id === id);
      if (!current) throw notFound("That unit could not be found.");
      const patch = {};
      if (input.name != null) patch.name = String(input.name).trim();
      if (input.abbreviation != null) patch.abbreviation = String(input.abbreviation).trim();
      if (input.active != null) patch.active = Boolean(input.active);
      const updated = await store.updateUnit(id, patch);
      await store.commit({
        productId: null,
        logOnly: true,
        log: await logChange(actor, {
          action: "Unit updated",
          entityType: "unit",
          entityId: id,
          subject: updated.name,
          reason: "",
          oldValue: { name: current.name, abbreviation: current.abbreviation },
          newValue: patch,
        }),
      });
      return updated;
    },

    async createPartner(actor, name) {
      const clean = String(name || "").trim();
      if (!clean) throw badRequest("Enter a supplier or store name.");
      const partners = await store.listPartners();
      if (partners.some((partner) => partner.name.toLowerCase() === clean.toLowerCase())) {
        throw conflict("That supplier or store already exists.");
      }
      const partner = await store.insertPartner({ name: clean });
      await store.commit({
        productId: null,
        logOnly: true,
        log: await logChange(actor, {
          action: "Supplier or store created",
          entityType: "partner",
          entityId: partner.id,
          subject: clean,
          reason: "",
          oldValue: null,
          newValue: { name: clean },
        }),
      });
      return partner;
    },

    async updatePartner(actor, id, input) {
      const partners = await store.listPartners();
      const current = partners.find((partner) => partner.id === id);
      if (!current) throw notFound("That supplier or store could not be found.");
      const patch = {};
      if (input.name != null) patch.name = String(input.name).trim();
      if (input.active != null) patch.active = Boolean(input.active);
      if (patch.name === "") throw badRequest("Enter a supplier or store name.");
      if (
        patch.name &&
        partners.some((partner) => partner.id !== id && partner.name.toLowerCase() === patch.name.toLowerCase())
      ) {
        throw conflict("That supplier or store already exists.");
      }
      const updated = await store.updatePartner(id, patch);
      await store.commit({
        productId: null,
        logOnly: true,
        log: await logChange(actor, {
          action: "Supplier or store updated",
          entityType: "partner",
          entityId: id,
          subject: updated.name,
          reason: "",
          oldValue: { name: current.name, active: current.active },
          newValue: patch,
        }),
      });
      return updated;
    },
  };

  async function consumeCredentialToken(purpose, token, password) {
    if (!token) throw badRequest("This link is missing or invalid.");
    if (String(password || "").length < 8) throw badRequest("Use a password of at least 8 characters.");
    const row = await store.findOpenToken(hashToken(String(token)), purpose);
    if (!row || row.expiresAt < new Date().toISOString()) throw badRequest("This link is invalid or has expired.");
    const user = await store.findUserById(row.userId);
    if (!user || user.status === "deactivated") throw forbidden("This account is deactivated. Ask an administrator.");
    await store.consumeToken(row.id);
    await store.updateUser(user.id, {
      passwordHash: await bcrypt.hash(String(password), 10),
      tokenVersion: (user.tokenVersion || 0) + 1,
      status: purpose === "invite" ? "active" : user.status,
    });
    return user;
  }
}

function presentAlert(alert, product) {
  return {
    id: alert.id,
    type: alert.type,
    status: alert.status,
    product: product?.name || "",
    productId: alert.productId,
    sku: product?.sku || "",
    batch: alert.batchNumber,
    batchId: alert.batchId,
    description: alert.description,
    quantity: alert.quantity,
    unit: alert.unit,
    extraLabel: alert.extraLabel,
    extraValue: alert.extraValue,
    createdAt: alert.createdAt,
    acknowledgedAt: alert.acknowledgedAt,
    acknowledgedBy: alert.acknowledgedByName || null,
    resolvedAt: alert.resolvedAt,
  };
}

function metric(label, value, delta) {
  return { label, value, delta, up: delta == null ? null : delta >= 0 };
}

function sumType(updates, type, month) {
  return updates
    .filter((update) => update.type === type && String(update.enteredAt).slice(0, 7) === month)
    .reduce((total, update) => total + Math.abs(Number(update.quantity) || 0), 0);
}

function csvCell(value) {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function normaliseExpiry(input) {
  if (input.noExpiry) return { expiryDate: null, noExpiry: true };
  const expiryDate = input.expiryDate || null;
  if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) throw badRequest("Use an expiry date in YYYY-MM-DD form, or mark the batch as having no expiry.");
  return { expiryDate, noExpiry: false };
}

function addDaysSafe(isoDate, days) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + Number(days)));
  return date.toISOString().slice(0, 10);
}
