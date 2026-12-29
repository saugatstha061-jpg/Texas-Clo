import { Router } from "express";
import { getRepos } from "../db.js";
import { adminRequired, resolveAuthenticatedUser } from "../middleware.js";

const router = Router();

const CATEGORY_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const VALID_STATUSES = new Set(["active", "inactive"]);
const DEFAULT_CATEGORIES = ["men", "women", "accessories"];

async function isRequestAdmin(req) {
  const user = await resolveAuthenticatedUser(req);
  return Boolean(user && user.role === "admin");
}

function effectivePrice(p) {
  const price = Math.max(0, Number(p && p.price) || 0);
  const disc = Number(p && p.discountPrice) || 0;
  return disc > 0 && disc < price ? disc : price;
}

function isValidImageRef(url) {
  const s = String(url || "").trim();
  if (!s) return false;
  if (/^(https?:\/\/|\/uploads\/|\.?\/?uploads\/)/i.test(s)) return !s.includes("..");
  if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(s)) return true;
  if (!s.startsWith("//") && !/^[a-z][a-z0-9+.-]*:/i.test(s)) return !s.includes("..");
  return false;
}

function normalizeProductInput(body, { partial = false, existing = null } = {}) {
  const b = body || {};
  const out = {};

  if (!partial || b.id !== undefined) {
    const id = String(b.id || "").trim();
    if (!id && !partial) return { error: "Product ID is required." };
    if (id) {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
        return { error: "Product ID may only contain letters, numbers, hyphens, and underscores." };
      }
      out.id = id;
    }
  }

  if (!partial || b.name !== undefined) {
    const name = String(b.name || "").trim();
    if (name.length < 2) return { error: "Product name must be at least 2 characters." };
    if (name.length > 140) return { error: "Product name must be 140 characters or fewer." };
    out.name = name;
  }

  if (!partial || b.category !== undefined) {
    const category = String(b.category || "").trim().toLowerCase();
    if (!CATEGORY_SLUG_RE.test(category)) {
      return {
        error: "Category must be a lowercase slug (e.g. men, women, accessories, t-shirts, hoodies, jeans).",
      };
    }
    out.category = category;
  }

  if (!partial || b.price !== undefined) {
    const price = Number(b.price);
    if (!Number.isFinite(price) || price < 0) return { error: "Price must be a non-negative number." };
    out.price = Math.round(price);
  }

  if (b.oldPrice !== undefined) {
    const oldPrice = Number(b.oldPrice);
    if (!Number.isFinite(oldPrice) || oldPrice < 0) return { error: "Original price must be a non-negative number." };
    out.oldPrice = Math.round(oldPrice);
  } else if (!partial) {
    out.oldPrice = 0;
  }

  if (b.discountPrice !== undefined) {
    const raw = b.discountPrice === "" || b.discountPrice === null ? 0 : Number(b.discountPrice);
    if (!Number.isFinite(raw) || raw < 0) {
      return { error: "Discount price must be a non-negative number." };
    }
    out.discountPrice = Math.round(raw);
  } else if (!partial) {
    out.discountPrice = 0;
  }

  /* Ensure discountPrice (when set) is strictly less than the regular price */
  const nextPrice = out.price !== undefined ? out.price : existing ? Number(existing.price) || 0 : 0;
  const nextDiscount =
    out.discountPrice !== undefined
      ? out.discountPrice
      : existing
      ? Number(existing.discountPrice) || 0
      : 0;
  if (nextDiscount > 0 && nextDiscount >= nextPrice) {
    return { error: "Discount price must be less than the regular product price." };
  }

  if (b.stock !== undefined) {
    const stock = Number(b.stock);
    if (!Number.isFinite(stock) || stock < 0) return { error: "Stock must be a non-negative integer." };
    out.stock = Math.floor(stock);
  } else if (!partial) {
    out.stock = 0;
  }

  if (b.status !== undefined) {
    const status = String(b.status || "").trim().toLowerCase();
    if (!VALID_STATUSES.has(status)) {
      return { error: "Product status must be either active or inactive." };
    }
    out.status = status;
  } else if (!partial) {
    out.status = "active";
  }

  if (b.rating !== undefined) {
    const rating = Number(b.rating);
    out.rating = Number.isFinite(rating) ? Math.max(0, Math.min(5, rating)) : 0;
  } else if (!partial) {
    out.rating = 4.5;
  }

  if (b.reviews !== undefined) {
    const reviews = Number(b.reviews);
    out.reviews = Number.isFinite(reviews) ? Math.max(0, Math.floor(reviews)) : 0;
  } else if (!partial) {
    out.reviews = 0;
  }

  if (b.sizes !== undefined) {
    const rawSizes = Array.isArray(b.sizes)
      ? b.sizes.map((s) => String(s).trim()).filter(Boolean)
      : String(b.sizes || "").split(",").map((s) => s.trim()).filter(Boolean);
    const seen = new Set();
    out.sizes = rawSizes.filter((s) => {
      const k = s.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (!out.sizes.length) out.sizes = ["One Size"];
  } else if (!partial) {
    out.sizes = ["One Size"];
  }

  if (b.colors !== undefined) {
    if (Array.isArray(b.colors)) {
      out.colors = b.colors
        .filter((c) => c && String(c.name || "").trim())
        .map((c) => {
          const hex = String(c.hex || "#141414").trim();
          return {
            name: String(c.name).trim().slice(0, 40),
            hex: HEX_COLOR_RE.test(hex) ? hex : "#141414",
          };
        });
    } else {
      out.colors = [{ name: "Black", hex: "#141414" }];
    }
    if (!out.colors.length) out.colors = [{ name: "Black", hex: "#141414" }];
  } else if (!partial) {
    out.colors = [{ name: "Black", hex: "#141414" }];
  }

  if (b.images !== undefined) {
    const rawImages = Array.isArray(b.images)
      ? b.images.map((u) => String(u).trim()).filter(Boolean)
      : String(b.images || "").split(/\r?\n|,/).map((u) => u.trim()).filter(Boolean);
    const invalid = rawImages.find((u) => !isValidImageRef(u));
    if (invalid) {
      return { error: "Images must be valid http(s) URLs, uploaded image paths, or PNG/JPG/WebP/GIF data URLs." };
    }
    /* Deduplicate preserving order */
    const seenImgs = new Set();
    out.images = rawImages.filter((u) => {
      if (seenImgs.has(u)) return false;
      seenImgs.add(u);
      return true;
    });
  } else if (!partial) {
    out.images = [];
  }

  if (b.description !== undefined) {
    const description = String(b.description || "").trim();
    if (description.length > 2000) {
      return { error: "Description must be 2000 characters or fewer." };
    }
    out.description = description;
  } else if (!partial) {
    out.description = "";
  }

  if (b.tags !== undefined) {
    out.tags = Array.isArray(b.tags)
      ? b.tags.map((t) => String(t).trim()).filter(Boolean)
      : String(b.tags || "").split(",").map((t) => t.trim()).filter(Boolean);
  } else if (!partial) {
    out.tags = [];
  }

  return { data: out };
}

/* GET /api/products/categories — unique categories with product counts */
router.get("/categories", async (req, res, next) => {
  try {
    const admin = await isRequestAdmin(req);
    const includeInactive = admin && String(req.query.includeInactive || "").toLowerCase() === "true";
    const all = await getRepos().products.findAll();
    const filtered = includeInactive ? all : all.filter((p) => p.status !== "inactive");

    const counts = new Map();
    for (const c of DEFAULT_CATEGORIES) counts.set(c, 0);
    for (const p of filtered) {
      const cat = String(p.category || "").toLowerCase();
      if (cat) counts.set(cat, (counts.get(cat) || 0) + 1);
    }

    const categories = Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
    return res.json(categories);
  } catch (err) {
    return next(err);
  }
});

/* GET /api/products — full catalog with filtering, sorting & optional pagination */
router.get("/", async (req, res, next) => {
  try {
    const admin = await isRequestAdmin(req);
    const includeInactive = admin && String(req.query.includeInactive || "").toLowerCase() === "true";
    let products = await getRepos().products.findAll();

    if (!includeInactive) {
      products = products.filter((p) => p.status !== "inactive");
    }

    const category = typeof req.query.category === "string" ? req.query.category.trim().toLowerCase() : "";
    const statusFilter = typeof req.query.status === "string" ? req.query.status.trim().toLowerCase() : "";
    const stockFilter = typeof req.query.stock === "string" ? req.query.stock.trim().toLowerCase() : "";
    const tag = typeof req.query.tag === "string" ? req.query.tag.trim() : "";
    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    const size = typeof req.query.size === "string" ? req.query.size.trim().toLowerCase() : "";
    const color = typeof req.query.color === "string" ? req.query.color.trim().toLowerCase() : "";
    const maxPrice = req.query.maxPrice !== undefined ? Number(req.query.maxPrice) : NaN;
    const sort = typeof req.query.sort === "string" ? req.query.sort.trim() : "";

    if (category) {
      const cats = category.split(",").map((c) => c.trim()).filter(Boolean);
      products = products.filter((p) => cats.includes(String(p.category || "").toLowerCase()));
    }
    if (includeInactive && VALID_STATUSES.has(statusFilter)) {
      products = products.filter((p) => (p.status || "active") === statusFilter);
    }
    if (stockFilter === "out") {
      products = products.filter((p) => (Number(p.stock) || 0) <= 0);
    } else if (stockFilter === "low") {
      products = products.filter((p) => (Number(p.stock) || 0) > 0 && (Number(p.stock) || 0) <= 5);
    } else if (stockFilter === "in") {
      products = products.filter((p) => (Number(p.stock) || 0) > 0);
    }
    if (tag) {
      products = products.filter((p) => Array.isArray(p.tags) && p.tags.includes(tag));
    }
    if (size) {
      products = products.filter(
        (p) => Array.isArray(p.sizes) && p.sizes.some((s) => String(s).toLowerCase() === size)
      );
    }
    if (color) {
      products = products.filter(
        (p) =>
          Array.isArray(p.colors) &&
          p.colors.some((c) => c && String(c.name || "").toLowerCase() === color)
      );
    }
    if (Number.isFinite(maxPrice) && maxPrice >= 0) {
      products = products.filter((p) => effectivePrice(p) <= maxPrice);
    }
    if (q) {
      products = products.filter(
        (p) =>
          String(p.id || "").toLowerCase().includes(q) ||
          String(p.name || "").toLowerCase().includes(q) ||
          String(p.category || "").toLowerCase().includes(q) ||
          String(p.description || "").toLowerCase().includes(q)
      );
    }

    if (sort === "priceLow") {
      products.sort((a, b) => effectivePrice(a) - effectivePrice(b));
    } else if (sort === "priceHigh") {
      products.sort((a, b) => effectivePrice(b) - effectivePrice(a));
    } else if (sort === "nameAsc") {
      products.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    } else if (sort === "stockLow") {
      products.sort((a, b) => (Number(a.stock) || 0) - (Number(b.stock) || 0));
    } else if (sort === "ratingHigh") {
      products.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
    } else if (sort === "newest") {
      products.sort((a, b) => {
        const bNew = (b.tags || []).includes("newArrival") ? 1 : 0;
        const aNew = (a.tags || []).includes("newArrival") ? 1 : 0;
        if (bNew !== aNew) return bNew - aNew;
        const bTime = Date.parse(b.createdAt || b.updatedAt || 0) || 0;
        const aTime = Date.parse(a.createdAt || a.updatedAt || 0) || 0;
        return bTime - aTime;
      });
    }

    const wantsPagination = req.query.page !== undefined || req.query.paginate === "1";
    if (wantsPagination) {
      const limit = Math.max(1, Math.min(100, Math.floor(Number(req.query.limit) || 12)));
      const total = products.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const page = Math.max(1, Math.min(totalPages, Math.floor(Number(req.query.page) || 1)));
      const start = (page - 1) * limit;
      return res.json({
        items: products.slice(start, start + limit),
        total,
        page,
        limit,
        totalPages,
      });
    }

    return res.json(products);
  } catch (err) {
    return next(err);
  }
});

/* GET /api/products/:id */
router.get("/:id", async (req, res, next) => {
  try {
    const product = await getRepos().products.findById(req.params.id);
    if (!product) return res.status(404).json({ error: "Product not found." });
    if (product.status === "inactive" && !(await isRequestAdmin(req))) {
      return res.status(404).json({ error: "Product not found." });
    }
    return res.json(product);
  } catch (err) {
    return next(err);
  }
});

/* POST /api/products — admin only */
router.post("/", adminRequired, async (req, res, next) => {
  try {
    const body = req.body || {};
    const id = String(body.id || "").trim() || `p-${Date.now().toString(36)}`;
    const parsed = normalizeProductInput({ ...body, id }, { partial: false });
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const created = await getRepos().products.create(parsed.data);
    return res.status(201).json(created);
  } catch (err) {
    if (err && err.code === "DUPLICATE") {
      return res.status(409).json({ error: err.message });
    }
    return next(err);
  }
});

/* PUT /api/products/:id — admin only */
router.put("/:id", adminRequired, async (req, res, next) => {
  try {
    const repos = getRepos();
    const existing = await repos.products.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: "Product not found." });

    const parsed = normalizeProductInput(req.body, { partial: true, existing });
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const updated = await repos.products.update(req.params.id, parsed.data);
    return res.json(updated);
  } catch (err) {
    return next(err);
  }
});

/* PATCH /api/products/:id/stock — admin only atomic stock set or restock delta */
router.patch("/:id/stock", adminRequired, async (req, res, next) => {
  try {
    const body = req.body || {};
    const repos = getRepos();
    if (body.delta !== undefined) {
      const delta = Number(body.delta);
      if (!Number.isFinite(delta) || !Number.isInteger(delta)) {
        return res.status(400).json({ error: "Stock adjustment must be a whole number." });
      }
      const updated = await repos.products.adjustStock(req.params.id, delta);
      if (!updated) return res.status(404).json({ error: "Product not found." });
      return res.json(updated);
    }
    const stock = Number(body.stock);
    if (!Number.isFinite(stock) || stock < 0 || !Number.isInteger(stock)) {
      return res.status(400).json({ error: "Stock must be a non-negative whole number." });
    }
    const updated = await repos.products.update(req.params.id, { stock: Math.floor(stock) });
    if (!updated) return res.status(404).json({ error: "Product not found." });
    return res.json(updated);
  } catch (err) {
    if (err && err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
});

/* PATCH /api/products/:id/status — admin only quick status toggle */
router.patch("/:id/status", adminRequired, async (req, res, next) => {
  try {
    const status = String((req.body || {}).status || "").trim().toLowerCase();
    if (!VALID_STATUSES.has(status)) {
      return res.status(400).json({ error: "Status must be either active or inactive." });
    }
    const updated = await getRepos().products.update(req.params.id, { status });
    if (!updated) return res.status(404).json({ error: "Product not found." });
    return res.json(updated);
  } catch (err) {
    return next(err);
  }
});

/* DELETE /api/products/:id — admin only; blocks deletion if active/pending orders exist */
router.delete("/:id", adminRequired, async (req, res, next) => {
  try {
    const repos = getRepos();
    const existing = await repos.products.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: "Product not found." });

    const activeOrders = await repos.orders.findActiveByProductId(req.params.id);
    if (activeOrders.length > 0) {
      const orderIds = activeOrders.slice(0, 3).map((o) => o.id).join(", ");
      const suffix = activeOrders.length > 3 ? ` (+${activeOrders.length - 3} more)` : "";
      return res.status(409).json({
        error: `Cannot delete "${existing.name}" because it is referenced in ${activeOrders.length} active order${activeOrders.length === 1 ? "" : "s"} (${orderIds}${suffix}). Set its status to Inactive instead.`,
        activeOrders: activeOrders.map((o) => ({ id: o.id, status: o.status })),
      });
    }

    await repos.products.remove(req.params.id);

    /* Unlink any site image library entries pointing to the deleted product */
    try {
      const imgs = await repos.siteImages.findAll({ category: "product" });
      for (const img of imgs) {
        if (img.targetId === req.params.id) {
          await repos.siteImages.update(img.id, { targetId: "" });
        }
      }
    } catch { /* non-fatal cleanup */ }

    return res.json({ ok: true, id: req.params.id });
  } catch (err) {
    return next(err);
  }
});

export default router;
