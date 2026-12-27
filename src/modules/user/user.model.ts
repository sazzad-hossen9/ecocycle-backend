import mongoose, { type Types } from "mongoose";
import { ROLES, type Role } from "../../lib/roles.ts";

export interface IUser {
  _id: Types.ObjectId;
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null;
  phone?: string | null;
  role: Role;
  isActive: boolean;
  banned?: boolean | null;
  banReason?: string | null;
  banExpires?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new mongoose.Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    emailVerified: { type: Boolean, default: false },
    image: { type: String, default: null },
    phone: { type: String, default: null, trim: true },
    role: { type: String, enum: ROLES, required: true, default: "CUSTOMER" },
    isActive: { type: Boolean, required: true, default: true },
    banned: { type: Boolean, default: false },
    banReason: { type: String, default: null },
    banExpires: { type: Date, default: null },
  },
  {
    // Better Auth MongoDB adapter stores users in the singular "user" collection.
    collection: "user",
    timestamps: true,
    strict: false,
  }
);

userSchema.index({ role: 1, isActive: 1 });

export const UserModel =
  (mongoose.models.User as mongoose.Model<IUser> | undefined) ??
  mongoose.model<IUser>("User", userSchema);
