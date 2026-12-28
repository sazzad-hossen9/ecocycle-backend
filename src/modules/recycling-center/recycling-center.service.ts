import { Types } from "mongoose";
import { AppError } from "../../lib/http-error.ts";
import { buildPaginationMeta } from "../../lib/pagination.ts";
import { isRecyclingCenterReferenced } from "../../lib/reference-guard.ts";
import categoryRepository from "../category/category.repository.ts";
import recyclingCenterRepository, {
  toPublicRecyclingCenterDTO,
  toRecyclingCenterDTO,
  type PublicRecyclingCenterDTO,
  type RecyclingCenterDTO,
} from "./recycling-center.repository.ts";
import type {
  CreateRecyclingCenterInput,
  UpdateRecyclingCenterInput,
} from "./recycling-center.validation.ts";

async function assertCategoriesExist(categoryIds: string[]): Promise<void> {
  if (categoryIds.length === 0) return;
  const count = await categoryRepository.countExistingIds(categoryIds);
  if (count !== categoryIds.length) {
    throw new AppError(
      400,
      "INVALID_CATEGORY",
      "One or more accepted category IDs do not exist."
    );
  }
}

const listPublicCenters = async (): Promise<PublicRecyclingCenterDTO[]> => {
  const items = await recyclingCenterRepository.findPublicActive();
  return items.map(toPublicRecyclingCenterDTO);
};

const listAdminCenters = async (params: {
  page: number;
  pageSize: number;
  search?: string;
  isActive?: boolean;
  sortBy: string;
  sortOrder: 1 | -1;
}) => {
  const skip = (params.page - 1) * params.pageSize;
  const { items, totalItems } = await recyclingCenterRepository.listAdmin({
    search: params.search,
    isActive: params.isActive,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    skip,
    limit: params.pageSize,
  });
  return {
    data: items.map(toRecyclingCenterDTO),
    pagination: buildPaginationMeta(params.page, params.pageSize, totalItems),
  };
};

const getAdminCenter = async (id: string): Promise<RecyclingCenterDTO> => {
  const center = await recyclingCenterRepository.findById(id);
  if (!center) {
    throw new AppError(404, "NOT_FOUND", "Recycling center not found.");
  }
  return toRecyclingCenterDTO(center);
};

const createCenter = async (
  input: CreateRecyclingCenterInput,
  createdByUserId: string
): Promise<RecyclingCenterDTO> => {
  const duplicate = await recyclingCenterRepository.findDuplicate(
    input.name,
    input.city
  );
  if (duplicate) {
    throw new AppError(
      409,
      "DUPLICATE_RECYCLING_CENTER",
      "A recycling center with this name and city already exists."
    );
  }

  await assertCategoriesExist(input.acceptedCategoryIds);

  const created = await recyclingCenterRepository.create({
    name: input.name,
    city: input.city,
    address: input.address,
    acceptedCategoryIds: input.acceptedCategoryIds.map(
      (id) => new Types.ObjectId(id)
    ),
    contactPhone: input.contactPhone ?? null,
    isActive: input.isActive,
    createdBy: new Types.ObjectId(createdByUserId),
  });
  return toRecyclingCenterDTO(created);
};

const updateCenter = async (
  id: string,
  input: UpdateRecyclingCenterInput
): Promise<RecyclingCenterDTO> => {
  const existing = await recyclingCenterRepository.findById(id);
  if (!existing) {
    throw new AppError(404, "NOT_FOUND", "Recycling center not found.");
  }

  const nextName = input.name ?? existing.name;
  const nextCity = input.city ?? existing.city;
  if (input.name !== undefined || input.city !== undefined) {
    const duplicate = await recyclingCenterRepository.findDuplicate(
      nextName,
      nextCity,
      id
    );
    if (duplicate) {
      throw new AppError(
        409,
        "DUPLICATE_RECYCLING_CENTER",
        "Another recycling center with this name and city already exists."
      );
    }
  }

  const updates: Record<string, unknown> = {};
  if (input.name !== undefined) updates.name = input.name;
  if (input.city !== undefined) updates.city = input.city;
  if (input.address !== undefined) updates.address = input.address;
  if (input.contactPhone !== undefined) {
    updates.contactPhone = input.contactPhone;
  }
  if (input.isActive !== undefined) updates.isActive = input.isActive;
  if (input.acceptedCategoryIds !== undefined) {
    await assertCategoriesExist(input.acceptedCategoryIds);
    updates.acceptedCategoryIds = input.acceptedCategoryIds.map(
      (cid) => new Types.ObjectId(cid)
    );
  }

  const updated = await recyclingCenterRepository.updateById(id, updates);
  if (!updated) {
    throw new AppError(404, "NOT_FOUND", "Recycling center not found.");
  }
  return toRecyclingCenterDTO(updated);
};

const deleteCenter = async (id: string): Promise<void> => {
  const existing = await recyclingCenterRepository.findById(id);
  if (!existing) {
    throw new AppError(404, "NOT_FOUND", "Recycling center not found.");
  }

  if (await isRecyclingCenterReferenced(id)) {
    throw new AppError(
      409,
      "RESOURCE_IN_USE",
      "This recycling center is used in existing recycling records. Deactivate it instead of deleting."
    );
  }

  await recyclingCenterRepository.deleteById(id);
};

export default {
  listPublicCenters,
  listAdminCenters,
  getAdminCenter,
  createCenter,
  updateCenter,
  deleteCenter,
};
