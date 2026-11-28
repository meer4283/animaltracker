const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const env = require('../config/env');
const { badRequest } = require('../lib/errors');

const UPLOAD_ROOT = path.resolve(env.UPLOAD_DIR);
const ALLOWED = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic' };

const storage = multer.diskStorage({
  destination(req, _file, cb) {
    // uploads/animals/<animalId>/
    const dir = path.join(UPLOAD_ROOT, 'animals', String(req.animal.id));
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename(_req, file, cb) {
    cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ALLOWED[file.mimetype]}`);
  },
});

const imageUpload = multer({
  storage,
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
  fileFilter(_req, file, cb) {
    if (!ALLOWED[file.mimetype]) return cb(badRequest('Only JPEG, PNG, WEBP or HEIC images are allowed'));
    return cb(null, true);
  },
});

/** Public URL for a file stored under UPLOAD_ROOT. */
const publicUrl = (absPath) =>
  `${env.PUBLIC_BASE_URL}/uploads/${path.relative(UPLOAD_ROOT, absPath).split(path.sep).join('/')}`;

/** Absolute path on disk for a public upload URL (used by the AI photo analyzer). */
const pathFromUrl = (url) => {
  const rel = url.split('/uploads/')[1];
  if (!rel) return null;
  const abs = path.resolve(UPLOAD_ROOT, rel);
  return abs.startsWith(UPLOAD_ROOT) ? abs : null;
};

module.exports = { imageUpload, publicUrl, pathFromUrl, UPLOAD_ROOT };
