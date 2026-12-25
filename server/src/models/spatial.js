import mongoose from 'mongoose';
import { point } from '../utils/geo.js';

const location = new mongoose.Schema({
  type: { type: String, enum: ['Point'], required: true },
  coordinates: { type: [Number], required: true, validate: (v) =>
    v.length === 2 && Math.abs(v[0]) <= 180 && Math.abs(v[1]) <= 90 },
}, { _id: false });

export function spatial(schema) {
  schema.add({ location });
  schema.index({ location: '2dsphere' });
  schema.pre('validate', function () {
    this.location = point(this.lat, this.lng);
  });
}
