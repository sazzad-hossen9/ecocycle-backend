import mongoose, { Types } from "mongoose";
import { escapeRegex } from "../../lib/pagination.ts";
import type { Role } from "../../lib/roles.ts";
import { UserModel, type IUser } from "./user.model.ts";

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

const findByIdAndRole = async (
  id: string,
  role: Role
): Promise<IUser | null> => {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return UserModel.findOne({ _id: id, role }).lean<IUser>().exec();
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

const listOperatorsPaginated = async (params: {
  search?: string;
  isActive?: boolean;
  sortBy: string;
  sortOrder: 1 | -1;
  skip: number;
  limit: number;
}): Promise<{ items: IUser[]; totalItems: number }> => {
  const filter: Record<string, unknown> = { role: "OPERATOR" };
  if (params.isActive !== undefined) {
    filter.isActive = params.isActive;
  }
  if (params.search) {
    const rx = { $regex: escapeRegex(params.search), $options: "i" };
    filter.$or = [{ name: rx }, { email: rx }, { phone: rx }];
  }

  const [items, totalItems] = await Promise.all([
    UserModel.find(filter)
      .sort({ [params.sortBy]: params.sortOrder, _id: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean<IUser[]>()
      .exec(),
    UserModel.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
};

const updateOperatorById = async (
  id: string,
  updates: {
    name?: string;
    phone?: string | null;
    image?: string | null;
    isActive?: boolean;
  }
): Promise<IUser | null> => {
  if (!Types.ObjectId.isValid(id)) {
    return null;
  }
  return UserModel.findOneAndUpdate(
    { _id: id, role: "OPERATOR" },
    { $set: updates },
    { returnDocument: "after", runValidators: true }
  )
    .lean<IUser>()
    .exec();
};

const deleteOperatorWithAuthRecords = async (id: string): Promise<boolean> => {
  if (!Types.ObjectId.isValid(id)) {
    return false;
  }
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("Database connection is not available.");
  }

  const oid = new Types.ObjectId(id);
  const client = mongoose.connection.getClient();
  const session = client.startSession();
  try {
    let deleted = false;
    await session.withTransaction(async () => {
      const removed = await db
        .collection("user")
        .deleteOne({ _id: oid, role: "OPERATOR" }, { session });
      if (removed.deletedCount === 1) {
        await db.collection("session").deleteMany({ userId: oid }, { session });
        await db.collection("account").deleteMany({ userId: oid }, { session });
        deleted = true;
      }
    });
    return deleted;
  } finally {
    await session.endSession();
  }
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
  findByIdAndRole,
  findByEmail,
  updateProfileById,
  listByRole,
  listOperatorsPaginated,
  updateOperatorById,
  deleteOperatorWithAuthRecords,
  setRoleDirect,
  setActiveStatus,
};
