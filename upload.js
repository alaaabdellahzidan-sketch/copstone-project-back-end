// File uploads (payment screenshot + teacher photo).
// Files get a random name; we never use the name the user sent.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const UPLOADS = path.join(__dirname, '..', '..', 'uploads');
const DIRS = { proof: path.join(UPLOADS, 'proofs'), photo: path.join(UPLOADS, 'photos') };
Object.values(DIRS).forEach((d) => fs.mkdirSync(d, { recursive: true }));

const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, file.fieldname === 'proof' ? DIRS.proof : DIRS.photo),
  filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + EXT[file.mimetype]),
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 2 }, // 5 MB (the photo gets a 2 MB check in the route)
  fileFilter: (req, file, cb) => {
    if (!EXT[file.mimetype]) {
      const err = new Error('Only JPG, PNG, WEBP or GIF images are allowed');
      err.code = 'BAD_FILE_TYPE';
      return cb(err);
    }
    cb(null, true);
  },
});

// For routes that accept an optional payment screenshot and/or a photo.
const proofAndPhoto = upload.fields([{ name: 'proof', maxCount: 1 }, { name: 'photo', maxCount: 1 }]);
const photoOnly = upload.single('photo');

// Delete uploaded files again when the request fails (so we do not keep junk).
const removeUploaded = (files) => {
  const list = !files ? [] : Array.isArray(files) ? files : Object.values(files).flat();
  list.forEach((f) => fs.unlink(f.path, () => {}));
};

module.exports = { proofAndPhoto, photoOnly, removeUploaded, DIRS, UPLOADS };
