import { Types } from "mongoose";
import { UserModel, type IUser } from "./user.model.ts";
import type { Role } from "../../lib/roles.ts";

export interface PublicUserDTO {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  image: string | null;
  role: Role;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export function toPublicUser(user: IUser): PublicUserDTO {
  return {
    id: user._id.toHexString(),
    name: user.name,
    email: user.email,
    phone: user.phone ?? null,
    image: user.image ?? null,
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

const findById = async (id: string): Promise<IUser | null> => {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return UserModel.findById(id).lean<IUser>().exec();
};

const findByEmail = async (email: string): Promise<IUser | null> => {
  return UserModel.findOne({ email: email.trim().toLowerCase() })
    .lean<IUser>()
    .exec();
};

const updateProfileById = async (
  id: string,
  updates: { name?: string; phone?: string | null; image?: string | null }
): Promise<IUser | null> => {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return UserModel.findByIdAndUpdate(
    id,
    { $set: updates },
    { returnDocument: "after", runValidators: true }
  )
    .lean<IUser>()
    .exec();
};

const listByRole = async (role: Role): Promise<IUser[]> => {
  return UserModel.find({ role })
    .sort({ createdAt: -1 })
    .lean<IUser[]>()
    .exec();
};

const setRoleDirect = async (id: string, role: Role): Promise<IUser | null> => {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return UserModel.findByIdAndUpdate(
    id,
    { $set: { role } },
    { returnDocument: "after" }
  )
    .lean<IUser>()
    .exec();
};

const setActiveStatus = async (
  id: string,
  isActive: boolean
): Promise<IUser | null> => {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return UserModel.findByIdAndUpdate(
    id,
    { $set: { isActive } },
    { returnDocument: "after" }
  )
    .lean<IUser>()
    .exec();
};

export default {
  findById,
  findByEmail,
  updateProfileById,
  listByRole,
  setRoleDirect,
  setActiveStatus,
};
