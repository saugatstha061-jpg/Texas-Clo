import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Router } from "express";
import { adminRequired } from "../middleware.js";

const router = Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOADS_DIR = path.resolve(__dirname, "..", "..", "..", "frontend", "uploads");
const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

const DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$/;

const EXT_BY_MIME = {
  jpeg: "jpg",
  jpg: "jpg",
  png: "png",
  webp: "webp",
  gif: "gif",
};

function matchesSignature(mime, buf) {
  if (!buf || buf.length < 12) return false;
  if (mime === "jpeg" || mime === "jpg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === "png") {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === "gif") {
    const header = buf.subarray(0, 6).toString("ascii");
    return header === "GIF87a" || header === "GIF89a";
  }
  if (mime === "webp") {
    return (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

/* POST /api/uploads — admin only; stores uploaded product image in frontend/uploads/ */
router.post("/", adminRequired, (req, res, next) => {
  try {
    const body = req.body || {};
    const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl.trim() : "";
    if (!dataUrl) {
      return res.status(400).json({ error: "No image data provided." });
    }

    const match = DATA_URL_RE.exec(dataUrl);
    if (!match) {
      return res.status(400).json({
        error: "Unsupported image format. Please upload a PNG, JPG, WebP, or GIF image.",
      });
    }

    const mime = match[1].toLowerCase();
    const base64 = match[2].replace(/\s+/g, "");
    const buf = Buffer.from(base64, "base64");

    if (!buf.length) {
      return res.status(400).json({ error: "Uploaded image file is empty." });
    }
    if (buf.length > MAX_BYTES) {
      return res.status(413).json({ error: "Image is too large. Maximum size is 5 MB." });
    }
    if (!matchesSignature(mime, buf)) {
      return res.status(400).json({
        error: "File content does not match the selected image format.",
      });
    }

    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    const ext = EXT_BY_MIME[mime] || "jpg";
    const filename = `prod-${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}.${ext}`;
    const destPath = path.join(UPLOADS_DIR, filename);

    fs.writeFileSync(destPath, buf);

    return res.status(201).json({
      url: `uploads/${filename}`,
      filename,
      size: buf.length,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
