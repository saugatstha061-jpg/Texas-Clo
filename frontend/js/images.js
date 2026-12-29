/* ==========================================================================
   images.js — dynamically loads managed site images from /api/images
   (falling back to data/site-images.json if the API is unreachable) and
   populates hero, banners, category cards, login visual, and gallery slots.
   ========================================================================== */

(function () {
  "use strict";

  var DATA_URL = "data/site-images.json";

  function esc(str) {
    if (window.TCB && window.TCB.escapeHtml) return window.TCB.escapeHtml(str);
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function isSafeUrl(url) {
    var s = String(url || "").trim();
    if (!s) return false;
    if (/^\/?uploads\/[^\s<>"]+$/i.test(s) || /^\.\/uploads\/[^\s<>"]+$/i.test(s)) {
      return !s.includes("..");
    }
    try {
      var u = new URL(s);
      return u.protocol === "https:" || u.protocol === "http:";
    } catch (e) {
      return false;
    }
  }

  function fetchFallback() {
    return fetch(DATA_URL)
      .then(function (res) {
        if (!res.ok) return [];
        return res.json();
      })
      .catch(function () { return []; });
  }

  function fetchImages() {
    if (window.TCB && window.TCB.Api && typeof window.TCB.Api.getSiteImages === "function") {
      return window.TCB.Api.getSiteImages().catch(function () {
        return fetchFallback();
      });
    }
    return fetchFallback();
  }

  function latestByCategory(list) {
    var map = {};
    list.forEach(function (item) {
      if (!item || !item.category || !isSafeUrl(item.url)) return;
      var key = String(item.category).toLowerCase();
      if (!map[key]) {
        map[key] = item;
        return;
      }
      var curTime = Date.parse(map[key].updatedAt || map[key].createdAt || 0) || 0;
      var nextTime = Date.parse(item.updatedAt || item.createdAt || 0) || 0;
      if (nextTime >= curTime) map[key] = item;
    });
    return map;
  }

  function groupByCategory(list) {
    var map = {};
    list.forEach(function (item) {
      if (!item || !item.category || !isSafeUrl(item.url)) return;
      var key = String(item.category).toLowerCase();
      if (!map[key]) map[key] = [];
      map[key].push(item);
    });
    return map;
  }

    function applySlotImages(byCat) {
    document.querySelectorAll("img[data-site-image]").forEach(function (img) {
      var slot = String(img.getAttribute("data-site-image") || "").toLowerCase();
      var item = byCat[slot];
      var fallback = (window.TCB && window.TCB.PLACEHOLDER_BANNER) || "images/placeholder-banner.svg";
      if (!item) {
        img.classList.remove("site-img-loading", "site-img-missing");
        img.classList.add("site-img-ready");
        img.dataset.fallbackApplied = "1";
        img.src = fallback;
        return;
      }
      img.classList.remove("site-img-missing");
      img.classList.add("site-img-loading");
      img.onload = function () {
        img.classList.remove("site-img-loading", "site-img-missing");
        img.classList.add("site-img-ready");
      };
      img.onerror = function () {
        if (img.dataset.fallbackApplied === "1") return;
        img.dataset.fallbackApplied = "1";
        img.classList.remove("site-img-loading", "site-img-missing");
        img.classList.add("site-img-ready");
        img.src = fallback;
      };
      img.alt = item.title || item.description || img.alt || "";
      img.src = item.url;
    });
  }

  function renderBanners(grouped) {
    var section = document.querySelector("[data-site-banner-section]");
    if (!section) return;
    var list = grouped.banner || [];
    if (!list.length) {
      section.hidden = true;
      return;
    }
    var target = section.querySelector("[data-site-banner-list]") || section;
    target.innerHTML = list
      .map(function (item) {
        return (
          '<article class="site-promo-banner">' +
            '<img src="' + esc(item.url) + '" alt="' + esc(item.title || "Promotional banner") + '" loading="lazy">' +
            '<div class="site-promo-copy">' +
              (item.title ? "<h3>" + esc(item.title) + "</h3>" : "") +
              (item.description ? "<p>" + esc(item.description) + "</p>" : "") +
            "</div>" +
          "</article>"
        );
      })
      .join("");
    section.hidden = false;
  }

  function renderGallery(grouped) {
    var section = document.querySelector("[data-site-gallery-section]");
    if (!section) return;
    var list = grouped.gallery || [];
    if (!list.length) {
      section.hidden = true;
      return;
    }
    var target = section.querySelector("[data-site-gallery-grid]") || section;
    target.innerHTML = list
      .map(function (item) {
        return (
          '<figure class="site-gallery-card">' +
            '<img src="' + esc(item.url) + '" alt="' + esc(item.title || "Gallery image") + '" loading="lazy">' +
            ((item.title || item.description)
              ? '<figcaption>' +
                  (item.title ? "<strong>" + esc(item.title) + "</strong>" : "") +
                  (item.description ? "<span>" + esc(item.description) + "</span>" : "") +
                "</figcaption>"
              : "") +
          "</figure>"
        );
      })
      .join("");
    section.hidden = false;
  }

  function loadAndApply() {
    return fetchImages().then(function (data) {
      var list = Array.isArray(data) ? data : [];
      var latest = latestByCategory(list);
      var grouped = groupByCategory(list);
      applySlotImages(latest);
      renderBanners(grouped);
      renderGallery(grouped);
      document.dispatchEvent(new CustomEvent("tcb:siteImagesReady", { detail: { count: list.length } }));
    });
  }

  document.addEventListener("DOMContentLoaded", loadAndApply);

  window.TCB = window.TCB || {};
  window.TCB.SiteImages = { refresh: loadAndApply };
})();
