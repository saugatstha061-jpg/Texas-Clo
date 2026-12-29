import { Router } from "express";
import { getRepos } from "../db.js";
import { adminRequired, blockAdminShopping } from "../middleware.js";

const router = Router();

function sanitizeCartItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .filter((it) => it && typeof it === "object" && it.id)
    .map((it) => ({
      key: String(it.key || `${it.id}__${it.size || ""}__${it.color || ""}`).slice(0, 160),
      id: String(it.id).slice(0, 64),
      name: String(it.name || "").slice(0, 200),
      image: String(it.image || "").slice(0, 500),
      price: Math.max(0, Number(it.price) || 0),
      size: String(it.size || "").slice(0, 40),
      color: String(it.color || "").slice(0, 60),
      qty: Math.max(1, Math.floor(Number(it.qty) || 1)),
    }));
}

/* PUT /api/cart/:clientId — upsert (or delete when empty) a cart snapshot (blocked for admin) */
router.put("/:clientId", blockAdminShopping("cart"), async (req, res, next) => {
  try {
    const clientId = String(req.params.clientId || "").trim().slice(0, 80);
    if (!clientId) return res.status(400).json({ error: "Missing client id." });

    const items = sanitizeCartItems((req.body || {}).items);
    if (!items.length) {
      await getRepos().carts.remove(clientId);
      return res.json({ clientId, items: [], updatedAt: new Date().toISOString() });
    }

    const cart = await getRepos().carts.upsert(clientId, items);
    return res.json(cart);
  } catch (err) {
    return next(err);
  }
});

/* GET /api/cart — admin only (active non-empty carts) */
router.get("/", adminRequired, async (_req, res, next) => {
  try {
    const carts = await getRepos().carts.findAll(100);
    return res.json(carts);
  } catch (err) {
    return next(err);
  }
});

export default router;
