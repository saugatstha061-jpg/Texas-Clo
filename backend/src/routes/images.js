import { Router } from "express";
import { getRepos } from "../db.js";
import { adminRequired } from "../middleware.js";

const router = Router();

const VALID_CATEGORIES = new Set([
  "hero",
  "banner",
  "category-men",
  "category-women",
  "category-accessories",
  "gallery",
  "login-banner",
  "product",
  "general",
]);

function isValidImageUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return false;
  if (/^\/?uploads\/[^\s<>"]+$/i.test(s) || /^\.\/uploads\/[^\s<>"]+$/i.test(s)) {
    return !s.includes("..");
  }
  try {
    const parsed = new URL(s);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function normalizeImageInput(body, { partial = false } = {}) {
  const b = body || {};
  const out = {};

  if (!partial || b.url !== undefined) {
    const url = String(b.url || "").trim();
    if (!url) return { error: "Image URL is required." };
    if (!isValidImageUrl(url)) {
      return { error: "Enter a valid http:// or https:// image URL (or uploads/ path)." };
    }
    out.url = url;
  }

  if (!partial || b.title !== undefined) {
    const title = String(b.title || "").trim();
    if (title.length < 2) {
      return { error: "Image title must be at least 2 characters." };
    }
    if (title.length > 120) {
      return { error: "Image title must be 120 characters or fewer." };
    }
    out.title = title;
  }

  if (b.description !== undefined) {
    const description = String(b.description || "").trim();
    if (description.length > 500) {
      return { error: "Image description must be 500 characters or fewer." };
    }
    out.description = description;
  } else if (!partial) {
    out.description = "";
  }

  if (b.category !== undefined) {
    const rawCat = String(b.category || "").trim().toLowerCase() || "general";
    if (!VALID_CATEGORIES.has(rawCat)) {
      return { error: "Invalid image category." };
    }
    out.category = rawCat;
  } else if (!partial) {
    out.category = "general";
  }

  if (b.targetId !== undefined) {
    out.targetId = String(b.targetId || "").trim().slice(0, 64);
  } else if (!partial) {
    out.targetId = "";
  }

  return { data: out };
}

async function syncProductImageLink(repos, { oldImage, newImage }) {
  const oldLinked = oldImage && oldImage.category === "product" && oldImage.targetId;
  const newLinked = newImage && newImage.category === "product" && newImage.targetId;

  /* Same product, URL changed -> replace in place */
  if (oldLinked && newLinked && oldImage.targetId === newImage.targetId) {
    if (oldImage.url === newImage.url) return;
    const prod = await repos.products.findById(newImage.targetId);
    if (!prod) return;
    const imgs = Array.isArray(prod.images) ? prod.images.slice() : [];
    const idx = imgs.indexOf(oldImage.url);
    if (idx >= 0) imgs[idx] = newImage.url;
    else if (!imgs.includes(newImage.url)) imgs.unshift(newImage.url);
    await repos.products.update(prod.id, { images: imgs });
    return;
  }

  /* Unlink from old product */
  if (oldLinked) {
    const oldProd = await repos.products.findById(oldImage.targetId);
    if (oldProd) {
      const nextImgs = (Array.isArray(oldProd.images) ? oldProd.images : []).filter(
        (u) => u !== oldImage.url
      );
      await repos.products.update(oldProd.id, { images: nextImgs });
    }
  }

  /* Link to new product */
  if (newLinked) {
    const newProd = await repos.products.findById(newImage.targetId);
    if (newProd) {
      const nextImgs = Array.isArray(newProd.images) ? newProd.images.slice() : [];
      if (!nextImgs.includes(newImage.url)) {
        nextImgs.unshift(newImage.url);
        await repos.products.update(newProd.id, { images: nextImgs });
      }
    }
  }
}

/* GET /api/images — public list of managed images (supports ?category=) */
router.get("/", async (req, res, next) => {
  try {
    const category =
      typeof req.query.category === "string" ? req.query.category.trim().toLowerCase() : "";
    const images = await getRepos().siteImages.findAll(category ? { category } : {});
    return res.json(images);
  } catch (err) {
    return next(err);
  }
});

/* GET /api/images/:id — public single image */
router.get("/:id", async (req, res, next) => {
  try {
    const img = await getRepos().siteImages.findById(req.params.id);
    if (!img) return res.status(404).json({ error: "Image not found." });
    return res.json(img);
  } catch (err) {
    return next(err);
  }
});

/* POST /api/images — admin only */
router.post("/", adminRequired, async (req, res, next) => {
  try {
    const parsed = normalizeImageInput(req.body, { partial: false });
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    const repos = getRepos();
    const data = { ...parsed.data };
    if (data.category !== "product") {
      data.targetId = "";
    } else if (data.targetId) {
      const prod = await repos.products.findById(data.targetId);
      if (!prod) return res.status(400).json({ error: "Selected product does not exist." });
    }

    const created = await repos.siteImages.create(data);
    await syncProductImageLink(repos, { oldImage: null, newImage: created });
    return res.status(201).json(created);
  } catch (err) {
    if (err && err.code === "DUPLICATE") {
      return res.status(409).json({ error: err.message });
    }
    return next(err);
  }
});

/* PUT /api/images/:id — admin only */
router.put("/:id", adminRequired, async (req, res, next) => {
  try {
    const repos = getRepos();
    const existing = await repos.siteImages.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: "Image not found." });

    const parsed = normalizeImageInput(req.body, { partial: true });
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    const updates = { ...parsed.data };
    const nextCategory = updates.category !== undefined ? updates.category : existing.category;
    if (nextCategory !== "product") {
      updates.targetId = "";
    } else if (updates.targetId) {
      const prod = await repos.products.findById(updates.targetId);
      if (!prod) return res.status(400).json({ error: "Selected product does not exist." });
    }

    const updated = await repos.siteImages.update(req.params.id, updates);
    await syncProductImageLink(repos, { oldImage: existing, newImage: updated });
    return res.json(updated);
  } catch (err) {
    return next(err);
  }
});

/* DELETE /api/images/:id — admin only */
router.delete("/:id", adminRequired, async (req, res, next) => {
  try {
    const repos = getRepos();
    const existing = await repos.siteImages.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: "Image not found." });

    await repos.siteImages.remove(req.params.id);
    await syncProductImageLink(repos, { oldImage: existing, newImage: null });
    return res.json({ ok: true, id: req.params.id });
  } catch (err) {
    return next(err);
  }
});

export default router;
