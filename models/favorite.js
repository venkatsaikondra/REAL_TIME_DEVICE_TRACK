
const mongoose = require('mongoose');
const crypto = require('crypto');

// generate a short id (hex) for shareable links. Uses crypto to avoid ESM-only nanoid issues.
function generateShareId(size = 8) {
  return crypto.randomBytes(Math.ceil(size / 2)).toString('hex').slice(0, size);
}

const favSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true },
  latitude: { type: Number, required: true },
  longitude: { type: Number, required: true },
  tags: [String],
  shareId: { type: String, default: () => generateShareId(8), index: true },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Favorite', favSchema);
