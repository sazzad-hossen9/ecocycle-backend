import type { Request, Response } from "express";
import { sendError } from "../../lib/http-error.ts";
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parsePositiveInt,
} from "../../lib/pagination.ts";
import categoryService from "./category.service.ts";
import type {
  CreateCategoryInput,
  UpdateCategoryInput,
} from "./category.validation.ts";

const ALLOWED_SORT_FIELDS = new Set([
  "name",
  "pricePerKgMinor",
  "createdAt",
  "updatedAt",
]);

const listPublic = async (_req: Request, res: Response): Promise<void> => {
  const data = await categoryService.listPublicCategories();
  res.json({ data });
};

const getPublic = async (req: Request, res: Response): Promise<void> => {
  const category = await categoryService.getPublicCategory(
    String(req.params.idOrSlug ?? "")
  );
  res.json({ category });
};

const listAdmin = async (req: Request, res: Response): Promise<void> => {
  const page = parsePositiveInt(req.query.page, 1);
  const pageSize = parsePositiveInt(
    req.query.pageSize,
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE
  );
  if (page === null || pageSize === null) {
    sendError(
      res,
      400,
      "VALIDATION_ERROR",
      `page must be >= 1 and pageSize must be between 1 and ${MAX_PAGE_SIZE}.`
    );
    return;
  }

  const sortByRaw =
    typeof req.query.sortBy === "string" ? req.query.sortBy : "createdAt";
  const sortBy = ALLOWED_SORT_FIELDS.has(sortByRaw) ? sortByRaw : "createdAt";
  const sortOrder = req.query.sortOrder === "asc" ? 1 : -1;

  let isActive: boolean | undefined;
  if (req.query.isActive === "true") isActive = true;
  if (req.query.isActive === "false") isActive = false;

  const search =
    typeof req.query.search === "string" && req.query.search.trim().length > 0
      ? req.query.search.trim()
      : undefined;

  const result = await categoryService.listAdminCategories({
    page,
    pageSize,
    search,
    isActive,
    sortBy,
    sortOrder,
  });
  res.json(result);
};

const getAdmin = async (req: Request, res: Response): Promise<void> => {
  const category = await categoryService.getAdminCategory(
    String(req.params.id ?? "")
  );
  res.json({ category });
};

const create = async (req: Request, res: Response): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const category = await categoryService.createCategory(
    req.body as CreateCategoryInput,
    req.user.id
  );
  res.status(201).json({ category });
};

const update = async (req: Request, res: Response): Promise<void> => {
  const category = await categoryService.updateCategory(
    String(req.params.id ?? ""),
    req.body as UpdateCategoryInput
  );
  res.json({ category });
};

const remove = async (req: Request, res: Response): Promise<void> => {
  await categoryService.deleteCategory(String(req.params.id ?? ""));
  res.json({ deleted: true });
};

export default {
  listPublic,
  getPublic,
  listAdmin,
  getAdmin,
  create,
  update,
  remove,
};
