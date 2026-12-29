import crypto from "node:crypto";
import { Router } from "express";
import { getRepos } from "../db.js";
import { ADMIN_SHOPPING_MESSAGES, adminRequired, authRequired, blockAdminShopping } from "../middleware.js";

const router = Router();

const SHIPPING_FLAT = 250;
const FREE_SHIPPING_THRESHOLD = 15000;
const TAX_RATE = 0.13;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_STATUSES = new Set(["pending", "processing", "shipped", "delivered", "cancelled"]);
const ALLOWED_PAYMENT_METHODS = new Set([
  "Cash on Delivery",
  "eSewa",
  "Khalti",
  "Bank Transfer",
  "Card",
]);

function normalizeOrderStatus(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "canceled") return "cancelled";
  return s;
}

function computeShipping(subtotal) {
  return subtotal === 0 || subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_FLAT;
}

function computeTax(subtotal) {
  return Math.round(subtotal * TAX_RATE);
}

function generateOrderId() {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `ORD-${ts}-${rand}`;
}

/* POST /api/orders — place an order (blocked for admin; validates shipping, stock & computes totals server-side) */
router.post("/", blockAdminShopping("checkout"), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!Array.isArray(b.items) || !b.items.length) {
      return res.status(400).json({ error: "Order has no items." });
    }

    const rawShip = b.shippingDetails || {};
    const shippingDetails = {
      name: String(rawShip.name || b.customer || "").trim(),
      email: String(rawShip.email || b.email || "").trim().toLowerCase(),
      phone: String(rawShip.phone || "").trim(),
      address: String(rawShip.address || "").trim(),
      city: String(rawShip.city || "").trim(),
      postalCode: String(rawShip.postalCode || "").trim(),
    };

    if (!shippingDetails.name) {
      return res.status(400).json({ error: "Please enter the recipient's full name." });
    }
    if (!EMAIL_RE.test(shippingDetails.email)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }
    if (!shippingDetails.phone) {
      return res.status(400).json({ error: "Please enter a phone number for delivery updates." });
    }
    if (!shippingDetails.address) {
      return res.status(400).json({ error: "Please enter your street address." });
    }
    if (!shippingDetails.city) {
      return res.status(400).json({ error: "Please enter your city." });
    }

    /* Prevent self-purchasing / checkout using an admin account email even without an active session */
    const emailAccount = await getRepos().users.findByEmail(shippingDetails.email);
    if (emailAccount && emailAccount.role === "admin") {
      return res.status(403).json({
        error: ADMIN_SHOPPING_MESSAGES.checkout,
        code: "ADMIN_SHOPPING_RESTRICTED",
      });
    }

    const requestedItems = [];
    for (const it of b.items) {
      const id = String(it && it.id || "").trim();
      const qty = Math.floor(Number(it && it.qty));
      if (!id) return res.status(400).json({ error: "Order contains an invalid product." });
      if (!Number.isFinite(qty) || qty < 1) {
        return res.status(400).json({ error: "Item quantities must be at least 1." });
      }
      requestedItems.push({
        key: String(it.key || ""),
        id,
        image: String(it.image || ""),
        size: String(it.size || ""),
        color: String(it.color || ""),
        qty,
      });
    }

    const clientId = String(b.clientId || "").slice(0, 80);
    const idempotencyKey = String(b.idempotencyKey || req.headers["idempotency-key"] || "").trim().slice(0, 120);
    const rawPaymentMethod = String(b.paymentMethod || "").trim();
    const paymentMethod = ALLOWED_PAYMENT_METHODS.has(rawPaymentMethod) ? rawPaymentMethod : "Cash on Delivery";
    const paymentStatus = paymentMethod === "Cash on Delivery" ? "pending" : "awaiting confirmation";
    const userId = req.user ? String(req.user._id || req.user.id || "") : "";

    if (idempotencyKey) {
      const existing = await getRepos().orders.findByIdempotencyKey(idempotencyKey);
      if (existing) {
        return res.status(200).json({ ...existing, duplicate: true });
      }
    }

    const order = await getRepos().orders.createWithStockCheck(
      {
        id: generateOrderId(),
        date: new Date().toISOString(),
        customer: shippingDetails.name,
        email: shippingDetails.email,
        userId,
        clientId,
        status: "pending",
        paymentMethod,
        paymentStatus,
        idempotencyKey,
        shippingDetails,
        computeShipping,
        computeTax,
      },
      requestedItems
    );

    if (clientId) {
      try {
        await getRepos().carts.remove(clientId);
      } catch { /* non-fatal cart cleanup error */ }
    }

    return res.status(201).json(order);
  } catch (err) {
    if (err && err.code === "DUPLICATE") {
      const key = String((req.body && req.body.idempotencyKey) || req.headers["idempotency-key"] || "").trim().slice(0, 120);
      if (key) {
        const existing = await getRepos().orders.findByIdempotencyKey(key);
        if (existing) return res.status(200).json({ ...existing, duplicate: true });
      }
      return res.status(409).json({ error: "This order was already submitted." });
    }
    if (err && err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
});

/* GET /api/orders/mine — authenticated customer's order history (blocked for admin) */
router.get("/mine", authRequired, async (req, res, next) => {
  try {
    if (req.user && req.user.role === "admin") {
      return res.status(403).json({
        error: ADMIN_SHOPPING_MESSAGES.checkout,
        code: "ADMIN_SHOPPING_RESTRICTED",
      });
    }
    const userId = String(req.user._id || req.user.id || "");
    const orders = await getRepos().orders.findByUserOrEmail(userId, req.user.email, 100);
    return res.json(orders);
  } catch (err) {
    return next(err);
  }
});

/* GET /api/orders — admin only */
router.get("/", adminRequired, async (_req, res, next) => {
  try {
    const orders = await getRepos().orders.findAll(200);
    return res.json(orders);
  } catch (err) {
    return next(err);
  }
});

/* PATCH /api/orders/:id — admin status update */
router.patch("/:id", adminRequired, async (req, res, next) => {
  try {
    const status = normalizeOrderStatus((req.body || {}).status);
    if (!VALID_STATUSES.has(status)) {
      return res.status(400).json({ error: "Invalid order status. Allowed: pending, delivered, canceled." });
    }
    const repos = getRepos();
    const { order: updated, stockAction } = await repos.orders.updateStatusWithStock(req.params.id, status);
    if (!updated) return res.status(404).json({ error: "Order not found." });
    const summary = await repos.orders.getSummary();
    return res.json({ ...updated, stockAction, summary });
  } catch (err) {
    if (err && err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
});

export default router;
