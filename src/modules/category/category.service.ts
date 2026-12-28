import { Types } from "mongoose";
import { AppError } from "../../lib/http-error.ts";
import { buildPaginationMeta, slugify } from "../../lib/pagination.ts";
import { isCategoryReferenced } from "../../lib/reference-guard.ts";
import uploadService from "../upload/upload.service.ts";
import categoryRepository, {
  toCategoryDTO,
  toPublicCategoryDTO,
  type CategoryDTO,
  type PublicCategoryDTO,
} from "./category.repository.ts";
import type {
  CreateCategoryInput,
  UpdateCategoryInput,
} from "./category.validation.ts";

const listPublicCategories = async (): Promise<PublicCategoryDTO[]> => {
  const items = await categoryRepository.findPublicActive();
  return items.map(toPublicCategoryDTO);
};

const getPublicCategory = async (
  idOrSlug: string
): Promise<PublicCategoryDTO> => {
  const cat = await categoryRepository.findPublicActiveByIdOrSlug(idOrSlug);
  if (!cat) {
    throw new AppError(404, "NOT_FOUND", "Waste category not found.");
  }
  return toPublicCategoryDTO(cat);
};

const listAdminCategories = async (params: {
  page: number;
  pageSize: number;
  search?: string;
  isActive?: boolean;
  sortBy: string;
  sortOrder: 1 | -1;
}) => {
  const skip = (params.page - 1) * params.pageSize;
  const { items, totalItems } = await categoryRepository.listAdmin({
    search: params.search,
    isActive: params.isActive,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    skip,
    limit: params.pageSize,
  });
  return {
    data: items.map(toCategoryDTO),
    pagination: buildPaginationMeta(params.page, params.pageSize, totalItems),
  };
};

const getAdminCategory = async (id: string): Promise<CategoryDTO> => {
  const cat = await categoryRepository.findById(id);
  if (!cat) {
    throw new AppError(404, "NOT_FOUND", "Waste category not found.");
  }
  return toCategoryDTO(cat);
};

const createCategory = async (
  input: CreateCategoryInput,
  createdByUserId: string
): Promise<CategoryDTO> => {
  const slug = slugify(input.name);
  if (!slug) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Category name must contain letters or numbers."
    );
  }

  const conflict = await categoryRepository.findExistingByNameOrSlug(
    input.name,
    slug
  );
  if (conflict) {
    throw new AppError(
      409,
      "DUPLICATE_CATEGORY",
      "A waste category with this name already exists."
    );
  }

  const created = await categoryRepository.create({
    name: input.name,
    slug,
    description: input.description,
    acceptedExamples: Array.from(new Set(input.acceptedExamples)),
    imageUrl: input.imageUrl,
    imagePublicId: input.imagePublicId ?? null,
    pricePerKgMinor: input.pricePerKgMinor,
    isActive: input.isActive,
    createdBy: new Types.ObjectId(createdByUserId),
  });

  return toCategoryDTO(created);
};

const updateCategory = async (
  id: string,
  input: UpdateCategoryInput
): Promise<CategoryDTO> => {
  const existing = await categoryRepository.findById(id);
  if (!existing) {
    throw new AppError(404, "NOT_FOUND", "Waste category not found.");
  }

  const updates: Record<string, unknown> = {};

  if (input.name !== undefined) {
    const slug = slugify(input.name);
    if (!slug) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Category name must contain letters or numbers."
      );
    }
    const conflict = await categoryRepository.findExistingByNameOrSlug(
      input.name,
      slug,
      id
    );
    if (conflict) {
      throw new AppError(
        409,
        "DUPLICATE_CATEGORY",
        "Another waste category with this name already exists."
      );
    }
    updates.name = input.name;
    updates.slug = slug;
  }

  if (input.description !== undefined) updates.description = input.description;
  if (input.acceptedExamples !== undefined) {
    updates.acceptedExamples = Array.from(new Set(input.acceptedExamples));
  }
  if (input.imageUrl !== undefined) updates.imageUrl = input.imageUrl;
  if (input.imagePublicId !== undefined) {
    updates.imagePublicId = input.imagePublicId;
  }
  if (input.pricePerKgMinor !== undefined) {
    updates.pricePerKgMinor = input.pricePerKgMinor;
  }
  if (input.isActive !== undefined) updates.isActive = input.isActive;

  const updated = await categoryRepository.updateById(id, updates);
  if (!updated) {
    throw new AppError(404, "NOT_FOUND", "Waste category not found.");
  }

  // Clean up replaced Cloudinary asset best-effort.
  if (
    input.imagePublicId !== undefined &&
    existing.imagePublicId &&
    existing.imagePublicId !== input.imagePublicId
  ) {
    void uploadService.deleteCloudinaryImage(existing.imagePublicId);
  }

  return toCategoryDTO(updated);
};

const deleteCategory = async (id: string): Promise<void> => {
  const existing = await categoryRepository.findById(id);
  if (!existing) {
    throw new AppError(404, "NOT_FOUND", "Waste category not found.");
  }

  if (await isCategoryReferenced(id)) {
    throw new AppError(
      409,
      "RESOURCE_IN_USE",
      "This waste category is used in existing collection or recycling records. Deactivate it instead of deleting."
    );
  }

  await categoryRepository.deleteById(id);

  if (existing.imagePublicId) {
    void uploadService.deleteCloudinaryImage(existing.imagePublicId);
  }
};

export default {
  listPublicCategories,
  getPublicCategory,
  listAdminCategories,
  getAdminCategory,
  createCategory,
  updateCategory,
  deleteCategory,
};
