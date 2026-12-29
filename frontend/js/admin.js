/* ==========================================================================
   admin.js — Texas Clothing Brand Store admin dashboard.
   Supports full Product CRUD (create/read/update/delete, image URL + upload,
   discount price, status active/inactive, sizes, colors, search, filtering,
   sorting, pagination, custom delete confirmation modal), Order Management,
   Active Carts, Users, Subscribers, and Site Image Management.
   ========================================================================== */

(function () {
  "use strict";

  var ADMIN_LOGIN_URL = "admin-login.html";
  var SESSION_KEY = "tcb_session";
  var ADMIN_KEY = "tcb_admin";
  var PLACEHOLDER_IMG = "images/placeholder-product.svg";
  var ORDER_STATUSES = [
    { value: "pending", label: "Pending" },
    { value: "delivered", label: "Delivered" },
    { value: "cancelled", label: "Canceled" },
  ];
  var PROD_PAGE_SIZE = 8;

  var KNOWN_CATEGORIES = [
    "men", "women", "accessories",
    "t-shirts", "shirts", "hoodies", "jackets",
    "jeans", "trousers", "shorts", "dresses", "shoes",
  ];

  var authenticatedAdmin = null;
  var serverMode = false;
  var currentProducts = [];
  var currentOrders = [];
  var currentUsers = [];
  var currentOrderStats = { total: 0, pending: 0, delivered: 0, cancelled: 0, revenue: 0 };
  var currentSiteImages = [];
  var pendingSiteImgFile = null;

  var orderFilterState = {
    q: "",
    status: "",
  };

  var userFilterState = {
    q: "",
    role: "",
  };

  var deleteUserState = { userId: null };

  var prodTableState = {
    q: "",
    category: "",
    status: "",
    stock: "",
    sort: "default",
    page: 1,
  };

  var siteImgState = {
    editingId: null,
    view: "grid",
    filter: "",
    previewStatus: "idle",
    previewTimer: null,
  };

  var IMAGE_CATEGORY_LABELS = {
    hero: "Hero Banner",
    banner: "Promo Banner",
    "category-men": "Category: Men",
    "category-women": "Category: Women",
    "category-accessories": "Category: Accessories",
    gallery: "Gallery / Lookbook",
    "login-banner": "Login Banner",
    product: "Product Image",
    general: "General",
  };

  var editState = {
    mode: "edit",
    productId: null,
    items: [],
    replaceIndex: -1,
    originalSnapshot: null,
    originalProduct: null,
    isSaving: false,
    validatingUrl: false,
  };
  var deleteState = { productId: null };

  var MAX_IMAGE_BYTES = 5 * 1024 * 1024;
  var ALLOWED_IMAGE_TYPES = {
    "image/jpeg": true,
    "image/png": true,
    "image/webp": true,
    "image/gif": true,
  };
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var CATEGORY_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

  /* Global fallback for broken images in admin */
  document.addEventListener(
    "error",
    function (e) {
      var target = e.target;
      if (!target || target.tagName !== "IMG") return;
      if (target.dataset.fallbackApplied === "1" || target.id === "siteImgPreviewImg") return;
      target.dataset.fallbackApplied = "1";
      target.src = PLACEHOLDER_IMG;
    },
    true
  );

  function isSafeImageUrl(url) {
    var s = String(url || "").trim();
    if (!s) return false;
    if (/^(https?:\/\/|\/uploads\/|\.?\/?uploads\/)/i.test(s)) return !s.includes("..");
    if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(s)) return true;
    if (!s.startsWith("//") && !/^[a-z][a-z0-9+.-]*:/i.test(s)) return !s.includes("..");
    return false;
  }

  function effectivePrice(p) {
    var price = Math.max(0, Number(p && p.price) || 0);
    var disc = Number(p && p.discountPrice) || 0;
    return disc > 0 && disc < price ? disc : price;
  }

  function comparePrice(p) {
    var price = Math.max(0, Number(p && p.price) || 0);
    var disc = Number(p && p.discountPrice) || 0;
    if (disc > 0 && disc < price) return price;
    var oldPrice = Math.max(0, Number(p && p.oldPrice) || 0);
    return oldPrice > price ? oldPrice : 0;
  }

  function discountPct(p) {
    var now = effectivePrice(p);
    var cmp = comparePrice(p);
    if (cmp > now && cmp > 0) return Math.round(100 - (now / cmp) * 100);
    return 0;
  }

  function formatCatLabel(cat) {
    var s = String(cat || "").trim();
    if (!s) return "Uncategorized";
    return s
      .split("-")
      .map(function (part) { return part ? part[0].toUpperCase() + part.slice(1) : ""; })
      .join(" ");
  }

  function hasValidProductImages(prod) {
    return Boolean(
      prod &&
        Array.isArray(prod.images) &&
        prod.images.some(function (u) { return typeof u === "string" && u.trim(); })
    );
  }

  function firstImg(prod) {
    if (prod && Array.isArray(prod.images)) {
      var found = prod.images.find(function (u) { return typeof u === "string" && u.trim(); });
      if (found) return found.trim();
    }
    return "";
  }

  function readFileAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      if (!file) {
        reject(new Error("No file selected."));
        return;
      }
      if (!ALLOWED_IMAGE_TYPES[file.type]) {
        reject(new Error('"' + file.name + '" must be a PNG, JPG, WebP, or GIF image.'));
        return;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        reject(new Error('"' + file.name + '" is larger than 5 MB.'));
        return;
      }
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || "")); };
      reader.onerror = function () { reject(new Error('Could not read "' + file.name + '".')); };
      reader.readAsDataURL(file);
    });
  }

  async function uploadQueuedFiles(items) {
    var urls = [];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (item.isNew && item.dataUrl) {
        var uploaded = await window.TCB.Api.uploadImage(item.dataUrl, item.file ? item.file.name : "");
        urls.push(uploaded.url);
      } else if (item.url) {
        urls.push(item.url);
      }
    }
    return urls;
  }

  function read(key, fallback) {
    try {
      var v = JSON.parse(localStorage.getItem(key));
      return v == null ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  function fmtPrice(n) {
    return "Rs " + Math.round(Number(n) || 0).toLocaleString("en-IN");
  }

  function fmtDate(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  var els = {};
  function cacheEls() {
    [
      "statProducts", "statProductsSub", "statUnits", "statUnitsSub",
      "statInventoryValue", "statInventoryValueSub", "statOrders", "statOrdersSub",
      "statRevenue", "statRevenueSub", "statUsers", "statUsersSub",
      "statSubscribers", "statSubscribersSub", "statCarts", "statCartsSub",
      "chartCategory", "chartValue", "ordersBody", "cartsBody",
      "orderSummaryPill", "ordersRefreshBtn",
      "statOrdersTotal", "statOrdersPending", "statOrdersDelivered", "statOrdersCanceled",
      "orderSearch", "orderStatusFilter", "orderFilterReset",
      "userSummaryPill", "usersRefreshBtn", "userSearch", "userRoleFilter", "userFilterReset",
      "deleteUserModal", "deleteUserModalClose", "deleteUserModalTarget",
      "deleteUserModalError", "deleteUserModalCancel", "deleteUserModalConfirm",
      "usersBody", "subscribersBody", "inventoryBody", "adminWho", "adminDbBadge",
      "adminToast",
      "openAddProductTopBtn", "openAddProductBtn",
      "prodSummaryPill", "prodStatTotal", "prodStatUnits", "prodStatActive", "prodStatInactive", "prodStatLow",
      "prodStatOut", "prodStatNoImg", "prodSearch", "prodCatFilter",
      "prodStatusFilter", "prodStockFilter", "prodSort", "prodFilterReset",
      "prodPageInfo", "prodPagination",
      "editProductModal", "editModalEyebrow", "editModalTitle", "editModalClose",
      "editDirtyBadge", "editDiscardBar", "editDiscardKeepBtn", "editDiscardConfirmBtn",
      "editProductForm", "editProdName", "editProdStatus", "editProdCategory",
      "editCustomCategoryWrap", "editCustomCategory", "editProdPrice",
      "editProdDiscountPrice", "editProdStock", "editStockHint", "editOldPriceWrap",
      "editProdOldPrice", "editPricePreview",
      "editSizeToggles", "editProdSizes", "editAddColorBtn", "editColorsList",
      "editProdDescription", "editImagesSection", "editImageSummary", "editImageGrid",
      "editReplaceImageFile", "editImageFile", "editImageUrl", "editAddUrlBtn",
      "editUrlHint", "editModalError", "editModalReset", "editModalCancel", "editModalSave",
      "deleteConfirmModal", "deleteModalTitle", "deleteModalClose",
      "deleteModalTarget", "deleteModalError", "deleteModalCancel",
      "deleteModalInactiveBtn", "deleteModalConfirm",
      "imageManagementPanel", "siteImgCount", "siteImgFilter",
      "siteImageForm", "siteImgUrl", "siteImgFile", "siteImgTitle", "siteImgCategory",
      "siteImgProductWrap", "siteImgProduct", "siteImgDesc",
      "siteImgPreviewBox", "siteImgPreviewPlaceholder", "siteImgPreviewImg",
      "siteImgPreviewMeta", "siteImgSubmitBtn", "siteImgCancelBtn", "siteImgError",
      "siteImagesGrid", "siteImagesTableWrap", "siteImagesTableBody",
    ].forEach(function (id) {
      els[id] = document.getElementById(id);
    });
  }

  function notify(msg, isError) {
    if (!els.adminToast) return;
    els.adminToast.textContent = msg;
    els.adminToast.className = "admin-toast show" + (isError ? " error" : "");
    clearTimeout(els.adminToast._timer);
    els.adminToast._timer = setTimeout(function () {
      els.adminToast.className = "admin-toast";
    }, 3600);
  }

  /* ============ AUTH (server-verified only — never trust client storage) ============ */
  function isAdmin() {
    return Boolean(authenticatedAdmin && authenticatedAdmin.role === "admin");
  }

  function redirectToAdminLogin(reason) {
    var qs = reason ? "?reason=" + encodeURIComponent(reason) : "";
    window.location.replace(ADMIN_LOGIN_URL + qs);
  }

  function clearAdminAuth(reason) {
    authenticatedAdmin = null;
    if (window.TCB && window.TCB.Api) window.TCB.Api.setToken(null);
    localStorage.removeItem(ADMIN_KEY);
    localStorage.removeItem(SESSION_KEY);
    if (els.editProductModal) forceCloseEditModal();
    if (els.deleteConfirmModal) closeDeleteModal();
    if (els.siteImageForm) resetSiteImageForm();
    document.body.classList.add("admin-locked");
    redirectToAdminLogin(reason || "expired");
  }

  function unlockDashboardFor(user) {
    authenticatedAdmin = user;
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(user));
      localStorage.removeItem(ADMIN_KEY);
    } catch (e) { /* ignore */ }
    document.body.classList.remove("admin-locked");
    if (els.adminWho) els.adminWho.textContent = (user && user.name) || user.email || "Admin";
  }

  function bindAuth() {
    var logout = document.getElementById("adminLogout");
    if (logout) {
      logout.addEventListener("click", function () {
        logout.disabled = true;
        var finish = function () {
          authenticatedAdmin = null;
          if (window.TCB && window.TCB.Api) window.TCB.Api.setToken(null);
          localStorage.removeItem(ADMIN_KEY);
          localStorage.removeItem(SESSION_KEY);
          redirectToAdminLogin("logout");
        };
        if (window.TCB && window.TCB.Api && typeof window.TCB.Api.logout === "function") {
          window.TCB.Api.logout().then(finish).catch(finish);
        } else {
          finish();
        }
      });
    }
  }

  /* ============ SHARED RENDER HELPERS ============ */
  function stat(id, value, sub) {
    if (els[id]) els[id].textContent = value;
    if (sub && els[id + "Sub"]) els[id + "Sub"].textContent = sub;
  }

  function renderBars(container, rows, format) {
    if (!container) return;
    var max = 0;
    rows.forEach(function (r) { if (r.value > max) max = r.value; });
    if (!max) {
      container.innerHTML = '<p class="admin-empty">No data.</p>';
      return;
    }
    container.innerHTML = rows
      .map(function (r) {
        var pct = Math.max(4, Math.round((r.value / max) * 100));
        var label = format ? format(r.value) : r.value;
        return (
          '<div class="admin-bar-row">' +
            '<span class="admin-bar-label">' + escapeHtml(formatCatLabel(r.label)) + "</span>" +
            '<span class="admin-bar-track"><span class="admin-bar-fill" style="width:' + pct + '%"></span></span>' +
            '<span class="admin-bar-value">' + escapeHtml(label) + "</span>" +
          "</div>"
        );
      })
      .join("");
  }

  function shipSummary(s) {
    if (!s || (!s.name && !s.phone && !s.address && !s.city)) return "—";
    var lines = [];
    if (s.name) lines.push(escapeHtml(s.name));
    if (s.email) lines.push(escapeHtml(s.email));
    if (s.phone) lines.push(escapeHtml(s.phone));
    if (s.address) lines.push(escapeHtml(s.address));
    if (s.city) lines.push(escapeHtml(s.city + (s.postalCode ? " " + s.postalCode : "")));
    return lines.join("<br>");
  }

  function rowsToTable(tbody, rowsHtml, emptyHtml) {
    if (!tbody) return;
    tbody.innerHTML = rowsHtml || emptyHtml;
  }

  function normalizeDisplayStatus(raw) {
    var st = String(raw || "pending").toLowerCase();
    if (st === "delivered") return "delivered";
    if (st === "cancelled" || st === "canceled") return "cancelled";
    return "pending";
  }

  function statusBadgeLabel(status) {
    var norm = normalizeDisplayStatus(status);
    if (norm === "delivered") return "Delivered";
    if (norm === "cancelled") return "Canceled";
    return "Pending";
  }

  function statusSelectHtml(orderId, currentStatus) {
    var norm = normalizeDisplayStatus(currentStatus);
    var label = statusBadgeLabel(norm);
    return (
      '<div class="admin-order-status-cell">' +
        '<span class="order-status-badge ' + norm + '">' + escapeHtml(label) + "</span>" +
        '<select class="admin-status-select" data-order-status="' + escapeHtml(orderId) + '" data-prev-status="' + norm + '" aria-label="Change status for order ' + escapeHtml(orderId) + '">' +
        ORDER_STATUSES.map(function (st) {
          return '<option value="' + st.value + '"' + (st.value === norm ? " selected" : "") + ">" + st.label + "</option>";
        }).join("") +
        "</select>" +
      "</div>"
    );
  }

  function computeOrderStats(list) {
    var total = 0;
    var pending = 0;
    var delivered = 0;
    var cancelled = 0;
    var revenue = 0;
    (list || []).forEach(function (o) {
      total += 1;
      var norm = normalizeDisplayStatus(o.status);
      if (norm === "delivered") delivered += 1;
      else if (norm === "cancelled") cancelled += 1;
      else pending += 1;
      if (norm !== "cancelled") revenue += Number(o.total) || 0;
    });
    return { total: total, pending: pending, delivered: delivered, cancelled: cancelled, revenue: revenue };
  }

  function paintOrderStats(stats) {
    var s = stats || computeOrderStats(currentOrders);
    currentOrderStats = s;
    if (els.statOrdersTotal) els.statOrdersTotal.textContent = String(s.total || 0);
    if (els.statOrdersPending) els.statOrdersPending.textContent = String(s.pending || 0);
    if (els.statOrdersDelivered) els.statOrdersDelivered.textContent = String(s.delivered || 0);
    if (els.statOrdersCanceled) els.statOrdersCanceled.textContent = String(s.cancelled || 0);
    if (els.orderSummaryPill) {
      els.orderSummaryPill.textContent = (s.total || 0) + " order" + ((s.total || 0) === 1 ? "" : "s");
    }
    stat(
      "statOrders",
      s.total || 0,
      currentOrders.length ? "last " + fmtDate(currentOrders[0].date) : "no activity yet"
    );
    stat(
      "statRevenue",
      fmtPrice(s.revenue || 0),
      s.revenue ? "excl. canceled orders" : "orders not placed yet"
    );
  }

  function renderOrderItemsList(row) {
    var items = Array.isArray(row.lineItems) ? row.lineItems : [];
    if (!items.length) {
      var count = Number(row.items) || 0;
      return '<span class="admin-order-count">' + count + " item" + (count === 1 ? "" : "s") + "</span>";
    }
    return (
      '<ul class="admin-order-items-list">' +
      items.map(function (it) {
        var variant = [];
        if (it.size) variant.push(it.size);
        if (it.color) variant.push(it.color);
        var variantText = variant.length ? " (" + escapeHtml(variant.join(" · ")) + ")" : "";
        return (
          "<li>" +
            '<strong>' + escapeHtml(it.name || it.id || "Product") + "</strong>" +
            variantText +
            ' <span class="admin-order-qty">&times; ' + (Number(it.qty) || 1) + "</span>" +
            (it.price != null ? ' <small>' + fmtPrice((Number(it.price) || 0) * (Number(it.qty) || 1)) + "</small>" : "") +
          "</li>"
        );
      }).join("") +
      "</ul>"
    );
  }

  function renderOrderAddress(s) {
    if (!s || (!s.address && !s.city && !s.postalCode)) return "—";
    var lines = [];
    if (s.address) lines.push(escapeHtml(s.address));
    if (s.city || s.postalCode) {
      lines.push(escapeHtml([s.city, s.postalCode].filter(Boolean).join(" ")));
    }
    return lines.join("<br>");
  }

  function countActiveAdmins() {
    return currentUsers.filter(function (u) {
      return u && u.role === "admin" && u.status !== "deactivated";
    }).length;
  }

  function updateUserStatsDisplay() {
    var total = currentUsers.length;
    var activeCustomers = currentUsers.filter(function (u) {
      return u && u.status !== "deactivated" && u.role !== "admin";
    }).length;
    var activeAdmins = countActiveAdmins();
    if (els.userSummaryPill) {
      els.userSummaryPill.textContent = total + " user" + (total === 1 ? "" : "s") +
        " · " + activeAdmins + " admin" + (activeAdmins === 1 ? "" : "s");
    }
    stat("statUsers", total, activeCustomers + " customer" + (activeCustomers === 1 ? "" : "s") + " registered");
  }

  function renderUsersTable() {
    if (!els.usersBody) return;
    var q = userFilterState.q.toLowerCase();
    var roleFilter = userFilterState.role;
    var activeAdmins = countActiveAdmins();
    var myId = authenticatedAdmin && authenticatedAdmin.id ? String(authenticatedAdmin.id) : "";
    var myEmail = authenticatedAdmin && authenticatedAdmin.email ? String(authenticatedAdmin.email).toLowerCase() : "";

    var filtered = currentUsers.filter(function (u) {
      if (roleFilter && String(u.role || "customer").toLowerCase() !== roleFilter) return false;
      if (q) {
        var hay = [u.id, u.name, u.email, u.phone].join(" ").toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    rowsToTable(
      els.usersBody,
      filtered.map(function (row) {
        var uid = String(row.id || "");
        var shortId = uid ? uid.slice(0, 8) : "—";
        var role = String(row.role || "customer").toLowerCase() === "admin" ? "admin" : "customer";
        var status = row.status === "deactivated" ? "deactivated" : "active";
        var isSelf = (myId && uid === myId) || (myEmail && String(row.email || "").toLowerCase() === myEmail);
        var isLastAdmin = role === "admin" && status === "active" && activeAdmins <= 1;
        var disableRoleChange = !serverMode || status === "deactivated" || isSelf || isLastAdmin;
        var disableDelete = !serverMode || status === "deactivated" || isSelf || isLastAdmin;

        var roleReason = status === "deactivated"
          ? "Account is deactivated"
          : isSelf
          ? "You cannot demote your own account"
          : isLastAdmin
          ? "Cannot demote the last remaining admin"
          : "Change user role";

        var deleteReason = status === "deactivated"
          ? "Account is already deactivated"
          : isSelf
          ? "You cannot delete your own account"
          : isLastAdmin
          ? "Cannot delete the last remaining admin"
          : "Delete user account";

        return (
          '<tr data-user-row="' + escapeHtml(uid) + '">' +
            '<td><code class="admin-user-id" title="' + escapeHtml(uid) + '">' + escapeHtml(shortId) + "</code></td>" +
            "<td><strong>" + escapeHtml(row.name || "—") + "</strong>" + (isSelf ? ' <span class="admin-you-pill">You</span>' : "") + "</td>" +
            "<td>" + escapeHtml(row.email || "—") + "</td>" +
            "<td>" + escapeHtml(row.phone || "—") + "</td>" +
            "<td>" +
              '<div class="admin-user-role-cell">' +
                '<span class="admin-role-pill ' + role + '">' + (role === "admin" ? "Admin" : "Customer") + "</span>" +
                '<select class="admin-status-select" data-user-role="' + escapeHtml(uid) + '" data-prev-role="' + role + '" title="' + escapeHtml(roleReason) + '" aria-label="Role for ' + escapeHtml(row.name || row.email) + '"' + (disableRoleChange ? " disabled" : "") + ">" +
                  '<option value="customer"' + (role === "customer" ? " selected" : "") + ">Customer</option>" +
                  '<option value="admin"' + (role === "admin" ? " selected" : "") + ">Admin</option>" +
                "</select>" +
              "</div>" +
            "</td>" +
            "<td>" + escapeHtml(fmtDate(row.joined)) + "</td>" +
            '<td><span class="admin-user-status ' + status + '">' + (status === "active" ? "Active" : "Deactivated") + "</span></td>" +
            '<td class="admin-actions-cell">' +
              '<button type="button" class="admin-btn admin-btn-sm admin-btn-danger" data-delete-user="' + escapeHtml(uid) + '" title="' + escapeHtml(deleteReason) + '"' + (disableDelete ? " disabled" : "") + ">Delete User</button>" +
            "</td>" +
          "</tr>"
        );
      }).join(""),
      '<tr><td colspan="8" class="admin-empty">' +
        (currentUsers.length
          ? "No users match your search or role filter."
          : "No registered users yet.") +
      "</td></tr>"
    );
  }

  function openDeleteUserModal(userId) {
    var user = currentUsers.find(function (u) { return String(u.id || "") === String(userId); });
    if (!user || !els.deleteUserModal) return;
    deleteUserState.userId = String(user.id);
    if (els.deleteUserModalTarget) {
      els.deleteUserModalTarget.innerHTML =
        "<strong>" + escapeHtml(user.name || "User") + "</strong>" +
        '<div style="font-size:0.82rem;color:#6b5d52;">' + escapeHtml(user.email || "") + " · " + escapeHtml(user.role === "admin" ? "Admin" : "Customer") + "</div>";
    }
    if (els.deleteUserModalError) els.deleteUserModalError.textContent = "";
    if (els.deleteUserModalConfirm) {
      els.deleteUserModalConfirm.disabled = false;
      els.deleteUserModalConfirm.textContent = "Delete User";
    }
    els.deleteUserModal.classList.add("open");
    els.deleteUserModal.setAttribute("aria-hidden", "false");
  }

  function closeDeleteUserModal() {
    deleteUserState.userId = null;
    if (!els.deleteUserModal) return;
    els.deleteUserModal.classList.remove("open");
    els.deleteUserModal.setAttribute("aria-hidden", "true");
    if (els.deleteUserModalError) els.deleteUserModalError.textContent = "";
  }

  function loadUsersOnly() {
    if (!window.TCB || !window.TCB.Api) return;
    window.TCB.Api.getUsers()
      .then(function (data) {
        currentUsers = data && Array.isArray(data.users) ? data.users.slice() : [];
        updateUserStatsDisplay();
        renderUsersTable();
      })
      .catch(function (err) {
        if (err && (err.status === 401 || err.status === 403)) {
          clearAdminAuth("Session expired — please sign in again.");
          return;
        }
        notify(err.message || "Failed to refresh users.", true);
      });
  }

  function renderOrdersTable() {
    if (!els.ordersBody) return;
    var q = orderFilterState.q.toLowerCase();
    var statusFilter = orderFilterState.status;

    var filtered = currentOrders.filter(function (row) {
      if (statusFilter && normalizeDisplayStatus(row.status) !== statusFilter) return false;
      if (q) {
        var ship = row.shippingDetails || {};
        var itemNames = Array.isArray(row.lineItems)
          ? row.lineItems.map(function (it) { return it.name || ""; }).join(" ")
          : "";
        var hay = [
          row.id, row.customer, row.email,
          ship.name, ship.email, ship.phone, ship.address, ship.city,
          row.paymentMethod, itemNames,
        ].join(" ").toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    rowsToTable(
      els.ordersBody,
      filtered.map(function (row) {
        var ship = row.shippingDetails || {};
        var customerName = row.customer || ship.name || "Guest Shopper";
        var customerEmail = row.email || ship.email || "";
        var customerPhone = ship.phone || "";
        var payMethod = row.paymentMethod || "Cash on Delivery";
        var payStatus = row.paymentStatus || "pending";

        return (
          '<tr data-order-row="' + escapeHtml(row.id) + '">' +
            "<td>" +
              '<strong class="admin-order-id">' + escapeHtml(row.id) + "</strong>" +
              '<small class="admin-order-date">' + escapeHtml(fmtDate(row.date)) + "</small>" +
            "</td>" +
            "<td>" +
              "<strong>" + escapeHtml(customerName) + "</strong>" +
              (customerEmail ? '<div class="admin-order-sub">' + escapeHtml(customerEmail) + "</div>" : "") +
              (customerPhone ? '<div class="admin-order-sub">Tel: ' + escapeHtml(customerPhone) + "</div>" : "") +
            "</td>" +
            '<td class="admin-order-address">' + renderOrderAddress(ship) + "</td>" +
            "<td>" + renderOrderItemsList(row) + "</td>" +
            "<td>" +
              '<span class="admin-payment-pill">' + escapeHtml(payMethod) + "</span>" +
              '<small class="admin-order-sub">' + escapeHtml(payStatus) + "</small>" +
            "</td>" +
            "<td>" +
              '<strong class="admin-order-total">' + fmtPrice(row.total) + "</strong>" +
              '<small class="admin-order-sub">' + (row.items || 0) + " item" + ((row.items || 0) === 1 ? "" : "s") + "</small>" +
            "</td>" +
            "<td>" + statusSelectHtml(row.id, row.status) + "</td>" +
          "</tr>"
        );
      }).join(""),
      '<tr><td colspan="7" class="admin-empty">' +
        (currentOrders.length
          ? "No orders match your search or status filter."
          : "No orders yet — checkout on the cart page records orders here.") +
      "</td></tr>"
    );
  }

  /* ============ PRODUCT MANAGEMENT TABLE (SEARCH / FILTER / SORT / PAGINATION) ============ */
  function populateCategoryFilters() {
    if (!els.prodCatFilter) return;
    var prev = els.prodCatFilter.value;
    var seen = new Set(["men", "women", "accessories"]);
    currentProducts.forEach(function (p) {
      var c = String(p.category || "").toLowerCase();
      if (c) seen.add(c);
    });
    var html = '<option value="">All Categories</option>';
    Array.from(seen).sort().forEach(function (cat) {
      html += '<option value="' + escapeHtml(cat) + '">' + escapeHtml(formatCatLabel(cat)) + "</option>";
    });
    els.prodCatFilter.innerHTML = html;
    els.prodCatFilter.value = seen.has(prev) ? prev : "";
    prodTableState.category = els.prodCatFilter.value;
  }

  function updateProductMiniStats() {
    var active = 0;
    var inactive = 0;
    var low = 0;
    var out = 0;
    var noImg = 0;
    var totalUnits = 0;
    currentProducts.forEach(function (p) {
      if (p.status === "inactive") inactive += 1;
      else active += 1;
      var st = Math.max(0, Number(p.stock) || 0);
      totalUnits += st;
      if (st <= 0) out += 1;
      else if (st <= 5) low += 1;
      if (!hasValidProductImages(p)) noImg += 1;
    });
    if (els.prodStatTotal) els.prodStatTotal.textContent = String(currentProducts.length);
    if (els.prodStatUnits) els.prodStatUnits.textContent = String(totalUnits);
    if (els.prodStatActive) els.prodStatActive.textContent = String(active);
    if (els.prodStatInactive) els.prodStatInactive.textContent = String(inactive);
    if (els.prodStatLow) els.prodStatLow.textContent = String(low);
    if (els.prodStatOut) els.prodStatOut.textContent = String(out);
    if (els.prodStatNoImg) els.prodStatNoImg.textContent = String(noImg);
  }

  function getFilteredProducts() {
    var q = prodTableState.q.toLowerCase();
    var list = currentProducts.filter(function (p) {
      if (q) {
        var hay = [p.id, p.name, p.category, p.description].join(" ").toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      if (prodTableState.category && String(p.category || "").toLowerCase() !== prodTableState.category) {
        return false;
      }
      if (prodTableState.status) {
        var st = p.status === "inactive" ? "inactive" : "active";
        if (st !== prodTableState.status) return false;
      }
      if (prodTableState.stock === "in" && (Number(p.stock) || 0) <= 0) return false;
      if (prodTableState.stock === "low" && ((Number(p.stock) || 0) <= 0 || (Number(p.stock) || 0) > 5)) return false;
      if (prodTableState.stock === "out" && (Number(p.stock) || 0) > 0) return false;
      if (prodTableState.stock === "noimg" && hasValidProductImages(p)) return false;
      if (prodTableState.stock === "featured" && !(Array.isArray(p.tags) && p.tags.includes("featured"))) return false;
      return true;
    });

    if (prodTableState.sort === "nameAsc") {
      list.sort(function (a, b) { return String(a.name || "").localeCompare(String(b.name || "")); });
    } else if (prodTableState.sort === "priceLow") {
      list.sort(function (a, b) { return effectivePrice(a) - effectivePrice(b); });
    } else if (prodTableState.sort === "priceHigh") {
      list.sort(function (a, b) { return effectivePrice(b) - effectivePrice(a); });
    } else if (prodTableState.sort === "stockLow") {
      list.sort(function (a, b) { return (Number(a.stock) || 0) - (Number(b.stock) || 0); });
    } else if (prodTableState.sort === "newest") {
      list.sort(function (a, b) {
        return (Date.parse(b.createdAt || b.updatedAt || 0) || 0) - (Date.parse(a.createdAt || a.updatedAt || 0) || 0);
      });
    }
    return list;
  }

  function renderProductsTable() {
    updateProductMiniStats();
    var filtered = getFilteredProducts();
    var total = filtered.length;
    var totalPages = Math.max(1, Math.ceil(total / PROD_PAGE_SIZE));
    if (prodTableState.page > totalPages) prodTableState.page = totalPages;
    if (prodTableState.page < 1) prodTableState.page = 1;
    var start = (prodTableState.page - 1) * PROD_PAGE_SIZE;
    var slice = filtered.slice(start, start + PROD_PAGE_SIZE);

    if (els.prodSummaryPill) {
      els.prodSummaryPill.textContent =
        total + " product" + (total === 1 ? "" : "s") +
        (total !== currentProducts.length ? " of " + currentProducts.length : "");
    }

    rowsToTable(
      els.inventoryBody,
      slice.map(function (prod) {
        var img = firstImg(prod);
        var hasImg = Boolean(img);
        var stock = Math.max(0, Number(prod.stock) || 0);
        var nowPrice = effectivePrice(prod);
        var cmpPrice = comparePrice(prod);
        var disc = discountPct(prod);
        var isActive = prod.status !== "inactive";
        var imgCount = Array.isArray(prod.images) ? prod.images.filter(Boolean).length : 0;
        var sizes = Array.isArray(prod.sizes) ? prod.sizes : [];
        var colors = Array.isArray(prod.colors) ? prod.colors : [];

        var stockFlag = stock <= 0
          ? '<span class="admin-stock-flag out">Out of stock</span>'
          : stock <= 5
          ? '<span class="admin-stock-flag low">Low stock</span>'
          : '<span class="admin-stock-flag ok">In stock</span>';

        var priceHtml =
          '<div class="admin-price-cell">' +
            '<span class="admin-price-now">' + fmtPrice(nowPrice) + "</span>" +
            (cmpPrice
              ? '<span class="admin-price-old">' + fmtPrice(cmpPrice) + '</span><span class="admin-disc-badge">-' + disc + "%</span>"
              : "") +
          "</div>";

        var stockHtml = serverMode
          ? '<div class="admin-stock-cell">' +
              '<div class="admin-stock-inline">' +
                '<input type="number" min="0" step="1" class="admin-stock-input" data-stock-id="' + escapeHtml(prod.id) + '" value="' + stock + '" aria-label="Stock for ' + escapeHtml(prod.name) + '">' +
                '<button type="button" class="admin-btn admin-btn-sm" data-save-stock="' + escapeHtml(prod.id) + '">Save</button>' +
                '<button type="button" class="admin-btn admin-btn-sm admin-btn-restock" data-add-stock="' + escapeHtml(prod.id) + '" title="Add incoming stock">+ Add</button>' +
              "</div>" +
              stockFlag +
            "</div>"
          : '<div class="admin-stock-cell"><strong>' + stock + "</strong>" + stockFlag + "</div>";

        var statusHtml = serverMode
          ? '<button type="button" class="admin-status-toggle ' + (isActive ? "active" : "inactive") + '" data-toggle-status="' + escapeHtml(prod.id) + '" data-next-status="' + (isActive ? "inactive" : "active") + '" title="Click to toggle status">' +
              '<span class="admin-status-dot"></span>' + (isActive ? "Active" : "Inactive") +
            "</button>"
          : '<span class="admin-status-toggle ' + (isActive ? "active" : "inactive") + '"><span class="admin-status-dot"></span>' + (isActive ? "Active" : "Inactive") + "</span>";

        var actionsHtml = serverMode
          ? '<button type="button" class="admin-btn admin-btn-sm" data-edit-product="' + escapeHtml(prod.id) + '">Edit</button> ' +
            '<button type="button" class="admin-btn admin-btn-sm" data-edit-images="' + escapeHtml(prod.id) + '">Images</button> ' +
            '<button type="button" class="admin-btn admin-btn-sm admin-btn-danger" data-delete-prod="' + escapeHtml(prod.id) + '">Delete</button>'
          : "—";

        var dotsHtml = colors
          .slice(0, 5)
          .map(function (c) {
            return '<span class="admin-color-dot" style="background:' + escapeHtml(c.hex || "#141414") + '" title="' + escapeHtml(c.name || "") + '"></span>';
          })
          .join("");

        var isFeatured = Array.isArray(prod.tags) && prod.tags.includes("featured");
        var featuredBadge = isFeatured ? '<span class="admin-featured-pill">&#9733; Featured</span>' : "";
        return (
          "<tr>" +
            '<td><div class="admin-prod">' +
              '<button type="button" class="admin-prod-thumb-btn" data-edit-images="' + escapeHtml(prod.id) + '" title="Manage images (' + imgCount + ')" aria-label="Manage images for ' + escapeHtml(prod.name) + '">' +
                '<img src="' + escapeHtml(hasImg ? img : PLACEHOLDER_IMG) + '" alt="" loading="lazy">' +
                (!hasImg ? '<span class="admin-no-img-badge">No img</span>' : "") +
              "</button>" +
              '<div class="admin-prod-info">' +
                '<div><a href="product.html?id=' + encodeURIComponent(prod.id) + '" target="_blank"><strong>' + escapeHtml(prod.name) + "</strong></a>" + featuredBadge + "</div>" +
                '<span class="admin-prod-meta">ID: ' + escapeHtml(prod.id) + " · " + imgCount + " img" + (imgCount === 1 ? "" : "s") + "</span>" +
                (prod.description ? '<span class="admin-prod-desc-hint" title="' + escapeHtml(prod.description) + '">' + escapeHtml(prod.description) + "</span>" : "") +
              "</div>" +
            "</div></td>" +
            '<td><span class="admin-role-pill">' + escapeHtml(formatCatLabel(prod.category)) + "</span></td>" +
            '<td><div class="admin-variant-cell">' +
              '<span class="admin-size-chips">' + escapeHtml(sizes.length ? sizes.join(", ") : "One Size") + "</span>" +
              (dotsHtml ? '<span class="admin-color-dots">' + dotsHtml + (colors.length > 5 ? '<small>+' + (colors.length - 5) + "</small>" : "") + "</span>" : "") +
            "</div></td>" +
            "<td>" + priceHtml + "</td>" +
            "<td>" + stockHtml + "</td>" +
            "<td>" + statusHtml + "</td>" +
            "<td>" + (Number(prod.rating) || 0).toFixed(1) + " (" + (Number(prod.reviews) || 0) + ")</td>" +
            '<td class="admin-actions-cell">' + actionsHtml + "</td>" +
          "</tr>"
        );
      }).join(""),
      '<tr><td colspan="8" class="admin-empty">' +
        (currentProducts.length
          ? "No products match your search or filters."
          : "No products in the database — click <strong>+ Add Product</strong> above to create one.") +
      "</td></tr>"
    );

    if (els.prodPageInfo) {
      els.prodPageInfo.textContent = total
        ? "Showing " + (start + 1) + "–" + Math.min(total, start + slice.length) + " of " + total + " products"
        : "Showing 0 products";
    }

    if (els.prodPagination) {
      if (totalPages <= 1) {
        els.prodPagination.innerHTML = "";
      } else {
        var btns = [];
        btns.push('<button type="button" class="admin-page-btn" data-prod-page="' + (prodTableState.page - 1) + '"' + (prodTableState.page <= 1 ? " disabled" : "") + ">&larr; Prev</button>");
        for (var i = 1; i <= totalPages; i++) {
          btns.push('<button type="button" class="admin-page-btn' + (i === prodTableState.page ? " active" : "") + '" data-prod-page="' + i + '">' + i + "</button>");
        }
        btns.push('<button type="button" class="admin-page-btn" data-prod-page="' + (prodTableState.page + 1) + '"' + (prodTableState.page >= totalPages ? " disabled" : "") + ">Next &rarr;</button>");
        els.prodPagination.innerHTML = btns.join("");
      }
    }
  }

  /* ============ RENDER FROM SERVER ============ */
  function renderFromServer(data) {
    serverMode = true;
    var p = data.products || {};
    var o = data.orders || {};
    var u = data.users || {};
    var s = data.subscribers || {};
    var c = data.carts || {};

    currentProducts = Array.isArray(p.list) ? p.list.slice() : [];
    currentOrders = Array.isArray(o.list) ? o.list.slice() : [];
    currentUsers = Array.isArray(u.list) ? u.list.slice() : [];
    currentSiteImages = data.images && Array.isArray(data.images.list) ? data.images.list.slice() : [];

    if (els.openAddProductBtn) els.openAddProductBtn.disabled = false;
    if (els.openAddProductTopBtn) els.openAddProductTopBtn.disabled = false;
    if (els.imageManagementPanel) els.imageManagementPanel.style.display = "";
    if (els.siteImageForm) els.siteImageForm.style.display = "";

    populateCategoryFilters();
    renderProductsTable();
    populateSiteImgProductOptions();
    renderSiteImages();

    if (els.adminDbBadge) {
      els.adminDbBadge.textContent = "DB: " + String(data.engine || "server").toUpperCase();
      els.adminDbBadge.className = "admin-db-pill online";
    }

    var inactiveNote = p.inactiveCount ? " (" + p.inactiveCount + " inactive)" : "";
    stat("statProducts", p.count || 0, (p.activeCount != null ? p.activeCount : p.count || 0) + " active" + inactiveNote);
    stat("statUnits", p.units || 0, "total units in stock");
    stat("statInventoryValue", fmtPrice(p.value || 0), "at current prices");
    var orderStats = o.stats || computeOrderStats(currentOrders);
    paintOrderStats(orderStats);
    var custCount = typeof u.customers === "number" ? u.customers : (u.count || 0);
    stat("statUsers", u.count || 0, custCount + " customer" + (custCount === 1 ? "" : "s") + " registered");
    stat("statSubscribers", s.count || 0, (s.count || 0) + " email subscribers");
    stat("statCarts", c.items || 0, (c.count || 0) + " active cart" + ((c.count || 0) === 1 ? "" : "s") + " · " + fmtPrice(c.value || 0));

    renderBars(els.chartCategory, Object.keys(p.countByCategory || {}).map(function (k) { return { label: k, value: p.countByCategory[k] }; }));
    renderBars(els.chartValue, Object.keys(p.valueByCategory || {}).map(function (k) { return { label: k, value: p.valueByCategory[k] }; }), fmtPrice);

    renderOrdersTable();

    var cartRows = [];
    (c.list || []).forEach(function (cart) {
      (cart.items || []).forEach(function (i) {
        cartRows.push(
          "<tr>" +
            "<td>" + escapeHtml(String(cart.clientId || "—").slice(0, 14)) + "</td>" +
            "<td>" + escapeHtml(i.name) + "</td>" +
            "<td>" + escapeHtml(i.size || "—") + "</td>" +
            "<td>" + escapeHtml(i.color || "—") + "</td>" +
            "<td>" + (i.qty || 0) + "</td>" +
            "<td>" + fmtPrice(i.price) + "</td>" +
            "<td>" + fmtPrice((Number(i.price) || 0) * (Number(i.qty) || 0)) + "</td>" +
          "</tr>"
        );
      });
    });
    rowsToTable(
      els.cartsBody,
      cartRows.join(""),
      '<tr><td colspan="7" class="admin-empty">No active carts right now — carts sync to the server as shoppers add items.</td></tr>'
    );

    updateUserStatsDisplay();
    renderUsersTable();

    rowsToTable(
      els.subscribersBody,
      (s.list || []).map(function (row) {
        return "<tr><td>" + escapeHtml(row.email) + "</td><td>" + escapeHtml(fmtDate(row.joined)) + "</td></tr>";
      }).join(""),
      '<tr><td colspan="2" class="admin-empty">No subscribers yet.</td></tr>'
    );
  }

  /* ============ CREATE / EDIT PRODUCT MODAL HELPERS ============ */
  function appendColorRow(color) {
    if (!els.editColorsList) return;
    var row = document.createElement("div");
    row.className = "admin-color-row";
    var name = color && color.name ? String(color.name) : "";
    var hex = color && /^#[0-9a-f]{6}$/i.test(String(color.hex || "")) ? String(color.hex) : "#141414";
    row.innerHTML =
      '<input type="text" class="admin-color-name" value="' + escapeHtml(name) + '" placeholder="Color name (e.g. Black)" aria-label="Color name">' +
      '<input type="color" class="admin-color-hex" value="' + escapeHtml(hex) + '" aria-label="Color swatch">' +
      '<button type="button" class="admin-btn admin-btn-sm admin-btn-danger" data-remove-color="1">Remove</button>';
    els.editColorsList.appendChild(row);
  }

  function renderEditColors(colors) {
    if (!els.editColorsList) return;
    els.editColorsList.innerHTML = "";
    var list = Array.isArray(colors) && colors.length ? colors : [{ name: "Black", hex: "#141414" }];
    list.forEach(appendColorRow);
  }

  function collectEditColors() {
    if (!els.editColorsList) return [];
    var rows = els.editColorsList.querySelectorAll(".admin-color-row");
    var out = [];
    rows.forEach(function (row) {
      var nameInput = row.querySelector(".admin-color-name");
      var hexInput = row.querySelector(".admin-color-hex");
      var name = nameInput ? nameInput.value.trim() : "";
      var hex = hexInput ? hexInput.value.trim() : "#141414";
      if (name) {
        out.push({ name: name, hex: /^#[0-9a-f]{6}$/i.test(hex) ? hex : "#141414" });
      }
    });
    return out;
  }

  function parseSizesInput() {
    return String(els.editProdSizes ? els.editProdSizes.value : "")
      .split(",")
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
  }

  function syncSizeToggleButtons() {
    if (!els.editSizeToggles) return;
    var active = new Set(parseSizesInput().map(function (s) { return s.toLowerCase(); }));
    els.editSizeToggles.querySelectorAll("[data-size-toggle]").forEach(function (btn) {
      btn.classList.toggle("selected", active.has(String(btn.dataset.sizeToggle).toLowerCase()));
    });
  }

  function toggleCustomCategoryField() {
    if (!els.editCustomCategoryWrap || !els.editProdCategory) return;
    var isCustom = els.editProdCategory.value === "__custom__";
    els.editCustomCategoryWrap.hidden = !isCustom;
    if (!isCustom && els.editCustomCategory) els.editCustomCategory.value = "";
  }

  function setSaveButtonState(saving, labelText) {
    if (!els.editModalSave) return;
    els.editModalSave.disabled = Boolean(saving);
    els.editModalSave.classList.toggle("is-loading", Boolean(saving));
    var lbl = els.editModalSave.querySelector(".admin-btn-label");
    if (lbl) lbl.textContent = labelText;
    else els.editModalSave.textContent = labelText;
    if (els.editModalCancel) els.editModalCancel.disabled = Boolean(saving);
    if (els.editModalClose) els.editModalClose.disabled = Boolean(saving);
    if (els.editModalReset) {
      els.editModalReset.disabled = Boolean(saving) || !isEditDirty();
    }
  }

  function updatePricePreview() {
    if (!els.editPricePreview) return;
    var priceRaw = els.editProdPrice ? els.editProdPrice.value.trim() : "";
    var discRaw = els.editProdDiscountPrice ? els.editProdDiscountPrice.value.trim() : "";
    var oldRaw = els.editProdOldPrice ? els.editProdOldPrice.value.trim() : "";
    var price = priceRaw === "" ? NaN : Number(priceRaw);
    var disc = discRaw === "" ? 0 : Number(discRaw);
    var oldPrice = oldRaw === "" ? 0 : Number(oldRaw);

    els.editPricePreview.className = "admin-price-preview";
    if (!Number.isFinite(price) || price < 0) {
      els.editPricePreview.textContent = "";
      return;
    }
    if (!Number.isFinite(disc) || disc < 0) {
      els.editPricePreview.classList.add("has-error");
      els.editPricePreview.textContent = "Discount price must be a non-negative number.";
      return;
    }
    if (disc > 0 && disc >= price) {
      els.editPricePreview.classList.add("has-error");
      els.editPricePreview.textContent = "Discount price (" + fmtPrice(disc) + ") must be lower than regular price (" + fmtPrice(price) + ").";
      return;
    }
    if (disc > 0) {
      var pct = Math.round(100 - (disc / price) * 100);
      els.editPricePreview.classList.add("has-sale");
      els.editPricePreview.textContent = "Customer pays " + fmtPrice(disc) + " (was " + fmtPrice(price) + " · Save " + pct + "%).";
    } else if (oldPrice > price) {
      var oldPct = Math.round(100 - (price / oldPrice) * 100);
      els.editPricePreview.classList.add("has-sale");
      els.editPricePreview.textContent = "Customer pays " + fmtPrice(price) + " (compare price " + fmtPrice(oldPrice) + " · Save " + oldPct + "%).";
    } else {
      els.editPricePreview.textContent = "Customer pays " + fmtPrice(price) + ".";
    }
  }

  function updateStockHint() {
    if (!els.editStockHint || !els.editProdStock) return;
    var raw = els.editProdStock.value.trim();
    if (raw === "") {
      els.editStockHint.textContent = "";
      return;
    }
    var n = Math.floor(Number(raw));
    if (!Number.isFinite(n) || n < 0) {
      els.editStockHint.textContent = "Enter 0 or a positive integer.";
      els.editStockHint.style.color = "#a53f2f";
    } else if (n === 0) {
      els.editStockHint.textContent = "Will display as Out of Stock";
      els.editStockHint.style.color = "#a53f2f";
    } else if (n <= 5) {
      els.editStockHint.textContent = "Low stock warning will appear";
      els.editStockHint.style.color = "#9c5d00";
    } else {
      els.editStockHint.textContent = "In stock and ready to ship";
      els.editStockHint.style.color = "#2e7d4f";
    }
  }

  function getActiveEditImages() {
    return editState.items.filter(function (it) { return !it.pendingRemove; });
  }

  function updateImageSummary() {
    if (!els.editImageSummary) return;
    var saved = 0;
    var added = 0;
    var replaced = 0;
    var removed = 0;
    editState.items.forEach(function (it) {
      if (it.pendingRemove) removed += 1;
      else if (it.prevUrl) replaced += 1;
      else if (it.isNew || it.isAddedUrl) added += 1;
      else saved += 1;
    });
    var parts = [];
    if (saved) parts.push(saved + " saved");
    if (added) parts.push(added + " new");
    if (replaced) parts.push(replaced + " replacing");
    if (removed) parts.push(removed + " to remove");
    els.editImageSummary.textContent = parts.length ? parts.join(" · ") : "0 images";
  }

  function captureFormSnapshot() {
    var catSel = els.editProdCategory ? els.editProdCategory.value : "men";
    var category = catSel === "__custom__"
      ? String(els.editCustomCategory ? els.editCustomCategory.value : "").trim().toLowerCase()
      : catSel;
    var tags = els.editProductModal
      ? Array.prototype.slice
          .call(els.editProductModal.querySelectorAll('input[name="editProdTag"]:checked'))
          .map(function (cb) { return cb.value; })
          .sort()
      : [];
    var colors = collectEditColors().map(function (c) {
      return { name: c.name, hex: String(c.hex || "#141414").toLowerCase() };
    });
    var sizes = parseSizesInput();
    var images = editState.items.map(function (it) {
      return {
        url: it.isNew ? "__new__:" + (it.file ? it.file.name + ":" + it.file.size : "upload") : it.url,
        pendingRemove: Boolean(it.pendingRemove),
        prevUrl: it.prevUrl || "",
      };
    });
    return {
      name: els.editProdName ? els.editProdName.value.trim() : "",
      status: els.editProdStatus ? els.editProdStatus.value : "active",
      category: category,
      price: els.editProdPrice ? els.editProdPrice.value.trim() : "",
      discountPrice: els.editProdDiscountPrice ? els.editProdDiscountPrice.value.trim() : "",
      oldPrice: els.editProdOldPrice ? els.editProdOldPrice.value.trim() : "0",
      stock: els.editProdStock ? els.editProdStock.value.trim() : "0",
      sizes: sizes,
      colors: colors,
      tags: tags,
      description: els.editProdDescription ? els.editProdDescription.value.trim() : "",
      images: images,
    };
  }

  function isEditDirty() {
    if (!editState.originalSnapshot) return false;
    return JSON.stringify(captureFormSnapshot()) !== JSON.stringify(editState.originalSnapshot);
  }

  function refreshDirtyUi() {
    var dirty = isEditDirty();
    if (els.editDirtyBadge) els.editDirtyBadge.hidden = !dirty;
    if (els.editModalReset) els.editModalReset.disabled = editState.isSaving || !dirty;
    if (!dirty && els.editDiscardBar) els.editDiscardBar.hidden = true;
  }

  function applyProductToForm(prod) {
    if (els.editProdName) els.editProdName.value = prod.name || "";
    if (els.editProdStatus) els.editProdStatus.value = prod.status === "inactive" ? "inactive" : "active";
    setModalCategoryValue(prod.category);
    if (els.editProdPrice) els.editProdPrice.value = prod.price !== undefined && prod.price !== null && prod.price !== "" ? String(Number(prod.price) || 0) : "";
    if (els.editProdDiscountPrice) {
      els.editProdDiscountPrice.value = Number(prod.discountPrice) > 0 ? String(Number(prod.discountPrice)) : "";
    }
    if (els.editProdOldPrice) els.editProdOldPrice.value = String(Number(prod.oldPrice) || 0);
    if (els.editProdStock) els.editProdStock.value = String(Math.max(0, Number(prod.stock) || 0));
    if (els.editProdSizes) els.editProdSizes.value = Array.isArray(prod.sizes) ? prod.sizes.join(", ") : "";
    if (els.editProdDescription) els.editProdDescription.value = prod.description || "";

    var tags = Array.isArray(prod.tags) ? prod.tags : [];
    if (els.editProductModal) {
      els.editProductModal.querySelectorAll('input[name="editProdTag"]').forEach(function (cb) {
        cb.checked = tags.includes(cb.value);
      });
    }

    editState.items = (Array.isArray(prod.images) ? prod.images : [])
      .filter(Boolean)
      .map(function (url) { return { url: url, isNew: false, isSaved: true, pendingRemove: false }; });

    renderEditColors(prod.colors);
    syncSizeToggleButtons();
    renderEditImages();
    updatePricePreview();
    updateStockHint();

    if (els.editModalError) els.editModalError.textContent = "";
    if (els.editUrlHint) {
      els.editUrlHint.textContent = "";
      els.editUrlHint.style.color = "";
    }
    if (els.editImageUrl) els.editImageUrl.value = "";
    if (els.editImageFile) els.editImageFile.value = "";
    if (els.editReplaceImageFile) els.editReplaceImageFile.value = "";
    if (els.editDiscardBar) els.editDiscardBar.hidden = true;
  }

  function renderEditImages() {
    updateImageSummary();
    if (!els.editImageGrid) return;
    if (!editState.items.length) {
      els.editImageGrid.innerHTML =
        '<p class="admin-empty" style="grid-column:1 / -1;padding:1rem !important;">No images yet — upload a file or add a URL below.</p>';
      return;
    }

    var firstActiveIdx = editState.items.findIndex(function (it) { return !it.pendingRemove; });
    els.editImageGrid.innerHTML = editState.items
      .map(function (item, idx) {
        var src = item.isNew ? item.dataUrl : item.url;
        var isMain = !item.pendingRemove && idx === firstActiveIdx;
        var badge = item.pendingRemove
          ? '<span class="admin-preview-badge removed">Will Remove</span>'
          : item.prevUrl
          ? '<span class="admin-preview-badge replaced">Replacing</span>'
          : isMain
          ? '<span class="admin-preview-badge">Main</span>'
          : item.isNew || item.isAddedUrl
          ? '<span class="admin-preview-badge new">New</span>'
          : "";

        var actions = item.pendingRemove
          ? '<button type="button" data-edit-img-restore="' + idx + '">Restore</button>'
          : (idx !== firstActiveIdx ? '<button type="button" data-edit-img-main="' + idx + '">Main</button>' : "") +
            '<button type="button" data-edit-img-replace="' + idx + '">Replace</button>' +
            (item.prevUrl ? '<button type="button" data-edit-img-revert="' + idx + '">Revert</button>' : "") +
            '<button type="button" class="danger" data-edit-img-remove="' + idx + '">Remove</button>';

        return (
          '<div class="admin-preview-card' + (item.pendingRemove ? " is-removed" : "") + '">' +
            badge +
            '<img src="' + escapeHtml(src) + '" alt="Product image ' + (idx + 1) + '">' +
            '<div class="admin-preview-actions">' + actions + "</div>" +
          "</div>"
        );
      })
      .join("");
  }

  function setModalCategoryValue(cat) {
    if (!els.editProdCategory) return;
    var clean = String(cat || "men").toLowerCase();
    if (KNOWN_CATEGORIES.indexOf(clean) !== -1) {
      els.editProdCategory.value = clean;
      if (els.editCustomCategory) els.editCustomCategory.value = "";
    } else {
      els.editProdCategory.value = "__custom__";
      if (els.editCustomCategory) els.editCustomCategory.value = clean;
    }
    toggleCustomCategoryField();
  }

  function openCreateModal() {
    if (!serverMode) {
      notify("Connect to the backend server to add products.", true);
      return;
    }
    if (!els.editProductModal) return;
    editState.mode = "create";
    editState.productId = null;
    editState.replaceIndex = -1;
    editState.isSaving = false;

    if (els.editModalEyebrow) els.editModalEyebrow.textContent = "New Product";
    if (els.editModalTitle) els.editModalTitle.textContent = "Add New Clothing Product";
    setSaveButtonState(false, "Create Product");

    applyProductToForm({
      name: "",
      status: "active",
      category: "men",
      price: "",
      discountPrice: 0,
      oldPrice: 0,
      stock: 10,
      sizes: ["S", "M", "L", "XL", "XXL"],
      colors: [{ name: "Black", hex: "#141414" }],
      tags: ["newArrival"],
      description: "",
      images: [],
    });

    editState.originalSnapshot = captureFormSnapshot();
    refreshDirtyUi();

    els.editProductModal.classList.add("open");
    els.editProductModal.setAttribute("aria-hidden", "false");
    if (els.editProdName) setTimeout(function () { els.editProdName.focus(); }, 60);
  }

  function openEditModal(productId, focusImages) {
    if (!els.editProductModal) return;
    var cached = currentProducts.find(function (p) { return p.id === productId; });
    if (!cached) return;

    editState.mode = "edit";
    editState.productId = cached.id;
    editState.replaceIndex = -1;
    editState.isSaving = false;

    if (els.editModalEyebrow) els.editModalEyebrow.textContent = "Edit Product · " + cached.id;
    if (els.editModalTitle) els.editModalTitle.textContent = cached.name;
    setSaveButtonState(false, "Save Changes");

    applyProductToForm(cached);
    editState.originalProduct = JSON.parse(JSON.stringify(cached));
    editState.originalSnapshot = captureFormSnapshot();
    refreshDirtyUi();

    els.editProductModal.classList.add("open");
    els.editProductModal.setAttribute("aria-hidden", "false");

    if (focusImages && els.editImagesSection) {
      setTimeout(function () {
        els.editImagesSection.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    } else if (els.editProdName) {
      setTimeout(function () { els.editProdName.focus(); }, 60);
    }

    /* Refresh from the live database if admin edits a product so data is never stale */
    if (serverMode && window.TCB && window.TCB.Api && typeof window.TCB.Api.getProduct === "function") {
      var targetId = cached.id;
      window.TCB.Api.getProduct(targetId)
        .then(function (fresh) {
          if (!fresh || editState.mode !== "edit" || editState.productId !== targetId) return;
          if (isEditDirty()) return; // don't overwrite changes if user already started editing
          applyProductToForm(fresh);
          editState.originalProduct = JSON.parse(JSON.stringify(fresh));
          editState.originalSnapshot = captureFormSnapshot();
          refreshDirtyUi();
        })
        .catch(function () { /* keep cached data on transient failure */ });
    }
  }

  function requestCloseEditModal() {
    if (editState.isSaving) return;
    if (isEditDirty()) {
      if (els.editDiscardBar) {
        els.editDiscardBar.hidden = false;
        els.editDiscardBar.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      return;
    }
    forceCloseEditModal();
  }

  function forceCloseEditModal() {
    if (!els.editProductModal) return;
    els.editProductModal.classList.remove("open");
    els.editProductModal.setAttribute("aria-hidden", "true");
    if (els.editDiscardBar) els.editDiscardBar.hidden = true;
    editState.productId = null;
    editState.items = [];
    editState.replaceIndex = -1;
    editState.originalSnapshot = null;
    editState.originalProduct = null;
    editState.isSaving = false;
    refreshDirtyUi();
  }

  function closeEditModal() {
    forceCloseEditModal();
  }

  function resetEditForm() {
    if (editState.isSaving || !editState.originalSnapshot) return;
    if (editState.mode === "edit" && editState.originalProduct) {
      applyProductToForm(editState.originalProduct);
      editState.originalSnapshot = captureFormSnapshot();
      refreshDirtyUi();
      notify("Changes reset to saved product values.");
      return;
    }
    var snap = editState.originalSnapshot;
    applyProductToForm({
      name: snap.name,
      status: snap.status,
      category: snap.category,
      price: snap.price,
      discountPrice: snap.discountPrice,
      oldPrice: snap.oldPrice,
      stock: snap.stock,
      sizes: snap.sizes,
      colors: snap.colors,
      tags: snap.tags,
      description: snap.description,
      images: [],
    });
    editState.originalSnapshot = captureFormSnapshot();
    refreshDirtyUi();
    notify("Form reset.");
  }

  function addEditImageUrl() {
    if (!els.editImageUrl || editState.validatingUrl) return;
    if (els.editModalError) els.editModalError.textContent = "";
    var raw = els.editImageUrl.value.trim();
    if (!raw) return;
    if (!isSafeImageUrl(raw)) {
      if (els.editUrlHint) {
        els.editUrlHint.textContent = "Enter a valid http(s) URL or uploads/ path.";
        els.editUrlHint.style.color = "#a53f2f";
      }
      return;
    }

    editState.validatingUrl = true;
    if (els.editAddUrlBtn) els.editAddUrlBtn.disabled = true;
    if (els.editUrlHint) {
      els.editUrlHint.textContent = "Checking image URL…";
      els.editUrlHint.style.color = "";
    }

    var probe = new Image();
    probe.onload = function () {
      editState.validatingUrl = false;
      if (els.editAddUrlBtn) els.editAddUrlBtn.disabled = false;
      editState.items.push({ url: raw, isNew: false, isAddedUrl: true, pendingRemove: false });
      els.editImageUrl.value = "";
      if (els.editUrlHint) {
        els.editUrlHint.textContent = "Added (" + probe.naturalWidth + " × " + probe.naturalHeight + " px).";
        els.editUrlHint.style.color = "#2e7d4f";
      }
      renderEditImages();
      refreshDirtyUi();
    };
    probe.onerror = function () {
      editState.validatingUrl = false;
      if (els.editAddUrlBtn) els.editAddUrlBtn.disabled = false;
      if (els.editUrlHint) {
        els.editUrlHint.textContent = "Could not load image from that URL. Verify it is public and valid.";
        els.editUrlHint.style.color = "#a53f2f";
      }
    };
    probe.src = raw;
  }

  /* ============ DELETE CONFIRMATION MODAL ============ */
  function openDeleteModal(productId) {
    if (!els.deleteConfirmModal || !serverMode) return;
    var prod = currentProducts.find(function (p) { return p.id === productId; });
    if (!prod) return;
    deleteState.productId = prod.id;

    if (els.deleteModalTitle) els.deleteModalTitle.textContent = 'Delete "' + prod.name + '"?';
    if (els.deleteModalError) els.deleteModalError.textContent = "";
    if (els.deleteModalInactiveBtn) els.deleteModalInactiveBtn.hidden = true;
    if (els.deleteModalConfirm) {
      els.deleteModalConfirm.disabled = false;
      els.deleteModalConfirm.textContent = "Delete Product";
    }
    if (els.deleteModalTarget) {
      var img = firstImg(prod) || PLACEHOLDER_IMG;
      els.deleteModalTarget.innerHTML =
        '<img src="' + escapeHtml(img) + '" alt="">' +
        "<div><strong>" + escapeHtml(prod.name) + "</strong>" +
        "<small>ID: " + escapeHtml(prod.id) + " · " + escapeHtml(formatCatLabel(prod.category)) + " · " + (Number(prod.stock) || 0) + " in stock</small></div>";
    }
    els.deleteConfirmModal.classList.add("open");
    els.deleteConfirmModal.setAttribute("aria-hidden", "false");
  }

  function closeDeleteModal() {
    if (!els.deleteConfirmModal) return;
    els.deleteConfirmModal.classList.remove("open");
    els.deleteConfirmModal.setAttribute("aria-hidden", "true");
    deleteState.productId = null;
  }

  /* ============ SITE IMAGE MANAGEMENT ============ */
  function isValidManagedImageUrl(raw) {
    var s = String(raw || "").trim();
    if (!s) return false;
    if (/^\/?uploads\/[^\s<>"]+$/i.test(s) || /^\.\/uploads\/[^\s<>"]+$/i.test(s)) {
      return !s.includes("..");
    }
    try {
      var u = new URL(s);
      return (u.protocol === "https:" || u.protocol === "http:") && Boolean(u.hostname);
    } catch (e) {
      return false;
    }
  }

  function categoryLabel(cat) {
    return IMAGE_CATEGORY_LABELS[cat] || cat || "General";
  }

  function productNameById(id) {
    if (!id) return "";
    var match = currentProducts.find(function (p) { return p.id === id; });
    return match ? match.name : id;
  }

  function populateSiteImgProductOptions() {
    if (!els.siteImgProduct) return;
    var currentVal = els.siteImgProduct.value;
    els.siteImgProduct.innerHTML =
      '<option value="">None (library only)</option>' +
      currentProducts
        .map(function (p) {
          return '<option value="' + escapeHtml(p.id) + '">' + escapeHtml(p.name) + " (" + escapeHtml(p.id) + ")</option>";
        })
        .join("");
    els.siteImgProduct.value = currentVal;
  }

  function toggleSiteImgProductField() {
    if (!els.siteImgProductWrap || !els.siteImgCategory) return;
    var show = els.siteImgCategory.value === "product";
    els.siteImgProductWrap.hidden = !show;
    if (!show && els.siteImgProduct) els.siteImgProduct.value = "";
  }

  function setPreviewState(state, message, src) {
    siteImgState.previewStatus = state;
    if (!els.siteImgPreviewBox || !els.siteImgPreviewPlaceholder || !els.siteImgPreviewImg || !els.siteImgPreviewMeta) {
      return;
    }
    els.siteImgPreviewBox.classList.remove("valid", "error");

    if (state === "idle") {
      els.siteImgPreviewImg.hidden = true;
      els.siteImgPreviewImg.removeAttribute("src");
      els.siteImgPreviewMeta.hidden = true;
      els.siteImgPreviewPlaceholder.hidden = false;
      els.siteImgPreviewPlaceholder.textContent = message || "Live preview appears here when you enter a valid image URL or choose a file.";
      return;
    }
    if (state === "loading") {
      els.siteImgPreviewImg.hidden = true;
      els.siteImgPreviewMeta.hidden = true;
      els.siteImgPreviewPlaceholder.hidden = false;
      els.siteImgPreviewPlaceholder.textContent = "Loading preview…";
      return;
    }
    if (state === "error") {
      els.siteImgPreviewBox.classList.add("error");
      els.siteImgPreviewImg.hidden = true;
      els.siteImgPreviewImg.removeAttribute("src");
      els.siteImgPreviewMeta.hidden = true;
      els.siteImgPreviewPlaceholder.hidden = false;
      els.siteImgPreviewPlaceholder.textContent = message || "Unable to load image from this URL.";
      return;
    }
    if (state === "valid") {
      els.siteImgPreviewBox.classList.add("valid");
      els.siteImgPreviewPlaceholder.hidden = true;
      els.siteImgPreviewImg.src = src;
      els.siteImgPreviewImg.hidden = false;
      els.siteImgPreviewMeta.textContent = message || "Image loaded successfully";
      els.siteImgPreviewMeta.hidden = false;
    }
  }

  function triggerLivePreview(url) {
    clearTimeout(siteImgState.previewTimer);
    var trimmed = String(url || "").trim();
    if (!trimmed) {
      setPreviewState("idle");
      return;
    }
    if (!isValidManagedImageUrl(trimmed)) {
      setPreviewState("error", "Enter a valid http:// or https:// image URL (or uploads/ path).");
      return;
    }
    setPreviewState("loading");
    siteImgState.previewTimer = setTimeout(function () {
      var target = String(els.siteImgUrl ? els.siteImgUrl.value : "").trim();
      if (target !== trimmed) return;
      var probe = new Image();
      probe.onload = function () {
        if (String(els.siteImgUrl ? els.siteImgUrl.value : "").trim() !== trimmed) return;
        setPreviewState("valid", "Valid image · " + probe.naturalWidth + " × " + probe.naturalHeight + " px", trimmed);
      };
      probe.onerror = function () {
        if (String(els.siteImgUrl ? els.siteImgUrl.value : "").trim() !== trimmed) return;
        setPreviewState("error", "Unable to load image from this URL. Check that the link is public and points to an image.");
      };
      probe.src = trimmed;
    }, 260);
  }

  function resetSiteImageForm() {
    siteImgState.editingId = null;
    pendingSiteImgFile = null;
    if (els.siteImageForm) els.siteImageForm.reset();
    if (els.siteImgCategory) els.siteImgCategory.value = "general";
    toggleSiteImgProductField();
    if (els.siteImgSubmitBtn) els.siteImgSubmitBtn.textContent = "Save Image";
    if (els.siteImgCancelBtn) els.siteImgCancelBtn.hidden = true;
    if (els.siteImgError) els.siteImgError.textContent = "";
    setPreviewState("idle");
  }

  function startEditSiteImage(id) {
    var img = currentSiteImages.find(function (it) { return it.id === id; });
    if (!img) return;
    siteImgState.editingId = img.id;
    pendingSiteImgFile = null;
    if (els.siteImgFile) els.siteImgFile.value = "";
    if (els.siteImgUrl) els.siteImgUrl.value = img.url || "";
    if (els.siteImgTitle) els.siteImgTitle.value = img.title || "";
    if (els.siteImgCategory) els.siteImgCategory.value = img.category || "general";
    toggleSiteImgProductField();
    if (els.siteImgProduct) els.siteImgProduct.value = img.targetId || "";
    if (els.siteImgDesc) els.siteImgDesc.value = img.description || "";
    if (els.siteImgSubmitBtn) els.siteImgSubmitBtn.textContent = "Update Image";
    if (els.siteImgCancelBtn) els.siteImgCancelBtn.hidden = false;
    if (els.siteImgError) els.siteImgError.textContent = "";
    triggerLivePreview(img.url || "");
    if (els.siteImageForm) els.siteImageForm.scrollIntoView({ behavior: "smooth", block: "nearest" });
    if (els.siteImgUrl) els.siteImgUrl.focus();
  }

  function renderSiteImages() {
    var filter = siteImgState.filter;
    var list = filter
      ? currentSiteImages.filter(function (it) { return String(it.category || "").toLowerCase() === filter; })
      : currentSiteImages.slice();

    if (els.siteImgCount) {
      els.siteImgCount.textContent =
        list.length + " image" + (list.length === 1 ? "" : "s") +
        (filter ? " of " + currentSiteImages.length : "");
    }

    var isTable = siteImgState.view === "table";
    if (els.siteImagesGrid) els.siteImagesGrid.hidden = isTable;
    if (els.siteImagesTableWrap) els.siteImagesTableWrap.hidden = !isTable;

    if (els.siteImagesGrid) {
      if (!list.length) {
        els.siteImagesGrid.innerHTML =
          '<p class="admin-empty" style="grid-column:1 / -1;">No images in this view yet — add one using the form above.</p>';
      } else {
        els.siteImagesGrid.innerHTML = list
          .map(function (img) {
            var linked = img.category === "product" && img.targetId
              ? '<span class="admin-site-img-linked">Product: ' + escapeHtml(productNameById(img.targetId)) + "</span>"
              : "";
            var actions = serverMode
              ? '<div class="admin-site-img-card-foot">' +
                  '<button type="button" class="admin-btn admin-btn-sm" data-edit-site-img="' + escapeHtml(img.id) + '">Edit</button>' +
                  '<button type="button" class="admin-btn admin-btn-sm admin-btn-danger" data-delete-site-img="' + escapeHtml(img.id) + '">Delete</button>' +
                "</div>"
              : "";
            return (
              '<article class="admin-site-img-card">' +
                '<div class="admin-site-img-card-media">' +
                  '<img src="' + escapeHtml(img.url) + '" alt="' + escapeHtml(img.title) + '" loading="lazy">' +
                  '<span class="admin-cat-badge">' + escapeHtml(categoryLabel(img.category)) + "</span>" +
                "</div>" +
                '<div class="admin-site-img-card-body">' +
                  "<strong>" + escapeHtml(img.title) + "</strong>" +
                  (img.description ? '<span class="admin-site-img-desc">' + escapeHtml(img.description) + "</span>" : "") +
                  linked +
                  '<a class="admin-site-img-url" href="' + escapeHtml(img.url) + '" target="_blank" rel="noopener noreferrer" title="' + escapeHtml(img.url) + '">' +
                    escapeHtml(img.url) +
                  "</a>" +
                "</div>" +
                actions +
              "</article>"
            );
          })
          .join("");
      }
    }

    if (els.siteImagesTableBody) {
      if (!list.length) {
        els.siteImagesTableBody.innerHTML =
          '<tr><td colspan="6" class="admin-empty">No images in this view yet — add one using the form above.</td></tr>';
      } else {
        els.siteImagesTableBody.innerHTML = list
          .map(function (img) {
            var linked = img.category === "product" && img.targetId
              ? '<br><small style="color:var(--brown);">Product: ' + escapeHtml(productNameById(img.targetId)) + "</small>"
              : "";
            var actions = serverMode
              ? '<button type="button" class="admin-btn admin-btn-sm" data-edit-site-img="' + escapeHtml(img.id) + '">Edit</button> ' +
                '<button type="button" class="admin-btn admin-btn-sm admin-btn-danger" data-delete-site-img="' + escapeHtml(img.id) + '">Delete</button>'
              : "—";
            return (
              "<tr>" +
                '<td><img class="admin-table-thumb" src="' + escapeHtml(img.url) + '" alt="' + escapeHtml(img.title) + '" loading="lazy"></td>' +
                "<td><strong>" + escapeHtml(img.title) + "</strong>" +
                  (img.description ? '<br><small style="color:rgba(18,18,18,0.65);">' + escapeHtml(img.description) + "</small>" : "") +
                  linked +
                "</td>" +
                '<td><span class="admin-role-pill">' + escapeHtml(categoryLabel(img.category)) + "</span></td>" +
                '<td><a class="admin-table-url" href="' + escapeHtml(img.url) + '" target="_blank" rel="noopener noreferrer" title="' + escapeHtml(img.url) + '">' +
                  escapeHtml(img.url) +
                "</a></td>" +
                "<td>" + escapeHtml(fmtDate(img.updatedAt || img.createdAt)) + "</td>" +
                '<td class="admin-actions-cell">' + actions + "</td>" +
              "</tr>"
            );
          })
          .join("");
      }
    }
  }

  function bindSiteImageManagement() {
    if (els.siteImgUrl) {
      els.siteImgUrl.addEventListener("input", function () {
        pendingSiteImgFile = null;
        if (els.siteImgFile) els.siteImgFile.value = "";
        if (els.siteImgError) els.siteImgError.textContent = "";
        triggerLivePreview(els.siteImgUrl.value);
      });
    }

    if (els.siteImgFile) {
      els.siteImgFile.addEventListener("change", async function () {
        if (els.siteImgError) els.siteImgError.textContent = "";
        var file = els.siteImgFile.files && els.siteImgFile.files[0];
        if (!file) {
          pendingSiteImgFile = null;
          return;
        }
        try {
          var dataUrl = await readFileAsDataUrl(file);
          pendingSiteImgFile = { file: file, dataUrl: dataUrl };
          if (els.siteImgUrl) els.siteImgUrl.value = "";
          setPreviewState("valid", "Ready to upload · " + file.name, dataUrl);
        } catch (err) {
          pendingSiteImgFile = null;
          els.siteImgFile.value = "";
          if (els.siteImgError) els.siteImgError.textContent = err.message;
        }
      });
    }

    if (els.siteImgCategory) {
      els.siteImgCategory.addEventListener("change", toggleSiteImgProductField);
    }

    if (els.siteImgFilter) {
      els.siteImgFilter.addEventListener("change", function () {
        siteImgState.filter = String(els.siteImgFilter.value || "").toLowerCase();
        renderSiteImages();
      });
    }

    document.querySelectorAll("[data-img-view]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        siteImgState.view = btn.dataset.imgView === "table" ? "table" : "grid";
        document.querySelectorAll("[data-img-view]").forEach(function (b) {
          var active = b === btn;
          b.classList.toggle("active", active);
          b.setAttribute("aria-pressed", String(active));
        });
        renderSiteImages();
      });
    });

    if (els.siteImgCancelBtn) {
      els.siteImgCancelBtn.addEventListener("click", resetSiteImageForm);
    }

    if (els.siteImageForm) {
      els.siteImageForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        if (!serverMode) return;
        if (els.siteImgError) els.siteImgError.textContent = "";

        var url = els.siteImgUrl ? els.siteImgUrl.value.trim() : "";
        var title = els.siteImgTitle ? els.siteImgTitle.value.trim() : "";
        var category = els.siteImgCategory ? els.siteImgCategory.value : "general";
        var targetId = category === "product" && els.siteImgProduct ? els.siteImgProduct.value : "";
        var description = els.siteImgDesc ? els.siteImgDesc.value.trim() : "";

        if (!pendingSiteImgFile && !url) {
          if (els.siteImgError) els.siteImgError.textContent = "Enter an image URL or upload an image file.";
          return;
        }
        if (!pendingSiteImgFile && !isValidManagedImageUrl(url)) {
          if (els.siteImgError) els.siteImgError.textContent = "Enter a valid http:// or https:// image URL (or uploads/ path).";
          return;
        }
        if (title.length < 2) {
          if (els.siteImgError) els.siteImgError.textContent = "Image title must be at least 2 characters.";
          return;
        }
        if (!pendingSiteImgFile && siteImgState.previewStatus === "error") {
          if (els.siteImgError) els.siteImgError.textContent = "The image URL could not be loaded. Please check the link before saving.";
          return;
        }

        var isEditing = Boolean(siteImgState.editingId);
        var btn = els.siteImgSubmitBtn;
        if (btn) {
          btn.disabled = true;
          btn.textContent = pendingSiteImgFile ? "Uploading…" : isEditing ? "Updating…" : "Saving…";
        }

        try {
          if (pendingSiteImgFile) {
            var uploaded = await window.TCB.Api.uploadImage(pendingSiteImgFile.dataUrl, pendingSiteImgFile.file.name);
            url = uploaded.url;
          }
          var payload = {
            url: url,
            title: title,
            category: category,
            targetId: targetId,
            description: description,
          };
          if (isEditing) {
            await window.TCB.Api.updateSiteImage(siteImgState.editingId, payload);
            notify("Image updated: " + title + ".");
          } else {
            await window.TCB.Api.createSiteImage(payload);
            notify("Image added: " + title + ".");
          }
          resetSiteImageForm();
          loadDashboard();
        } catch (err) {
          if (err && (err.status === 401 || err.status === 403)) {
            clearAdminAuth("Session expired — please sign in again.");
            return;
          }
          if (els.siteImgError) els.siteImgError.textContent = err.message || "Failed to save image.";
        } finally {
          if (btn) {
            btn.disabled = false;
            btn.textContent = siteImgState.editingId ? "Update Image" : "Save Image";
          }
        }
      });
    }

    function handleListClick(e) {
      var editBtn = e.target.closest("[data-edit-site-img]");
      if (editBtn && serverMode) {
        startEditSiteImage(editBtn.dataset.editSiteImg);
        return;
      }

      var delBtn = e.target.closest("[data-delete-site-img]");
      if (delBtn && serverMode) {
        var id = delBtn.dataset.deleteSiteImg;
        var img = currentSiteImages.find(function (it) { return it.id === id; });
        var label = img ? img.title : id;
        if (!confirm('Delete image "' + label + '"?')) return;
        delBtn.disabled = true;
        window.TCB.Api.deleteSiteImage(id)
          .then(function () {
            if (siteImgState.editingId === id) resetSiteImageForm();
            notify('Deleted image "' + label + '".');
            loadDashboard();
          })
          .catch(function (err) {
            delBtn.disabled = false;
            if (err && (err.status === 401 || err.status === 403)) {
              clearAdminAuth("Session expired — please sign in again.");
              return;
            }
            notify(err.message || "Failed to delete image.", true);
          });
      }
    }

    if (els.siteImagesGrid) els.siteImagesGrid.addEventListener("click", handleListClick);
    if (els.siteImagesTableBody) els.siteImagesTableBody.addEventListener("click", handleListClick);
  }

  /* ============ ACTIONS ============ */
  function bindActions() {
    if (els.openAddProductBtn) els.openAddProductBtn.addEventListener("click", openCreateModal);
    if (els.openAddProductTopBtn) els.openAddProductTopBtn.addEventListener("click", openCreateModal);

    /* Product table filters, search, sort & pagination */
    if (els.prodSearch) {
      els.prodSearch.addEventListener("input", function () {
        prodTableState.q = els.prodSearch.value.trim();
        prodTableState.page = 1;
        renderProductsTable();
      });
    }
    if (els.prodCatFilter) {
      els.prodCatFilter.addEventListener("change", function () {
        prodTableState.category = els.prodCatFilter.value;
        prodTableState.page = 1;
        renderProductsTable();
      });
    }
    if (els.prodStatusFilter) {
      els.prodStatusFilter.addEventListener("change", function () {
        prodTableState.status = els.prodStatusFilter.value;
        prodTableState.page = 1;
        renderProductsTable();
      });
    }
    if (els.prodStockFilter) {
      els.prodStockFilter.addEventListener("change", function () {
        prodTableState.stock = els.prodStockFilter.value;
        prodTableState.page = 1;
        renderProductsTable();
      });
    }
    if (els.prodSort) {
      els.prodSort.addEventListener("change", function () {
        prodTableState.sort = els.prodSort.value;
        prodTableState.page = 1;
        renderProductsTable();
      });
    }
    if (els.prodFilterReset) {
      els.prodFilterReset.addEventListener("click", function () {
        prodTableState.q = "";
        prodTableState.category = "";
        prodTableState.status = "";
        prodTableState.stock = "";
        prodTableState.sort = "default";
        prodTableState.page = 1;
        if (els.prodSearch) els.prodSearch.value = "";
        if (els.prodCatFilter) els.prodCatFilter.value = "";
        if (els.prodStatusFilter) els.prodStatusFilter.value = "";
        if (els.prodStockFilter) els.prodStockFilter.value = "";
        if (els.prodSort) els.prodSort.value = "default";
        renderProductsTable();
      });
    }
    if (els.prodPagination) {
      els.prodPagination.addEventListener("click", function (e) {
        var btn = e.target.closest("button[data-prod-page]");
        if (!btn || btn.disabled) return;
        prodTableState.page = Number(btn.dataset.prodPage) || 1;
        renderProductsTable();
      });
    }

    /* User Management search, filter, role change & delete */
    if (els.usersRefreshBtn) {
      els.usersRefreshBtn.addEventListener("click", loadUsersOnly);
    }
    if (els.userSearch) {
      els.userSearch.addEventListener("input", function () {
        userFilterState.q = els.userSearch.value.trim();
        renderUsersTable();
      });
    }
    if (els.userRoleFilter) {
      els.userRoleFilter.addEventListener("change", function () {
        userFilterState.role = els.userRoleFilter.value;
        renderUsersTable();
      });
    }
    if (els.userFilterReset) {
      els.userFilterReset.addEventListener("click", function () {
        userFilterState.q = "";
        userFilterState.role = "";
        if (els.userSearch) els.userSearch.value = "";
        if (els.userRoleFilter) els.userRoleFilter.value = "";
        renderUsersTable();
      });
    }
    if (els.usersBody) {
      els.usersBody.addEventListener("change", function (e) {
        var sel = e.target.closest("[data-user-role]");
        if (!sel || !serverMode) return;
        var uid = sel.dataset.userRole;
        var prevRole = sel.dataset.prevRole || "customer";
        var nextRole = sel.value;
        sel.disabled = true;
        window.TCB.Api.updateUserRole(uid, nextRole)
          .then(function (resp) {
            var updatedUser = resp && resp.user;
            if (updatedUser) {
              var target = currentUsers.find(function (u) { return String(u.id || "") === String(uid); });
              if (target) target.role = updatedUser.role;
            }
            updateUserStatsDisplay();
            renderUsersTable();
            notify("Updated role to " + (nextRole === "admin" ? "Admin" : "Customer") + ".");
          })
          .catch(function (err) {
            sel.value = prevRole;
            sel.disabled = false;
            if (err && (err.status === 401 || err.status === 403)) {
              clearAdminAuth("Session expired — please sign in again.");
              return;
            }
            notify(err.message || "Failed to update user role.", true);
          });
      });

      els.usersBody.addEventListener("click", function (e) {
        var delBtn = e.target.closest("[data-delete-user]");
        if (!delBtn || delBtn.disabled || !serverMode) return;
        openDeleteUserModal(delBtn.dataset.deleteUser);
      });
    }
    if (els.deleteUserModalClose) els.deleteUserModalClose.addEventListener("click", closeDeleteUserModal);
    if (els.deleteUserModalCancel) els.deleteUserModalCancel.addEventListener("click", closeDeleteUserModal);
    if (els.deleteUserModal) {
      els.deleteUserModal.addEventListener("click", function (e) {
        if (e.target === els.deleteUserModal) closeDeleteUserModal();
      });
    }
    if (els.deleteUserModalConfirm) {
      els.deleteUserModalConfirm.addEventListener("click", async function () {
        if (!deleteUserState.userId || !serverMode) return;
        var uid = deleteUserState.userId;
        els.deleteUserModalConfirm.disabled = true;
        els.deleteUserModalConfirm.textContent = "Deleting…";
        if (els.deleteUserModalError) els.deleteUserModalError.textContent = "";
        try {
          var result = await window.TCB.Api.deleteUser(uid);
          closeDeleteUserModal();
          notify((result && result.message) || "User account removed.");
          loadDashboard();
        } catch (err) {
          els.deleteUserModalConfirm.disabled = false;
          els.deleteUserModalConfirm.textContent = "Delete User";
          if (err && (err.status === 401 || err.status === 403)) {
            clearAdminAuth("Session expired — please sign in again.");
            return;
          }
          if (els.deleteUserModalError) els.deleteUserModalError.textContent = err.message || "Failed to delete user.";
        }
      });
    }

    /* Order filters & refresh */
    if (els.ordersRefreshBtn) {
      els.ordersRefreshBtn.addEventListener("click", loadDashboard);
    }
    if (els.orderSearch) {
      els.orderSearch.addEventListener("input", function () {
        orderFilterState.q = els.orderSearch.value.trim();
        renderOrdersTable();
      });
    }
    if (els.orderStatusFilter) {
      els.orderStatusFilter.addEventListener("change", function () {
        orderFilterState.status = els.orderStatusFilter.value;
        renderOrdersTable();
      });
    }
    if (els.orderFilterReset) {
      els.orderFilterReset.addEventListener("click", function () {
        orderFilterState.q = "";
        orderFilterState.status = "";
        if (els.orderSearch) els.orderSearch.value = "";
        if (els.orderStatusFilter) els.orderStatusFilter.value = "";
        renderOrdersTable();
      });
    }

    /* Order status updates (immediate badge & stats update + DB persistence) */
    if (els.ordersBody) {
      els.ordersBody.addEventListener("change", function (e) {
        var sel = e.target.closest("[data-order-status]");
        if (!sel || !serverMode) return;
        var orderId = sel.dataset.orderStatus;
        var prevStatus = sel.dataset.prevStatus || "pending";
        var nextStatus = sel.value;
        sel.disabled = true;

        window.TCB.Api.updateOrderStatus(orderId, nextStatus)
          .then(function (updated) {
            var target = currentOrders.find(function (o) { return o.id === orderId; });
            if (target) target.status = updated && updated.status ? updated.status : nextStatus;
            var stats = updated && updated.summary
              ? {
                  total: updated.summary.count,
                  pending: updated.summary.pending,
                  delivered: updated.summary.delivered,
                  cancelled: updated.summary.cancelled,
                  revenue: updated.summary.revenue,
                }
              : computeOrderStats(currentOrders);
            paintOrderStats(stats);
            renderOrdersTable();
            var stockMsg = updated && updated.stockAction === "restored"
              ? " Stock automatically restored."
              : updated && updated.stockAction === "deducted"
              ? " Stock re-deducted."
              : "";
            notify("Order " + orderId + " updated to " + statusBadgeLabel(nextStatus) + "." + stockMsg);
            if (updated && updated.stockAction && updated.stockAction !== "none") {
              loadDashboard();
            }
          })
          .catch(function (err) {
            sel.value = prevStatus;
            sel.disabled = false;
            if (err && (err.status === 401 || err.status === 403)) {
              clearAdminAuth("Session expired — please sign in again.");
              return;
            }
            notify(err.message || "Failed to update order status.", true);
          });
      });
    }

    /* Inventory table row actions */
    if (els.inventoryBody) {
      els.inventoryBody.addEventListener("click", function (e) {
        var editProdBtn = e.target.closest("[data-edit-product]");
        if (editProdBtn && serverMode) {
          openEditModal(editProdBtn.dataset.editProduct, false);
          return;
        }

        var editImgBtn = e.target.closest("[data-edit-images]");
        if (editImgBtn && serverMode) {
          openEditModal(editImgBtn.dataset.editImages, true);
          return;
        }

        var saveBtn = e.target.closest("[data-save-stock]");
        if (saveBtn && serverMode) {
          var id = saveBtn.dataset.saveStock;
          var input = els.inventoryBody.querySelector('[data-stock-id="' + CSS.escape(id) + '"]');
          var rawVal = input ? Number(input.value) : 0;
          if (!Number.isFinite(rawVal) || rawVal < 0 || !Number.isInteger(rawVal)) {
            notify("Stock must be a non-negative whole number.", true);
            return;
          }
          var stock = Math.floor(rawVal);
          saveBtn.disabled = true;
          var saveReq = window.TCB.Api.updateProductStock
            ? window.TCB.Api.updateProductStock(id, stock)
            : window.TCB.Api.updateProduct(id, { stock: stock });
          saveReq
            .then(function (prod) {
              notify("Updated stock for " + prod.name + " to " + prod.stock + ".");
              loadDashboard();
            })
            .catch(function (err) {
              saveBtn.disabled = false;
              notify(err.message || "Failed to update stock.", true);
            });
          return;
        }

        var addStockBtn = e.target.closest("[data-add-stock]");
        if (addStockBtn && serverMode) {
          var rId = addStockBtn.dataset.addStock;
          var rProd = currentProducts.find(function (p) { return p.id === rId; });
          var rLabel = rProd ? rProd.name : rId;
          var rawAdd = prompt('Add incoming stock units for "' + rLabel + '" (current: ' + (rProd ? rProd.stock : 0) + '):', "10");
          if (rawAdd === null) return;
          var addQty = Number(String(rawAdd).trim());
          if (!Number.isFinite(addQty) || !Number.isInteger(addQty) || addQty <= 0) {
            notify("Please enter a positive whole number of units to add.", true);
            return;
          }
          addStockBtn.disabled = true;
          window.TCB.Api.addProductStock(rId, addQty)
            .then(function (prod) {
              notify("Added " + addQty + " units to " + prod.name + ". New stock: " + prod.stock + ".");
              loadDashboard();
            })
            .catch(function (err) {
              addStockBtn.disabled = false;
              notify(err.message || "Failed to add stock.", true);
            });
          return;
        }

        var statusBtn = e.target.closest("[data-toggle-status]");
        if (statusBtn && serverMode) {
          var sId = statusBtn.dataset.toggleStatus;
          var nextStatus = statusBtn.dataset.nextStatus;
          statusBtn.disabled = true;
          window.TCB.Api.updateProductStatus(sId, nextStatus)
            .then(function (prod) {
              notify(prod.name + " is now " + prod.status + ".");
              loadDashboard();
            })
            .catch(function (err) {
              statusBtn.disabled = false;
              notify(err.message || "Failed to update status.", true);
            });
          return;
        }

        var delBtn = e.target.closest("[data-delete-prod]");
        if (delBtn && serverMode) {
          openDeleteModal(delBtn.dataset.deleteProd);
        }
      });
    }

    /* Edit / Create modal bindings */
    if (els.editProductForm) {
      els.editProductForm.addEventListener("input", function () {
        updatePricePreview();
        updateStockHint();
        refreshDirtyUi();
      });
      els.editProductForm.addEventListener("change", function () {
        updatePricePreview();
        updateStockHint();
        refreshDirtyUi();
      });
    }
    if (els.editProdCategory) {
      els.editProdCategory.addEventListener("change", function () {
        toggleCustomCategoryField();
        refreshDirtyUi();
      });
    }
    if (els.editProdSizes) {
      els.editProdSizes.addEventListener("input", function () {
        syncSizeToggleButtons();
        refreshDirtyUi();
      });
    }
    if (els.editSizeToggles) {
      els.editSizeToggles.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-size-toggle]");
        if (!btn) return;
        var val = btn.dataset.sizeToggle;
        var current = parseSizesInput();
        var idx = current.findIndex(function (s) { return s.toLowerCase() === val.toLowerCase(); });
        if (idx >= 0) current.splice(idx, 1);
        else current.push(val);
        if (els.editProdSizes) els.editProdSizes.value = current.join(", ");
        syncSizeToggleButtons();
        refreshDirtyUi();
      });
    }

    if (els.editModalReset) els.editModalReset.addEventListener("click", resetEditForm);
    if (els.editModalClose) els.editModalClose.addEventListener("click", requestCloseEditModal);
    if (els.editModalCancel) els.editModalCancel.addEventListener("click", requestCloseEditModal);
    if (els.editDiscardKeepBtn) {
      els.editDiscardKeepBtn.addEventListener("click", function () {
        if (els.editDiscardBar) els.editDiscardBar.hidden = true;
      });
    }
    if (els.editDiscardConfirmBtn) {
      els.editDiscardConfirmBtn.addEventListener("click", forceCloseEditModal);
    }
    if (els.editProductModal) {
      els.editProductModal.addEventListener("click", function (e) {
        if (e.target === els.editProductModal) requestCloseEditModal();
      });
    }
    window.addEventListener("beforeunload", function (e) {
      if (els.editProductModal && els.editProductModal.classList.contains("open") && isEditDirty()) {
        e.preventDefault();
        e.returnValue = "";
      }
    });

    /* Delete modal bindings */
    if (els.deleteModalClose) els.deleteModalClose.addEventListener("click", closeDeleteModal);
    if (els.deleteModalCancel) els.deleteModalCancel.addEventListener("click", closeDeleteModal);
    if (els.deleteConfirmModal) {
      els.deleteConfirmModal.addEventListener("click", function (e) {
        if (e.target === els.deleteConfirmModal) closeDeleteModal();
      });
    }
    if (els.deleteModalConfirm) {
      els.deleteModalConfirm.addEventListener("click", async function () {
        if (!deleteState.productId || !serverMode) return;
        var id = deleteState.productId;
        var prod = currentProducts.find(function (p) { return p.id === id; });
        var label = prod ? prod.name : id;
        els.deleteModalConfirm.disabled = true;
        els.deleteModalConfirm.textContent = "Deleting…";
        if (els.deleteModalError) els.deleteModalError.textContent = "";
        try {
          await window.TCB.Api.deleteProduct(id);
          closeDeleteModal();
          notify('Deleted product "' + label + '".');
          loadDashboard();
        } catch (err) {
          els.deleteModalConfirm.disabled = false;
          els.deleteModalConfirm.textContent = "Delete Product";
          if (els.deleteModalError) els.deleteModalError.textContent = err.message || "Failed to delete product.";
          if (err && err.status === 409 && els.deleteModalInactiveBtn) {
            els.deleteModalInactiveBtn.hidden = false;
          }
        }
      });
    }
    if (els.deleteModalInactiveBtn) {
      els.deleteModalInactiveBtn.addEventListener("click", async function () {
        if (!deleteState.productId || !serverMode) return;
        var id = deleteState.productId;
        els.deleteModalInactiveBtn.disabled = true;
        try {
          var updated = await window.TCB.Api.updateProductStatus(id, "inactive");
          closeDeleteModal();
          notify('Marked "' + updated.name + '" as Inactive (hidden from storefront).');
          loadDashboard();
        } catch (err) {
          if (els.deleteModalError) els.deleteModalError.textContent = err.message || "Failed to update status.";
        } finally {
          els.deleteModalInactiveBtn.disabled = false;
        }
      });
    }

    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (els.deleteConfirmModal && els.deleteConfirmModal.classList.contains("open")) {
        closeDeleteModal();
      } else if (els.editProductModal && els.editProductModal.classList.contains("open")) {
        requestCloseEditModal();
      }
    });

    if (els.editAddColorBtn) {
      els.editAddColorBtn.addEventListener("click", function () {
        appendColorRow({ name: "", hex: "#141414" });
        refreshDirtyUi();
      });
    }
    if (els.editColorsList) {
      els.editColorsList.addEventListener("click", function (e) {
        var rm = e.target.closest("[data-remove-color]");
        if (!rm) return;
        var row = rm.closest(".admin-color-row");
        if (row) row.remove();
        refreshDirtyUi();
      });
    }

    if (els.editImageGrid) {
      els.editImageGrid.addEventListener("click", function (e) {
        var mainBtn = e.target.closest("[data-edit-img-main]");
        if (mainBtn) {
          var mIdx = Number(mainBtn.dataset.editImgMain);
          var picked = editState.items.splice(mIdx, 1)[0];
          if (picked) editState.items.unshift(picked);
          renderEditImages();
          refreshDirtyUi();
          return;
        }
        var replaceBtn = e.target.closest("[data-edit-img-replace]");
        if (replaceBtn && els.editReplaceImageFile) {
          editState.replaceIndex = Number(replaceBtn.dataset.editImgReplace);
          els.editReplaceImageFile.value = "";
          els.editReplaceImageFile.click();
          return;
        }
        var revertBtn = e.target.closest("[data-edit-img-revert]");
        if (revertBtn) {
          var revIdx = Number(revertBtn.dataset.editImgRevert);
          var revItem = editState.items[revIdx];
          if (revItem && revItem.prevUrl) {
            editState.items[revIdx] = { url: revItem.prevUrl, isNew: false, isSaved: true, pendingRemove: false };
            renderEditImages();
            refreshDirtyUi();
          }
          return;
        }
        var restoreBtn = e.target.closest("[data-edit-img-restore]");
        if (restoreBtn) {
          var resIdx = Number(restoreBtn.dataset.editImgRestore);
          if (editState.items[resIdx]) {
            editState.items[resIdx].pendingRemove = false;
            renderEditImages();
            refreshDirtyUi();
          }
          return;
        }
        var rmBtn = e.target.closest("[data-edit-img-remove]");
        if (rmBtn) {
          var rmIdx = Number(rmBtn.dataset.editImgRemove);
          var rmItem = editState.items[rmIdx];
          if (!rmItem) return;
          if (rmItem.isSaved && !rmItem.prevUrl) {
            /* Keep saved image intact until Save Changes succeeds */
            rmItem.pendingRemove = true;
          } else {
            editState.items.splice(rmIdx, 1);
          }
          renderEditImages();
          refreshDirtyUi();
        }
      });
    }

    if (els.editReplaceImageFile) {
      els.editReplaceImageFile.addEventListener("change", async function () {
        if (els.editModalError) els.editModalError.textContent = "";
        var file = els.editReplaceImageFile.files && els.editReplaceImageFile.files[0];
        var idx = editState.replaceIndex;
        editState.replaceIndex = -1;
        if (!file || idx < 0 || idx >= editState.items.length) return;
        try {
          var dataUrl = await readFileAsDataUrl(file);
          var existing = editState.items[idx];
          var keepPrev = existing.prevUrl || (existing.isSaved ? existing.url : "");
          editState.items[idx] = {
            file: file,
            dataUrl: dataUrl,
            isNew: true,
            isSaved: Boolean(keepPrev),
            prevUrl: keepPrev,
            pendingRemove: false,
          };
          renderEditImages();
          refreshDirtyUi();
        } catch (err) {
          if (els.editModalError) els.editModalError.textContent = err.message;
        } finally {
          els.editReplaceImageFile.value = "";
        }
      });
    }

    if (els.editImageFile) {
      els.editImageFile.addEventListener("change", async function () {
        if (els.editModalError) els.editModalError.textContent = "";
        var files = Array.prototype.slice.call(els.editImageFile.files || []);
        for (var i = 0; i < files.length; i++) {
          try {
            var dataUrl = await readFileAsDataUrl(files[i]);
            editState.items.push({ file: files[i], dataUrl: dataUrl, isNew: true, isSaved: false, pendingRemove: false });
          } catch (err) {
            if (els.editModalError) els.editModalError.textContent = err.message;
          }
        }
        els.editImageFile.value = "";
        renderEditImages();
        refreshDirtyUi();
      });
    }

    if (els.editAddUrlBtn) els.editAddUrlBtn.addEventListener("click", addEditImageUrl);
    if (els.editImageUrl) {
      els.editImageUrl.addEventListener("keydown", function (e) {
        if (e.key === "Enter") {
          e.preventDefault();
          addEditImageUrl();
        }
      });
    }

    /* Unified Create / Edit Submit */
    if (els.editProductForm) {
      els.editProductForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        if (!serverMode) return;
        if (els.editModalError) els.editModalError.textContent = "";

        var isCreate = editState.mode === "create";
        var name = els.editProdName ? els.editProdName.value.trim() : "";
        var status = els.editProdStatus ? els.editProdStatus.value : "active";
        var catSel = els.editProdCategory ? els.editProdCategory.value : "men";
        var category = catSel === "__custom__"
          ? String(els.editCustomCategory ? els.editCustomCategory.value : "").trim().toLowerCase().replace(/\s+/g, "-")
          : catSel;
        var priceRaw = els.editProdPrice ? els.editProdPrice.value.trim() : "";
        var price = priceRaw === "" ? NaN : Number(priceRaw);
        var discRaw = els.editProdDiscountPrice ? els.editProdDiscountPrice.value.trim() : "";
        var discountPrice = discRaw === "" ? 0 : Number(discRaw);
        var oldPriceRaw = els.editProdOldPrice ? els.editProdOldPrice.value.trim() : "";
        var oldPrice = oldPriceRaw === "" ? 0 : Number(oldPriceRaw);
        var stockRaw = els.editProdStock ? els.editProdStock.value.trim() : "";
        var stock = stockRaw === "" ? NaN : Number(stockRaw);
        var sizes = parseSizesInput();
        var description = els.editProdDescription ? els.editProdDescription.value.trim() : "";
        var colors = collectEditColors();
        var tags = Array.prototype.slice
          .call(els.editProductModal.querySelectorAll('input[name="editProdTag"]:checked'))
          .map(function (cb) { return cb.value; });

        if (name.length < 2) {
          if (els.editModalError) els.editModalError.textContent = "Product name must be at least 2 characters.";
          return;
        }
        if (!CATEGORY_SLUG_RE.test(category)) {
          if (els.editModalError) els.editModalError.textContent = "Category must be a lowercase slug (letters, numbers, hyphens).";
          return;
        }
        if (!Number.isFinite(price) || price < 0) {
          if (els.editModalError) els.editModalError.textContent = "Price must be a non-negative number.";
          return;
        }
        if (!Number.isFinite(discountPrice) || discountPrice < 0) {
          if (els.editModalError) els.editModalError.textContent = "Discount price must be a non-negative number.";
          return;
        }
        if (discountPrice > 0 && discountPrice >= price) {
          if (els.editModalError) els.editModalError.textContent = "Discount price must be lower than the regular price.";
          return;
        }
        if (!Number.isFinite(oldPrice) || oldPrice < 0) {
          if (els.editModalError) els.editModalError.textContent = "Original price must be a non-negative number.";
          return;
        }
        if (!Number.isFinite(stock) || stock < 0) {
          if (els.editModalError) els.editModalError.textContent = "Stock quantity must be a non-negative integer.";
          return;
        }

        var activeItems = getActiveEditImages();
        var hasNewFiles = activeItems.some(function (it) { return it.isNew; });
        editState.isSaving = true;
        setSaveButtonState(true, hasNewFiles ? "Uploading & saving…" : "Saving…");

        try {
          var finalUrls = await uploadQueuedFiles(activeItems);
          var payload = {
            name: name,
            category: category,
            price: Math.round(price),
            discountPrice: Math.round(discountPrice),
            oldPrice: Math.round(oldPrice),
            stock: Math.floor(stock),
            status: status,
            sizes: sizes.length ? sizes : ["One Size"],
            colors: colors.length ? colors : [{ name: "Black", hex: "#141414" }],
            tags: tags,
            description: description,
            images: finalUrls,
          };

          if (isCreate) {
            var created = await window.TCB.Api.createProduct(payload);
            forceCloseEditModal();
            notify("Created product: " + created.name + " (" + created.id + ").");
          } else {
            var updated = await window.TCB.Api.updateProduct(editState.productId, payload);
            forceCloseEditModal();
            notify("Updated product: " + updated.name + ".");
          }
          loadDashboard();
        } catch (err) {
          editState.isSaving = false;
          setSaveButtonState(false, isCreate ? "Create Product" : "Save Changes");
          if (err && (err.status === 401 || err.status === 403)) {
            clearAdminAuth("Session expired — please sign in again.");
            return;
          }
          if (els.editModalError) els.editModalError.textContent = err.message || "Failed to save product.";
        }
      });
    }
  }

  /* ============ LOAD ============ */
  function loadDashboard() {
    if (!window.TCB || !window.TCB.Api) {
      redirectToAdminLogin("auth");
      return;
    }

    window.TCB.Api.dashboard()
      .then(renderFromServer)
      .catch(function (err) {
        if (err && err.status === 403) {
          clearAdminAuth("forbidden");
          return;
        }
        if (err && err.status === 401) {
          clearAdminAuth("expired");
          return;
        }
        notify("Could not load dashboard data. Please ensure the backend server is running.", true);
      });
  }

  function verifyAdminSessionAndBoot() {
    if (!window.TCB || !window.TCB.Api) {
      redirectToAdminLogin("auth");
      return;
    }

    window.TCB.Api.me()
      .then(function (data) {
        var user = data && data.user;
        if (!user) {
          redirectToAdminLogin("auth");
          return;
        }
        if (user.role !== "admin") {
          redirectToAdminLogin("forbidden");
          return;
        }
        unlockDashboardFor(user);
        loadDashboard();
      })
      .catch(function (err) {
        if (err && err.status === 403) {
          redirectToAdminLogin("forbidden");
          return;
        }
        redirectToAdminLogin("auth");
      });
  }

  /* ============ BOOT ============ */
  document.addEventListener("DOMContentLoaded", function () {
    document.body.classList.add("admin-locked");
    cacheEls();
    bindAuth();
    bindActions();
    bindSiteImageManagement();
    verifyAdminSessionAndBoot();

    var refresh = document.getElementById("adminRefresh");
    if (refresh) refresh.addEventListener("click", loadDashboard);
  });
})();
