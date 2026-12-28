import { AppError } from "../../lib/http-error.ts";
import { buildPaginationMeta } from "../../lib/pagination.ts";
import { UserModel } from "../user/user.model.ts";
import notificationRepository, {
  toNotificationDTO,
  type CreateNotificationInput,
  type NotificationDTO,
} from "./notification.repository.ts";

/**
 * Best-effort notification writer: logs a safe summary on failure and NEVER
 * throws so primary request/payment/recycling operations stay atomic and intact.
 */
const notifySafe = async (
  items: CreateNotificationInput[]
): Promise<void> => {
  if (items.length === 0) return;
  try {
    await notificationRepository.createMany(items);
  } catch (err) {
    console.error(
      "Notification write failed (non-fatal):",
      err instanceof Error ? err.name : "UnknownError"
    );
  }
};

const notifyActiveAdminsSafe = async (
  template: Omit<CreateNotificationInput, "recipientId">
): Promise<void> => {
  try {
    const admins = await UserModel.find(
      { role: "ADMIN", isActive: true },
      { _id: 1 }
    )
      .lean<{ _id: { toHexString(): string } }[]>()
      .exec();

    if (admins.length === 0) return;
    await notificationRepository.createMany(
      admins.map((admin) => ({
        ...template,
        recipientId: admin._id.toHexString(),
      }))
    );
  } catch (err) {
    console.error(
      "Admin notification write failed (non-fatal):",
      err instanceof Error ? err.name : "UnknownError"
    );
  }
};

const listMyNotifications = async (params: {
  recipientId: string;
  page: number;
  pageSize: number;
  isRead?: boolean;
}) => {
  const skip = (params.page - 1) * params.pageSize;
  const { items, totalItems, unreadCount } =
    await notificationRepository.listByRecipientPaginated({
      recipientId: params.recipientId,
      isRead: params.isRead,
      skip,
      limit: params.pageSize,
    });

  return {
    data: items.map(toNotificationDTO),
    unreadCount,
    pagination: buildPaginationMeta(params.page, params.pageSize, totalItems),
  };
};

const getUnreadCount = async (recipientId: string): Promise<number> =>
  notificationRepository.countUnread(recipientId);

const markAsRead = async (
  id: string,
  recipientId: string
): Promise<{ notification: NotificationDTO; unreadCount: number }> => {
  const updated = await notificationRepository.markReadAtomically(
    id,
    recipientId
  );
  if (!updated) {
    throw new AppError(404, "NOT_FOUND", "Notification not found.");
  }
  const unreadCount = await notificationRepository.countUnread(recipientId);
  return { notification: toNotificationDTO(updated), unreadCount };
};

const markAllAsRead = async (
  recipientId: string
): Promise<{ updatedCount: number; unreadCount: number }> => {
  const updatedCount = await notificationRepository.markAllRead(recipientId);
  return { updatedCount, unreadCount: 0 };
};

export default {
  notifySafe,
  notifyActiveAdminsSafe,
  listMyNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
};
