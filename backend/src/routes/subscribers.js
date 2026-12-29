import { Router } from "express";
import { getRepos } from "../db.js";
import { adminRequired } from "../middleware.js";

const router = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* POST /api/subscribers — sign up for the newsletter */
router.post("/", async (req, res, next) => {
  try {
    const raw = (req.body || {}).email;
    const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }
    const result = await getRepos().subscribers.create(email);
    const { created, ...subscriber } = result || { email, joined: new Date().toISOString() };
    return res.status(created ? 201 : 200).json(subscriber);
  } catch (err) {
    return next(err);
  }
});

/* GET /api/subscribers — admin only */
router.get("/", adminRequired, async (_req, res, next) => {
  try {
    const subs = await getRepos().subscribers.findAll();
    return res.json(subs);
  } catch (err) {
    return next(err);
  }
});

export default router;
