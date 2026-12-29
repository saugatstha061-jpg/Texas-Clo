import { Router } from "express";
import { getEngine, getRepos } from "../db.js";
import { adminRequired } from "../middleware.js";

const router = Router();

function effectivePrice(p) {
  const price = Math.max(0, Number(p && p.price) || 0);
  const disc = Number(p && p.discountPrice) || 0;
  return disc > 0 && disc < price ? disc : price;
}

function sumItems(items) {
  return (items || []).reduce((s, i) => s + (Number(i.qty) || 0), 0);
}

function valueItems(items) {
  return (items || []).reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.qty) || 0), 0);
}

/* GET /api/dashboard — everything the admin dashboard shows, in one payload */
router.get("/", adminRequired, async (_req, res, next) => {
  try {
    const repos = getRepos();
    const [products, orders, orderSummary, users, subscribers, carts, siteImages] = await Promise.all([
      repos.products.findAll(),
      repos.orders.findAll(200),
      repos.orders.getSummary(),
      repos.users.findAllSafe(),
      repos.subscribers.findAll(),
      repos.carts.findAll(100),
      repos.siteImages.findAll(),
    ]);

    const countByCategory = {};
    const valueByCategory = {};
    let units = 0;
    let value = 0;
    let activeCount = 0;
    let inactiveCount = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    let missingImagesCount = 0;

    products.forEach((p) => {
      const stock = Number(p.stock) || 0;
      const price = effectivePrice(p);
      const cat = String(p.category || "uncategorized").toLowerCase();
      countByCategory[cat] = (countByCategory[cat] || 0) + 1;
      valueByCategory[cat] = (valueByCategory[cat] || 0) + price * stock;
      units += stock;
      value += price * stock;

      if (p.status === "inactive") inactiveCount += 1;
      else activeCount += 1;

      if (stock <= 0) outOfStockCount += 1;
      else if (stock <= 5) lowStockCount += 1;

      const imgs = Array.isArray(p.images) ? p.images.filter((u) => String(u || "").trim()) : [];
      if (!imgs.length) missingImagesCount += 1;
    });

    const customers = users.filter((u) => u.status !== "deactivated" && u.role !== "admin").length;
    const admins = users.filter((u) => u.status !== "deactivated" && u.role === "admin").length;
    const activeUsers = users.filter((u) => u.status !== "deactivated").length;
    const deactivatedUsers = users.filter((u) => u.status === "deactivated").length;

    return res.json({
      engine: getEngine(),
      products: {
        count: products.length,
        activeCount,
        inactiveCount,
        lowStockCount,
        outOfStockCount,
        missingImagesCount,
        units,
        value,
        countByCategory,
        valueByCategory,
        list: products,
      },
      orders: {
        count: orderSummary.count,
        revenue: orderSummary.revenue,
        stats: {
          total: orderSummary.count,
          pending: orderSummary.pending || 0,
          delivered: orderSummary.delivered || 0,
          cancelled: orderSummary.cancelled || 0,
          revenue: orderSummary.revenue,
        },
        list: orders.map((o) => ({
          id: o.id,
          date: o.date,
          customer: o.customer,
          email: o.email,
          userId: o.userId || "",
          status: o.status || "pending",
          paymentMethod: o.paymentMethod || "Cash on Delivery",
          paymentStatus: o.paymentStatus || "pending",
          items: sumItems(o.items),
          lineItems: Array.isArray(o.items) ? o.items : [],
          subtotal: o.subtotal || 0,
          shipping: o.shipping || 0,
          tax: o.tax || 0,
          total: o.total,
          shippingDetails: o.shippingDetails || {},
        })),
      },
      users: {
        count: users.length,
        customers,
        admins,
        active: activeUsers,
        deactivated: deactivatedUsers,
        list: users.map((u) => ({
          id: u.id || String(u._id || ""),
          name: u.name,
          email: u.email,
          phone: u.phone || "",
          role: u.role || "customer",
          status: u.status || "active",
          joined: u.joined,
        })),
      },
      subscribers: {
        count: subscribers.length,
        list: subscribers.map((s) => ({ email: s.email, joined: s.joined })),
      },
      carts: {
        count: carts.length,
        items: carts.reduce((s, c) => s + sumItems(c.items), 0),
        value: carts.reduce((s, c) => s + valueItems(c.items), 0),
        list: carts.map((c) => ({ clientId: c.clientId, updatedAt: c.updatedAt, items: c.items })),
      },
      images: {
        count: siteImages.length,
        list: siteImages,
      },
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
