import mongoose from 'mongoose';

const chunk = new mongoose.Schema({
  start: Number, end: Number, chunkId: String, tokens: [String], vector: [Number],
}, { _id: false });

const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'User' },
  neighborhoodId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Neighborhood' },
  fileHash: { type: String, immutable: true }, title: String, source: String, license: String, synthetic: Boolean, publishedAt: Date,
  text: { type: String, required: true, immutable: true },
  revision: { type: String, required: true, immutable: true },
  model: String, chunks: [chunk], indexHash: String, indexedAt: Date,
  status: { type: String, enum: ['pending', 'ready', 'failed'], default: 'pending' },
}, { timestamps: true });
schema.index({ userId: 1, revision: 1 }, { unique: true });
schema.index({ userId: 1, neighborhoodId: 1, status: 1, model: 1 });
export const ResearchDocument = mongoose.model('ResearchDocument', schema);
