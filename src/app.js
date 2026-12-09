import express from "express";
import { ZodError } from "zod";
import { AppError } from "./errors.js";
import { permissionMatrix, roleAllows } from "./permissions.js";

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function requireUser(services) {
  return asyncRoute(async (req, res, next) => {
    req.user = await services.authenticate(req.get("authorization"));
    next();
  });
}

function requirePermission(key) {
  return (req, res, next) => {
    if (!roleAllows(req.user.role, key)) {
      next(new AppError(403, "Your role cannot do that."));
      return;
    }
    next();
  };
}

export function createApp(services, config) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));
  app.use((req, res, next) => {
    const origin = req.get("origin");
    if (origin && config.corsOrigin.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get("/health", (req, res) => {
    res.json({ data: { ok: true } });
  });

  const auth = requireUser(services);

  app.post("/api/v1/auth/login", asyncRoute(async (req, res) => {
    res.json({ data: await services.login(req.body || {}) });
  }));
  app.post("/api/v1/auth/forgot-password", asyncRoute(async (req, res) => {
    res.json({ data: await services.requestPasswordReset(req.body?.email) });
  }));
  app.post("/api/v1/auth/verify-reset-otp", asyncRoute(async (req, res) => {
    res.json({ data: await services.verifyResetOtp(req.body || {}) });
  }));
  app.post("/api/v1/auth/reset-password", asyncRoute(async (req, res) => {
    res.json({ data: await services.resetPassword(req.body || {}) });
  }));
  app.get("/api/v1/auth/invitation", asyncRoute(async (req, res) => {
    res.json({ data: await services.getInvitation(req.query.token) });
  }));
  app.post("/api/v1/auth/accept-invitation", asyncRoute(async (req, res) => {
    res.json({ data: await services.acceptInvitation(req.body || {}) });
  }));
  app.get("/api/v1/auth/me", auth, asyncRoute(async (req, res) => {
    res.json({ data: await services.me(req.user) });
  }));

  app.get("/api/v1/overview", auth, requirePermission("viewInventory"), asyncRoute(async (req, res) => {
    res.json({ data: await services.overview() });
  }));

  app.get("/api/v1/products", auth, requirePermission("viewInventory"), asyncRoute(async (req, res) => {
    const result = await services.listProducts(req.query);
    res.json({ data: result.items, meta: { total: result.total, page: result.page, pageSize: result.pageSize } });
  }));
  app.get("/api/v1/products/export.csv", auth, requirePermission("viewInventory"), asyncRoute(async (req, res) => {
    const csv = await services.exportCsv(req.query);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.send(csv);
  }));
  app.post("/api/v1/products/sku", auth, requirePermission("editProducts"), asyncRoute(async (req, res) => {
    res.json({ data: await services.suggestSku(req.body?.categoryId) });
  }));
  app.post("/api/v1/products", auth, requirePermission("editProducts"), asyncRoute(async (req, res) => {
    res.status(201).json({ data: await services.createProduct(req.user, req.body || {}) });
  }));
  app.get("/api/v1/products/:id", auth, requirePermission("viewInventory"), asyncRoute(async (req, res) => {
    res.json({ data: await services.getProduct(req.params.id) });
  }));
  app.patch("/api/v1/products/:id", auth, requirePermission("editProducts"), asyncRoute(async (req, res) => {
    res.json({ data: await services.updateProduct(req.user, req.params.id, req.body || {}) });
  }));
  app.post("/api/v1/products/:id/archive", auth, requirePermission("archiveProducts"), asyncRoute(async (req, res) => {
    res.json({ data: await services.archiveProduct(req.user, req.params.id, req.body?.reason) });
  }));
  app.post("/api/v1/products/:id/restore", auth, requirePermission("archiveProducts"), asyncRoute(async (req, res) => {
    res.json({ data: await services.restoreProduct(req.user, req.params.id) });
  }));
  app.post("/api/v1/products/:id/batches", auth, requirePermission("editProducts"), asyncRoute(async (req, res) => {
    res.status(201).json({ data: await services.addBatch(req.user, req.params.id, req.body || {}) });
  }));
  app.post("/api/v1/products/:id/batches/:batchId/assign", auth, requirePermission("recordStock"), asyncRoute(async (req, res) => {
    res.json({ data: await services.assignUnassigned(req.user, req.params.id, req.params.batchId, req.body || {}) });
  }));
  app.post("/api/v1/products/:id/stock", auth, requirePermission("recordStock"), asyncRoute(async (req, res) => {
    res.status(201).json({
      data: await services.recordStock(req.user, req.params.id, req.body || {}, req.get("idempotency-key")),
    });
  }));

  app.get("/api/v1/alerts", auth, requirePermission("viewInventory"), asyncRoute(async (req, res) => {
    res.json({ data: await services.listAlerts(req.query) });
  }));
  app.post("/api/v1/alerts/acknowledge-all", auth, requirePermission("acknowledgeAlerts"), asyncRoute(async (req, res) => {
    res.json({ data: await services.acknowledgeAll(req.user) });
  }));
  app.post("/api/v1/alerts/:id/acknowledge", auth, requirePermission("acknowledgeAlerts"), asyncRoute(async (req, res) => {
    res.json({ data: await services.acknowledgeAlert(req.user, req.params.id) });
  }));
  app.post("/api/v1/alerts/:id/resolve", auth, requirePermission("resolveAlerts"), asyncRoute(async (req, res) => {
    res.json({ data: await services.resolveAlert(req.user, req.params.id) });
  }));

  app.get("/api/v1/change-log", auth, requirePermission("viewChangeLog"), asyncRoute(async (req, res) => {
    res.json({ data: await services.listChangeLog(req.query) });
  }));

  app.get("/api/v1/roles", auth, requirePermission("viewInventory"), asyncRoute(async (req, res) => {
    res.json({ data: permissionMatrix() });
  }));
  app.get("/api/v1/users", auth, requirePermission("manageUsers"), asyncRoute(async (req, res) => {
    res.json({ data: await services.listUsers() });
  }));
  app.post("/api/v1/users", auth, requirePermission("manageUsers"), asyncRoute(async (req, res) => {
    res.status(201).json({ data: await services.inviteUser(req.user, req.body || {}) });
  }));
  app.patch("/api/v1/users/:id", auth, requirePermission("manageUsers"), asyncRoute(async (req, res) => {
    res.json({ data: await services.updateUserAccount(req.user, req.params.id, req.body || {}) });
  }));

  app.get("/api/v1/settings", auth, requirePermission("changeSettings"), asyncRoute(async (req, res) => {
    res.json({ data: await services.getSettings() });
  }));
  app.patch("/api/v1/settings", auth, requirePermission("changeSettings"), asyncRoute(async (req, res) => {
    res.json({ data: await services.updateSettings(req.user, req.body || {}) });
  }));
  app.put("/api/v1/settings/recipients", auth, requirePermission("changeSettings"), asyncRoute(async (req, res) => {
    res.json({ data: await services.saveRecipients(req.user, req.body?.recipients) });
  }));
  app.post("/api/v1/settings/categories", auth, requirePermission("changeSettings"), asyncRoute(async (req, res) => {
    res.status(201).json({ data: await services.createCategory(req.user, req.body?.name) });
  }));
  app.patch("/api/v1/settings/categories/:id", auth, requirePermission("changeSettings"), asyncRoute(async (req, res) => {
    res.json({ data: await services.updateCategory(req.user, req.params.id, req.body || {}) });
  }));
  app.post("/api/v1/settings/units", auth, requirePermission("changeSettings"), asyncRoute(async (req, res) => {
    res.status(201).json({ data: await services.createUnit(req.user, req.body || {}) });
  }));
  app.patch("/api/v1/settings/units/:id", auth, requirePermission("changeSettings"), asyncRoute(async (req, res) => {
    res.json({ data: await services.updateUnit(req.user, req.params.id, req.body || {}) });
  }));
  app.get("/api/v1/settings/partners", auth, requirePermission("recordStock"), asyncRoute(async (req, res) => {
    res.json({ data: await services.listPartners() });
  }));
  app.post("/api/v1/settings/partners", auth, requirePermission("changeSettings"), asyncRoute(async (req, res) => {
    res.status(201).json({ data: await services.createPartner(req.user, req.body?.name) });
  }));
  app.patch("/api/v1/settings/partners/:id", auth, requirePermission("changeSettings"), asyncRoute(async (req, res) => {
    res.json({ data: await services.updatePartner(req.user, req.params.id, req.body || {}) });
  }));

  app.use((req, res) => {
    res.status(404).json({ error: { message: "That address is not part of this API." } });
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (error instanceof ZodError) {
      res.status(400).json({ error: { message: "Check the form and try again." } });
      return;
    }
    const status = error instanceof AppError ? error.status : 500;
    const message = error instanceof AppError ? error.message : "That did not save. Try again.";
    if (status === 500) console.error(error);
    res.status(status).json({ error: { message } });
  });

  return app;
}
