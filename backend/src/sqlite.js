import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SQLITE_PATH = path.resolve(__dirname, "..", "data", "store.db");

let sqliteDb = null;

function parseJson(value, fallback) {
  if (typeof value !== "string") return value ?? fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function isDuplicateError(err) {
  return Boolean(err && String(err.message || "").includes("UNIQUE constraint failed"));
}

function makeDuplicateError(message) {
  const err = new Error(message);
  err.code = "DUPLICATE";
  return err;
}

function computeEffectivePrice(product) {
  const price = Math.max(0, Number(product && product.price) || 0);
  const disc = Number(product && product.discountPrice) || 0;
  if (disc > 0 && disc < price) return disc;
  return price;
}

function mapProduct(row) {
  if (!row) return null;
  const statusRaw = String(row.status || "active").toLowerCase();
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    price: Number(row.price) || 0,
    oldPrice: Number(row.old_price) || 0,
    discountPrice: Number(row.discount_price) || 0,
    rating: Number(row.rating) || 0,
    reviews: Number(row.reviews) || 0,
    sizes: parseJson(row.sizes, []),
    colors: parseJson(row.colors, []),
    images: parseJson(row.images, []),
    description: row.description || "",
    tags: parseJson(row.tags, []),
    stock: Number(row.stock) || 0,
    status: statusRaw === "inactive" ? "inactive" : "active",
    createdAt: row.created_at || "",
    updatedAt: row.updated_at || "",
  };
}

function mapUser(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone || "",
    password: row.password,
    role: row.role || "customer",
    status: row.status || "active",
    tokenVersion: Number(row.token_version) || 0,
    joined: row.joined,
  };
}

function mapOrder(row) {
  if (!row) return null;
  return {
    id: row.id,
    date: row.date,
    customer: row.customer,
    email: row.email,
    userId: row.user_id || "",
    clientId: row.client_id,
    items: parseJson(row.items, []),
    subtotal: Number(row.subtotal) || 0,
    shipping: Number(row.shipping) || 0,
    tax: Number(row.tax) || 0,
    total: Number(row.total) || 0,
    status: row.status || "pending",
    paymentMethod: row.payment_method || "Cash on Delivery",
    paymentStatus: row.payment_status || "pending",
    idempotencyKey: row.idempotency_key || "",
    stockRestored: Boolean(Number(row.stock_restored) || 0),
    shippingDetails: parseJson(row.shipping_details, {}),
  };
}

function mapSubscriber(row) {
  if (!row) return null;
  return {
    email: row.email,
    joined: row.joined,
  };
}

function mapCart(row) {
  if (!row) return null;
  return {
    clientId: row.client_id,
    items: parseJson(row.items, []),
    updatedAt: row.updated_at,
  };
}

function mapSiteImage(row) {
  if (!row) return null;
  return {
    id: row.id,
    url: row.url || "",
    title: row.title || "",
    description: row.description || "",
    category: row.category || "general",
    targetId: row.target_id || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function openSqlite(dbPath = process.env.SQLITE_PATH || DEFAULT_SQLITE_PATH) {
  if (sqliteDb) return sqliteDb;

  const { DatabaseSync } = await import("node:sqlite");
  const resolved = path.resolve(dbPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });

  const db = new DatabaseSync(resolved);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      price REAL NOT NULL DEFAULT 0,
      old_price REAL NOT NULL DEFAULT 0,
      discount_price REAL NOT NULL DEFAULT 0,
      rating REAL NOT NULL DEFAULT 0,
      reviews INTEGER NOT NULL DEFAULT 0,
      sizes TEXT NOT NULL DEFAULT '[]',
      colors TEXT NOT NULL DEFAULT '[]',
      images TEXT NOT NULL DEFAULT '[]',
      description TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      stock INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      phone TEXT NOT NULL DEFAULT '',
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
      status TEXT NOT NULL DEFAULT 'active',
      token_version INTEGER NOT NULL DEFAULT 0,
      joined TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      customer TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      user_id TEXT NOT NULL DEFAULT '',
      client_id TEXT NOT NULL DEFAULT '',
      items TEXT NOT NULL DEFAULT '[]',
      subtotal REAL NOT NULL DEFAULT 0,
      shipping REAL NOT NULL DEFAULT 0,
      tax REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      payment_method TEXT NOT NULL DEFAULT 'Cash on Delivery',
      payment_status TEXT NOT NULL DEFAULT 'pending',
      idempotency_key TEXT NOT NULL DEFAULT '',
      stock_restored INTEGER NOT NULL DEFAULT 0,
      shipping_details TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS subscribers (
      email TEXT PRIMARY KEY COLLATE NOCASE,
      joined TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS carts (
      client_id TEXT PRIMARY KEY,
      items TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS site_images (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'general',
      target_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
    CREATE INDEX IF NOT EXISTS idx_orders_date ON orders(date DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(email);
    CREATE INDEX IF NOT EXISTS idx_carts_updated_at ON carts(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_site_images_category ON site_images(category);
    CREATE INDEX IF NOT EXISTS idx_site_images_updated_at ON site_images(updated_at DESC);
  `);

  /* Safe additive migrations for existing store.db files */
  const productCols = new Set(
    db.prepare("PRAGMA table_info(products)").all().map((c) => c.name)
  );
  if (!productCols.has("discount_price")) {
    db.exec("ALTER TABLE products ADD COLUMN discount_price REAL NOT NULL DEFAULT 0;");
  }
  if (!productCols.has("status")) {
    db.exec("ALTER TABLE products ADD COLUMN status TEXT NOT NULL DEFAULT 'active';");
  }
  if (!productCols.has("created_at")) {
    db.exec("ALTER TABLE products ADD COLUMN created_at TEXT NOT NULL DEFAULT '';");
  }
  if (!productCols.has("updated_at")) {
    db.exec("ALTER TABLE products ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';");
  }

  const userCols = new Set(
    db.prepare("PRAGMA table_info(users)").all().map((c) => c.name)
  );
  if (!userCols.has("token_version")) {
    db.exec("ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;");
  }
  if (!userCols.has("phone")) {
    db.exec("ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT '';");
  }
  if (!userCols.has("status")) {
    db.exec("ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';");
  }

  const orderCols = new Set(
    db.prepare("PRAGMA table_info(orders)").all().map((c) => c.name)
  );
  if (!orderCols.has("user_id")) {
    db.exec("ALTER TABLE orders ADD COLUMN user_id TEXT NOT NULL DEFAULT '';");
  }
  if (!orderCols.has("payment_method")) {
    db.exec("ALTER TABLE orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'Cash on Delivery';");
  }
  if (!orderCols.has("payment_status")) {
    db.exec("ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'pending';");
  }
  if (!orderCols.has("idempotency_key")) {
    db.exec("ALTER TABLE orders ADD COLUMN idempotency_key TEXT NOT NULL DEFAULT '';");
  }
  if (!orderCols.has("stock_restored")) {
    db.exec("ALTER TABLE orders ADD COLUMN stock_restored INTEGER NOT NULL DEFAULT 0;");
    db.exec("UPDATE orders SET stock_restored = 1 WHERE status = 'cancelled';");
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency_key ON orders(idempotency_key) WHERE idempotency_key != '';
  `);

  sqliteDb = db;
  return db;
}

export function getSqlitePath() {
  return path.resolve(process.env.SQLITE_PATH || DEFAULT_SQLITE_PATH);
}

export function createSqliteRepos(db) {
  return {
    products: {
      findAll() {
        return db.prepare("SELECT * FROM products ORDER BY id ASC").all().map(mapProduct);
      },
      findById(id) {
        return mapProduct(db.prepare("SELECT * FROM products WHERE id = ?").get(id));
      },
      adjustStock(id, delta) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const existing = mapProduct(db.prepare("SELECT * FROM products WHERE id = ?").get(id));
          if (!existing) {
            db.exec("ROLLBACK");
            return null;
          }
          const d = Math.trunc(Number(delta));
          if (!Number.isFinite(d)) {
            const err = new Error("Stock adjustment must be a valid integer.");
            err.status = 400;
            throw err;
          }
          const nextStock = Math.floor((Number(existing.stock) || 0) + d);
          if (nextStock < 0) {
            const err = new Error(`Insufficient Stock! Only ${existing.stock} items are currently available.`);
            err.status = 400;
            throw err;
          }
          const now = new Date().toISOString();
          db.prepare("UPDATE products SET stock = ?, updated_at = ? WHERE id = ?").run(nextStock, now, id);
          db.exec("COMMIT");
          return this.findById(id);
        } catch (err) {
          try { db.exec("ROLLBACK"); } catch { /* ignore */ }
          throw err;
        }
      },
      count() {
        return Number(db.prepare("SELECT COUNT(*) AS count FROM products").get().count) || 0;
      },
      create(p) {
        const now = new Date().toISOString();
        try {
          db.prepare(`
            INSERT INTO products (id, name, category, price, old_price, discount_price, rating, reviews, sizes, colors, images, description, tags, stock, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            p.id,
            p.name,
            p.category,
            Number(p.price) || 0,
            Number(p.oldPrice) || 0,
            Number(p.discountPrice) || 0,
            Number(p.rating) || 0,
            Number(p.reviews) || 0,
            JSON.stringify(p.sizes || []),
            JSON.stringify(p.colors || []),
            JSON.stringify(p.images || []),
            p.description || "",
            JSON.stringify(p.tags || []),
            Number(p.stock) || 0,
            p.status === "inactive" ? "inactive" : "active",
            p.createdAt || now,
            p.updatedAt || now
          );
          return this.findById(p.id);
        } catch (err) {
          if (isDuplicateError(err)) throw makeDuplicateError("A product with this ID already exists.");
          throw err;
        }
      },
      update(id, updates) {
        const current = this.findById(id);
        if (!current) return null;
        const merged = {
          ...current,
          ...updates,
          id: current.id,
          updatedAt: new Date().toISOString(),
        };
        db.prepare(`
          UPDATE products
          SET name = ?, category = ?, price = ?, old_price = ?, discount_price = ?, rating = ?, reviews = ?,
              sizes = ?, colors = ?, images = ?, description = ?, tags = ?, stock = ?, status = ?, updated_at = ?
          WHERE id = ?
        `).run(
          merged.name,
          merged.category,
          Number(merged.price) || 0,
          Number(merged.oldPrice) || 0,
          Number(merged.discountPrice) || 0,
          Number(merged.rating) || 0,
          Number(merged.reviews) || 0,
          JSON.stringify(merged.sizes || []),
          JSON.stringify(merged.colors || []),
          JSON.stringify(merged.images || []),
          merged.description || "",
          JSON.stringify(merged.tags || []),
          Math.max(0, Number(merged.stock) || 0),
          merged.status === "inactive" ? "inactive" : "active",
          merged.updatedAt,
          id
        );
        return this.findById(id);
      },
      remove(id) {
        const res = db.prepare("DELETE FROM products WHERE id = ?").run(id);
        return res.changes > 0;
      },
      removeIfNoPendingOrders(id) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const product = mapProduct(db.prepare("SELECT * FROM products WHERE id = ?").get(id));
          if (!product) {
            db.exec("ROLLBACK");
            return { deleted: false, reason: "NOT_FOUND" };
          }
          const activeRows = db
            .prepare("SELECT id, date, customer, total, status, items FROM orders WHERE status IN ('pending', 'processing', 'shipped') ORDER BY date DESC")
            .all()
            .map(mapOrder)
            .filter((o) => Array.isArray(o.items) && o.items.some((it) => it && it.id === id));

          if (activeRows.length > 0) {
            const pendingOrders = activeRows.filter((o) => o.status === "pending");
            db.exec("ROLLBACK");
            return {
              deleted: false,
              reason: pendingOrders.length > 0 ? "PENDING_ORDERS" : "ACTIVE_ORDERS",
              product,
              pendingOrders: pendingOrders.map((o) => ({
                id: o.id,
                status: o.status,
                customer: o.customer,
                date: o.date,
                total: o.total,
              })),
              activeOrders: activeRows.map((o) => ({
                id: o.id,
                status: o.status,
                customer: o.customer,
                date: o.date,
                total: o.total,
              })),
            };
          }

          db.prepare("DELETE FROM products WHERE id = ?").run(id);
          db.exec("COMMIT");
          return { deleted: true, product };
        } catch (err) {
          db.exec("ROLLBACK");
          throw err;
        }
      },
      replaceAll(products) {
        const now = new Date().toISOString();
        db.exec("BEGIN IMMEDIATE");
        try {
          db.prepare("DELETE FROM products").run();
          const insert = db.prepare(`
            INSERT INTO products (id, name, category, price, old_price, discount_price, rating, reviews, sizes, colors, images, description, tags, stock, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const p of products) {
            insert.run(
              p.id,
              p.name,
              p.category,
              Number(p.price) || 0,
              Number(p.oldPrice) || 0,
              Number(p.discountPrice) || 0,
              Number(p.rating) || 0,
              Number(p.reviews) || 0,
              JSON.stringify(p.sizes || []),
              JSON.stringify(p.colors || []),
              JSON.stringify(p.images || []),
              p.description || "",
              JSON.stringify(p.tags || []),
              Number(p.stock) || 0,
              p.status === "inactive" ? "inactive" : "active",
              p.createdAt || now,
              p.updatedAt || now
            );
          }
          db.exec("COMMIT");
        } catch (err) {
          db.exec("ROLLBACK");
          throw err;
        }
      },
    },

    users: {
      findByEmail(email) {
        return mapUser(db.prepare("SELECT * FROM users WHERE lower(email) = lower(?)").get(email));
      },
      findById(id) {
        return mapUser(db.prepare("SELECT * FROM users WHERE id = ?").get(id));
      },
      findAllSafe() {
        return db
          .prepare("SELECT id, name, email, phone, role, status, joined FROM users ORDER BY joined DESC")
          .all()
          .map((row) => ({
            id: row.id,
            name: row.name,
            email: row.email,
            phone: row.phone || "",
            role: row.role || "customer",
            status: row.status || "active",
            joined: row.joined,
          }));
      },
      countActiveAdmins() {
        return (
          Number(
            db
              .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND (status = 'active' OR status IS NULL OR status = '')")
              .get().count
          ) || 0
        );
      },
      count() {
        return Number(db.prepare("SELECT COUNT(*) AS count FROM users").get().count) || 0;
      },
      create({ name, email, phone = "", password, role = "customer", status = "active", joined = new Date().toISOString() }) {
        const id = crypto.randomUUID();
        try {
          db.prepare(`
            INSERT INTO users (id, name, email, phone, password, role, status, joined)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(id, name, email.toLowerCase(), String(phone || "").trim(), password, role, status, joined);
          return this.findById(id);
        } catch (err) {
          if (isDuplicateError(err)) throw makeDuplicateError("An account with this email already exists.");
          throw err;
        }
      },
      updateRole(id, role) {
        db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, id);
        return this.findById(id);
      },
      changeRoleSafe(targetId, newRole, actorId) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const target = mapUser(db.prepare("SELECT * FROM users WHERE id = ?").get(targetId));
          if (!target) {
            db.exec("ROLLBACK");
            const err = new Error("User not found.");
            err.status = 404;
            throw err;
          }
          if (target.status === "deactivated") {
            db.exec("ROLLBACK");
            const err = new Error("Cannot change the role of a deactivated account.");
            err.status = 400;
            throw err;
          }
          if (String(targetId) === String(actorId) && target.role === "admin" && newRole !== "admin") {
            db.exec("ROLLBACK");
            const err = new Error("You cannot demote your own administrator account.");
            err.status = 400;
            throw err;
          }
          if (target.role === "admin" && newRole !== "admin") {
            const adminCount =
              Number(
                db
                  .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND (status = 'active' OR status IS NULL OR status = '')")
                  .get().count
              ) || 0;
            if (adminCount <= 1) {
              db.exec("ROLLBACK");
              const err = new Error("Cannot demote the last remaining administrator account.");
              err.status = 400;
              throw err;
            }
          }
          db.prepare("UPDATE users SET role = ? WHERE id = ?").run(newRole, targetId);
          const updated = mapUser(db.prepare("SELECT * FROM users WHERE id = ?").get(targetId));
          db.exec("COMMIT");
          return {
            id: updated.id,
            name: updated.name,
            email: updated.email,
            phone: updated.phone || "",
            role: updated.role,
            status: updated.status || "active",
            joined: updated.joined,
          };
        } catch (err) {
          try { db.exec("ROLLBACK"); } catch { /* ignore */ }
          throw err;
        }
      },
      deleteOrDeactivateSafe(targetId, actorId) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const target = mapUser(db.prepare("SELECT * FROM users WHERE id = ?").get(targetId));
          if (!target) {
            db.exec("ROLLBACK");
            const err = new Error("User not found.");
            err.status = 404;
            throw err;
          }
          if (String(targetId) === String(actorId)) {
            db.exec("ROLLBACK");
            const err = new Error("You cannot delete your own administrator account.");
            err.status = 400;
            throw err;
          }
          if (target.role === "admin" && target.status !== "deactivated") {
            const adminCount =
              Number(
                db
                  .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND (status = 'active' OR status IS NULL OR status = '')")
                  .get().count
              ) || 0;
            if (adminCount <= 1) {
              db.exec("ROLLBACK");
              const err = new Error("Cannot delete the last remaining administrator account.");
              err.status = 400;
              throw err;
            }
          }

          const orderCountRow = db
            .prepare("SELECT COUNT(*) AS count FROM orders WHERE user_id = ? OR lower(email) = lower(?)")
            .get(String(target.id), String(target.email || ""));
          const orderCount = Number(orderCountRow && orderCountRow.count) || 0;

          if (orderCount > 0) {
            const shortId = String(target.id).slice(0, 8);
            const anonEmail = `deleted-${shortId}-${Date.now().toString(36)}@deleted.local`;
            db.prepare(`
              UPDATE users
              SET name = 'Deleted User',
                  email = ?,
                  phone = '',
                  password = '!deleted!',
                  role = 'customer',
                  status = 'deactivated',
                  token_version = token_version + 1
              WHERE id = ?
            `).run(anonEmail, targetId);
            db.exec("COMMIT");
            return {
              ok: true,
              action: "deactivated",
              id: targetId,
              orderCount,
              message: `User has ${orderCount} order${orderCount === 1 ? "" : "s"}. Account was deactivated and anonymized to preserve order history and financial records.`,
            };
          }

          db.prepare("DELETE FROM users WHERE id = ?").run(targetId);
          db.exec("COMMIT");
          return {
            ok: true,
            action: "deleted",
            id: targetId,
            orderCount: 0,
            message: "User account permanently deleted.",
          };
        } catch (err) {
          try { db.exec("ROLLBACK"); } catch { /* ignore */ }
          throw err;
        }
      },
      updatePassword(id, passwordHash) {
        db.prepare("UPDATE users SET password = ? WHERE id = ?").run(passwordHash, id);
        return this.findById(id);
      },
      incrementTokenVersion(id) {
        db.prepare("UPDATE users SET token_version = token_version + 1 WHERE id = ?").run(id);
        return this.findById(id);
      },
    },

    orders: {
      createWithStockCheck(orderData, requestedItems) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const selectProd = db.prepare("SELECT * FROM products WHERE id = ?");
          const decStock = db.prepare("UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?");

          const verifiedItems = [];
          for (const reqItem of requestedItems) {
            const product = mapProduct(selectProd.get(reqItem.id));
            if (!product) {
              const err = new Error(`Product "${reqItem.id}" was not found.`);
              err.status = 400;
              throw err;
            }
            if (product.status === "inactive") {
              const err = new Error(`"${product.name}" is currently unavailable.`);
              err.status = 400;
              throw err;
            }
            const res = decStock.run(reqItem.qty, reqItem.id, reqItem.qty);
            if (res.changes === 0) {
              const err = new Error(`Insufficient Stock! Only ${product.stock} items are currently available.`);
              err.status = 400;
              throw err;
            }
            verifiedItems.push({
              key: reqItem.key || `${product.id}__${reqItem.size}__${reqItem.color}`,
              id: product.id,
              name: product.name,
              image: reqItem.image || (product.images && product.images[0]) || "",
              price: computeEffectivePrice(product),
              size: reqItem.size,
              color: reqItem.color,
              qty: reqItem.qty,
            });
          }

          const subtotal = verifiedItems.reduce((sum, item) => sum + item.price * item.qty, 0);
          const shipping = orderData.computeShipping(subtotal);
          const tax = orderData.computeTax(subtotal);
          const total = subtotal + shipping + tax;

          db.prepare(`
            INSERT INTO orders (id, date, customer, email, user_id, client_id, items, subtotal, shipping, tax, total, status, payment_method, payment_status, idempotency_key, shipping_details)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            orderData.id,
            orderData.date,
            orderData.customer,
            orderData.email,
            orderData.userId || "",
            orderData.clientId,
            JSON.stringify(verifiedItems),
            subtotal,
            shipping,
            tax,
            total,
            orderData.status || "pending",
            orderData.paymentMethod || "Cash on Delivery",
            orderData.paymentStatus || "pending",
            orderData.idempotencyKey || "",
            JSON.stringify(orderData.shippingDetails || {})
          );

          db.exec("COMMIT");
          return this.findById(orderData.id);
        } catch (err) {
          db.exec("ROLLBACK");
          if (isDuplicateError(err)) throw makeDuplicateError("Duplicate order submission detected.");
          throw err;
        }
      },
      findById(id) {
        return mapOrder(db.prepare("SELECT * FROM orders WHERE id = ?").get(id));
      },
      findByIdempotencyKey(key) {
        if (!key) return null;
        return mapOrder(db.prepare("SELECT * FROM orders WHERE idempotency_key = ?").get(key));
      },
      findAll(limit = 200) {
        return db
          .prepare("SELECT * FROM orders ORDER BY date DESC LIMIT ?")
          .all(limit)
          .map(mapOrder);
      },
      findByEmail(email, limit = 100) {
        return db
          .prepare("SELECT * FROM orders WHERE lower(email) = lower(?) ORDER BY date DESC LIMIT ?")
          .all(email, limit)
          .map(mapOrder);
      },
      findByUserOrEmail(userId, email, limit = 100) {
        if (userId) {
          return db
            .prepare("SELECT * FROM orders WHERE user_id = ? OR lower(email) = lower(?) ORDER BY date DESC LIMIT ?")
            .all(String(userId), String(email || ""), limit)
            .map(mapOrder);
        }
        return this.findByEmail(email, limit);
      },
      getSummary() {
        const row = db
          .prepare(`
            SELECT
              COUNT(*) AS count,
              COALESCE(SUM(CASE WHEN status IN ('pending', 'processing', 'shipped') THEN 1 ELSE 0 END), 0) AS pending,
              COALESCE(SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END), 0) AS delivered,
              COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled,
              COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total ELSE 0 END), 0) AS revenue
            FROM orders
          `)
          .get();
        return {
          count: Number(row.count) || 0,
          pending: Number(row.pending) || 0,
          delivered: Number(row.delivered) || 0,
          cancelled: Number(row.cancelled) || 0,
          revenue: Number(row.revenue) || 0,
        };
      },
      updateStatus(id, status) {
        return this.updateStatusWithStock(id, status).order;
      },
      updateStatusWithStock(id, nextStatus) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const existing = mapOrder(db.prepare("SELECT * FROM orders WHERE id = ?").get(id));
          if (!existing) {
            db.exec("ROLLBACK");
            return { order: null, stockAction: "none" };
          }
          const items = Array.isArray(existing.items) ? existing.items : [];
          let stockAction = "none";
          let nextRestored = existing.stockRestored ? 1 : 0;
          const now = new Date().toISOString();

          if (nextStatus === "cancelled" && !existing.stockRestored) {
            const incStmt = db.prepare("UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?");
            for (const it of items) {
              const qty = Math.max(0, Math.floor(Number(it && it.qty) || 0));
              if (it && it.id && qty > 0) {
                incStmt.run(qty, now, String(it.id));
              }
            }
            nextRestored = 1;
            stockAction = "restored";
          } else if (nextStatus !== "cancelled" && existing.stockRestored) {
            const selProd = db.prepare("SELECT * FROM products WHERE id = ?");
            const decStmt = db.prepare("UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND stock >= ?");
            for (const it of items) {
              const qty = Math.max(0, Math.floor(Number(it && it.qty) || 0));
              if (!it || !it.id || qty <= 0) continue;
              const prod = mapProduct(selProd.get(String(it.id)));
              if (!prod) continue;
              const res = decStmt.run(qty, now, String(it.id), qty);
              if (res.changes === 0) {
                const err = new Error(`Insufficient Stock! Only ${prod.stock} items are currently available.`);
                err.status = 400;
                throw err;
              }
            }
            nextRestored = 0;
            stockAction = "deducted";
          }

          db.prepare("UPDATE orders SET status = ?, stock_restored = ? WHERE id = ?").run(
            nextStatus,
            nextRestored,
            id
          );
          const updated = mapOrder(db.prepare("SELECT * FROM orders WHERE id = ?").get(id));
          db.exec("COMMIT");
          return { order: updated, stockAction };
        } catch (err) {
          try { db.exec("ROLLBACK"); } catch { /* ignore */ }
          throw err;
        }
      },
      findActiveByProductId(productId) {
        const rows = db
          .prepare("SELECT id, date, customer, total, status, items FROM orders WHERE status IN ('pending', 'processing', 'shipped') ORDER BY date DESC")
          .all()
          .map(mapOrder);
        return rows.filter((o) => Array.isArray(o.items) && o.items.some((it) => it && it.id === productId));
      },
      findAllActive() {
        return db
          .prepare("SELECT id, date, customer, total, status, items FROM orders WHERE status IN ('pending', 'processing', 'shipped') ORDER BY date DESC")
          .all()
          .map(mapOrder);
      },
    },

    subscribers: {
      findByEmail(email) {
        return mapSubscriber(db.prepare("SELECT * FROM subscribers WHERE lower(email) = lower(?)").get(email));
      },
      create(email) {
        const clean = email.toLowerCase();
        const joined = new Date().toISOString();
        try {
          db.prepare("INSERT INTO subscribers (email, joined) VALUES (?, ?)").run(clean, joined);
          return { email: clean, joined, created: true };
        } catch (err) {
          if (isDuplicateError(err)) {
            const existing = this.findByEmail(clean);
            return existing ? { ...existing, created: false } : null;
          }
          throw err;
        }
      },
      findAll() {
        return db.prepare("SELECT * FROM subscribers ORDER BY joined DESC").all().map(mapSubscriber);
      },
    },

    carts: {
      upsert(clientId, items) {
        const updatedAt = new Date().toISOString();
        db.prepare(`
          INSERT INTO carts (client_id, items, updated_at)
          VALUES (?, ?, ?)
          ON CONFLICT(client_id) DO UPDATE SET items = excluded.items, updated_at = excluded.updated_at
        `).run(clientId, JSON.stringify(items), updatedAt);
        return { clientId, items, updatedAt };
      },
      remove(clientId) {
        db.prepare("DELETE FROM carts WHERE client_id = ?").run(clientId);
      },
      findAll(limit = 100) {
        return db
          .prepare("SELECT * FROM carts ORDER BY updated_at DESC LIMIT ?")
          .all(limit)
          .map(mapCart)
          .filter((c) => c.items.length > 0);
      },
    },

    siteImages: {
      findAll({ category } = {}) {
        if (category) {
          return db
            .prepare("SELECT * FROM site_images WHERE lower(category) = lower(?) ORDER BY updated_at DESC")
            .all(category)
            .map(mapSiteImage);
        }
        return db
          .prepare("SELECT * FROM site_images ORDER BY updated_at DESC")
          .all()
          .map(mapSiteImage);
      },
      findById(id) {
        return mapSiteImage(db.prepare("SELECT * FROM site_images WHERE id = ?").get(id));
      },
      adjustStock(id, delta) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const existing = mapProduct(db.prepare("SELECT * FROM products WHERE id = ?").get(id));
          if (!existing) {
            db.exec("ROLLBACK");
            return null;
          }
          const d = Math.trunc(Number(delta));
          if (!Number.isFinite(d)) {
            const err = new Error("Stock adjustment must be a valid integer.");
            err.status = 400;
            throw err;
          }
          const nextStock = Math.floor((Number(existing.stock) || 0) + d);
          if (nextStock < 0) {
            const err = new Error(`Insufficient Stock! Only ${existing.stock} items are currently available.`);
            err.status = 400;
            throw err;
          }
          const now = new Date().toISOString();
          db.prepare("UPDATE products SET stock = ?, updated_at = ? WHERE id = ?").run(nextStock, now, id);
          db.exec("COMMIT");
          return this.findById(id);
        } catch (err) {
          try { db.exec("ROLLBACK"); } catch { /* ignore */ }
          throw err;
        }
      },
      count() {
        return Number(db.prepare("SELECT COUNT(*) AS count FROM site_images").get().count) || 0;
      },
      create(data) {
        const now = new Date().toISOString();
        const id = data.id || `img-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
        try {
          db.prepare(`
            INSERT INTO site_images (id, url, title, description, category, target_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            id,
            data.url,
            data.title,
            data.description || "",
            data.category || "general",
            data.targetId || "",
            data.createdAt || now,
            data.updatedAt || now
          );
          return this.findById(id);
        } catch (err) {
          if (isDuplicateError(err)) throw makeDuplicateError("An image with this ID already exists.");
          throw err;
        }
      },
      update(id, updates) {
        const current = this.findById(id);
        if (!current) return null;
        const merged = {
          ...current,
          ...updates,
          id: current.id,
          updatedAt: new Date().toISOString(),
        };
        db.prepare(`
          UPDATE site_images
          SET url = ?, title = ?, description = ?, category = ?, target_id = ?, updated_at = ?
          WHERE id = ?
        `).run(
          merged.url,
          merged.title,
          merged.description || "",
          merged.category || "general",
          merged.targetId || "",
          merged.updatedAt,
          id
        );
        return this.findById(id);
      },
      remove(id) {
        const res = db.prepare("DELETE FROM site_images WHERE id = ?").run(id);
        return res.changes > 0;
      },
      replaceAll(list) {
        db.exec("BEGIN IMMEDIATE");
        try {
          db.prepare("DELETE FROM site_images").run();
          const insert = db.prepare(`
            INSERT INTO site_images (id, url, title, description, category, target_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `);
          const now = new Date().toISOString();
          for (const img of list) {
            insert.run(
              img.id,
              img.url,
              img.title,
              img.description || "",
              img.category || "general",
              img.targetId || "",
              img.createdAt || now,
              img.updatedAt || now
            );
          }
          db.exec("COMMIT");
        } catch (err) {
          db.exec("ROLLBACK");
          throw err;
        }
      },
    },
  };
}
