import { Types } from "mongoose";
import { AppError } from "../../lib/http-error.ts";
import { buildPaginationMeta } from "../../lib/pagination.ts";
import { isAreaReferenced } from "../../lib/reference-guard.ts";
import areaRepository, {
  toAreaDTO,
  toPublicAreaDTO,
  type AreaDTO,
  type PublicAreaDTO,
} from "./area.repository.ts";
import type { CreateAreaInput, UpdateAreaInput } from "./area.validation.ts";

const listPublicAreas = async (): Promise<PublicAreaDTO[]> => {
  const items = await areaRepository.findPublicActive();
  return items.map(toPublicAreaDTO);
};

const listAdminAreas = async (params: {
  page: number;
  pageSize: number;
  search?: string;
  isActive?: boolean;
  sortBy: string;
  sortOrder: 1 | -1;
}) => {
  const skip = (params.page - 1) * params.pageSize;
  const { items, totalItems } = await areaRepository.listAdmin({
    search: params.search,
    isActive: params.isActive,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    skip,
    limit: params.pageSize,
  });
  return {
    data: items.map(toAreaDTO),
    pagination: buildPaginationMeta(params.page, params.pageSize, totalItems),
  };
};

const getAdminArea = async (id: string): Promise<AreaDTO> => {
  const area = await areaRepository.findById(id);
  if (!area) throw new AppError(404, "NOT_FOUND", "Service area not found.");
  return toAreaDTO(area);
};

const createArea = async (
  input: CreateAreaInput,
  createdByUserId: string
): Promise<AreaDTO> => {
  const duplicate = await areaRepository.findDuplicate(input.name, input.city);
  if (duplicate) {
    throw new AppError(
      409,
      "DUPLICATE_AREA",
      "A service area with this name and city already exists."
    );
  }

  const created = await areaRepository.create({
    name: input.name,
    city: input.city,
    description: input.description,
    isActive: input.isActive,
    createdBy: new Types.ObjectId(createdByUserId),
  });
  return toAreaDTO(created);
};

const updateArea = async (
  id: string,
  input: UpdateAreaInput
): Promise<AreaDTO> => {
  const existing = await areaRepository.findById(id);
  if (!existing) {
    throw new AppError(404, "NOT_FOUND", "Service area not found.");
  }

  const nextName = input.name ?? existing.name;
  const nextCity = input.city ?? existing.city;
  if (input.name !== undefined || input.city !== undefined) {
    const duplicate = await areaRepository.findDuplicate(
      nextName,
      nextCity,
      id
    );
    if (duplicate) {
      throw new AppError(
        409,
        "DUPLICATE_AREA",
        "Another service area with this name and city already exists."
      );
    }
  }

  const updated = await areaRepository.updateById(id, input);
  if (!updated) {
    throw new AppError(404, "NOT_FOUND", "Service area not found.");
  }
  return toAreaDTO(updated);
};

const deleteArea = async (id: string): Promise<void> => {
  const existing = await areaRepository.findById(id);
  if (!existing) {
    throw new AppError(404, "NOT_FOUND", "Service area not found.");
  }

  if (await isAreaReferenced(id)) {
    throw new AppError(
      409,
      "RESOURCE_IN_USE",
      "This service area is used in existing collection requests. Deactivate it instead of deleting."
    );
  }

  await areaRepository.deleteById(id);
};

export default {
  listPublicAreas,
  listAdminAreas,
  getAdminArea,
  createArea,
  updateArea,
  deleteArea,
};
