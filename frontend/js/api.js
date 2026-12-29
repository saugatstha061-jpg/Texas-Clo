/* ==========================================================================
   api.js — thin client for the Node/Express backend (SQLite or MongoDB).
   Loaded on every page (before cart.js / products.js / admin.js).

   Design: every call prefers the backend but never breaks the static
   site — if the API is unreachable, callers fall back to localStorage.
   ========================================================================== */

(function () {
  "use strict";

  var BASE = window.location.protocol === "file:" ? "http://localhost:8080/api" : "/api";
  var DEV_FALLBACK_BASE = "http://localhost:8080/api";
  var TOKEN_KEY = "tcb_token";
  var CLIENT_KEY = "tcb_client";

  function canTryDevFallback() {
    var host = window.location.hostname;
    var port = window.location.port;
    return (
      BASE === "/api" &&
      (host === "localhost" || host === "127.0.0.1") &&
      port !== "8080"
    );
  }

  function isFallbackableError(err) {
    if (!err || !err.status) return true;
    if (err.status === 501 || err.status === 502 || err.status === 503 || err.status === 504) return true;
    if (!err.isJson && (err.status === 404 || err.status === 405 || err.status >= 500)) return true;
    return false;
  }

  window.TCB = window.TCB || {};

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; }
  }

  function setToken(token) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (e) { /* ignore */ }
  }

  function getClientId() {
    try {
      var id = localStorage.getItem(CLIENT_KEY);
      if (id) return id;
      id = "client-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
      localStorage.setItem(CLIENT_KEY, id);
      return id;
    } catch (e) {
      return "client-ephemeral";
    }
  }

  async function performFetch(baseUrl, path, opts) {
    var headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    if (!opts.skipAuth) {
      var token = getToken();
      if (token) headers.Authorization = "Bearer " + token;
    }
    var res = await fetch(baseUrl + path, {
      method: opts.method || "GET",
      headers: headers,
      credentials: "include",
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    var contentType = (res.headers.get("content-type") || "").toLowerCase();
    var isJson = contentType.indexOf("application/json") !== -1;
    if (!res.ok) {
      var msg = "Request failed (" + res.status + ")";
      var field = null;
      var parsedJson = false;
      if (isJson) {
        try {
          var j = await res.json();
          parsedJson = true;
          if (j && j.error) msg = j.error;
          if (j && j.field) field = j.field;
        } catch (e) { /* invalid json */ }
      }
      var err = new Error(msg);
      err.status = res.status;
      err.isJson = parsedJson;
      if (field) err.field = field;
      throw err;
    }
    return res.json();
  }

  async function request(path, opts) {
    opts = opts || {};
    try {
      return await performFetch(BASE, path, opts);
    } catch (err) {
      if (canTryDevFallback() && isFallbackableError(err)) {
        try {
          var data = await performFetch(DEV_FALLBACK_BASE, path, opts);
          BASE = DEV_FALLBACK_BASE;
          return data;
        } catch (fallbackErr) {
          if (fallbackErr && fallbackErr.isJson) {
            BASE = DEV_FALLBACK_BASE;
            throw fallbackErr;
          }
          throw err;
        }
      }
      throw err;
    }
  }

  window.TCB.Api = {
    getToken: getToken,
    setToken: setToken,
    getClientId: getClientId,
    isFallbackableError: isFallbackableError,
    request: request,

    health: function () {
      return request("/health");
    },
    me: function () {
      return request("/auth/me");
    },
    login: function (email, password) {
      return request("/auth/login", { method: "POST", body: { email: email, password: password }, skipAuth: true });
    },
    register: function (name, email, password) {
      return request("/auth/register", { method: "POST", body: { name: name, email: email, password: password }, skipAuth: true });
    },
    logout: function () {
      return request("/auth/logout", { method: "POST" });
    },
    uploadImage: function (dataUrl, filename) {
      return request("/uploads", { method: "POST", body: { dataUrl: dataUrl, filename: filename || "" } });
    },
    getSiteImages: function (category) {
      var qs = category ? "?category=" + encodeURIComponent(category) : "";
      return request("/images" + qs);
    },
    createSiteImage: function (image) {
      return request("/images", { method: "POST", body: image });
    },
    updateSiteImage: function (id, updates) {
      return request("/images/" + encodeURIComponent(id), { method: "PUT", body: updates });
    },
    deleteSiteImage: function (id) {
      return request("/images/" + encodeURIComponent(id), { method: "DELETE" });
    },
    getProducts: function (query) {
      var qs = query ? "?" + new URLSearchParams(query).toString() : "";
      return request("/products" + qs);
    },
    getProduct: function (id) {
      return request("/products/" + encodeURIComponent(id));
    },
    getCategories: function (includeInactive) {
      var qs = includeInactive ? "?includeInactive=true" : "";
      return request("/products/categories" + qs);
    },
    createProduct: function (product) {
      return request("/products", { method: "POST", body: product });
    },
    updateProduct: function (id, updates) {
      return request("/products/" + encodeURIComponent(id), { method: "PUT", body: updates });
    },
    updateProductStatus: function (id, status) {
      return request("/products/" + encodeURIComponent(id) + "/status", { method: "PATCH", body: { status: status } });
    },
    updateProductStock: function (id, stock) {
      return request("/products/" + encodeURIComponent(id) + "/stock", { method: "PATCH", body: { stock: stock } });
    },
    addProductStock: function (id, delta) {
      return request("/products/" + encodeURIComponent(id) + "/stock", { method: "PATCH", body: { delta: delta } });
    },
    deleteProduct: function (id) {
      return request("/products/" + encodeURIComponent(id), { method: "DELETE" });
    },
    syncCart: function (items) {
      return request("/cart/" + encodeURIComponent(getClientId()), { method: "PUT", body: { items: items } });
    },
    placeOrder: function (order) {
      var payload = Object.assign({}, order, { clientId: getClientId() });
      return request("/orders", { method: "POST", body: payload });
    },
    getMyOrders: function () {
      return request("/orders/mine");
    },
    updateOrderStatus: function (id, status) {
      return request("/orders/" + encodeURIComponent(id), { method: "PATCH", body: { status: status } });
    },
    subscribe: function (email) {
      return request("/subscribers", { method: "POST", body: { email: email } });
    },
    dashboard: function () {
      return request("/dashboard");
    },
    getUsers: function (query) {
      var qs = query ? "?" + new URLSearchParams(query).toString() : "";
      return request("/users" + qs);
    },
    updateUserRole: function (id, role) {
      return request("/users/" + encodeURIComponent(id) + "/role", { method: "PATCH", body: { role: role } });
    },
    deleteUser: function (id) {
      return request("/users/" + encodeURIComponent(id), { method: "DELETE" });
    },
  };

  /* ---------- Shared Admin Purchase Restriction Guard ---------- */
  var ADMIN_MESSAGES = {
    cart: "Purchase Restricted! Admin accounts can browse the shop but cannot purchase products. Please log in with a customer account to buy.",
    checkout:
      "Purchase Restricted! Admin accounts can browse the shop but cannot purchase products. Please log in with a customer account to buy.",
  };

  var verifiedRole = undefined; // undefined = not checked yet, null = guest, "admin" | "customer"
  var verifyPromise = null;

  function getCachedSession() {
    try {
      return JSON.parse(localStorage.getItem("tcb_session") || "null");
    } catch (e) {
      return null;
    }
  }

  function getCachedRole() {
    var cached = getCachedSession();
    return cached && typeof cached.role === "string" ? cached.role.toLowerCase() : "";
  }

  function isAdmin() {
    if (verifiedRole !== undefined) return verifiedRole === "admin";
    return getCachedRole() === "admin";
  }

  function clearLocalCart() {
    try { localStorage.removeItem("tcb_cart"); } catch (e) { /* ignore */ }
    document.querySelectorAll(".cart-count").forEach(function (el) {
      el.textContent = "0";
      el.style.display = "none";
    });
  }

  function verifySession() {
    if (verifyPromise) return verifyPromise;
    var hasToken = Boolean(getToken());
    var cached = getCachedSession();
    if (!hasToken && !(cached && cached.email)) {
      verifiedRole = null;
      return Promise.resolve(null);
    }
    verifyPromise = request("/auth/me")
      .then(function (data) {
        var user = data && data.user ? data.user : null;
        if (user) {
          verifiedRole = String(user.role || "").toLowerCase();
          try { localStorage.setItem("tcb_session", JSON.stringify(user)); } catch (e) { /* ignore */ }
          if (verifiedRole === "admin") {
            clearLocalCart();
            document.dispatchEvent(new CustomEvent("tcb:adminDetected", { detail: { user: user } }));
          }
          return user;
        }
        verifiedRole = null;
        return null;
      })
      .catch(function (err) {
        if (err && (err.status === 401 || err.status === 403)) {
          verifiedRole = null;
          setToken(null);
          try {
            localStorage.removeItem("tcb_session");
            localStorage.removeItem("tcb_admin");
          } catch (e) { /* ignore */ }
          return null;
        }
        return cached;
      });
    return verifyPromise;
  }

  function logoutAndRedirect(targetUrl) {
    var finish = function () {
      verifiedRole = null;
      setToken(null);
      try {
        localStorage.removeItem("tcb_session");
        localStorage.removeItem("tcb_admin");
        localStorage.removeItem("tcb_cart");
      } catch (e) { /* ignore */ }
      window.location.replace(targetUrl || "login.html");
    };
    request("/auth/logout", { method: "POST" }).then(finish).catch(finish);
  }

  function showWarning(message) {
    var text = message || ADMIN_MESSAGES.checkout;
    var el = document.querySelector(".admin-restriction-toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "admin-restriction-toast";
      el.setAttribute("role", "alert");
      el.setAttribute("aria-live", "assertive");
      el.innerHTML =
        '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<circle cx="12" cy="12" r="10"></circle>' +
          '<line x1="12" y1="8" x2="12" y2="12"></line>' +
          '<line x1="12" y1="16" x2="12.01" y2="16"></line>' +
        "</svg>" +
        '<span class="toast-msg"></span>' +
        '<button type="button" class="toast-close" aria-label="Dismiss warning">&times;</button>';
      el.querySelector(".toast-close").addEventListener("click", function () {
        el.classList.remove("show");
      });
      document.body.appendChild(el);
    }
    el.querySelector(".toast-msg").textContent = text;
    el.classList.add("show");
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(function () {
      el.classList.remove("show");
    }, 5200);
  }

  function renderBlockedOverlay(message, heading) {
    clearLocalCart();
    var existing = document.getElementById("adminBlockOverlay");
    if (existing) {
      var msgEl = existing.querySelector(".admin-block-msg");
      var hEl = existing.querySelector("h1");
      if (msgEl) msgEl.textContent = message || ADMIN_MESSAGES.checkout;
      if (hEl && heading) hEl.textContent = heading;
      return;
    }
    var overlay = document.createElement("div");
    overlay.id = "adminBlockOverlay";
    overlay.className = "admin-block-overlay";
    overlay.setAttribute("role", "alert");
    overlay.setAttribute("aria-live", "assertive");

    var card = document.createElement("div");
    card.className = "admin-block-card";

    var icon = document.createElement("div");
    icon.className = "admin-block-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML =
      '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
        '<circle cx="12" cy="12" r="10"></circle>' +
        '<line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line>' +
      "</svg>";

    var eyebrow = document.createElement("span");
    eyebrow.className = "admin-block-eyebrow";
    eyebrow.textContent = "Admin Restriction";

    var h1 = document.createElement("h1");
    h1.textContent = heading || "Access Denied";

    var msg = document.createElement("p");
    msg.className = "admin-block-msg";
    msg.textContent = message || ADMIN_MESSAGES.checkout;

    var note = document.createElement("p");
    note.className = "admin-block-note";
    note.textContent =
      "You can continue browsing products as an administrator or manage products, customers, and orders in the Admin Dashboard. To make a purchase, please log in with a customer account.";

    var actions = document.createElement("div");
    actions.className = "admin-block-actions";

    var shopLink = document.createElement("a");
    shopLink.href = "shop.html";
    shopLink.className = "btn btn-outline";
    shopLink.textContent = "Browse Store";

    var dashLink = document.createElement("a");
    dashLink.href = "admin.html";
    dashLink.className = "btn btn-primary";
    dashLink.textContent = "Go to Admin Dashboard";

    var switchBtn = document.createElement("button");
    switchBtn.type = "button";
    switchBtn.className = "btn btn-outline";
    switchBtn.textContent = "Log Out & Switch Account";
    switchBtn.addEventListener("click", function () {
      switchBtn.disabled = true;
      switchBtn.textContent = "Logging out…";
      logoutAndRedirect("login.html");
    });

    actions.appendChild(shopLink);
    actions.appendChild(dashLink);
    actions.appendChild(switchBtn);
    card.appendChild(icon);
    card.appendChild(eyebrow);
    card.appendChild(h1);
    card.appendChild(msg);
    card.appendChild(note);
    card.appendChild(actions);
    overlay.appendChild(card);

    document.body.classList.add("admin-shopping-blocked");
    document.body.appendChild(overlay);
  }

  window.TCB.AdminGuard = {
    MESSAGES: ADMIN_MESSAGES,
    getCachedRole: getCachedRole,
    isAdmin: isAdmin,
    verifySession: verifySession,
    clearLocalCart: clearLocalCart,
    logoutAndRedirect: logoutAndRedirect,
    showWarning: showWarning,
    renderBlockedOverlay: renderBlockedOverlay,
  };
})();
