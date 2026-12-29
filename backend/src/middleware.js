import jwt from "jsonwebtoken";
import { getRepos } from "./db.js";

export const SESSION_COOKIE_NAME = "tcb_session_token";
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export const ADMIN_SHOPPING_MESSAGES = {
  cart: "Purchase Restricted! Admin accounts can browse the shop but cannot purchase products. Please log in with a customer account to buy.",
  checkout:
    "Purchase Restricted! Admin accounts can browse the shop but cannot purchase products. Please log in with a customer account to buy.",
};

function getJwtSecret() {
  return process.env.JWT_SECRET || "change-me-dev-secret";
}

function parseCookies(cookieHeader) {
  const out = {};
  const raw = String(cookieHeader || "");
  if (!raw) return out;
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isSecureRequest(req) {
  if (!req) return false;
  if (req.secure) return true;
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  return proto === "https";
}

export function extractToken(req) {
  const cookies = parseCookies(req && req.headers ? req.headers.cookie : "");
  if (cookies[SESSION_COOKIE_NAME]) return cookies[SESSION_COOKIE_NAME];

  const header = (req && req.headers && req.headers.authorization) || "";
  if (header.startsWith("Bearer ")) {
    const t = header.slice(7).trim();
    if (t) return t;
  }
  return null;
}

export function signToken(user) {
  return jwt.sign(
    {
      sub: String(user._id || user.id),
      email: user.email,
      role: user.role,
      tv: Number(user.tokenVersion) || 0,
    },
    getJwtSecret(),
    { expiresIn: "7d" }
  );
}

export function setSessionCookie(res, req, token) {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(req),
    path: "/",
    maxAge: SESSION_MAX_AGE_MS,
  });
}

export function clearSessionCookie(res, req) {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(req),
    path: "/",
  });
}

export async function resolveAuthenticatedUser(req) {
  const token = extractToken(req);
  if (!token) return null;
  try {
    const payload = jwt.verify(token, getJwtSecret());
    const user = await getRepos().users.findById(payload.sub);
    if (!user) return null;
    if (user.status === "deactivated") return null;
    if (Number(payload.tv || 0) !== Number(user.tokenVersion || 0)) return null;
    return user;
  } catch {
    return null;
  }
}

export async function authRequired(req, res, next) {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) return res.status(401).json({ error: "Authentication required." });
    req.user = user;
    return next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired session." });
  }
}

export async function adminRequired(req, res, next) {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) return res.status(401).json({ error: "Authentication required." });
    if (user.role !== "admin") return res.status(403).json({ error: "Admin access required." });
    req.user = user;
    return next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired session." });
  }
}

export function blockAdminShopping(messageKey = "checkout") {
  return async (req, res, next) => {
    try {
      const user = await resolveAuthenticatedUser(req);
      if (user && user.role === "admin") {
        const message = ADMIN_SHOPPING_MESSAGES[messageKey] || ADMIN_SHOPPING_MESSAGES.checkout;
        return res.status(403).json({ error: message, code: "ADMIN_SHOPPING_RESTRICTED" });
      }
      req.user = user || null;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}
