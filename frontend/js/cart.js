/* ==========================================================================
   cart.js — shopping cart logic backed by localStorage and synced to the
   Node/Express backend database. Exposes window.TCB.Cart and renders cart page.
   ========================================================================== */

(function () {
  "use strict";

  const CART_KEY = "tcb_cart";
  const SHIPPING_FLAT = 250; // flat domestic shipping, in NPR
  const FREE_SHIPPING_THRESHOLD = 15000; // in NPR
  const TAX_RATE = 0.13; // Nepal VAT

  const fmt = (n) =>
    window.TCB && window.TCB.formatPrice
      ? window.TCB.formatPrice(n)
      : "Rs " + Math.round(Number(n) || 0).toLocaleString("en-IN");
  const esc = (s) =>
    window.TCB && window.TCB.escapeHtml
      ? window.TCB.escapeHtml(s)
      : String(s == null ? "" : s)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");

  function lineKey(id, size, color) {
    return `${id}__${size}__${color}`;
  }

  function getCart() {
    try {
      const data = JSON.parse(localStorage.getItem(CART_KEY));
      return Array.isArray(data) ? data : [];
    } catch (e) {
      return [];
    }
  }

  function adminGuard() {
    return window.TCB && window.TCB.AdminGuard ? window.TCB.AdminGuard : null;
  }

  function isAdminUser() {
    var g = adminGuard();
    return Boolean(g && g.isAdmin());
  }

  function warnAdmin(message) {
    var g = adminGuard();
    if (g && typeof g.showWarning === "function") {
      g.showWarning(message);
    } else {
      toast(message);
    }
  }

  function blockCartPageForAdmin() {
    var body = document.querySelector("#cartItemsBody");
    var checkoutBtn = document.querySelector("#checkoutBtn");
    if (!body && !checkoutBtn) return;
    var g = adminGuard();
    var msg = (g && g.MESSAGES.checkout) || "Purchase Restricted! Admin accounts can browse the shop but cannot purchase products. Please log in with a customer account to buy.";
    if (g) g.clearLocalCart();
    if (checkoutBtn) checkoutBtn.disabled = true;
    document.querySelectorAll("#shippingForm input, #promoForm input, #promoForm button").forEach(function (el) {
      el.disabled = true;
    });
    if (g && typeof g.renderBlockedOverlay === "function") {
      g.renderBlockedOverlay(msg, "Access Denied");
    }
  }

  function saveCart(items) {
    if (isAdminUser() && Array.isArray(items) && items.length > 0) {
      var g = adminGuard();
      if (g) g.clearLocalCart();
      warnAdmin(g ? g.MESSAGES.cart : "Purchase Restricted! Admin accounts can browse the shop but cannot purchase products. Please log in with a customer account to buy.");
      return;
    }
    localStorage.setItem(CART_KEY, JSON.stringify(items));
    updateCartCount();
    document.dispatchEvent(new CustomEvent("tcb:cartChanged", { detail: { items } }));
    if (!isAdminUser() && window.TCB && window.TCB.Api) {
      window.TCB.Api.syncCart(items).catch(() => { /* offline — local cart only */ });
    }
  }

  function effectivePrice(p) {
    if (window.TCB && window.TCB.getEffectivePrice) return window.TCB.getEffectivePrice(p);
    const price = Math.max(0, Number(p && p.price) || 0);
    const disc = Number(p && p.discountPrice) || 0;
    return disc > 0 && disc < price ? disc : price;
  }

  function prodImg(p) {
    if (window.TCB && window.TCB.productImage) return window.TCB.productImage(p);
    return (Array.isArray(p && p.images) && p.images[0]) || "images/placeholder-product.svg";
  }

  function add(product, opts) {
    if (isAdminUser()) {
      var g = adminGuard();
      warnAdmin(g ? g.MESSAGES.cart : "Purchase Restricted! Admin accounts can browse the shop but cannot purchase products. Please log in with a customer account to buy.");
      return false;
    }
    opts = opts || {};
    const size = opts.size || "One Size";
    const color = opts.color || "Default";
    const qty = Math.max(1, Math.floor(Number(opts.qty) || 1));
    const maxStock = Math.max(0, Math.floor(Number(product.stock) || 0));
    if (maxStock <= 0) {
      toast("Out of Stock");
      return false;
    }
    const items = getCart();
    const key = lineKey(product.id, size, color);
    const existing = items.find((i) => i.key === key);
    const alreadyInCartForProduct = items
      .filter((i) => i.id === product.id)
      .reduce((sum, i) => sum + (Number(i.qty) || 0), 0);
    if (alreadyInCartForProduct + qty > maxStock) {
      toast(`Insufficient Stock! Only ${maxStock} items are currently available.`);
      return false;
    }
    if (existing) {
      existing.name = product.name;
      existing.image = prodImg(product);
      existing.price = effectivePrice(product);
      existing.qty = Math.min(existing.qty + qty, maxStock);
    } else {
      items.push({
        key,
        id: product.id,
        name: product.name,
        image: prodImg(product),
        price: effectivePrice(product),
        size,
        color,
        qty: Math.min(qty, maxStock),
      });
    }
    saveCart(items);
    return true;
  }

  function removeItem(key) {
    if (isAdminUser()) {
      var g = adminGuard();
      if (g) g.clearLocalCart();
      warnAdmin(g ? g.MESSAGES.cart : "Purchase Restricted! Admin accounts can browse the shop but cannot purchase products. Please log in with a customer account to buy.");
      return;
    }
    const items = getCart().filter((i) => i.key !== key);
    saveCart(items);
  }

  function updateQty(key, qty) {
    if (isAdminUser()) {
      var g = adminGuard();
      if (g) g.clearLocalCart();
      warnAdmin(g ? g.MESSAGES.cart : "Purchase Restricted! Admin accounts can browse the shop but cannot purchase products. Please log in with a customer account to buy.");
      return;
    }
    const items = getCart();
    const item = items.find((i) => i.key === key);
    if (!item) return;
    let next = Math.max(1, Math.floor(Number(qty) || 1));
    const live = window.TCB && window.TCB.Products && window.TCB.Products.getById(item.id);
    if (live) {
      const liveStock = Math.max(0, Math.floor(Number(live.stock) || 0));
      if (liveStock <= 0) {
        toast("Out of Stock");
        return;
      }
      const otherQtyForProduct = items
        .filter((i) => i.id === item.id && i.key !== item.key)
        .reduce((sum, i) => sum + (Number(i.qty) || 0), 0);
      if (otherQtyForProduct + next > liveStock) {
        next = Math.max(1, liveStock - otherQtyForProduct);
        toast(`Insufficient Stock! Only ${liveStock} items are currently available.`);
      }
    }
    item.qty = next;
    saveCart(items);
  }

  function totals() {
    const items = getCart();
    const subtotal = items.reduce((sum, i) => sum + (Number(i.price) || 0) * (Number(i.qty) || 0), 0);
    const shipping = items.length === 0 || subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_FLAT;
    const tax = Math.round(subtotal * TAX_RATE);
    const total = subtotal + shipping + tax;
    return { subtotal, shipping, tax, total, count: items.reduce((n, i) => n + (Number(i.qty) || 0), 0) };
  }

  function updateCartCount() {
    const { count } = totals();
    document.querySelectorAll(".cart-count").forEach((el) => {
      el.textContent = count;
      el.style.display = count > 0 ? "flex" : "none";
    });
  }

  function toast(message) {
    let el = document.querySelector(".pd-added-toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "pd-added-toast";
      el.innerHTML = `${window.TCB && window.TCB.starMark ? window.TCB.starMark : ""}<span class="toast-text"></span>`;
      document.body.appendChild(el);
    }
    el.querySelector(".toast-text").textContent = message;
    el.classList.add("show");
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  let isSubmittingOrder = false;
  let currentIdempotencyKey = "";

  function getOrCreateIdempotencyKey() {
    if (!currentIdempotencyKey) {
      currentIdempotencyKey =
        "idem-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
    }
    return currentIdempotencyKey;
  }

  function resetIdempotencyKey() {
    currentIdempotencyKey = "";
  }

  function showOrderConfirmation(order, isLocal) {
    const box = document.querySelector("#orderConfirmation");
    const payLabel = order.paymentMethod || "Cash on Delivery";
    const statusLabel =
      order.status === "delivered"
        ? "Delivered"
        : order.status === "cancelled" || order.status === "canceled"
        ? "Canceled"
        : "Pending";
    const msg = isLocal
      ? `Order ${order.id} placed (${fmt(order.total)} · ${payLabel}). Saved locally because the backend is offline.`
      : `Order ${order.id} confirmed! Total: ${fmt(order.total)} · Payment: ${payLabel} · Status: ${statusLabel}. Thank you for shopping with us.`;
    if (box) {
      box.innerHTML =
        `<strong>Order Confirmed</strong><p>${esc(msg)}</p>` +
        `<p style="margin-top:0.5rem;"><a href="login.html" style="text-decoration:underline;font-weight:600;">Track your order in My Account &rarr;</a></p>`;
      box.classList.add("show");
      box.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } else {
      toast(msg);
    }
  }

  /* ---------- Cart page rendering ---------- */
  function renderCartPage() {
    const body = document.querySelector("#cartItemsBody");
    const emptyState = document.querySelector("#cartEmpty");
    const tableWrap = document.querySelector("#cartTableWrap");
    if (!body) return;

    const items = getCart();

    if (!items.length) {
      if (tableWrap) tableWrap.style.display = "none";
      if (emptyState) emptyState.style.display = "block";
      paintSummary();
      return;
    }
    if (tableWrap) tableWrap.style.display = "";
    if (emptyState) emptyState.style.display = "none";

    const placeholder = (window.TCB && window.TCB.PLACEHOLDER_IMG) || "images/placeholder-product.svg";
    body.innerHTML = items
      .map(
        (i) => {
          const live = window.TCB && window.TCB.Products && window.TCB.Products.getById(i.id);
          const displayImg = (live && prodImg(live)) || i.image || placeholder;
          const displayPrice = live ? effectivePrice(live) : (Number(i.price) || 0);
          const liveStock = live ? Math.max(0, Math.floor(Number(live.stock) || 0)) : null;
          const totalForProd = items
            .filter((it) => it.id === i.id)
            .reduce((sum, it) => sum + (Number(it.qty) || 0), 0);
          const stockWarn = live && liveStock <= 0
            ? `<div class="cart-item-warning">Out of Stock</div>`
            : live && totalForProd > liveStock
            ? `<div class="cart-item-warning">Insufficient Stock! Only ${liveStock} items are currently available.</div>`
            : "";
          return `
      <tr class="cart-item" data-key="${esc(i.key)}">
        <td>
          <div class="cart-item-product">
            <img src="${esc(displayImg)}" alt="${esc(i.name)}">
            <div>
              <div class="cart-item-name"><a href="product.html?id=${encodeURIComponent(i.id)}">${esc(i.name)}</a></div>
              <div class="cart-item-meta">Size: ${esc(i.size)} · Color: ${esc(i.color)}</div>
              ${stockWarn}
              <button class="remove-btn" data-remove="${esc(i.key)}" type="button">Remove</button>
            </div>
          </div>
        </td>
        <td>${fmt(displayPrice)}</td>
        <td>
          <div class="qty-selector">
            <button type="button" data-cart-step="-1" data-key="${esc(i.key)}" aria-label="Decrease quantity">&minus;</button>
            <input type="number" min="1" value="${Number(i.qty) || 1}" data-key="${esc(i.key)}" class="cart-qty-input" aria-label="Quantity">
            <button type="button" data-cart-step="1" data-key="${esc(i.key)}" aria-label="Increase quantity">&plus;</button>
          </div>
        </td>
        <td>${fmt(displayPrice * (Number(i.qty) || 0))}</td>
      </tr>`;
        }
      )
      .join("");

    paintSummary();
  }

  function paintSummary() {
    const { subtotal, shipping, tax, total } = totals();
    const set = (sel, val) => {
      const el = document.querySelector(sel);
      if (el) el.textContent = val;
    };
    set("#sumSubtotal", fmt(subtotal));
    set("#sumShipping", shipping === 0 ? "Free" : fmt(shipping));
    set("#sumTax", fmt(tax));
    set("#sumTotal", fmt(total));
    const checkoutBtn = document.querySelector("#checkoutBtn");
    if (checkoutBtn) {
      const hasStockProblem =
        window.TCB && window.TCB.Products
          ? getCart().some((it) => {
              const live = window.TCB.Products.getById(it.id);
              if (!live) return false;
              const liveStock = Math.max(0, Math.floor(Number(live.stock) || 0));
              const totalForProd = getCart()
                .filter((x) => x.id === it.id)
                .reduce((s, x) => s + (Number(x.qty) || 0), 0);
              return liveStock <= 0 || totalForProd > liveStock;
            })
          : false;
      checkoutBtn.disabled = subtotal === 0 || hasStockProblem;
    }
    const freeShipMsg = document.querySelector("#freeShipMsg");
    if (freeShipMsg) {
      const remaining = FREE_SHIPPING_THRESHOLD - subtotal;
      freeShipMsg.textContent =
        remaining > 0 && subtotal > 0
          ? `Add ${fmt(remaining)} more for free shipping.`
          : subtotal > 0
          ? "You've unlocked free shipping."
          : "";
    }
  }

  function bindCartPageEvents() {
    const body = document.querySelector("#cartItemsBody");
    if (!body) return;
    body.addEventListener("click", (e) => {
      const removeBtn = e.target.closest("[data-remove]");
      if (removeBtn) {
        removeItem(removeBtn.dataset.remove);
        renderCartPage();
        return;
      }
      const stepBtn = e.target.closest("[data-cart-step]");
      if (stepBtn) {
        const items = getCart();
        const item = items.find((i) => i.key === stepBtn.dataset.key);
        if (item) updateQty(item.key, item.qty + Number(stepBtn.dataset.cartStep));
        renderCartPage();
      }
    });
    body.addEventListener("change", (e) => {
      const input = e.target.closest(".cart-qty-input");
      if (!input) return;
      updateQty(input.dataset.key, parseInt(input.value, 10) || 1);
      renderCartPage();
    });

    const promoForm = document.querySelector("#promoForm");
    if (promoForm) {
      promoForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const msg = document.querySelector("#promoMsg");
        if (msg) msg.textContent = "That code isn't recognized — check the spelling and try again.";
      });
    }

    const shippingForm = document.querySelector("#shippingForm");
    if (shippingForm) {
      shippingForm.addEventListener("input", () => {
        const shipError = document.querySelector("#shipError");
        if (shipError) shipError.textContent = "";
      });
    }

    document.addEventListener("tcb:cartChanged", () => {
      if (!isSubmittingOrder) resetIdempotencyKey();
    });

    const checkoutBtn = document.querySelector("#checkoutBtn");
    if (checkoutBtn) {
      checkoutBtn.addEventListener("click", async () => {
        if (isSubmittingOrder) return;
        if (isAdminUser()) {
          const g = adminGuard();
          const msg = (g && g.MESSAGES.checkout) || "Purchase Restricted! Admin accounts can browse the shop but cannot purchase products. Please log in with a customer account to buy.";
          const shipError = document.querySelector("#shipError");
          if (shipError) shipError.textContent = msg;
          warnAdmin(msg);
          blockCartPageForAdmin();
          return;
        }
        const items = getCart();
        if (!items.length) return;

        const shipError = document.querySelector("#shipError");
        const confirmation = document.querySelector("#orderConfirmation");
        if (shipError) shipError.textContent = "";
        if (confirmation) confirmation.classList.remove("show");

        const ship = collectShipping();
        if (!ship.ok) {
          if (shipError) shipError.textContent = ship.error;
          return;
        }

        const payEl = document.getElementById("paymentMethod");
        const paymentMethod = payEl && payEl.value ? payEl.value : "Cash on Delivery";
        const idempotencyKey = getOrCreateIdempotencyKey();

        const t = totals();
        const order = {
          id: "ORD-" + Date.now().toString(36).toUpperCase(),
          date: new Date().toISOString(),
          customer: ship.data.name,
          email: ship.data.email,
          items,
          subtotal: t.subtotal,
          shipping: t.shipping,
          tax: t.tax,
          total: t.total,
          status: "pending",
          paymentMethod,
          paymentStatus: paymentMethod === "Cash on Delivery" ? "pending" : "awaiting confirmation",
          idempotencyKey,
          shippingDetails: ship.data,
        };

        isSubmittingOrder = true;
        checkoutBtn.disabled = true;
        const originalText = checkoutBtn.textContent;
        checkoutBtn.textContent = "Placing order…";

        try {
          /* Backend first — server validates stock, prevents duplicates and computes totals authoritatively */
          if (window.TCB && window.TCB.Api) {
            try {
              const created = await window.TCB.Api.placeOrder(order);
              resetIdempotencyKey();
              saveCart([]);
              if (window.TCB.Products && typeof window.TCB.Products.refresh === "function") {
                window.TCB.Products.refresh().catch(() => {});
              }
              renderCartPage();
              showOrderConfirmation(created, false);
              return;
            } catch (err) {
              /* Show 4xx validation / stock / admin-restriction errors to the user instead of hiding them */
              if (err && err.status >= 400 && err.status < 500) {
                if (shipError) shipError.textContent = err.message;
                if (err.status === 403) {
                  warnAdmin(err.message);
                  if (/admin/i.test(err.message || "")) {
                    const g = adminGuard();
                    if (g && typeof g.renderBlockedOverlay === "function") {
                      g.renderBlockedOverlay(err.message, "Access Denied");
                    }
                  }
                }
                return;
              }
              console.warn("Order API unavailable, saving locally:", err);
            }
          }

          /* Offline fallback */
          let orders = [];
          try { orders = JSON.parse(localStorage.getItem("tcb_orders")) || []; } catch (e) { /* ignore */ }
          orders.unshift(order);
          localStorage.setItem("tcb_orders", JSON.stringify(orders));
          resetIdempotencyKey();
          saveCart([]);
          renderCartPage();
          showOrderConfirmation(order, true);
        } finally {
          isSubmittingOrder = false;
          checkoutBtn.textContent = originalText;
          checkoutBtn.disabled = getCart().length === 0;
        }
      });
    }
  }

  function collectShipping() {
    const val = (id) => {
      const el = document.getElementById(id);
      return el ? el.value.trim() : "";
    };
    const data = {
      name: val("shipName"),
      email: val("shipEmail"),
      phone: val("shipPhone"),
      address: val("shipAddress"),
      city: val("shipCity"),
      postalCode: val("shipPostal"),
    };
    if (!data.name) return { ok: false, error: "Please enter the recipient's full name." };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return { ok: false, error: "Please enter a valid email address." };
    if (!data.phone) return { ok: false, error: "Please enter a phone number for delivery updates." };
    if (!data.address) return { ok: false, error: "Please enter your street address." };
    if (!data.city) return { ok: false, error: "Please enter your city." };
    return { ok: true, data };
  }

  function prefillShipping() {
    let session = {};
    try { session = JSON.parse(localStorage.getItem("tcb_session")) || {}; } catch (e) { /* ignore */ }
    if (session.name && document.getElementById("shipName") && !document.getElementById("shipName").value) {
      document.getElementById("shipName").value = session.name;
    }
    if (session.email && document.getElementById("shipEmail") && !document.getElementById("shipEmail").value) {
      document.getElementById("shipEmail").value = session.email;
    }
  }

  function syncCartWithLiveProducts() {
    if (!window.TCB || !window.TCB.Products) return;
    const items = getCart();
    if (!items.length) return;
    let changed = false;
    items.forEach((it) => {
      const live = window.TCB.Products.getById(it.id);
      if (!live) return;
      const effPrice = effectivePrice(live);
      const effImg = prodImg(live);
      if (it.price !== effPrice || it.name !== live.name || it.image !== effImg) {
        it.price = effPrice;
        it.name = live.name;
        it.image = effImg;
        changed = true;
      }
    });
    if (changed) {
      localStorage.setItem(CART_KEY, JSON.stringify(items));
    }
    renderCartPage();
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (isAdminUser()) {
      const g = adminGuard();
      if (g) g.clearLocalCart();
      blockCartPageForAdmin();
    } else {
      updateCartCount();
      renderCartPage();
      bindCartPageEvents();
      prefillShipping();
    }
    const g = adminGuard();
    if (g && typeof g.verifySession === "function") {
      g.verifySession().then((user) => {
        if (user && user.role === "admin") {
          blockCartPageForAdmin();
        }
      });
    }
  });
  document.addEventListener("tcb:adminDetected", blockCartPageForAdmin);
  document.addEventListener("tcb:productsReady", () => {
    if (!isAdminUser()) syncCartWithLiveProducts();
  });

  window.TCB = window.TCB || {};
  window.TCB.Cart = { add, removeItem, updateQty, totals, getCart, toast };
})();
