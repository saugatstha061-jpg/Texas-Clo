import bcrypt from "bcryptjs";
import { Router } from "express";
import { getRepos } from "../db.js";
import {
  authRequired,
  clearSessionCookie,
  resolveAuthenticatedUser,
  setSessionCookie,
  signToken,
} from "../middleware.js";

const router = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_REGISTRATION_DOMAINS = new Set(["gmail.com", "outlook.com"]);

const EMAIL_ERRORS = {
  invalidFormat: "Please enter a valid email address.",
  unsupportedDomain:
    "Invalid Email! Only Gmail (@gmail.com) and Outlook (@outlook.com) email addresses are allowed to register.",
  duplicate: "This email address is already registered. Please log in or use another email.",
};

function validateRegistrationEmail(rawEmail) {
  const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email)) {
    return { ok: false, error: EMAIL_ERRORS.invalidFormat };
  }
  const parts = email.split("@");
  if (parts.length !== 2 || !parts[0] || !ALLOWED_REGISTRATION_DOMAINS.has(parts[1])) {
    return { ok: false, error: EMAIL_ERRORS.unsupportedDomain };
  }
  return { ok: true, email };
}

function publicUser(u) {
  return {
    id: String(u._id || u.id || ""),
    name: u.name,
    email: u.email,
    phone: u.phone || "",
    role: u.role,
    status: u.status || "active",
    joined: u.joined,
  };
}

/* GET /api/auth/me — verifies active session cookie or Bearer token */
router.get("/me", authRequired, (req, res) => {
  return res.json({ user: publicUser(req.user) });
});

/* POST /api/auth/register — always assigns role "customer", ignores client-supplied role */
router.post("/register", async (req, res, next) => {
  try {
    const body = req.body || {};
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const emailCheck = validateRegistrationEmail(body.email);
    const phone = typeof body.phone === "string" ? body.phone.trim().slice(0, 32) : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (name.length < 2) {
      return res.status(400).json({ error: "Enter your full name.", field: "name" });
    }
    if (!emailCheck.ok) {
      return res.status(400).json({ error: emailCheck.error, field: "email" });
    }
    const email = emailCheck.email;
    if (password.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters.", field: "password" });
    }

    const users = getRepos().users;
    const existing = await users.findByEmail(email);
    if (existing) {
      return res.status(409).json({ error: EMAIL_ERRORS.duplicate, field: "email" });
    }

    const hash = await bcrypt.hash(password, 10);
    const user = await users.create({ name, email, phone, password: hash, role: "customer", status: "active" });
    const token = signToken(user);
    setSessionCookie(res, req, token);
    return res.status(201).json({ token, user: publicUser(user) });
  } catch (err) {
    if (err && err.code === "DUPLICATE") {
      return res.status(409).json({ error: EMAIL_ERRORS.duplicate, field: "email" });
    }
    return next(err);
  }
});

/* POST /api/auth/login — authenticates user, sets HTTP-only cookie + returns token */
router.post("/login", async (req, res, next) => {
  try {
    const body = req.body || {};
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ error: "Enter a valid email address.", field: "email" });
    }
    if (!password) {
      return res.status(400).json({ error: "Enter your password.", field: "password" });
    }

    const user = await getRepos().users.findByEmail(email);
    if (!user) {
      return res.status(401).json({ error: "Invalid email or password." });
    }
    if (user.status === "deactivated") {
      return res.status(403).json({ error: "This account has been deactivated." });
    }
    const ok = await bcrypt.compare(password, user.password || "");
    if (!ok) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    const token = signToken(user);
    setSessionCookie(res, req, token);
    return res.json({ token, user: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

/* POST /api/auth/logout — invalidates session server-side & clears HTTP-only cookie */
router.post("/logout", async (req, res, next) => {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (user) {
      await getRepos().users.incrementTokenVersion(String(user._id || user.id));
    }
    clearSessionCookie(res, req);
    return res.json({ ok: true });
  } catch (err) {
    clearSessionCookie(res, req);
    return next(err);
  }
});

export default router;
