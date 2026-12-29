import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectDB, getEngine, isDbReady, seedAdmin, seedProductsIfEmpty, seedSiteImagesIfEmpty } from "./db.js";
import { ADMIN_SHOPPING_MESSAGES, resolveAuthenticatedUser } from "./middleware.js";
import authRoutes from "./routes/auth.js";
import cartRoutes from "./routes/cart.js";
import dashboardRoutes from "./routes/dashboard.js";
import imageRoutes from "./routes/images.js";
import orderRoutes from "./routes/orders.js";
import productRoutes from "./routes/products.js";
import subscriberRoutes from "./routes/subscribers.js";
import uploadRoutes from "./routes/uploads.js";
import userRoutes from "./routes/users.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..", "frontend"); // serves the static storefront
const PORT = Number(process.env.PORT || 8080);

const app = express();
app.use("/api/uploads", express.json({ limit: "8mb" }));
app.use(express.json({ limit: "1mb" }));

/* CORS with credentials support for local dev origins */
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  return next();
});

/* Health check */
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, db: isDbReady(), engine: getEngine() });
});

/* Guard API routes if database failed to initialize */
app.use("/api", (_req, res, next) => {
  if (!isDbReady()) {
    return res.status(503).json({ error: "Database is temporarily unavailable." });
  }
  return next();
});

/* API */
app.use("/api/auth", authRoutes);
app.use("/api/products", productRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/subscribers", subscriberRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/images", imageRoutes);
app.use("/api/uploads", uploadRoutes);
app.use("/api/users", userRoutes);

/* JSON 404 for unknown API routes */
app.use("/api", (_req, res) => {
  return res.status(404).json({ error: "API endpoint not found." });
});

/* Server-side protection for admin dashboard pages (MUST run before express.static) */
async function protectAdminPage(req, res) {
  if (!isDbReady()) {
    return res.status(503).send("Database is temporarily unavailable.");
  }
  const user = await resolveAuthenticatedUser(req);
  if (!user) {
    if (req.accepts(["html", "json"]) === "json") {
      return res.status(401).json({ error: "Authentication required." });
    }
    return res.redirect(302, "/admin-login.html?reason=auth");
  }
  if (user.role !== "admin") {
    if (req.accepts(["html", "json"]) === "json") {
      return res.status(403).json({ error: "Admin access required." });
    }
    return res.redirect(302, "/admin-login.html?reason=forbidden");
  }
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  return res.sendFile(path.join(ROOT, "admin.html"));
}

function escapeHtml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderAdminBlockedHtml({ heading, message }) {
  const safeHeading = escapeHtml(heading || "Access Denied");
  const safeMessage = escapeHtml(message);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${safeHeading} — Texas Clothing Brand Store</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Fraunces:wght@500;600;700&family=Jost:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  *, *::before, *::after { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 2rem 1.25rem;
    background: #f6f1e6;
    color: #121212;
    font-family: "Jost", "Helvetica Neue", Arial, sans-serif;
  }
  .restrict-card {
    max-width: 540px;
    width: 100%;
    background: #ffffff;
    border: 1px solid rgba(18, 18, 18, 0.12);
    border-top: 4px solid #b34a3a;
    border-radius: 4px;
    padding: 2.5rem 2.25rem;
    text-align: center;
    box-shadow: 0 18px 50px rgba(18, 18, 18, 0.08);
  }
  .restrict-icon {
    width: 56px;
    height: 56px;
    margin: 0 auto 1.25rem;
    border-radius: 50%;
    background: #fdf0ee;
    border: 1px solid #f0c2bb;
    color: #b34a3a;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .restrict-eyebrow {
    display: inline-block;
    font-size: 0.72rem;
    letter-spacing: 0.24em;
    text-transform: uppercase;
    font-weight: 600;
    color: #b34a3a;
    margin-bottom: 0.5rem;
  }
  h1 {
    font-family: "Fraunces", Georgia, serif;
    font-size: 1.85rem;
    margin: 0 0 0.9rem;
    line-height: 1.2;
  }
  .restrict-msg {
    font-size: 1rem;
    line-height: 1.55;
    color: #3b2a1e;
    background: #fdf6f4;
    border: 1px solid #f0c2bb;
    border-radius: 3px;
    padding: 0.95rem 1.1rem;
    margin: 0 0 1.4rem;
    font-weight: 500;
  }
  .restrict-note {
    font-size: 0.88rem;
    color: #6b5d52;
    margin: 0 0 1.8rem;
    line-height: 1.5;
  }
  .restrict-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    justify-content: center;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.8rem 1.5rem;
    font-size: 0.8rem;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    text-decoration: none;
    border-radius: 2px;
    border: 1px solid transparent;
    cursor: pointer;
    font-family: inherit;
    transition: background 0.2s, color 0.2s, border-color 0.2s;
  }
  .btn-primary { background: #121212; color: #ffffff; border-color: #121212; }
  .btn-primary:hover { background: #c0a062; border-color: #c0a062; color: #121212; }
  .btn-outline { background: transparent; color: #121212; border-color: #121212; }
  .btn-outline:hover { background: #121212; color: #ffffff; }
</style>
</head>
<body>
  <main class="restrict-card" role="alert" aria-live="assertive">
    <div class="restrict-icon" aria-hidden="true">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="10"></circle>
        <line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line>
      </svg>
    </div>
    <span class="restrict-eyebrow">Admin Restriction</span>
    <h1>${safeHeading}</h1>
    <p class="restrict-msg">${safeMessage}</p>
    <p class="restrict-note">You can continue browsing products as an administrator or manage products, customers, and orders in the Admin Dashboard. To make a purchase, please log in with a customer account.</p>
    <div class="restrict-actions">
      <a href="/shop.html" class="btn btn-outline">Browse Store</a>
      <a href="/admin.html" class="btn btn-primary">Go to Admin Dashboard</a>
      <button type="button" id="switchAccountBtn" class="btn btn-outline">Log Out &amp; Switch Account</button>
    </div>
  </main>
  <script>
    (function () {
      try { localStorage.removeItem("tcb_cart"); } catch (e) {}
      var btn = document.getElementById("switchAccountBtn");
      if (btn) {
        btn.addEventListener("click", function () {
          btn.disabled = true;
          btn.textContent = "Logging out…";
          var headers = { "Content-Type": "application/json" };
          try {
            var token = localStorage.getItem("tcb_token");
            if (token) headers.Authorization = "Bearer " + token;
          } catch (e) {}
          fetch("/api/auth/logout", { method: "POST", credentials: "include", headers: headers })
            .catch(function () {})
            .finally(function () {
              try {
                localStorage.removeItem("tcb_token");
                localStorage.removeItem("tcb_session");
                localStorage.removeItem("tcb_admin");
                localStorage.removeItem("tcb_cart");
              } catch (e) {}
              window.location.replace("/login.html");
            });
        });
      }
    })();
  </script>
</body>
</html>`;
}

function blockAdminStorefrontPage(fileName, messageKey, heading) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");

    if (isDbReady()) {
      const user = await resolveAuthenticatedUser(req);
      if (user && user.role === "admin") {
        const message = ADMIN_SHOPPING_MESSAGES[messageKey] || ADMIN_SHOPPING_MESSAGES.checkout;
        if (req.accepts(["html", "json"]) === "json") {
          return res.status(403).json({ error: message, code: "ADMIN_SHOPPING_RESTRICTED" });
        }
        return res.status(403).send(renderAdminBlockedHtml({ heading, message }));
      }
    }

    return res.sendFile(path.join(ROOT, fileName));
  };
}

app.get("/admin", protectAdminPage);
app.get("/admin/", protectAdminPage);
app.get("/admin.html", protectAdminPage);
app.get("/admin-login", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  return res.sendFile(path.join(ROOT, "admin-login.html"));
});

/* Server-side protection blocking admin accounts from cart & checkout pages (browsing remains allowed) */
app.get("/cart", blockAdminStorefrontPage("cart.html", "checkout", "Access Denied"));
app.get("/cart/", blockAdminStorefrontPage("cart.html", "checkout", "Access Denied"));
app.get("/cart.html", blockAdminStorefrontPage("cart.html", "checkout", "Access Denied"));

/* Static storefront (index.html, shop.html, cart.html, login.html, js/, css/, data/) */
app.use(express.static(ROOT));

/* JSON error handler */
app.use((err, _req, res, _next) => {
  if (err && err.type === "entity.too.large") {
    return res.status(413).json({ error: "Payload is too large. Images must be 5 MB or smaller." });
  }
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({ error: "Invalid JSON request body." });
  }
  console.error(err);
  if (res.headersSent) return;
  return res.status(500).json({ error: "Server error." });
});

async function main() {
  try {
    const info = await connectDB();
    await seedAdmin();
    const seeded = await seedProductsIfEmpty();
    const seededImages = await seedSiteImagesIfEmpty();
    const label = info.engine === "sqlite" ? `SQLite (${info.path})` : "MongoDB";
    console.log(`✓ Connected to ${label}`);
    if (seeded.seeded) {
      console.log(`✓ Auto-seeded ${seeded.count} products into ${info.engine}`);
    } else {
      console.log(`  Catalog ready (${seeded.count} products${seeded.repaired ? `, repaired ${seeded.repaired} missing/placeholder image sets` : ""})`);
    }
    if (seededImages.seeded) {
      console.log(`✓ Auto-seeded ${seededImages.count} site images into ${info.engine}`);
    } else {
      console.log(`  Site images ready (${seededImages.count} images${seededImages.repaired ? `, repaired ${seededImages.repaired} placeholder images` : ""})`);
    }
    console.log(`  Admin account ready: ${(process.env.ADMIN_EMAIL || "admin123@gmail.com").toLowerCase()}`);
  } catch (err) {
    console.error("✗ Could not connect to any database.");
    console.error("  " + err.message);
    console.error("  Check DB_ENGINE / MONGO_URI in backend/.env.");
  }

  app.listen(PORT, () => {
    console.log(`✓ Texas Clothing Store running at http://localhost:${PORT}`);
  });
}

main();
