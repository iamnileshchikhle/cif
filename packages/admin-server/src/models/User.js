import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['admin', 'viewer'], default: 'viewer' },
    lastLoginAt: { type: Date }
  },
  { timestamps: true }
);

export const User = mongoose.model('User', userSchema);
