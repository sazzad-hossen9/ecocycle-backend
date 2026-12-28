import { Router } from "express";
import { verifyJwt } from "../../middleware/verify-jwt.ts";
import notificationController from "./notification.controller.ts";

export const notificationRouter = Router();

notificationRouter.use(verifyJwt);
notificationRouter.get("/", notificationController.listMine);
notificationRouter.get("/unread-count", notificationController.getUnreadCount);
notificationRouter.patch("/read-all", notificationController.markAllRead);
notificationRouter.patch("/:id/read", notificationController.markRead);
