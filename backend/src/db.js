import bcrypt from "bcryptjs";
import dotenv from "dotenv";
import fs from "node:fs";
import mongoose from "mongoose";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSqliteRepos, getSqlitePath, openSqlite } from "./sqlite.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRODUCTS_JSON_PATH = path.resolve(__dirname, "..", "..", "frontend", "data", "products.json");
const SITE_IMAGES_JSON_PATH = path.resolve(__dirname, "..", "..", "frontend", "data", "site-images.json");

/* Load environment files. atlas-credentials.env (project root) holds the
   MongoDB Atlas connection; backend/.env overrides individual vars. */
dotenv.config({ path: path.resolve(__dirname, "..", "..", "atlas-credentials.env") });
dotenv.config({ path: path.resolve(__dirname, "..", ".env"), override: true });

const DB_NAME = process.env.DB_NAME || "texas_clothing";

function buildMongoUri(rawUri, dbName) {
  const trimmed = String(rawUri || "").trim();
  if (!trimmed) return `mongodb://localhost:27017/${dbName}`;

  const qIdx = trimmed.indexOf("?");
  const base = (qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed).replace(/\/+$/, "");
  const query = qIdx >= 0 ? trimmed.slice(qIdx) : "";

  /* Append database name only if the URI doesn't already specify one after the host */
  const schemeEnd = base.indexOf("://");
  const pathStart = schemeEnd >= 0 ? base.indexOf("/", schemeEnd + 3) : -1;
  const finalBase = pathStart >= 0 ? base : `${base}/${dbName}`;
  return `${finalBase}${query}`;
}

export const MONGO_URI = (() => {
  if (process.env.MONGO_URI) return buildMongoUri(process.env.MONGO_URI, DB_NAME);
  if (process.env.MONGODB_URI) return buildMongoUri(process.env.MONGODB_URI, DB_NAME);
  return `mongodb://localhost:27017/${DB_NAME}`;
})();

/* ==========================================================================
   Mongoose Schemas (used when MongoDB is the active engine)
   ========================================================================== */

const productSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  name: String,
  category: String,
  price: Number,
  oldPrice: Number,
  discountPrice: { type: Number, default: 0 },
  rating: Number,
  reviews: Number,
  sizes: [String],
  colors: [{ name: String, hex: String }],
  images: [String],
  description: String,
  tags: [String],
  stock: Number,
  status: { type: String, enum: ["active", "inactive"], default: "active" },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

function computeEffectivePrice(product) {
  const price = Math.max(0, Number(product && product.price) || 0);
  const disc = Number(product && product.discountPrice) || 0;
  if (disc > 0 && disc < price) return disc;
  return price;
}

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true },
  phone: { type: String, default: "" },
  password: { type: String, required: true },
  role: { type: String, enum: ["customer", "admin"], default: "customer" },
  status: { type: String, enum: ["active", "deactivated"], default: "active" },
  tokenVersion: { type: Number, default: 0 },
  joined: { type: Date, default: Date.now },
});

const orderSchema = new mongoose.Schema({
  id: { type: String, unique: true },
  date: { type: Date, default: Date.now },
  customer: String,
  email: String,
  userId: { type: String, default: "", index: true },
  clientId: String,
  items: [
    {
      key: String,
      id: String,
      name: String,
      image: String,
      price: Number,
      size: String,
      color: String,
      qty: Number,
    },
  ],
  subtotal: Number,
  shipping: Number,
  tax: Number,
  total: Number,
  status: {
    type: String,
    enum: ["pending", "processing", "shipped", "delivered", "cancelled"],
    default: "pending",
  },
  paymentMethod: { type: String, default: "Cash on Delivery" },
  paymentStatus: { type: String, default: "pending" },
  idempotencyKey: { type: String, default: "" },
  stockRestored: { type: Boolean, default: false },
  shippingDetails: {
    name: String,
    email: String,
    phone: String,
    address: String,
    city: String,
    postalCode: String,
  },
});
orderSchema.index(
  { idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $gt: "" } } }
);

const subscriberSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true },
  joined: { type: Date, default: Date.now },
});

const cartSchema = new mongoose.Schema({
  clientId: { type: String, required: true, unique: true },
  items: [
    {
      key: String,
      id: String,
      name: String,
      image: String,
      price: Number,
      size: String,
      color: String,
      qty: Number,
    },
  ],
  updatedAt: { type: Date, default: Date.now },
});

const siteImageSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  url: { type: String, required: true },
  title: { type: String, required: true },
  description: { type: String, default: "" },
  category: { type: String, default: "general" },
  targetId: { type: String, default: "" },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

export const Product = mongoose.model("Product", productSchema);
export const User = mongoose.model("User", userSchema);
export const Order = mongoose.model("Order", orderSchema);
export const Subscriber = mongoose.model("Subscriber", subscriberSchema);
export const Cart = mongoose.model("Cart", cartSchema);
export const SiteImage = mongoose.model("SiteImage", siteImageSchema);

function mapMongoDuplicate(err, message) {
  if (err && err.code === 11000) {
    const dup = new Error(message);
    dup.code = "DUPLICATE";
    return dup;
  }
  return err;
}

function createMongoRepos() {
  return {
    products: {
      async findAll() {
        return Product.find({}).sort({ id: 1 }).lean();
      },
      async findById(id) {
        return Product.findOne({ id }).lean();
      },
      async adjustStock(id, delta) {
        const d = Math.trunc(Number(delta));
        if (!Number.isFinite(d)) {
          const err = new Error("Stock adjustment must be a valid integer.");
          err.status = 400;
          throw err;
        }
        const existing = await Product.findOne({ id }).lean();
        if (!existing) return null;
        if (d < 0) {
          const updated = await Product.findOneAndUpdate(
            { id, stock: { $gte: Math.abs(d) } },
            { $inc: { stock: d }, $set: { updatedAt: new Date() } },
            { new: true }
          ).lean();
          if (!updated) {
            const err = new Error(`Insufficient Stock! Only ${existing.stock} items are currently available.`);
            err.status = 400;
            throw err;
          }
          return updated;
        }
        return Product.findOneAndUpdate(
          { id },
          { $inc: { stock: d }, $set: { updatedAt: new Date() } },
          { new: true }
        ).lean();
      },
      async count() {
        return Product.countDocuments();
      },
      async create(data) {
        try {
          const now = new Date();
          const doc = await Product.create({
            discountPrice: 0,
            status: "active",
            ...data,
            createdAt: data.createdAt || now,
            updatedAt: data.updatedAt || now,
          });
          return doc.toObject();
        } catch (err) {
          throw mapMongoDuplicate(err, "A product with this ID already exists.");
        }
      },
      async update(id, updates) {
        const clean = { ...updates, updatedAt: new Date() };
        delete clean.id;
        delete clean._id;
        return Product.findOneAndUpdate({ id }, { $set: clean }, { new: true }).lean();
      },
      async remove(id) {
        const res = await Product.deleteOne({ id });
        return res.deletedCount > 0;
      },
      async removeIfNoPendingOrders(id) {
        const product = await Product.findOne({ id }).lean();
        if (!product) return { deleted: false, reason: "NOT_FOUND" };

        const activeRows = await Order.find({
          status: { $in: ["pending", "processing", "shipped"] },
          "items.id": id,
        })
          .sort({ date: -1 })
          .select("id date customer total status items")
          .lean();

        if (activeRows.length > 0) {
          const pendingOrders = activeRows.filter((o) => o.status === "pending");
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

        await Product.deleteOne({ id });
        return { deleted: true, product };
      },
      async replaceAll(products) {
        await Product.deleteMany({});
        await Product.insertMany(products.map((p) => ({ ...p })));
      },
    },

    users: {
      async findByEmail(email) {
        return User.findOne({ email: String(email).toLowerCase() }).lean();
      },
      async findById(id) {
        if (!mongoose.isValidObjectId(id)) return null;
        return User.findById(id).lean();
      },
      async findAllSafe() {
        const rows = await User.find({}).select("-password").sort({ joined: -1 }).lean();
        return rows.map((u) => ({
          id: String(u._id),
          name: u.name,
          email: u.email,
          phone: u.phone || "",
          role: u.role || "customer",
          status: u.status || "active",
          joined: u.joined,
        }));
      },
      async countActiveAdmins() {
        return User.countDocuments({ role: "admin", status: { $ne: "deactivated" } });
      },
      async count() {
        return User.countDocuments();
      },
      async create({ name, email, phone = "", password, role = "customer", status = "active", joined = new Date() }) {
        try {
          const doc = await User.create({
            name,
            email: String(email).toLowerCase(),
            phone: String(phone || "").trim(),
            password,
            role,
            status,
            joined,
          });
          return doc.toObject();
        } catch (err) {
          throw mapMongoDuplicate(err, "An account with this email already exists.");
        }
      },
      async updateRole(id, role) {
        return User.findByIdAndUpdate(id, { $set: { role } }, { new: true }).lean();
      },
      async changeRoleSafe(targetId, newRole, actorId) {
        if (!mongoose.isValidObjectId(targetId)) {
          const err = new Error("User not found.");
          err.status = 404;
          throw err;
        }
        const target = await User.findById(targetId).lean();
        if (!target) {
          const err = new Error("User not found.");
          err.status = 404;
          throw err;
        }
        if (target.status === "deactivated") {
          const err = new Error("Cannot change the role of a deactivated account.");
          err.status = 400;
          throw err;
        }
        if (String(targetId) === String(actorId) && target.role === "admin" && newRole !== "admin") {
          const err = new Error("You cannot demote your own administrator account.");
          err.status = 400;
          throw err;
        }
        if (target.role === "admin" && newRole !== "admin") {
          const adminCount = await User.countDocuments({ role: "admin", status: { $ne: "deactivated" } });
          if (adminCount <= 1) {
            const err = new Error("Cannot demote the last remaining administrator account.");
            err.status = 400;
            throw err;
          }
        }
        const updated = await User.findByIdAndUpdate(targetId, { $set: { role: newRole } }, { new: true }).select("-password").lean();
        return {
          id: String(updated._id),
          name: updated.name,
          email: updated.email,
          phone: updated.phone || "",
          role: updated.role,
          status: updated.status || "active",
          joined: updated.joined,
        };
      },
      async deleteOrDeactivateSafe(targetId, actorId) {
        if (!mongoose.isValidObjectId(targetId)) {
          const err = new Error("User not found.");
          err.status = 404;
          throw err;
        }
        const target = await User.findById(targetId).lean();
        if (!target) {
          const err = new Error("User not found.");
          err.status = 404;
          throw err;
        }
        if (String(targetId) === String(actorId)) {
          const err = new Error("You cannot delete your own administrator account.");
          err.status = 400;
          throw err;
        }
        if (target.role === "admin" && target.status !== "deactivated") {
          const adminCount = await User.countDocuments({ role: "admin", status: { $ne: "deactivated" } });
          if (adminCount <= 1) {
            const err = new Error("Cannot delete the last remaining administrator account.");
            err.status = 400;
            throw err;
          }
        }
        const orderCount = await Order.countDocuments({
          $or: [
            { userId: String(targetId) },
            { email: new RegExp(`^${escapeRegExp(String(target.email || ""))}$`, "i") },
          ],
        });
        if (orderCount > 0) {
          const shortId = String(targetId).slice(-6);
          const anonEmail = `deleted-${shortId}-${Date.now().toString(36)}@deleted.local`;
          await User.updateOne(
            { _id: targetId },
            {
              $set: {
                name: "Deleted User",
                email: anonEmail,
                phone: "",
                password: "!deleted!",
                role: "customer",
                status: "deactivated",
              },
              $inc: { tokenVersion: 1 },
            }
          );
          return {
            ok: true,
            action: "deactivated",
            id: String(targetId),
            orderCount,
            message: `User has ${orderCount} order${orderCount === 1 ? "" : "s"}. Account was deactivated and anonymized to preserve order history and financial records.`,
          };
        }
        await User.deleteOne({ _id: targetId });
        return {
          ok: true,
          action: "deleted",
          id: String(targetId),
          orderCount: 0,
          message: "User account permanently deleted.",
        };
      },
      async updatePassword(id, passwordHash) {
        return User.findByIdAndUpdate(id, { $set: { password: passwordHash } }, { new: true }).lean();
      },
      async incrementTokenVersion(id) {
        return User.findByIdAndUpdate(id, { $inc: { tokenVersion: 1 } }, { new: true }).lean();
      },
    },

    orders: {
      async createWithStockCheck(orderData, requestedItems) {
        const verifiedItems = [];
        const decremented = [];
        try {
          for (const reqItem of requestedItems) {
            const product = await Product.findOne({ id: reqItem.id }).lean();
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
            const updated = await Product.findOneAndUpdate(
              { id: reqItem.id, stock: { $gte: reqItem.qty } },
              { $inc: { stock: -reqItem.qty } },
              { new: true }
            ).lean();
            if (!updated) {
              const err = new Error(`Insufficient Stock! Only ${product.stock} items are currently available.`);
              err.status = 400;
              throw err;
            }
            decremented.push({ id: reqItem.id, qty: reqItem.qty });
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

          const doc = await Order.create({
            id: orderData.id,
            date: new Date(orderData.date),
            customer: orderData.customer,
            email: orderData.email,
            userId: orderData.userId || "",
            clientId: orderData.clientId,
            items: verifiedItems,
            subtotal,
            shipping,
            tax,
            total,
            status: orderData.status || "pending",
            paymentMethod: orderData.paymentMethod || "Cash on Delivery",
            paymentStatus: orderData.paymentStatus || "pending",
            idempotencyKey: orderData.idempotencyKey || "",
            shippingDetails: orderData.shippingDetails || {},
          });
          return doc.toObject();
        } catch (err) {
          /* Best-effort rollback of decremented stock */
          await Promise.all(
            decremented.map((d) => Product.updateOne({ id: d.id }, { $inc: { stock: d.qty } }).catch(() => {}))
          );
          if (err && err.code === 11000) throw mapMongoDuplicate(err, "Duplicate order submission detected.");
          throw err;
        }
      },
      async findById(id) {
        return Order.findOne({ id }).lean();
      },
      async findByIdempotencyKey(key) {
        if (!key) return null;
        return Order.findOne({ idempotencyKey: key }).lean();
      },
      async findAll(limit = 200) {
        return Order.find({}).sort({ date: -1 }).limit(limit).lean();
      },
      async findByEmail(email, limit = 100) {
        return Order.find({ email: new RegExp(`^${escapeRegExp(email)}$`, "i") })
          .sort({ date: -1 })
          .limit(limit)
          .lean();
      },
      async findByUserOrEmail(userId, email, limit = 100) {
        if (userId) {
          return Order.find({
            $or: [
              { userId: String(userId) },
              { email: new RegExp(`^${escapeRegExp(String(email || ""))}$`, "i") },
            ],
          })
            .sort({ date: -1 })
            .limit(limit)
            .lean();
        }
        return this.findByEmail(email, limit);
      },
      async getSummary() {
        const totals = await Order.find({}).select("total status").lean();
        let pending = 0;
        let delivered = 0;
        let cancelled = 0;
        let revenue = 0;
        for (const o of totals) {
          if (o.status === "delivered") delivered += 1;
          else if (o.status === "cancelled") cancelled += 1;
          else pending += 1;
          if (o.status !== "cancelled") revenue += Number(o.total) || 0;
        }
        return { count: totals.length, pending, delivered, cancelled, revenue };
      },
      async updateStatus(id, status) {
        const res = await this.updateStatusWithStock(id, status);
        return res.order;
      },
      async updateStatusWithStock(id, nextStatus) {
        const existing = await Order.findOne({ id }).lean();
        if (!existing) return { order: null, stockAction: "none" };
        const items = Array.isArray(existing.items) ? existing.items : [];
        let stockAction = "none";

        if (nextStatus === "cancelled" && !existing.stockRestored) {
          const claimed = await Order.findOneAndUpdate(
            { id, stockRestored: { $ne: true } },
            { $set: { status: "cancelled", stockRestored: true } },
            { new: true }
          ).lean();
          if (!claimed) {
            const current = await Order.findOne({ id }).lean();
            return { order: current, stockAction: "none" };
          }
          for (const it of items) {
            const qty = Math.max(0, Math.floor(Number(it && it.qty) || 0));
            if (it && it.id && qty > 0) {
              await Product.updateOne({ id: String(it.id) }, { $inc: { stock: qty }, $set: { updatedAt: new Date() } });
            }
          }
          stockAction = "restored";
          return { order: claimed, stockAction };
        }

        if (nextStatus !== "cancelled" && existing.stockRestored) {
          const deducted = [];
          try {
            for (const it of items) {
              const qty = Math.max(0, Math.floor(Number(it && it.qty) || 0));
              if (!it || !it.id || qty <= 0) continue;
              const prod = await Product.findOne({ id: String(it.id) }).lean();
              if (!prod) continue;
              const dec = await Product.findOneAndUpdate(
                { id: String(it.id), stock: { $gte: qty } },
                { $inc: { stock: -qty }, $set: { updatedAt: new Date() } },
                { new: true }
              ).lean();
              if (!dec) {
                const err = new Error(`Insufficient Stock! Only ${prod.stock} items are currently available.`);
                err.status = 400;
                throw err;
              }
              deducted.push({ id: String(it.id), qty });
            }
            const updated = await Order.findOneAndUpdate(
              { id, stockRestored: true },
              { $set: { status: nextStatus, stockRestored: false } },
              { new: true }
            ).lean();
            if (!updated) {
              await Promise.all(
                deducted.map((d) => Product.updateOne({ id: d.id }, { $inc: { stock: d.qty } }).catch(() => {}))
              );
              const current = await Order.findOne({ id }).lean();
              return { order: current, stockAction: "none" };
            }
            stockAction = "deducted";
            return { order: updated, stockAction };
          } catch (err) {
            await Promise.all(
              deducted.map((d) => Product.updateOne({ id: d.id }, { $inc: { stock: d.qty } }).catch(() => {}))
            );
            throw err;
          }
        }

        const updated = await Order.findOneAndUpdate({ id }, { $set: { status: nextStatus } }, { new: true }).lean();
        return { order: updated, stockAction };
      },
      async findActiveByProductId(productId) {
        return Order.find({
          status: { $in: ["pending", "processing", "shipped"] },
          "items.id": productId,
        })
          .sort({ date: -1 })
          .select("id date customer total status items")
          .lean();
      },
      async findAllActive() {
        return Order.find({
          status: { $in: ["pending", "processing", "shipped"] },
        })
          .sort({ date: -1 })
          .select("id date customer total status items")
          .lean();
      },
    },

    subscribers: {
      async findByEmail(email) {
        return Subscriber.findOne({ email: String(email).toLowerCase() }).lean();
      },
      async create(email) {
        const clean = String(email).toLowerCase();
        try {
          const doc = await Subscriber.create({ email: clean });
          return { ...doc.toObject(), created: true };
        } catch (err) {
          if (err && err.code === 11000) {
            const existing = await Subscriber.findOne({ email: clean }).lean();
            return existing ? { ...existing, created: false } : null;
          }
          throw err;
        }
      },
      async findAll() {
        return Subscriber.find({}).sort({ joined: -1 }).lean();
      },
    },

    carts: {
      async upsert(clientId, items) {
        return Cart.findOneAndUpdate(
          { clientId },
          { $set: { items, updatedAt: new Date() } },
          { upsert: true, new: true }
        ).lean();
      },
      async remove(clientId) {
        await Cart.deleteOne({ clientId });
      },
      async findAll(limit = 100) {
        const rows = await Cart.find({}).sort({ updatedAt: -1 }).limit(limit).lean();
        return rows.filter((c) => Array.isArray(c.items) && c.items.length > 0);
      },
    },

    siteImages: {
      async findAll({ category } = {}) {
        const filter = category ? { category: String(category).toLowerCase() } : {};
        return SiteImage.find(filter).sort({ updatedAt: -1 }).lean();
      },
      async findById(id) {
        return SiteImage.findOne({ id }).lean();
      },
      async adjustStock(id, delta) {
        const d = Math.trunc(Number(delta));
        if (!Number.isFinite(d)) {
          const err = new Error("Stock adjustment must be a valid integer.");
          err.status = 400;
          throw err;
        }
        const existing = await Product.findOne({ id }).lean();
        if (!existing) return null;
        if (d < 0) {
          const updated = await Product.findOneAndUpdate(
            { id, stock: { $gte: Math.abs(d) } },
            { $inc: { stock: d }, $set: { updatedAt: new Date() } },
            { new: true }
          ).lean();
          if (!updated) {
            const err = new Error(`Insufficient Stock! Only ${existing.stock} items are currently available.`);
            err.status = 400;
            throw err;
          }
          return updated;
        }
        return Product.findOneAndUpdate(
          { id },
          { $inc: { stock: d }, $set: { updatedAt: new Date() } },
          { new: true }
        ).lean();
      },
      async count() {
        return SiteImage.countDocuments();
      },
      async create(data) {
        const now = new Date();
        const id = data.id || `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        try {
          const doc = await SiteImage.create({
            id,
            url: data.url,
            title: data.title,
            description: data.description || "",
            category: data.category || "general",
            targetId: data.targetId || "",
            createdAt: data.createdAt || now,
            updatedAt: data.updatedAt || now,
          });
          return doc.toObject();
        } catch (err) {
          throw mapMongoDuplicate(err, "An image with this ID already exists.");
        }
      },
      async update(id, updates) {
        const clean = { ...updates, updatedAt: new Date() };
        delete clean.id;
        delete clean._id;
        return SiteImage.findOneAndUpdate({ id }, { $set: clean }, { new: true }).lean();
      },
      async remove(id) {
        const res = await SiteImage.deleteOne({ id });
        return res.deletedCount > 0;
      },
      async replaceAll(list) {
        await SiteImage.deleteMany({});
        const now = new Date();
        await SiteImage.insertMany(
          list.map((img) => ({
            ...img,
            description: img.description || "",
            category: img.category || "general",
            targetId: img.targetId || "",
            createdAt: img.createdAt || now,
            updatedAt: img.updatedAt || now,
          }))
        );
      },
    },
  };
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* ==========================================================================
   Active engine state
   ========================================================================== */

let activeEngine = null; // "mongodb" | "sqlite"
let activeRepos = null;
let ready = false;

export function getEngine() {
  return activeEngine;
}

export function isDbReady() {
  return ready;
}

export function getDbInfo() {
  if (!ready) return { ok: false, engine: activeEngine };
  if (activeEngine === "sqlite") return { ok: true, engine: "sqlite", path: getSqlitePath() };
  return { ok: true, engine: "mongodb" };
}

export function getRepos() {
  if (!activeRepos) {
    throw new Error("Database is not initialized yet.");
  }
  return activeRepos;
}

export async function connectDB() {
  const preferred = String(process.env.DB_ENGINE || "auto").trim().toLowerCase();

  if (preferred === "sqlite") {
    const db = await openSqlite();
    activeEngine = "sqlite";
    activeRepos = createSqliteRepos(db);
    ready = true;
    return { engine: "sqlite", path: getSqlitePath() };
  }

  /* Try MongoDB first when DB_ENGINE is "mongo" or "auto" */
  try {
    mongoose.set("strictQuery", true);
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 4000 });
    activeEngine = "mongodb";
    activeRepos = createMongoRepos();
    ready = true;
    return { engine: "mongodb" };
  } catch (err) {
    if (preferred === "mongo") {
      ready = false;
      throw err;
    }
    console.warn(`! MongoDB unavailable (${err.message})`);
    console.warn("  Falling back to local SQLite database so the store remains fully functional.");
    const db = await openSqlite();
    activeEngine = "sqlite";
    activeRepos = createSqliteRepos(db);
    ready = true;
    return { engine: "sqlite", path: getSqlitePath(), fallbackReason: err.message };
  }
}

export function loadProductsFixture() {
  const raw = fs.readFileSync(PRODUCTS_JSON_PATH, "utf8");
  return JSON.parse(raw);
}

export function loadSiteImagesFixture() {
  const raw = fs.readFileSync(SITE_IMAGES_JSON_PATH, "utf8");
  return JSON.parse(raw);
}

export async function seedProductsIfEmpty() {
  const repos = getRepos();
  const count = await repos.products.count();
  if (count > 0) {
    const repaired = await repairPlaceholderProductImages(repos);
    return { seeded: false, count, repaired };
  }
  const products = loadProductsFixture();
  await repos.products.replaceAll(products);
  return { seeded: true, count: products.length, repaired: 0 };
}

function isPlaceholderImageUrl(url) {
  const s = String(url || "").trim().toLowerCase();
  return !s || s.includes("loremflickr.com");
}

async function repairPlaceholderProductImages(repos) {
  try {
    const fixture = loadProductsFixture();
    const fixtureById = new Map(fixture.map((p) => [p.id, p]));
    const existing = await repos.products.findAll();
    let repaired = 0;

    for (const prod of existing) {
      const fix = fixtureById.get(prod.id);
      if (!fix || !Array.isArray(fix.images) || !fix.images.length) continue;

      const imgs = Array.isArray(prod.images) ? prod.images.filter((u) => String(u || "").trim()) : [];
      const needsRepair = imgs.length === 0 || imgs.every(isPlaceholderImageUrl);
      const hasPlaceholder = imgs.some(isPlaceholderImageUrl);

      if (needsRepair) {
        await repos.products.update(prod.id, { images: fix.images });
        repaired += 1;
      } else if (hasPlaceholder) {
        const kept = imgs.filter((u) => !isPlaceholderImageUrl(u));
        const merged = kept.slice();
        for (const u of fix.images) {
          if (!merged.includes(u)) merged.push(u);
        }
        await repos.products.update(prod.id, { images: merged });
        repaired += 1;
      }
    }
    return repaired;
  } catch (err) {
    console.warn("Could not repair placeholder product images:", err.message);
    return 0;
  }
}

export async function seedSiteImagesIfEmpty() {
  const repos = getRepos();
  const count = await repos.siteImages.count();
  if (count > 0) {
    const repaired = await repairPlaceholderSiteImages(repos);
    return { seeded: false, count, repaired };
  }
  const images = loadSiteImagesFixture();
  await repos.siteImages.replaceAll(images);
  return { seeded: true, count: images.length, repaired: 0 };
}

async function repairPlaceholderSiteImages(repos) {
  try {
    const fixture = loadSiteImagesFixture();
    const fixtureById = new Map(fixture.map((img) => [img.id, img]));
    const existing = await repos.siteImages.findAll();
    let repaired = 0;
    for (const img of existing) {
      const fix = fixtureById.get(img.id);
      if (fix && isPlaceholderImageUrl(img.url)) {
        await repos.siteImages.update(img.id, { url: fix.url });
        repaired += 1;
      }
    }
    return repaired;
  } catch (err) {
    console.warn("Could not repair placeholder site images:", err.message);
    return 0;
  }
}

export async function seedAdmin() {
  const repos = getRepos();
  const email = (process.env.ADMIN_EMAIL || "admin123@gmail.com").trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || "admin123";
  const existing = await repos.users.findByEmail(email);

  if (existing) {
    const id = String(existing._id || existing.id);
    if (existing.role !== "admin") {
      await repos.users.updateRole(id, "admin");
    }
    const matches = await bcrypt.compare(password, existing.password || "");
    if (!matches) {
      const hash = await bcrypt.hash(password, 10);
      await repos.users.updatePassword(id, hash);
    }
    return repos.users.findById(id);
  }

  const hash = await bcrypt.hash(password, 10);
  return repos.users.create({ name: "Store Admin", email, password: hash, role: "admin" });
}
