import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { conflict, notFound } from "../errors.js";

function userFrom(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    passwordHash: row.password_hash,
    role: row.role,
    status: row.status,
    tokenVersion: row.token_version,
    lastActiveAt: row.last_active_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function productFrom(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    variant: row.variant,
    sku: row.sku,
    categoryId: row.category_id,
    unitId: row.unit_id,
    productType: row.product_type,
    minStock: Number(row.min_stock),
    batchTracking: row.batch_tracking,
    status: row.status,
    unassignedQty: Number(row.unassigned_qty),
    version: row.version,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function batchFrom(row) {
  return {
    id: row.id,
    productId: row.product_id,
    batchNumber: row.batch_number,
    expiryDate: row.expiry_date,
    noExpiry: row.no_expiry,
    manufacturedOn: row.manufactured_on,
    source: row.source,
    quantity: Number(row.quantity),
    effectiveDate: row.effective_date,
    enteredAt: row.entered_at,
    createdBy: row.created_by,
  };
}

function alertFrom(row) {
  return {
    id: row.id,
    type: row.type,
    productId: row.product_id,
    batchId: row.batch_id,
    batchNumber: row.batch_number,
    dedupeKey: row.dedupe_key,
    status: row.status,
    quantity: Number(row.quantity),
    unit: row.unit,
    description: row.description,
    extraLabel: row.extra_label,
    extraValue: row.extra_value,
    createdAt: row.created_at,
    acknowledgedAt: row.acknowledged_at,
    acknowledgedBy: row.acknowledged_by,
    acknowledgedByName: row.acknowledged_by_name,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
  };
}

function must(result) {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

export function createSupabaseStore(config) {
  const db = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return {
    async findUserByEmail(email) {
      const data = must(await db.from("users").select("*").eq("email", email.toLowerCase()).maybeSingle());
      return userFrom(data);
    },
    async findUserById(id) {
      const data = must(await db.from("users").select("*").eq("id", id).maybeSingle());
      return userFrom(data);
    },
    async listUsers() {
      return must(await db.from("users").select("*")).map(userFrom);
    },
    async insertUser(user) {
      const data = must(
        await db.from("users").insert({
          email: user.email.toLowerCase(),
          name: user.name,
          password_hash: user.passwordHash || null,
          role: user.role,
          status: user.status,
          token_version: user.tokenVersion || 0,
        }).select("*").single(),
      );
      return userFrom(data);
    },
    async updateUser(id, patch) {
      const row = {};
      if (patch.name != null) row.name = patch.name;
      if (patch.passwordHash != null) row.password_hash = patch.passwordHash;
      if (patch.role != null) row.role = patch.role;
      if (patch.status != null) row.status = patch.status;
      if (patch.tokenVersion != null) row.token_version = patch.tokenVersion;
      if (patch.lastActiveAt != null) row.last_active_at = patch.lastActiveAt;
      row.updated_at = new Date().toISOString();
      const data = must(await db.from("users").update(row).eq("id", id).select("*").single());
      return userFrom(data);
    },
    async countActiveAdmins(exceptId) {
      const data = must(await db.from("users").select("id").eq("role", "Administrator").eq("status", "active").neq("id", exceptId));
      return data.length;
    },
    async insertToken(token) {
      const data = must(
        await db.from("tokens").insert({
          purpose: token.purpose,
          user_id: token.userId,
          token_hash: token.tokenHash,
          expires_at: token.expiresAt,
        }).select("*").single(),
      );
      return { id: data.id, ...token };
    },
    async findOpenToken(tokenHash, purpose) {
      const data = must(
        await db.from("tokens").select("*").eq("token_hash", tokenHash).eq("purpose", purpose).is("used_at", null).maybeSingle(),
      );
      if (!data) return null;
      return { id: data.id, purpose: data.purpose, userId: data.user_id, tokenHash: data.token_hash, expiresAt: data.expires_at, usedAt: data.used_at };
    },
    async consumeToken(id) {
      const data = must(await db.from("tokens").update({ used_at: new Date().toISOString() }).eq("id", id).is("used_at", null).select("*").maybeSingle());
      if (!data) throw conflict("This link has already been used.");
      return data;
    },
    async listCategories() {
      return must(await db.from("categories").select("*")).map((row) => ({ id: row.id, name: row.name, active: row.active, createdAt: row.created_at }));
    },
    async insertCategory(category) {
      const data = must(await db.from("categories").insert({ name: category.name, active: true }).select("*").single());
      return { id: data.id, name: data.name, active: data.active };
    },
    async updateCategory(id, patch) {
      const data = must(await db.from("categories").update({ name: patch.name, active: patch.active }).eq("id", id).select("*").maybeSingle());
      if (!data) throw notFound("That category could not be found.");
      return { id: data.id, name: data.name, active: data.active };
    },
    async listUnits() {
      return must(await db.from("units").select("*")).map((row) => ({
        id: row.id,
        name: row.name,
        abbreviation: row.abbreviation,
        active: row.active,
      }));
    },
    async insertUnit(unit) {
      const data = must(await db.from("units").insert({ name: unit.name, abbreviation: unit.abbreviation }).select("*").single());
      return { id: data.id, name: data.name, abbreviation: data.abbreviation, active: data.active };
    },
    async updateUnit(id, patch) {
      const data = must(
        await db.from("units").update({
          name: patch.name,
          abbreviation: patch.abbreviation,
          active: patch.active,
        }).eq("id", id).select("*").maybeSingle(),
      );
      if (!data) throw notFound("That unit could not be found.");
      return { id: data.id, name: data.name, abbreviation: data.abbreviation, active: data.active };
    },
    async listPartners() {
      return must(await db.from("partners").select("*")).map((row) => ({
        id: row.id,
        name: row.name,
        active: row.active,
        createdAt: row.created_at,
      }));
    },
    async insertPartner(partner) {
      const data = must(await db.from("partners").insert({ name: partner.name, active: true }).select("*").single());
      return { id: data.id, name: data.name, active: data.active };
    },
    async updatePartner(id, patch) {
      const data = must(
        await db.from("partners").update({ name: patch.name, active: patch.active }).eq("id", id).select("*").maybeSingle(),
      );
      if (!data) throw notFound("That supplier or store could not be found.");
      return { id: data.id, name: data.name, active: data.active };
    },
    async getSettings() {
      const data = must(await db.from("settings").select("*").eq("id", "default").single());
      return {
        id: data.id,
        defaultMinStock: Number(data.default_min_stock),
        expiryWindowDays: data.expiry_window_days,
        excludeExpiredFromAvailable: data.exclude_expired,
      };
    },
    async updateSettings(patch) {
      const row = {};
      if (patch.defaultMinStock != null) row.default_min_stock = patch.defaultMinStock;
      if (patch.expiryWindowDays != null) row.expiry_window_days = patch.expiryWindowDays;
      if (patch.excludeExpiredFromAvailable != null) row.exclude_expired = patch.excludeExpiredFromAvailable;
      must(await db.from("settings").update(row).eq("id", "default"));
      return this.getSettings();
    },
    async listRecipients() {
      return must(await db.from("recipients").select("*")).map((row) => ({
        id: row.id,
        alertType: row.alert_type,
        role: row.role,
        userId: row.user_id,
      }));
    },
    async replaceRecipients(rows) {
      must(await db.from("recipients").delete().neq("id", "00000000-0000-0000-0000-000000000000"));
      if (!rows.length) return [];
      const data = must(await db.from("recipients").insert(rows.map((row) => ({
        alert_type: row.alertType,
        role: row.role,
        user_id: row.userId,
      }))).select("*"));
      return data.map((row) => ({ id: row.id, alertType: row.alert_type, role: row.role, userId: row.user_id }));
    },
    async listProducts() {
      return must(await db.from("products").select("*")).map(productFrom);
    },
    async getProduct(id) {
      return productFrom(must(await db.from("products").select("*").eq("id", id).maybeSingle()));
    },
    async findProductBySku(sku) {
      const data = must(await db.from("products").select("*").ilike("sku", sku).maybeSingle());
      return productFrom(data);
    },
    async insertProduct(product) {
      const data = must(await db.from("products").insert({
        name: product.name,
        variant: product.variant || "",
        sku: product.sku,
        category_id: product.categoryId,
        unit_id: product.unitId,
        product_type: product.productType,
        min_stock: product.minStock,
        batch_tracking: product.batchTracking,
        status: "active",
        created_by: product.createdBy || null,
      }).select("*").single());
      return productFrom(data);
    },
    async listBatches(productId) {
      let query = db.from("batches").select("*");
      if (productId) query = query.eq("product_id", productId);
      return must(await query).map(batchFrom);
    },
    async getBatch(id) {
      const data = must(await db.from("batches").select("*").eq("id", id).maybeSingle());
      return data ? batchFrom(data) : null;
    },
    async listStockUpdates(productId) {
      let query = db.from("stock_updates").select("*");
      if (productId) query = query.eq("product_id", productId);
      return must(await query).map((row) => ({
        id: row.id,
        productId: row.product_id,
        batchId: row.batch_id,
        type: row.type,
        quantity: Number(row.quantity),
        reason: row.reason,
        effectiveDate: row.effective_date,
        enteredAt: row.entered_at,
        actorId: row.actor_id,
        actorName: row.actor_name,
        idempotencyKey: row.idempotency_key,
        signature: row.signature,
      }));
    },
    async findRecentDuplicate(signature, sinceIso) {
      const data = must(
        await db.from("stock_updates").select("*").eq("signature", signature).gte("entered_at", sinceIso).order("entered_at", { ascending: false }).limit(1).maybeSingle(),
      );
      return data ? { id: data.id, productId: data.product_id, signature: data.signature, enteredAt: data.entered_at } : null;
    },
    async findByIdempotencyKey(key) {
      const data = must(await db.from("stock_updates").select("*").eq("idempotency_key", key).maybeSingle());
      return data ? { id: data.id, productId: data.product_id } : null;
    },
    async listAlerts() {
      return must(await db.from("alerts").select("*")).map(alertFrom);
    },
    async getAlert(id) {
      const data = must(await db.from("alerts").select("*").eq("id", id).maybeSingle());
      return data ? alertFrom(data) : null;
    },
    async listSuppressions() {
      return must(await db.from("suppressions").select("*")).map((row) => ({ dedupeKey: row.dedupe_key }));
    },
    async listChangeLog() {
      return must(await db.from("change_log").select("*")).map((row) => ({
        id: row.id,
        actorId: row.actor_id,
        actorName: row.actor_name,
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id,
        subject: row.subject,
        reason: row.reason,
        oldValue: row.old_value,
        newValue: row.new_value,
        createdAt: row.created_at,
      }));
    },
    async commit(change) {
      const mutates = Boolean(change.productPatch || change.batches?.length || change.stockUpdate);
      let product = null;
      if (mutates) {
        product = await this.getProduct(change.productId);
        if (!product) throw notFound("That product could not be found.");
        if (change.expectedVersion != null && product.version !== change.expectedVersion) {
          throw conflict("Someone else updated this product. Refresh and try again.");
        }
        if (change.idempotencyKey) {
          const existing = await this.findByIdempotencyKey(change.idempotencyKey);
          if (existing) return { idempotent: true, product, stockUpdate: existing };
        }
        const patch = change.productPatch || {};
        const row = {
          version: product.version + 1,
          updated_at: new Date().toISOString(),
        };
        if (patch.name != null) row.name = patch.name;
        if (patch.variant != null) row.variant = patch.variant;
        if (patch.sku != null) row.sku = patch.sku;
        if (patch.categoryId != null) row.category_id = patch.categoryId;
        if (patch.unitId != null) row.unit_id = patch.unitId;
        if (patch.productType != null) row.product_type = patch.productType;
        if (patch.minStock != null) row.min_stock = patch.minStock;
        if (patch.batchTracking != null) row.batch_tracking = patch.batchTracking;
        if (patch.status != null) row.status = patch.status;
        if (patch.unassignedQty != null) row.unassigned_qty = patch.unassignedQty;
        const updated = must(
          await db.from("products").update(row).eq("id", product.id).eq("version", product.version).select("*").maybeSingle(),
        );
        if (!updated) throw conflict("Someone else updated this product. Refresh and try again.");
        product = productFrom(updated);
        for (const batch of change.batches || []) {
          if (batch.insert) {
            must(await db.from("batches").insert({
              id: batch.insert.id || randomUUID(),
              product_id: product.id,
              batch_number: batch.insert.batchNumber,
              expiry_date: batch.insert.expiryDate,
              no_expiry: batch.insert.noExpiry,
              manufactured_on: batch.insert.manufacturedOn,
              source: batch.insert.source,
              quantity: batch.insert.quantity || 0,
              effective_date: batch.insert.effectiveDate,
              entered_at: batch.insert.enteredAt,
              created_by: batch.insert.createdBy,
            }));
          } else if (batch.patch) {
            const mapped = {};
            if (batch.patch.quantity != null) mapped.quantity = batch.patch.quantity;
            must(await db.from("batches").update(mapped).eq("id", batch.id));
          }
        }
        if (change.stockUpdate) {
          must(await db.from("stock_updates").insert({
            product_id: product.id,
            batch_id: change.stockUpdate.batchId,
            type: change.stockUpdate.type,
            quantity: change.stockUpdate.quantity,
            reason: change.stockUpdate.reason,
            effective_date: change.stockUpdate.effectiveDate,
            actor_id: change.stockUpdate.actorId,
            actor_name: change.stockUpdate.actorName,
            idempotency_key: change.stockUpdate.idempotencyKey,
            signature: change.stockUpdate.signature,
          }));
        }
      }
      if (change.alertPatch) {
        must(await db.from("alerts").update({
          status: change.alertPatch.status,
          acknowledged_at: change.alertPatch.acknowledgedAt,
          acknowledged_by: change.alertPatch.acknowledgedBy,
          acknowledged_by_name: change.alertPatch.acknowledgedByName,
        }).eq("id", change.alertPatch.id));
      }
      for (const id of change.resolveAlertIds || []) {
        must(await db.from("alerts").update({
          status: "resolved",
          resolved_at: new Date().toISOString(),
          resolved_by: change.actorId || null,
        }).eq("id", id));
      }
      for (const key of change.clearSuppressions || []) {
        must(await db.from("suppressions").delete().eq("dedupe_key", key));
      }
      for (const key of change.addSuppressions || []) {
        must(await db.from("suppressions").upsert({ dedupe_key: key }));
      }
      for (const draft of change.createAlerts || []) {
        must(await db.from("alerts").insert({
          type: draft.type,
          product_id: draft.productId,
          batch_id: draft.batchId,
          batch_number: draft.batchNumber,
          dedupe_key: draft.dedupeKey,
          status: "new",
          quantity: draft.quantity,
          unit: draft.unit,
          description: draft.description,
          extra_label: draft.extraLabel,
          extra_value: draft.extraValue,
        }));
      }
      if (change.log) {
        must(await db.from("change_log").insert({
          actor_id: change.log.actorId,
          actor_name: change.log.actorName,
          action: change.log.action,
          entity_type: change.log.entityType,
          entity_id: change.log.entityId,
          subject: change.log.subject,
          reason: change.log.reason || "",
          old_value: change.log.oldValue,
          new_value: change.log.newValue,
        }));
      }
      return { idempotent: false, product };
    },
  };
}
