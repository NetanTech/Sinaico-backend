import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app.js";
import { createServices } from "../src/services.js";
import { createMemoryStore } from "../src/store/memory.js";

const config = { jwtSecret: "test-secret", jwtExpiresIn: "1h", exposeResetToken: true, corsOrigin: ["http://localhost:3000"] };

async function boot() {
  const store = createMemoryStore();
  const passwordHash = await bcrypt.hash("password1", 4);
  const admin = await store.insertUser({
    name: "Adaeze Okafor",
    email: "adaeze@sinaicollaterals.com",
    role: "Administrator",
    status: "active",
    passwordHash,
  });
  const staff = await store.insertUser({
    name: "Chiamaka Eze",
    email: "chiamaka@sinaicollaterals.com",
    role: "Inventory Staff",
    status: "active",
    passwordHash,
  });
  const reader = await store.insertUser({
    name: "Folake Adeyemi",
    email: "folake@sinaicollaterals.com",
    role: "Read-only User",
    status: "active",
    passwordHash,
  });
  const app = createApp(createServices(store, config), config);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, server, admin, staff, reader };
}

async function login(base, email) {
  const response = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "password1" }),
  });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  return body.data.token;
}

function auth(token) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

async function catalog(base, token) {
  const settings = await (await fetch(`${base}/api/v1/settings`, { headers: auth(token) })).json();
  return {
    categoryId: settings.data.categories[0].id,
    unitId: settings.data.units[0].id,
  };
}

test("sign-in is required and a deactivated account cannot sign in", async () => {
  const { base, server } = await boot();
  try {
    const hidden = await fetch(`${base}/api/v1/products`);
    assert.equal(hidden.status, 401);
    const admin = await login(base, "adaeze@sinaicollaterals.com");
    const invited = await fetch(`${base}/api/v1/users`, {
      method: "POST",
      headers: auth(admin),
      body: JSON.stringify({ name: "New Person", email: "new.person@sinaicollaterals.com", role: "Inventory Staff" }),
    });
    const created = await invited.json();
    assert.equal(invited.status, 201);
    const blocked = await fetch(`${base}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "new.person@sinaicollaterals.com", password: "password1" }),
    });
    assert.equal(blocked.status, 403);
    const accepted = await fetch(`${base}/api/v1/auth/accept-invitation`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: created.data.token, password: "password1" }),
    });
    assert.equal(accepted.status, 200);
    await fetch(`${base}/api/v1/users/${created.data.user.id}`, {
      method: "PATCH",
      headers: auth(admin),
      body: JSON.stringify({ status: "deactivated" }),
    });
    const again = await fetch(`${base}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "new.person@sinaicollaterals.com", password: "password1" }),
    });
    assert.equal(again.status, 403);
  } finally {
    server.close();
  }
});

test("duplicate SKU is rejected and stock rules, alerts, and roles hold", async () => {
  const { base, server } = await boot();
  try {
    const admin = await login(base, "adaeze@sinaicollaterals.com");
    const staff = await login(base, "chiamaka@sinaicollaterals.com");
    const reader = await login(base, "folake@sinaicollaterals.com");
    const { categoryId, unitId } = await catalog(base, admin);
    const body = {
      name: "Vitamin C Serum",
      variant: "30 ml",
      sku: "SC-SER-0001",
      categoryId,
      unitId,
      productType: "Manufactured",
      minStock: 10,
      batchTracking: true,
    };
    const created = await fetch(`${base}/api/v1/products`, { method: "POST", headers: auth(admin), body: JSON.stringify(body) });
    const product = (await created.json()).data;
    assert.equal(created.status, 201);
    assert.ok(product.statuses.includes("Out of stock"));

    const duplicate = await fetch(`${base}/api/v1/products`, {
      method: "POST",
      headers: auth(admin),
      body: JSON.stringify({ ...body, name: "Other" }),
    });
    const duplicateBody = await duplicate.json();
    assert.equal(duplicate.status, 409);
    assert.match(duplicateBody.error.message, /Vitamin C Serum/);

    const denied = await fetch(`${base}/api/v1/products/${product.id}/stock`, {
      method: "POST",
      headers: auth(reader),
      body: JSON.stringify({ type: "received", quantity: 4, reason: "Opening count" }),
    });
    assert.equal(denied.status, 403);

    const received = await fetch(`${base}/api/v1/products/${product.id}/stock`, {
      method: "POST",
      headers: { ...auth(staff), "Idempotency-Key": "open-1" },
      body: JSON.stringify({ type: "received", quantity: 4, reason: "Opening count", effectiveDate: "2026-01-01" }),
    });
    const receivedBody = await received.json();
    assert.equal(received.status, 201, JSON.stringify(receivedBody));
    assert.equal(receivedBody.data.statuses.includes("Low stock"), true);
    assert.equal(receivedBody.data.available, 4);

    const replay = await fetch(`${base}/api/v1/products/${product.id}/stock`, {
      method: "POST",
      headers: { ...auth(staff), "Idempotency-Key": "open-1" },
      body: JSON.stringify({ type: "received", quantity: 4, reason: "Opening count", effectiveDate: "2026-01-01" }),
    });
    const replayBody = await replay.json();
    assert.equal(replayBody.data.duplicate, true);
    assert.equal(replayBody.data.available, 4);

    const alerts = await (await fetch(`${base}/api/v1/alerts`, { headers: auth(admin) })).json();
    const low = alerts.data.filter((alert) => alert.type === "Low stock" && alert.status !== "resolved");
    assert.equal(low.length, 1);

    const batch = await fetch(`${base}/api/v1/products/${product.id}/batches`, {
      method: "POST",
      headers: auth(admin),
      body: JSON.stringify({ batchNumber: "VC-2601", expiryDate: "2020-01-01", effectiveDate: "2025-05-01", source: "produced" }),
    });
    const withBatch = await batch.json();
    assert.equal(batch.status, 201, JSON.stringify(withBatch));
    const createdBatch = withBatch.data.batches.find((item) => item.batchNumber === "VC-2601");
    assert.ok(createdBatch.enteredAt);
    assert.equal(createdBatch.effectiveDate, "2025-05-01");
    assert.ok(createdBatch.enteredAt.slice(0, 10) > createdBatch.effectiveDate);

    const assigned = await fetch(`${base}/api/v1/products/${product.id}/batches/${createdBatch.id}/assign`, {
      method: "POST",
      headers: auth(staff),
      body: JSON.stringify({ quantity: 1, reason: "Late batch details arrived" }),
    });
    assert.equal(assigned.status, 200, await assigned.clone().text());
    const detail = await (await fetch(`${base}/api/v1/products/${product.id}`, { headers: auth(admin) })).json();
    assert.equal(detail.data.batches[0].quantity, 1);

    const removed = await fetch(`${base}/api/v1/products/${product.id}/stock`, {
      method: "POST",
      headers: auth(staff),
      body: JSON.stringify({ type: "removed", quantity: 6, reason: "Dispatched late" }),
    });
    const negative = await removed.json();
    assert.equal(removed.status, 201, JSON.stringify(negative));
    assert.equal(negative.data.negative, true);
    assert.equal(negative.data.onHand, -2);
    assert.ok(negative.data.negativeNotice);

    const staffArchive = await fetch(`${base}/api/v1/products/${product.id}/archive`, {
      method: "POST",
      headers: auth(staff),
      body: JSON.stringify({ reason: "no" }),
    });
    assert.equal(staffArchive.status, 403);

    const logDenied = await fetch(`${base}/api/v1/change-log`, { headers: auth(staff) });
    assert.equal(logDenied.status, 403);
    const log = await (await fetch(`${base}/api/v1/change-log`, { headers: auth(admin) })).json();
    assert.ok(log.data.some((entry) => entry.action === "Stock removed"));
    const editLog = await fetch(`${base}/api/v1/change-log`, { method: "PATCH", headers: auth(admin), body: "{}" });
    assert.equal(editLog.status, 404);

    const stale = await fetch(`${base}/api/v1/products/${product.id}/stock`, {
      method: "POST",
      headers: auth(admin),
      body: JSON.stringify({ type: "corrected", quantity: 1, reason: "Count", version: 1 }),
    });
    assert.equal(stale.status, 409);
  } finally {
    server.close();
  }
});

test("the last administrator cannot be deactivated", async () => {
  const { base, server, admin } = await boot();
  try {
    const token = await login(base, "adaeze@sinaicollaterals.com");
    const response = await fetch(`${base}/api/v1/users/${admin.id}`, {
      method: "PATCH",
      headers: auth(token),
      body: JSON.stringify({ status: "deactivated" }),
    });
    assert.equal(response.status, 409);
  } finally {
    server.close();
  }
});

test("a low-stock alert is not duplicated and resolves when stock recovers", async () => {
  const { base, server } = await boot();
  try {
    const admin = await login(base, "adaeze@sinaicollaterals.com");
    const { categoryId, unitId } = await catalog(base, admin);
    const created = await (
      await fetch(`${base}/api/v1/products`, {
        method: "POST",
        headers: auth(admin),
        body: JSON.stringify({
          name: "Toner",
          sku: "SC-TON-0002",
          categoryId,
          unitId,
          productType: "Bought-in",
          minStock: 5,
          batchTracking: false,
        }),
      })
    ).json();
    await fetch(`${base}/api/v1/products/${created.data.id}/stock`, {
      method: "POST",
      headers: auth(admin),
      body: JSON.stringify({ type: "received", quantity: 2, reason: "Delivery" }),
    });
    await fetch(`${base}/api/v1/products/${created.data.id}/stock`, {
      method: "POST",
      headers: auth(admin),
      body: JSON.stringify({ type: "removed", quantity: 1, reason: "Sample" }),
    });
    const open = await (await fetch(`${base}/api/v1/alerts?type=${encodeURIComponent("Low stock")}`, { headers: auth(admin) })).json();
    assert.equal(open.data.filter((alert) => alert.productId === created.data.id && alert.status !== "resolved").length, 1);
    await fetch(`${base}/api/v1/products/${created.data.id}/stock`, {
      method: "POST",
      headers: auth(admin),
      body: JSON.stringify({ type: "received", quantity: 10, reason: "Restock" }),
    });
    const after = await (await fetch(`${base}/api/v1/alerts?tab=resolved&type=${encodeURIComponent("Low stock")}`, { headers: auth(admin) })).json();
    assert.ok(after.data.some((alert) => alert.productId === created.data.id));
  } finally {
    server.close();
  }
});
