import { Types } from "mongoose";
import { escapeRegex } from "../../lib/pagination.ts";
import { ServiceAreaModel, type IServiceArea } from "./area.model.ts";

export interface AreaDTO {
  id: string;
  name: string;
  city: string;
  description: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicAreaDTO {
  id: string;
  name: string;
  city: string;
  description: string;
}

export function toAreaDTO(area: IServiceArea): AreaDTO {
  return {
    id: area._id.toHexString(),
    name: area.name,
    city: area.city,
    description: area.description,
    isActive: area.isActive,
    createdAt: area.createdAt,
    updatedAt: area.updatedAt,
  };
}

export function toPublicAreaDTO(area: IServiceArea): PublicAreaDTO {
  return {
    id: area._id.toHexString(),
    name: area.name,
    city: area.city,
    description: area.description,
  };
}

const findPublicActive = async (): Promise<IServiceArea[]> =>
  ServiceAreaModel.find({ isActive: true })
    .sort({ city: 1, name: 1 })
    .lean<IServiceArea[]>()
    .exec();

const findById = async (id: string): Promise<IServiceArea | null> => {
  if (!Types.ObjectId.isValid(id)) return null;
  return ServiceAreaModel.findById(id).lean<IServiceArea>().exec();
};

const findDuplicate = async (
  name: string,
  city: string,
  excludeId?: string
): Promise<IServiceArea | null> => {
  const filter: Record<string, unknown> = {
    name: { $regex: `^${escapeRegex(name)}$`, $options: "i" },
    city: { $regex: `^${escapeRegex(city)}$`, $options: "i" },
  };
  if (excludeId && Types.ObjectId.isValid(excludeId)) {
    filter._id = { $ne: new Types.ObjectId(excludeId) };
  }
  return ServiceAreaModel.findOne(filter).lean<IServiceArea>().exec();
};

const listAdmin = async (params: {
  search?: string;
  isActive?: boolean;
  sortBy: string;
  sortOrder: 1 | -1;
  skip: number;
  limit: number;
}): Promise<{ items: IServiceArea[]; totalItems: number }> => {
  const filter: Record<string, unknown> = {};
  if (params.isActive !== undefined) filter.isActive = params.isActive;
  if (params.search) {
    const rx = { $regex: escapeRegex(params.search), $options: "i" };
    filter.$or = [{ name: rx }, { city: rx }, { description: rx }];
  }

  const [items, totalItems] = await Promise.all([
    ServiceAreaModel.find(filter)
      .sort({ [params.sortBy]: params.sortOrder, _id: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean<IServiceArea[]>()
      .exec(),
    ServiceAreaModel.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
};

const create = async (data: {
  name: string;
  city: string;
  description: string;
  isActive: boolean;
  createdBy: Types.ObjectId;
}): Promise<IServiceArea> => {
  const doc = await ServiceAreaModel.create(data);
  return doc.toObject();
};

const updateById = async (
  id: string,
  updates: Partial<Omit<IServiceArea, "_id" | "createdAt" | "updatedAt" | "createdBy">>
): Promise<IServiceArea | null> => {
  if (!Types.ObjectId.isValid(id)) return null;
  return ServiceAreaModel.findByIdAndUpdate(
    id,
    { $set: updates },
    { returnDocument: "after", runValidators: true }
  )
    .lean<IServiceArea>()
    .exec();
};

const deleteById = async (id: string): Promise<IServiceArea | null> => {
  if (!Types.ObjectId.isValid(id)) return null;
  return ServiceAreaModel.findByIdAndDelete(id).lean<IServiceArea>().exec();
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
