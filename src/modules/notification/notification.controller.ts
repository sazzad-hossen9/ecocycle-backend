import type { Request, Response } from "express";
import { sendError } from "../../lib/http-error.ts";
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parsePositiveInt,
} from "../../lib/pagination.ts";
import notificationService from "./notification.service.ts";
import { listNotificationsQuerySchema } from "./notification.validation.ts";

const listMine = async (req: Request, res: Response): Promise<void> => {
  const recipientId = req.user?.id;
  if (!recipientId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }

  const parsed = listNotificationsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    sendError(res, 400, "VALIDATION_ERROR", "Invalid query parameters.");
    return;
  }

  const page = parsePositiveInt(parsed.data.page, 1);
  const pageSize = parsePositiveInt(
    parsed.data.pageSize,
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

  const result = await notificationService.listMyNotifications({
    recipientId,
    page,
    pageSize,
    isRead:
      parsed.data.isRead === undefined
        ? undefined
        : parsed.data.isRead === "true",
  });
  res.json(result);
};

const getUnreadCount = async (req: Request, res: Response): Promise<void> => {
  const recipientId = req.user?.id;
  if (!recipientId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const unreadCount = await notificationService.getUnreadCount(recipientId);
  res.json({ unreadCount });
};

const markRead = async (req: Request, res: Response): Promise<void> => {
  const recipientId = req.user?.id;
  if (!recipientId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const id = typeof req.params.id === "string" ? req.params.id : "";
  const result = await notificationService.markAsRead(id, recipientId);
  res.json(result);
};

const markAllRead = async (req: Request, res: Response): Promise<void> => {
  const recipientId = req.user?.id;
  if (!recipientId) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }
  const result = await notificationService.markAllAsRead(recipientId);
  res.json(result);
};

export default {
  listMine,
  getUnreadCount,
  markRead,
  markAllRead,
};
