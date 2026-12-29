import { Router } from "express";
import { getRepos } from "../db.js";
import { adminRequired } from "../middleware.js";

const router = Router();
const VALID_ROLES = new Set(["customer", "admin"]);

function computeUserStats(list) {
  let active = 0;
  let deactivated = 0;
  let customers = 0;
  let admins = 0;
  for (const u of list) {
    if (u.status === "deactivated") {
      deactivated += 1;
    } else {
      active += 1;
      if (u.role === "admin") admins += 1;
      else customers += 1;
    }
  }
  return { total: list.length, active, deactivated, customers, admins };
}

/* GET /api/users — admin only list of registered users with search/role filters */
router.get("/", adminRequired, async (req, res, next) => {
  try {
    let users = await getRepos().users.findAllSafe();
    const stats = computeUserStats(users);

    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    const roleFilter = typeof req.query.role === "string" ? req.query.role.trim().toLowerCase() : "";

    if (VALID_ROLES.has(roleFilter)) {
      users = users.filter((u) => String(u.role || "customer").toLowerCase() === roleFilter);
    }
    if (q) {
      users = users.filter((u) => {
        const hay = [u.id, u.name, u.email, u.phone].join(" ").toLowerCase();
        return hay.includes(q);
      });
    }

    return res.json({ users, stats });
  } catch (err) {
    return next(err);
  }
});

/* PATCH /api/users/:id/role — admin only; prevents self-demotion & last-admin demotion */
router.patch("/:id/role", adminRequired, async (req, res, next) => {
  try {
    const newRole = String((req.body || {}).role || "").trim().toLowerCase();
    if (!VALID_ROLES.has(newRole)) {
      return res.status(400).json({ error: "Invalid role. Allowed values: customer, admin." });
    }
    const actorId = String(req.user._id || req.user.id);
    const repos = getRepos();
    const updated = await repos.users.changeRoleSafe(req.params.id, newRole, actorId);
    const allUsers = await repos.users.findAllSafe();
    return res.json({ user: updated, stats: computeUserStats(allUsers) });
  } catch (err) {
    if (err && err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
});

/* DELETE /api/users/:id — admin only; deletes if no orders, deactivates & anonymizes if orders exist */
router.delete("/:id", adminRequired, async (req, res, next) => {
  try {
    const actorId = String(req.user._id || req.user.id);
    const repos = getRepos();
    const result = await repos.users.deleteOrDeactivateSafe(req.params.id, actorId);
    const allUsers = await repos.users.findAllSafe();
    return res.json({ ...result, stats: computeUserStats(allUsers) });
  } catch (err) {
    if (err && err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
});

export default router;
