/* ==========================================================================
   main.js — shared site behaviour: header, mobile nav, search, newsletter,
   scroll reveal, smooth scroll. Loaded on every page.
   ========================================================================== */

(function () {
  "use strict";

  /* ---------- Sticky header shadow on scroll ---------- */
  const header = document.querySelector(".site-header");
  if (header) {
    const onScroll = () => header.classList.toggle("scrolled", window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  /* ---------- Mobile menu toggle ---------- */
  const mobileToggle = document.querySelector(".mobile-toggle");
  const mobileMenu = document.querySelector(".mobile-menu");
  if (mobileToggle && mobileMenu) {
    mobileToggle.addEventListener("click", () => {
      const open = mobileMenu.classList.toggle("open");
      mobileToggle.classList.toggle("open", open);
      mobileToggle.setAttribute("aria-expanded", String(open));
    });
  }

  /* ---------- Search box toggle ---------- */
  const searchToggle = document.querySelector(".search-toggle");
  const searchBox = document.querySelector(".search-box");
  if (searchToggle && searchBox) {
    searchToggle.addEventListener("click", () => {
      const open = searchBox.classList.toggle("open");
      if (open) {
        const input = searchBox.querySelector("input");
        if (input) setTimeout(() => input.focus(), 150);
      }
    });
    const searchForm = searchBox.querySelector("form");
    if (searchForm) {
      searchForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const q = searchForm.querySelector("input").value.trim();
        window.location.href = "shop.html" + (q ? "?q=" + encodeURIComponent(q) : "");
      });
    }
  }

  /* ---------- Admin browse-only indicator & cart/checkout link guard ---------- */
  function showAdminBrowseBar() {
    const g = window.TCB && window.TCB.AdminGuard;
    if (!g || !g.isAdmin()) return;
    if (document.getElementById("adminBrowseBar")) return;
    if (document.querySelector("#cartItemsBody") || document.querySelector("#checkoutBtn")) return;
    const siteHeader = document.querySelector(".site-header");
    if (!siteHeader) return;
    const bar = document.createElement("div");
    bar.id = "adminBrowseBar";
    bar.className = "admin-browse-bar";
    bar.setAttribute("role", "status");
    bar.innerHTML =
      '<span><strong>Administrator Mode:</strong> You can browse all products normally, but admin accounts cannot add items to the cart or make purchases.</span>' +
      '<a href="admin.html" class="admin-browse-return">&larr; Return to Admin Dashboard</a>';
    siteHeader.insertAdjacentElement("afterend", bar);
  }

  document.addEventListener("DOMContentLoaded", showAdminBrowseBar);
  document.addEventListener("tcb:adminDetected", showAdminBrowseBar);

  document.addEventListener("click", (e) => {
    const g = window.TCB && window.TCB.AdminGuard;
    if (!g || !g.isAdmin()) return;
    const link = e.target.closest("a[href]");
    if (!link) return;
    const href = String(link.getAttribute("href") || "").trim().toLowerCase();
    if (!href || href.startsWith("#") || href.startsWith("admin") || href.startsWith("login")) return;
    if (/(^|\/)cart(\.html)?([?#]|$)/.test(href)) {
      e.preventDefault();
      g.showWarning(g.MESSAGES.checkout);
    }
  });

  /* ---------- Scroll-reveal for elements marked .reveal ---------- */
  const revealEls = document.querySelectorAll(".reveal");
  if (revealEls.length && "IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("in-view");
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.14, rootMargin: "0px 0px -40px 0px" }
    );
    revealEls.forEach((el) => io.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add("in-view"));
  }

  /* ---------- Newsletter form (collects subscribers for the admin dashboard) ---------- */
  const NEWSLETTER_KEY = "tcb_newsletter";
  function readSubscribers() {
    try { return JSON.parse(localStorage.getItem(NEWSLETTER_KEY)) || []; } catch (e) { return []; }
  }
  function saveLocalSubscriber(email) {
    const subs = readSubscribers();
    if (!subs.some((s) => s.email === email)) {
      subs.push({ email, joined: new Date().toISOString() });
      localStorage.setItem(NEWSLETTER_KEY, JSON.stringify(subs));
    }
  }

  const newsletterForm = document.querySelector(".newsletter-form");
  if (newsletterForm) {
    newsletterForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = newsletterForm.querySelector("input[type='email']");
      const submitBtn = newsletterForm.querySelector("button[type='submit']");
      const msg = document.querySelector(".newsletter-msg");
      const raw = input ? input.value.trim() : "";

      if (!raw || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
        if (msg) { msg.textContent = "Please enter a valid email address."; msg.style.color = "#e08a7a"; }
        return;
      }
      const email = raw.toLowerCase();

      if (submitBtn) submitBtn.disabled = true;
      try {
        if (window.TCB && window.TCB.Api) {
          await window.TCB.Api.subscribe(email);
          saveLocalSubscriber(email);
          if (msg) {
            msg.textContent = "Thank you — you're on the list.";
            msg.style.color = "";
          }
          newsletterForm.reset();
          return;
        }
      } catch (err) {
        if (err && err.status >= 400 && err.status < 500) {
          if (msg) { msg.textContent = err.message; msg.style.color = "#e08a7a"; }
          return;
        }
        /* Backend unreachable — store locally for offline demo */
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }

      saveLocalSubscriber(email);
      if (msg) {
        msg.textContent = "Thank you — you're on the list (saved locally).";
        msg.style.color = "";
      }
      newsletterForm.reset();
    });
  }

  /* ---------- Smooth scroll for on-page anchor links ---------- */
  document.querySelectorAll('a[href^="#"]').forEach((link) => {
    const targetId = link.getAttribute("href");
    if (targetId.length < 2) return;
    link.addEventListener("click", (e) => {
      const target = document.querySelector(targetId);
      if (target) {
        e.preventDefault();
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });

  /* ---------- Utility helpers shared across pages ---------- */
  window.TCB = window.TCB || {};
  window.TCB.escapeHtml = function (str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  };
  window.TCB.formatPrice = function (n) {
    const num = Number(n);
    const rounded = Number.isFinite(num) ? Math.round(num) : 0;
    return "Rs " + rounded.toLocaleString("en-IN");
  };
  window.TCB.starsMarkup = function (rating) {
    const full = Math.round(Number(rating) || 0);
    let html = "";
    for (let i = 0; i < 5; i++) {
      html += `<svg class="${i < full ? "" : "empty"}" viewBox="0 0 20 20"><path d="M10 1.5l2.6 5.6 6.1.6-4.6 4.2 1.3 6-5.4-3.1-5.4 3.1 1.3-6L1.3 7.7l6.1-.6L10 1.5z"/></svg>`;
    }
    return `<span class="stars">${html}</span>`;
  };
  window.TCB.PLACEHOLDER_IMG = "images/placeholder-product.svg";
  window.TCB.PLACEHOLDER_BANNER = "images/placeholder-banner.svg";

  window.TCB.getEffectivePrice = function (p) {
    const price = Math.max(0, Number(p && p.price) || 0);
    const disc = Number(p && p.discountPrice) || 0;
    return disc > 0 && disc < price ? disc : price;
  };
  window.TCB.getComparePrice = function (p) {
    const price = Math.max(0, Number(p && p.price) || 0);
    const disc = Number(p && p.discountPrice) || 0;
    if (disc > 0 && disc < price) return price;
    const oldPrice = Math.max(0, Number(p && p.oldPrice) || 0);
    return oldPrice > price ? oldPrice : 0;
  };
  window.TCB.getDiscountPct = function (p) {
    const now = window.TCB.getEffectivePrice(p);
    const cmp = window.TCB.getComparePrice(p);
    if (cmp > now && cmp > 0) return Math.round(100 - (now / cmp) * 100);
    return 0;
  };
  window.TCB.productImage = function (p) {
    if (p && Array.isArray(p.images)) {
      const valid = p.images.find((u) => typeof u === "string" && u.trim());
      if (valid) return valid.trim();
    }
    return window.TCB.PLACEHOLDER_IMG;
  };

  /* Global capture-phase fallback for broken product / site images */
  document.addEventListener(
    "error",
    function (e) {
      const target = e.target;
      if (!target || target.tagName !== "IMG") return;
      if (target.dataset.fallbackApplied === "1" || target.dataset.noFallback === "1") return;
      const isBanner =
        target.hasAttribute("data-site-image") ||
        Boolean(target.closest(".site-promo-banner, .hero-figure, .auth-visual"));
      target.dataset.fallbackApplied = "1";
      target.src = isBanner ? window.TCB.PLACEHOLDER_BANNER : window.TCB.PLACEHOLDER_IMG;
    },
    true
  );

  window.TCB.starMark = `<span class="star-mark"><svg viewBox="0 0 20 20"><path d="M10 0l2.9 6.6 7.1.7-5.4 4.9 1.6 7-6.2-3.6L3.8 19.2l1.6-7L0 7.3l7.1-.7L10 0z"/></svg></span>`;
})();
