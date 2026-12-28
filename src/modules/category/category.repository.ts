import { Types } from "mongoose";
import { minorToBdtString } from "../../lib/money.ts";
import { escapeRegex } from "../../lib/pagination.ts";
import {
  WasteCategoryModel,
  type IWasteCategory,
} from "./category.model.ts";

export interface CategoryDTO {
  id: string;
  name: string;
  slug: string;
  description: string;
  acceptedExamples: string[];
  imageUrl: string;
  imagePublicId: string | null;
  pricePerKgMinor: number;
  pricePerKgBdt: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicCategoryDTO {
  id: string;
  name: string;
  slug: string;
  description: string;
  acceptedExamples: string[];
  imageUrl: string;
  pricePerKgMinor: number;
  pricePerKgBdt: string;
}

export function toCategoryDTO(cat: IWasteCategory): CategoryDTO {
  return {
    id: cat._id.toHexString(),
    name: cat.name,
    slug: cat.slug,
    description: cat.description,
    acceptedExamples: cat.acceptedExamples,
    imageUrl: cat.imageUrl,
    imagePublicId: cat.imagePublicId ?? null,
    pricePerKgMinor: cat.pricePerKgMinor,
    pricePerKgBdt: minorToBdtString(cat.pricePerKgMinor),
    isActive: cat.isActive,
    createdAt: cat.createdAt,
    updatedAt: cat.updatedAt,
  };
}

export function toPublicCategoryDTO(cat: IWasteCategory): PublicCategoryDTO {
  return {
    id: cat._id.toHexString(),
    name: cat.name,
    slug: cat.slug,
    description: cat.description,
    acceptedExamples: cat.acceptedExamples,
    imageUrl: cat.imageUrl,
    pricePerKgMinor: cat.pricePerKgMinor,
    pricePerKgBdt: minorToBdtString(cat.pricePerKgMinor),
  };
}

const findPublicActive = async (): Promise<IWasteCategory[]> =>
  WasteCategoryModel.find({ isActive: true })
    .sort({ name: 1 })
    .lean<IWasteCategory[]>()
    .exec();

const findPublicActiveByIdOrSlug = async (
  idOrSlug: string
): Promise<IWasteCategory | null> => {
  if (Types.ObjectId.isValid(idOrSlug)) {
    return WasteCategoryModel.findOne({ _id: idOrSlug, isActive: true })
      .lean<IWasteCategory>()
      .exec();
  }
  return WasteCategoryModel.findOne({
    slug: idOrSlug.trim().toLowerCase(),
    isActive: true,
  })
    .lean<IWasteCategory>()
    .exec();
};

const findById = async (id: string): Promise<IWasteCategory | null> => {
  if (!Types.ObjectId.isValid(id)) return null;
  return WasteCategoryModel.findById(id).lean<IWasteCategory>().exec();
};

const findExistingByNameOrSlug = async (
  name: string,
  slug: string,
  excludeId?: string
): Promise<IWasteCategory | null> => {
  const filter: Record<string, unknown> = {
    $or: [
      { slug },
      { name: { $regex: `^${escapeRegex(name)}$`, $options: "i" } },
    ],
  };
  if (excludeId && Types.ObjectId.isValid(excludeId)) {
    filter._id = { $ne: new Types.ObjectId(excludeId) };
  }
  return WasteCategoryModel.findOne(filter).lean<IWasteCategory>().exec();
};

const listAdmin = async (params: {
  search?: string;
  isActive?: boolean;
  sortBy: string;
  sortOrder: 1 | -1;
  skip: number;
  limit: number;
}): Promise<{ items: IWasteCategory[]; totalItems: number }> => {
  const filter: Record<string, unknown> = {};
  if (params.isActive !== undefined) {
    filter.isActive = params.isActive;
  }
  if (params.search) {
    const rx = { $regex: escapeRegex(params.search), $options: "i" };
    filter.$or = [{ name: rx }, { description: rx }, { acceptedExamples: rx }];
  }

  const [items, totalItems] = await Promise.all([
    WasteCategoryModel.find(filter)
      .sort({ [params.sortBy]: params.sortOrder, _id: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean<IWasteCategory[]>()
      .exec(),
    WasteCategoryModel.countDocuments(filter).exec(),
  ]);

  return { items, totalItems };
};

const create = async (data: {
  name: string;
  slug: string;
  description: string;
  acceptedExamples: string[];
  imageUrl: string;
  imagePublicId: string | null;
  pricePerKgMinor: number;
  isActive: boolean;
  createdBy: Types.ObjectId;
}): Promise<IWasteCategory> => {
  const doc = await WasteCategoryModel.create(data);
  return doc.toObject();
};

const updateById = async (
  id: string,
  updates: Partial<Omit<IWasteCategory, "_id" | "createdAt" | "updatedAt" | "createdBy">>
): Promise<IWasteCategory | null> => {
  if (!Types.ObjectId.isValid(id)) return null;
  return WasteCategoryModel.findByIdAndUpdate(
    id,
    { $set: updates },
    { returnDocument: "after", runValidators: true }
  )
    .lean<IWasteCategory>()
    .exec();
};

const deleteById = async (id: string): Promise<IWasteCategory | null> => {
  if (!Types.ObjectId.isValid(id)) return null;
  return WasteCategoryModel.findByIdAndDelete(id).lean<IWasteCategory>().exec();
};

const countExistingIds = async (ids: string[]): Promise<number> => {
  const oids = ids
    .filter((id) => Types.ObjectId.isValid(id))
    .map((id) => new Types.ObjectId(id));
  if (oids.length !== ids.length) return -1;
  return WasteCategoryModel.countDocuments({ _id: { $in: oids } }).exec();
};

export default {
  findPublicActive,
  findPublicActiveByIdOrSlug,
  findById,
  findExistingByNameOrSlug,
  listAdmin,
  create,
  updateById,
  deleteById,
  countExistingIds,
};
