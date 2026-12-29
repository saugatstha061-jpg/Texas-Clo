/* ==========================================================================
   products.js — loads products from /api/products (falling back to
   data/products.json) and renders product UI across the home, shop, and
   product-detail pages. Also powers search, filter, sort, and pagination.
   ========================================================================== */

(function () {
  "use strict";

  const DATA_URL = "data/products.json";
  const SHOP_PAGE_SIZE = 8;

  const fmt = (n) =>
    window.TCB && window.TCB.formatPrice
      ? window.TCB.formatPrice(n)
      : "Rs " + Math.round(Number(n) || 0).toLocaleString("en-IN");
  const stars = (r) => (window.TCB && window.TCB.starsMarkup ? window.TCB.starsMarkup(r) : "");
  const esc = (s) =>
    window.TCB && window.TCB.escapeHtml
      ? window.TCB.escapeHtml(s)
      : String(s == null ? "" : s)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");

  const PLACEHOLDER = () =>
    (window.TCB && window.TCB.PLACEHOLDER_IMG) || "images/placeholder-product.svg";

  function effectivePrice(p) {
    if (window.TCB && window.TCB.getEffectivePrice) return window.TCB.getEffectivePrice(p);
    const price = Math.max(0, Number(p && p.price) || 0);
    const disc = Number(p && p.discountPrice) || 0;
    return disc > 0 && disc < price ? disc : price;
  }

  function comparePrice(p) {
    if (window.TCB && window.TCB.getComparePrice) return window.TCB.getComparePrice(p);
    const price = Math.max(0, Number(p && p.price) || 0);
    const disc = Number(p && p.discountPrice) || 0;
    if (disc > 0 && disc < price) return price;
    const oldPrice = Math.max(0, Number(p && p.oldPrice) || 0);
    return oldPrice > price ? oldPrice : 0;
  }

  function discountPct(p) {
    const now = effectivePrice(p);
    const cmp = comparePrice(p);
    if (cmp > now && cmp > 0) return Math.round(100 - (now / cmp) * 100);
    return 0;
  }

  function firstImage(p) {
    if (window.TCB && window.TCB.productImage) return window.TCB.productImage(p);
    return (Array.isArray(p.images) && p.images[0]) || PLACEHOLDER();
  }

  function defaultSize(p) {
    return (Array.isArray(p.sizes) && p.sizes[0]) || "One Size";
  }

  function defaultColor(p) {
    return (Array.isArray(p.colors) && p.colors[0] && p.colors[0].name) || "Default";
  }

  function formatCatLabel(cat) {
    const s = String(cat || "").trim();
    if (!s) return "Apparel";
    return s
      .split("-")
      .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
      .join(" ");
  }

  const Store = { all: [], loaded: false };

  function loadFromFile() {
    return fetch(DATA_URL).then((res) => {
      if (!res.ok) throw new Error("Failed to load product data (" + res.status + ")");
      return res.json();
    });
  }

  function fetchProducts() {
    let p;
    if (window.TCB && window.TCB.Api) {
      p = window.TCB.Api.getProducts().catch((err) => {
        console.warn("Product API unavailable, falling back to data/products.json:", err);
        return loadFromFile();
      });
    } else {
      p = loadFromFile();
    }
    return p
      .then((data) => {
        const list = Array.isArray(data) ? data : [];
        Store.all = list.filter((item) => item && item.status !== "inactive");
        Store.loaded = true;
        return Store.all;
      })
      .catch((err) => {
        console.error(err);
        showDataError();
        return [];
      });
  }

  function showDataError() {
    document.querySelectorAll("[data-product-target]").forEach((el) => {
      el.innerHTML =
        '<div class="no-results">' +
        (window.TCB ? window.TCB.starMark : "") +
        "<p>Product data could not be loaded. Start the backend (<code>npm start</code> in <code>backend/</code>) or serve the project over HTTP.</p></div>";
    });
  }

  /* ---------- Wishlist (localStorage) ---------- */
  const WISHLIST_KEY = "tcb_wishlist";
  function getWishlist() {
    try { return JSON.parse(localStorage.getItem(WISHLIST_KEY)) || []; } catch (e) { return []; }
  }
  function toggleWishlist(id) {
    let list = getWishlist();
    if (list.includes(id)) list = list.filter((x) => x !== id);
    else list.push(id);
    localStorage.setItem(WISHLIST_KEY, JSON.stringify(list));
    return list.includes(id);
  }

  function stockInfo(stockRaw) {
    const stock = Math.max(0, Math.floor(Number(stockRaw) || 0));
    if (stock <= 0) {
      return { stock: 0, cls: "out-of-stock", text: "Out of Stock" };
    }
    if (stock <= 5) {
      return { stock, cls: "low-stock", text: `Low Stock – Only ${stock} Left` };
    }
    return { stock, cls: "in-stock", text: `In Stock – ${stock} Available` };
  }

  /* ---------- Card markup ---------- */
  function productCard(p) {
    const wished = getWishlist().includes(p.id);
    const nowPrice = effectivePrice(p);
    const oldPrice = comparePrice(p);
    const disc = discountPct(p);
    const tags = Array.isArray(p.tags) ? p.tags : [];
    const st = stockInfo(p.stock);
    const stock = st.stock;
    const inStock = stock > 0;
    const isLow = inStock && stock <= 5;

    const badge = !inStock
      ? `<span class="badge badge-out">Out of Stock</span>`
      : disc
      ? `<span class="badge">-${disc}%</span>`
      : isLow
      ? `<span class="badge badge-low">Only ${stock} left</span>`
      : tags.includes("featured")
      ? `<span class="badge badge-featured">&#9733; Featured</span>`
      : tags.includes("newArrival")
      ? `<span class="badge badge-new">New</span>`
      : "";

    const colors = Array.isArray(p.colors) ? p.colors.slice(0, 5) : [];
    const sizes = Array.isArray(p.sizes) ? p.sizes.slice(0, 4) : [];
    const moreSizes = Array.isArray(p.sizes) && p.sizes.length > 4 ? `+${p.sizes.length - 4}` : "";

    const metaRow =
      colors.length || sizes.length
        ? `<div class="product-meta-row">
            ${
              colors.length
                ? `<span class="product-dots" aria-label="Available colors">${colors
                    .map(
                      (c) =>
                        `<span class="product-dot" style="background:${esc(c.hex || "#141414")}" title="${esc(c.name || "")}"></span>`
                    )
                    .join("")}</span>`
                : ""
            }
            ${
              sizes.length
                ? `<span class="product-sizes-hint">${esc(sizes.join(" · "))}${moreSizes ? ` ${moreSizes}` : ""}</span>`
                : ""
            }
          </div>`
        : "";

    const safeId = esc(p.id);
    const safeName = esc(p.name);
    const safeImg = esc(firstImage(p));
    const safeCat = esc(formatCatLabel(p.category));
    const productUrl = `product.html?id=${encodeURIComponent(p.id)}`;

    return `
    <article class="product-card reveal" data-id="${safeId}">
      <div class="product-figure">
        <a href="${productUrl}" aria-label="View ${safeName}">
          <img src="${safeImg}" alt="${safeName}" loading="lazy" />
        </a>
        ${badge}
        <button class="wishlist-btn ${wished ? "active" : ""}" data-wishlist="${safeId}" aria-label="Add ${safeName} to wishlist" aria-pressed="${wished}">
          <svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-10-9.3C.4 8 2 4.5 5.6 4c2-.3 3.8.6 5 2.2C11.8 4.6 13.6 3.7 15.6 4c3.6.5 5.2 4 3.6 7.7C19.5 16.4 12 21 12 21z"/></svg>
        </button>
        <div class="product-quickadd">
          <button type="button" data-quickadd="${safeId}" ${inStock ? "" : "disabled"}>${inStock ? "Add to Cart" : "Out of Stock"}</button>
        </div>
      </div>
      <div class="product-info">
        <div class="product-cat">${safeCat}</div>
        <h3 class="product-name"><a href="${productUrl}">${safeName}</a></h3>
        <div class="product-rating">${stars(p.rating)}<span class="rating-count">(${Number(p.reviews) || 0})</span></div>
        <div class="product-price">
          <span class="price-now">${fmt(nowPrice)}</span>
          ${oldPrice ? `<span class="price-old">${fmt(oldPrice)}</span>` : ""}
        </div>
        <div class="product-stock-line ${st.cls}"><span class="stock-dot"></span>${esc(st.text)}</div>
        ${metaRow}
      </div>
    </article>`;
  }

  function observeReveals(root) {
    const cards = (root || document).querySelectorAll(".product-card.reveal:not(.in-view)");
    if (!cards.length) return;
    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver(
        (entries) =>
          entries.forEach((en) => {
            if (en.isIntersecting) {
              en.target.classList.add("in-view");
              io.unobserve(en.target);
            }
          }),
        { threshold: 0.08 }
      );
      cards.forEach((el) => io.observe(el));
    } else {
      cards.forEach((el) => el.classList.add("in-view"));
    }
  }

  function renderInto(el, list, emptyMsg) {
    if (!el) return;
    if (!list.length) {
      el.innerHTML = `<div class="no-results" style="grid-column:1 / -1;">${window.TCB ? window.TCB.starMark : ""}<p>${esc(emptyMsg || "No products found.")}</p></div>`;
      return;
    }
    el.innerHTML = list.map(productCard).join("");
    observeReveals(el);
  }

  function adminGuard() {
    return window.TCB && window.TCB.AdminGuard ? window.TCB.AdminGuard : null;
  }

  function isAdminUser() {
    const g = adminGuard();
    return Boolean(g && g.isAdmin());
  }

  function bindCardEvents(root) {
    root.addEventListener("click", (e) => {
      const wishBtn = e.target.closest("[data-wishlist]");
      if (wishBtn) {
        e.preventDefault();
        const active = toggleWishlist(wishBtn.dataset.wishlist);
        wishBtn.classList.toggle("active", active);
        wishBtn.setAttribute("aria-pressed", String(active));
        return;
      }
      const addBtn = e.target.closest("[data-quickadd]");
      if (addBtn) {
        e.preventDefault();
        if (addBtn.disabled) return;
        if (isAdminUser()) {
          const g = adminGuard();
          if (g) g.showWarning(g.MESSAGES.cart);
          return;
        }
        const product = Store.all.find((p) => p.id === addBtn.dataset.quickadd);
        if (product && (Number(product.stock) || 0) > 0 && window.TCB && window.TCB.Cart) {
          const added = window.TCB.Cart.add(product, {
            size: defaultSize(product),
            color: defaultColor(product),
            qty: 1,
          });
          if (added !== false) {
            window.TCB.Cart.toast(`${product.name} added to cart`);
          }
        }
      }
    });
  }

  /* ==========================================================================
     HOME PAGE sections: trending / new arrivals / best sellers + dynamic counts
     ========================================================================== */
  function updateCategoryCardCounts() {
    document.querySelectorAll(".cat-card[href*='category=']").forEach((card) => {
      const href = card.getAttribute("href") || "";
      const match = href.match(/category=([^&]+)/i);
      if (!match) return;
      const cat = decodeURIComponent(match[1]).toLowerCase();
      const count = Store.all.filter((p) => String(p.category || "").toLowerCase() === cat).length;
      const span = card.querySelector(".cat-card-info span");
      if (span) span.textContent = `${count} Style${count === 1 ? "" : "s"}`;
    });
  }

  function initHomeSections() {
    updateCategoryCardCounts();
    const map = [
      ["[data-product-target='trending']", "trending"],
      ["[data-product-target='newArrivals']", "newArrival"],
      ["[data-product-target='bestSellers']", "bestSeller"],
    ];
    let any = false;
    map.forEach(([sel, tag]) => {
      const el = document.querySelector(sel);
      if (!el) return;
      any = true;
      const list = Store.all.filter((p) => Array.isArray(p.tags) && p.tags.includes(tag)).slice(0, 8);
      renderInto(el, list);
      bindCardEvents(el);
    });
    return any;
  }

  /* ==========================================================================
     SHOP PAGE: search + filter + sort + pagination
     ========================================================================== */
  function initShopPage() {
    const grid = document.querySelector("[data-product-target='shopGrid']");
    if (!grid) return;

    const params = new URLSearchParams(window.location.search);
    const validSorts = new Set(["newest", "priceLow", "priceHigh", "nameAsc"]);
    const initialSort = validSorts.has(params.get("sort")) ? params.get("sort") : "newest";
    const initialCategory = (params.get("category") || "").trim().toLowerCase();
    const initialQ = (params.get("q") || "").trim();
    const initialPage = Math.max(1, parseInt(params.get("page"), 10) || 1);

    const maxCatalogPrice = Store.all.reduce(
      (max, p) => Math.max(max, Math.ceil(effectivePrice(p) / 5000) * 5000),
      60000
    );

    const state = {
      q: initialQ.toLowerCase(),
      categories: initialCategory ? [initialCategory] : [],
      sizes: [],
      colors: [],
      maxPrice: maxCatalogPrice,
      sort: initialSort,
      page: initialPage,
    };

    const searchInput = document.querySelector("#shopSearch");
    const sortSelect = document.querySelector("#sortSelect");
    const resultCount = document.querySelector("#resultCount");
    const priceRange = document.querySelector("#priceRange");
    const priceValue = document.querySelector("#priceRangeValue");
    const clearBtn = document.querySelector("#clearFilters");
    const paginationEl = document.querySelector("#shopPagination");
    const bannerTitle = document.querySelector(".page-banner h1");
    const filterPanel = document.querySelector(".filters");
    const filterOverlay = document.querySelector(".filters-overlay");
    const openFilterBtn = document.querySelector(".mobile-filter-btn");
    const closeFilterBtn = document.querySelector(".filters-close button");
    const catListWrap = document.querySelector("#categoryFilterList");

    /* Dynamically populate any extra categories found in the database */
    if (catListWrap) {
      const catCounts = new Map([
        ["men", 0],
        ["women", 0],
        ["accessories", 0],
      ]);
      Store.all.forEach((p) => {
        const c = String(p.category || "").toLowerCase();
        if (c) catCounts.set(c, (catCounts.get(c) || 0) + 1);
      });
      catListWrap.innerHTML = Array.from(catCounts.entries())
        .map(
          ([cat, count]) =>
            `<label class="filter-option"><input type="checkbox" data-filter-category value="${esc(cat)}"${
              state.categories.includes(cat) ? " checked" : ""
            }> ${esc(formatCatLabel(cat))}<span class="count">${count}</span></label>`
        )
        .join("");
    }

    if (searchInput) searchInput.value = initialQ;
    if (sortSelect) {
      if (!sortSelect.querySelector('option[value="nameAsc"]')) {
        const opt = document.createElement("option");
        opt.value = "nameAsc";
        opt.textContent = "Name: A to Z";
        sortSelect.appendChild(opt);
      }
      sortSelect.value = state.sort;
    }
    if (priceRange) {
      priceRange.max = String(maxCatalogPrice);
      priceRange.value = String(state.maxPrice);
    }
    if (priceValue) priceValue.textContent = fmt(state.maxPrice);

    function syncBannerHeading() {
      if (!bannerTitle) return;
      if (state.q) {
        bannerTitle.textContent = `Search: "${state.q}"`;
      } else if (state.categories.length === 1) {
        const c = state.categories[0];
        bannerTitle.textContent =
          c === "men"
            ? "Men's Collection"
            : c === "women"
            ? "Women's Collection"
            : formatCatLabel(c);
      } else {
        bannerTitle.textContent = "Shop All";
      }
    }

    document.querySelectorAll("[data-filter-category]").forEach((cb) => {
      cb.checked = state.categories.includes(cb.value.toLowerCase());
      cb.addEventListener("change", () => {
        state.categories = Array.from(document.querySelectorAll("[data-filter-category]:checked")).map((c) =>
          c.value.toLowerCase()
        );
        state.page = 1;
        apply();
      });
    });
    document.querySelectorAll("[data-filter-size]").forEach((pill) => {
      pill.addEventListener("click", () => {
        pill.classList.toggle("selected");
        state.sizes = Array.from(document.querySelectorAll("[data-filter-size].selected")).map(
          (p) => p.dataset.filterSize
        );
        state.page = 1;
        apply();
      });
    });
    document.querySelectorAll("[data-filter-color]").forEach((sw) => {
      sw.addEventListener("click", () => {
        sw.classList.toggle("selected");
        state.colors = Array.from(document.querySelectorAll("[data-filter-color].selected")).map(
          (s) => s.dataset.filterColor
        );
        state.page = 1;
        apply();
      });
    });
    if (priceRange) {
      priceRange.addEventListener("input", () => {
        state.maxPrice = Number(priceRange.value);
        if (priceValue) priceValue.textContent = fmt(state.maxPrice);
        state.page = 1;
        apply();
      });
    }
    if (searchInput) {
      searchInput.addEventListener("input", () => {
        state.q = searchInput.value.trim().toLowerCase();
        state.page = 1;
        apply();
      });
    }
    if (sortSelect) {
      sortSelect.addEventListener("change", () => {
        state.sort = sortSelect.value;
        state.page = 1;
        apply();
      });
    }
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        state.q = "";
        state.categories = [];
        state.sizes = [];
        state.colors = [];
        state.maxPrice = maxCatalogPrice;
        state.sort = "newest";
        state.page = 1;
        if (searchInput) searchInput.value = "";
        if (sortSelect) sortSelect.value = "newest";
        if (priceRange) priceRange.value = String(maxCatalogPrice);
        if (priceValue) priceValue.textContent = fmt(maxCatalogPrice);
        document.querySelectorAll("[data-filter-category]").forEach((c) => (c.checked = false));
        document
          .querySelectorAll("[data-filter-size].selected, [data-filter-color].selected")
          .forEach((el) => el.classList.remove("selected"));
        apply();
      });
    }
    if (openFilterBtn && filterPanel) {
      openFilterBtn.addEventListener("click", () => {
        filterPanel.classList.add("open");
        if (filterOverlay) filterOverlay.classList.add("open");
      });
    }
    function closeFilters() {
      if (filterPanel) filterPanel.classList.remove("open");
      if (filterOverlay) filterOverlay.classList.remove("open");
    }
    if (closeFilterBtn) closeFilterBtn.addEventListener("click", closeFilters);
    if (filterOverlay) filterOverlay.addEventListener("click", closeFilters);

    function renderPagination(total, totalPages) {
      if (!paginationEl) return;
      if (total <= SHOP_PAGE_SIZE || totalPages <= 1) {
        paginationEl.innerHTML = "";
        return;
      }
      const btns = [];
      btns.push(
        `<button type="button" class="page-btn" data-page="${state.page - 1}" ${state.page <= 1 ? "disabled" : ""} aria-label="Previous page">&larr; Prev</button>`
      );
      for (let i = 1; i <= totalPages; i++) {
        btns.push(
          `<button type="button" class="page-btn ${i === state.page ? "active" : ""}" data-page="${i}" aria-current="${i === state.page ? "page" : "false"}">${i}</button>`
        );
      }
      btns.push(
        `<button type="button" class="page-btn" data-page="${state.page + 1}" ${state.page >= totalPages ? "disabled" : ""} aria-label="Next page">Next &rarr;</button>`
      );
      paginationEl.innerHTML = btns.join("");
    }

    if (paginationEl) {
      paginationEl.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-page]");
        if (!btn || btn.disabled) return;
        state.page = Number(btn.dataset.page) || 1;
        apply();
        grid.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }

    function apply() {
      syncBannerHeading();
      let list = Store.all.slice();
      if (state.q) {
        list = list.filter(
          (p) =>
            String(p.name || "").toLowerCase().includes(state.q) ||
            String(p.category || "").toLowerCase().includes(state.q) ||
            String(p.description || "").toLowerCase().includes(state.q)
        );
      }
      if (state.categories.length) {
        list = list.filter((p) => state.categories.includes(String(p.category || "").toLowerCase()));
      }
      if (state.sizes.length) {
        list = list.filter((p) => Array.isArray(p.sizes) && p.sizes.some((s) => state.sizes.includes(s)));
      }
      if (state.colors.length) {
        list = list.filter((p) => Array.isArray(p.colors) && p.colors.some((c) => state.colors.includes(c.name)));
      }
      list = list.filter((p) => effectivePrice(p) <= state.maxPrice);

      if (state.sort === "priceLow") list.sort((a, b) => effectivePrice(a) - effectivePrice(b));
      else if (state.sort === "priceHigh") list.sort((a, b) => effectivePrice(b) - effectivePrice(a));
      else if (state.sort === "nameAsc") list.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
      else if (state.sort === "newest") {
        list.sort((a, b) => {
          const bNew = (b.tags || []).includes("newArrival") ? 1 : 0;
          const aNew = (a.tags || []).includes("newArrival") ? 1 : 0;
          if (bNew !== aNew) return bNew - aNew;
          return (Date.parse(b.createdAt || b.updatedAt || 0) || 0) - (Date.parse(a.createdAt || a.updatedAt || 0) || 0);
        });
      }

      const total = list.length;
      const totalPages = Math.max(1, Math.ceil(total / SHOP_PAGE_SIZE));
      if (state.page > totalPages) state.page = totalPages;
      const start = (state.page - 1) * SHOP_PAGE_SIZE;
      const pageItems = list.slice(start, start + SHOP_PAGE_SIZE);

      renderInto(grid, pageItems, "No products match your filters — try clearing a few.");
      renderPagination(total, totalPages);

      if (resultCount) {
        if (total === 0) {
          resultCount.textContent = "0 products";
        } else if (total > SHOP_PAGE_SIZE) {
          const end = Math.min(total, start + pageItems.length);
          resultCount.textContent = `Showing ${start + 1}–${end} of ${total} products`;
        } else {
          resultCount.textContent = `${total} product${total === 1 ? "" : "s"}`;
        }
      }
    }

    bindCardEvents(grid);
    apply();
  }

  /* ==========================================================================
     PRODUCT DETAIL PAGE
     ========================================================================== */
  function initProductPage() {
    const root = document.querySelector("[data-page='product']");
    if (!root) return;
    const params = new URLSearchParams(window.location.search);
    const id = params.get("id") || (Store.all[0] && Store.all[0].id);
    const product = Store.all.find((p) => p.id === id);
    if (!product) {
      const title = document.querySelector("#pdTitle");
      if (title) title.textContent = "Product not found";
      const desc = document.querySelector("#pdDescription");
      if (desc) desc.innerHTML = 'This product may be unavailable or removed. <a href="shop.html" style="text-decoration:underline;">Browse our collection &rarr;</a>';
      const mainImg = document.querySelector("#pdMainImage");
      if (mainImg) mainImg.src = PLACEHOLDER();
      return;
    }

    document.title = `${product.name} — Texas Clothing Brand Store`;

    const rawImages = Array.isArray(product.images) ? product.images.filter((u) => typeof u === "string" && u.trim()) : [];
    const images = rawImages.length ? rawImages : [PLACEHOLDER()];
    const mainImg = document.querySelector("#pdMainImage");
    const thumbWrap = document.querySelector("#pdThumbs");
    let activeImg = 0;

    function paintGallery() {
      if (mainImg) {
        delete mainImg.dataset.fallbackApplied;
        mainImg.src = images[activeImg] || PLACEHOLDER();
        mainImg.alt = product.name;
      }
      if (thumbWrap) {
        thumbWrap.innerHTML =
          images.length > 1
            ? images
                .map(
                  (src, i) =>
                    `<img src="${esc(src)}" alt="${esc(product.name)} view ${i + 1}" class="${i === activeImg ? "active" : ""}" data-idx="${i}">`
                )
                .join("")
            : "";
      }
    }
    paintGallery();
    if (thumbWrap) {
      thumbWrap.addEventListener("click", (e) => {
        const t = e.target.closest("img[data-idx]");
        if (!t) return;
        activeImg = Number(t.dataset.idx);
        paintGallery();
      });
    }

    const stock = Math.max(0, Number(product.stock) || 0);
    const nowPrice = effectivePrice(product);
    const oldPrice = comparePrice(product);
    const disc = discountPct(product);
    const set = (sel, html) => {
      const el = document.querySelector(sel);
      if (el) el.innerHTML = html;
    };
    set("#pdCategory", esc(formatCatLabel(product.category)));
    set("#pdTitle", esc(product.name));
    set(
      "#pdRating",
      `${stars(product.rating)}<span class="rating-count">${(Number(product.rating) || 0).toFixed(1)} · ${Number(product.reviews) || 0} reviews</span>`
    );
    set(
      "#pdPrice",
      `<span class="price-now">${fmt(nowPrice)}</span>${
        oldPrice ? `<span class="price-old">${fmt(oldPrice)}</span>` : ""
      }${disc ? `<span class="pd-discount-pill">Save ${disc}%</span>` : ""}`
    );
    set("#pdDescription", esc(product.description));
    const st = stockInfo(product.stock);
    set(
      "#pdStock",
      `<span class="stock-dot ${st.cls}"></span> <span class="pd-stock-text ${st.cls}">${esc(st.text)}</span>`
    );

    const sizes = Array.isArray(product.sizes) && product.sizes.length ? product.sizes : ["One Size"];
    const sizeWrap = document.querySelector("#pdSizes");
    let selectedSize = sizes[0];
    if (sizeWrap) {
      sizeWrap.innerHTML = sizes
        .map((s, i) => `<button type="button" class="size-pill ${i === 0 ? "selected" : ""}" data-size="${esc(s)}">${esc(s)}</button>`)
        .join("");
      sizeWrap.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-size]");
        if (!btn) return;
        selectedSize = btn.dataset.size;
        sizeWrap.querySelectorAll(".size-pill").forEach((b) => b.classList.toggle("selected", b === btn));
      });
    }

    const colors = Array.isArray(product.colors) && product.colors.length ? product.colors : [{ name: "Default", hex: "#141414" }];
    const colorWrap = document.querySelector("#pdColors");
    const colorLabel = document.querySelector("#pdColorName");
    let selectedColor = colors[0].name;
    if (colorWrap) {
      colorWrap.innerHTML = colors
        .map(
          (c, i) =>
            `<button type="button" class="swatch ${i === 0 ? "selected" : ""}" style="background:${esc(c.hex)}" data-color="${esc(c.name)}" aria-label="${esc(c.name)}"></button>`
        )
        .join("");
      if (colorLabel) colorLabel.textContent = selectedColor;
      colorWrap.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-color]");
        if (!btn) return;
        selectedColor = btn.dataset.color;
        colorWrap.querySelectorAll(".swatch").forEach((b) => b.classList.toggle("selected", b === btn));
        if (colorLabel) colorLabel.textContent = selectedColor;
      });
    }

    const qtyInput = document.querySelector("#pdQty");
    const maxQty = Math.max(1, stock || 1);
    if (qtyInput) {
      qtyInput.max = String(maxQty);
      qtyInput.disabled = stock === 0;
      qtyInput.addEventListener("change", () => {
        const raw = parseInt(qtyInput.value, 10) || 1;
        if (raw > maxQty && window.TCB && window.TCB.Cart) {
          window.TCB.Cart.toast(`Insufficient Stock! Only ${stock} items are currently available.`);
        }
        qtyInput.value = String(Math.max(1, Math.min(raw, maxQty)));
      });
    }
    document.querySelectorAll("[data-qty-step]").forEach((btn) => {
      btn.disabled = stock === 0;
      btn.addEventListener("click", () => {
        if (!qtyInput || stock === 0) return;
        let val = parseInt(qtyInput.value, 10) || 1;
        const next = val + Number(btn.dataset.qtyStep);
        if (next > maxQty && window.TCB && window.TCB.Cart) {
          window.TCB.Cart.toast(`Insufficient Stock! Only ${stock} items are currently available.`);
        }
        qtyInput.value = String(Math.max(1, Math.min(next, maxQty)));
      });
    });

    const addBtn = document.querySelector("#pdAddToCart");
    const buyBtn = document.querySelector("#pdBuyNow");
    function currentSelection() {
      const raw = parseInt(qtyInput ? qtyInput.value : 1, 10) || 1;
      return { size: selectedSize, color: selectedColor, qty: Math.max(1, Math.min(raw, maxQty)) };
    }
    if (addBtn) {
      addBtn.disabled = stock === 0;
      if (stock === 0) addBtn.textContent = "Out of Stock";
      addBtn.addEventListener("click", () => {
        if (stock === 0) return;
        if (isAdminUser()) {
          const g = adminGuard();
          if (g) g.showWarning(g.MESSAGES.cart);
          return;
        }
        const added = window.TCB.Cart.add(product, currentSelection());
        if (added !== false) {
          window.TCB.Cart.toast(`${product.name} added to cart`);
        }
      });
    }
    if (buyBtn) {
      buyBtn.disabled = stock === 0;
      buyBtn.addEventListener("click", () => {
        if (stock === 0) return;
        if (isAdminUser()) {
          const g = adminGuard();
          if (g) g.showWarning(g.MESSAGES.checkout);
          return;
        }
        const added = window.TCB.Cart.add(product, currentSelection());
        if (added !== false) {
          window.location.href = "cart.html";
        }
      });
    }

    const relatedWrap = document.querySelector("#relatedProducts");
    if (relatedWrap) {
      const related = Store.all.filter((p) => p.category === product.category && p.id !== product.id).slice(0, 4);
      renderInto(relatedWrap, related);
      bindCardEvents(relatedWrap);
    }
  }

  /* ---------- Boot ---------- */
  document.addEventListener("DOMContentLoaded", () => {
    fetchProducts().then(() => {
      initHomeSections();
      initShopPage();
      initProductPage();
      document.dispatchEvent(new CustomEvent("tcb:productsReady", { detail: { count: Store.all.length } }));
      observeReveals(document);
    });
  });

  window.TCB = window.TCB || {};
  window.TCB.Products = {
    getAll: () => Store.all,
    getById: (id) => Store.all.find((p) => p.id === id),
    refresh: () =>
      fetchProducts().then((list) => {
        document.dispatchEvent(new CustomEvent("tcb:productsReady", { detail: { count: list.length } }));
        return list;
      }),
  };
})();
