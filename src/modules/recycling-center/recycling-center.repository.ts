import { Types } from "mongoose";
import { escapeRegex } from "../../lib/pagination.ts";
import {
  RecyclingCenterModel,
  type IRecyclingCenter,
} from "./recycling-center.model.ts";

export interface RecyclingCenterDTO {
  id: string;
  name: string;
  city: string;
  address: string;
  acceptedCategoryIds: string[];
  contactPhone: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicRecyclingCenterDTO {
  id: string;
  name: string;
  city: string;
  address: string;
  acceptedCategoryIds: string[];
}

export function toRecyclingCenterDTO(
  center: IRecyclingCenter
): RecyclingCenterDTO {
  return {
    id: center._id.toHexString(),
    name: center.name,
    city: center.city,
    address: center.address,
    acceptedCategoryIds: center.acceptedCategoryIds.map((id) =>
      id.toHexString()
    ),
    contactPhone: center.contactPhone ?? null,
    isActive: center.isActive,
    createdAt: center.createdAt,
    updatedAt: center.updatedAt,
  };
}

export function toPublicRecyclingCenterDTO(
  center: IRecyclingCenter
): PublicRecyclingCenterDTO {
  return {
    id: center._id.toHexString(),
    name: center.name,
    city: center.city,
    address: center.address,
    acceptedCategoryIds: center.acceptedCategoryIds.map((id) =>
      id.toHexString()
    ),
  };
}

const findPublicActive = async (): Promise<IRecyclingCenter[]> =>
  RecyclingCenterModel.find({ isActive: true })
    .sort({ city: 1, name: 1 })
    .lean<IRecyclingCenter[]>()
    .exec();

const findById = async (id: string): Promise<IRecyclingCenter | null> => {
  if (!Types.ObjectId.isValid(id)) return null;
  return RecyclingCenterModel.findById(id).lean<IRecyclingCenter>().exec();
};

const findDuplicate = async (
  name: string,
  city: string,
  excludeId?: string
): Promise<IRecyclingCenter | null> => {
  const filter: Record<string, unknown> = {
    name: { $regex: `^${escapeRegex(name)}$`, $options: "i" },
    city: { $regex: `^${escapeRegex(city)}$`, $options: "i" },
  };
  if (excludeId && Types.ObjectId.isValid(excludeId)) {
    filter._id = { $ne: new Types.ObjectId(excludeId) };
  }
  return RecyclingCenterModel.findOne(filter).lean<IRecyclingCenter>().exec();
};

const listAdmin = async (params: {
  search?: string;
  isActive?: boolean;
  sortBy: string;
  sortOrder: 1 | -1;
  skip: number;
  limit: number;
}): Promise<{ items: IRecyclingCenter[]; totalItems: number }> => {
  const filter: Record<string, unknown> = {};
  if (params.isActive !== undefined) filter.isActive = params.isActive;
  if (params.search) {
    const rx = { $regex: escapeRegex(params.search), $options: "i" };
    filter.$or = [{ name: rx }, { city: rx }, { address: rx }];
  }

  const [items, totalItems] = await Promise.all([
    RecyclingCenterModel.find(filter)
      .sort({ [params.sortBy]: params.sortOrder, _id: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean<IRecyclingCenter[]>()
      .exec(),
    RecyclingCenterModel.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
};

const create = async (data: {
  name: string;
  city: string;
  address: string;
  acceptedCategoryIds: Types.ObjectId[];
  contactPhone: string | null;
  isActive: boolean;
  createdBy: Types.ObjectId;
}): Promise<IRecyclingCenter> => {
  const doc = await RecyclingCenterModel.create(data);
  return doc.toObject();
};

const updateById = async (
  id: string,
  updates: Partial<
    Omit<IRecyclingCenter, "_id" | "createdAt" | "updatedAt" | "createdBy">
  >
): Promise<IRecyclingCenter | null> => {
  if (!Types.ObjectId.isValid(id)) return null;
  return RecyclingCenterModel.findByIdAndUpdate(
    id,
    { $set: updates },
    { returnDocument: "after", runValidators: true }
  )
    .lean<IRecyclingCenter>()
    .exec();
};

const deleteById = async (id: string): Promise<IRecyclingCenter | null> => {
  if (!Types.ObjectId.isValid(id)) return null;
  return RecyclingCenterModel.findByIdAndDelete(id)
    .lean<IRecyclingCenter>()
    .exec();
};

export default {
  findPublicActive,
  findById,
  findDuplicate,
  listAdmin,
  create,
  updateById,
  deleteById,
};
