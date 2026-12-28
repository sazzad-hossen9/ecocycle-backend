import type { Request, Response } from "express";
import { sendError } from "../../lib/http-error.ts";
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parsePositiveInt,
} from "../../lib/pagination.ts";
import recyclingCenterService from "./recycling-center.service.ts";
import type {
  CreateRecyclingCenterInput,
  UpdateRecyclingCenterInput,
} from "./recycling-center.validation.ts";

const ALLOWED_SORT_FIELDS = new Set(["name", "city", "createdAt", "updatedAt"]);

const listPublic = async (_req: Request, res: Response): Promise<void> => {
  const data = await recyclingCenterService.listPublicCenters();
  res.json({ data });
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

  const result = await recyclingCenterService.listAdminCenters({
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
  const center = await recyclingCenterService.getAdminCenter(
    String(req.params.id ?? "")
  );
  res.json({ center });
};

const create = async (req: Request, res: Response): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const center = await recyclingCenterService.createCenter(
    req.body as CreateRecyclingCenterInput,
    req.user.id
  );
  res.status(201).json({ center });
};

const update = async (req: Request, res: Response): Promise<void> => {
  const center = await recyclingCenterService.updateCenter(
    String(req.params.id ?? ""),
    req.body as UpdateRecyclingCenterInput
  );
  res.json({ center });
};

const remove = async (req: Request, res: Response): Promise<void> => {
  await recyclingCenterService.deleteCenter(String(req.params.id ?? ""));
  res.json({ deleted: true });
};

export default {
  listPublic,
  listAdmin,
  getAdmin,
  create,
  update,
  remove,
};
