import { Types } from "mongoose";
import {
  NotificationModel,
  type INotification,
  type NotificationEntityType,
  type NotificationType,
} from "./notification.model.ts";

export interface NotificationDTO {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  entityType: NotificationEntityType;
  entityId: string | null;
  actionUrl: string | null;
  isRead: boolean;
  readAt: Date | null;
  createdAt: Date;
}

export interface CreateNotificationInput {
  recipientId: Types.ObjectId | string;
  type: NotificationType;
  title: string;
  message: string;
  entityType: NotificationEntityType;
  entityId?: Types.ObjectId | string | null;
  actionUrl?: string | null;
}

export function toNotificationDTO(doc: INotification): NotificationDTO {
  return {
    id: doc._id.toHexString(),
    type: doc.type,
    title: doc.title,
    message: doc.message,
    entityType: doc.entityType,
    entityId: doc.entityId ? doc.entityId.toHexString() : null,
    actionUrl: doc.actionUrl ?? null,
    isRead: doc.isRead,
    readAt: doc.readAt ?? null,
    createdAt: doc.createdAt,
  };
}

const createMany = async (inputs: CreateNotificationInput[]): Promise<number> => {
  if (inputs.length === 0) return 0;
  const docs = inputs
    .filter((item) => Types.ObjectId.isValid(String(item.recipientId)))
    .map((item) => ({
      recipientId:
        item.recipientId instanceof Types.ObjectId
          ? item.recipientId
          : new Types.ObjectId(item.recipientId),
      type: item.type,
      title: item.title.slice(0, 140),
      message: item.message.slice(0, 500),
      entityType: item.entityType,
      entityId:
        item.entityId && Types.ObjectId.isValid(String(item.entityId))
          ? item.entityId instanceof Types.ObjectId
            ? item.entityId
            : new Types.ObjectId(item.entityId)
          : null,
      actionUrl: item.actionUrl ? item.actionUrl.slice(0, 240) : null,
      isRead: false,
      readAt: null,
    }));

  if (docs.length === 0) return 0;
  const inserted = await NotificationModel.insertMany(docs, { ordered: false });
  return inserted.length;
};

const listByRecipientPaginated = async (params: {
  recipientId: string;
  isRead?: boolean;
  skip: number;
  limit: number;
}): Promise<{ items: INotification[]; totalItems: number; unreadCount: number }> => {
  if (!Types.ObjectId.isValid(params.recipientId)) {
    return { items: [], totalItems: 0, unreadCount: 0 };
  }
  const recipientOid = new Types.ObjectId(params.recipientId);
  const filter: Record<string, unknown> = { recipientId: recipientOid };
  if (params.isRead !== undefined) {
    filter.isRead = params.isRead;
  }

  const [items, totalItems, unreadCount] = await Promise.all([
    NotificationModel.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(params.skip)
      .limit(params.limit)
      .lean<INotification[]>()
      .exec(),
    NotificationModel.countDocuments(filter).exec(),
    NotificationModel.countDocuments({
      recipientId: recipientOid,
      isRead: false,
    }).exec(),
  ]);

  return { items, totalItems, unreadCount };
};

const countUnread = async (recipientId: string): Promise<number> => {
  if (!Types.ObjectId.isValid(recipientId)) return 0;
  return NotificationModel.countDocuments({
    recipientId: new Types.ObjectId(recipientId),
    isRead: false,
  }).exec();
};

const markReadAtomically = async (
  id: string,
  recipientId: string
): Promise<INotification | null> => {
  if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(recipientId)) {
    return null;
  }
  const oid = new Types.ObjectId(id);
  const recipientOid = new Types.ObjectId(recipientId);
  const now = new Date();

  const updated = await NotificationModel.findOneAndUpdate(
    { _id: oid, recipientId: recipientOid, isRead: false },
    { $set: { isRead: true, readAt: now } },
    { returnDocument: "after" }
  )
    .lean<INotification>()
    .exec();

  if (updated) return updated;

  // Idempotent return if notification exists and already belongs to recipient
  return NotificationModel.findOne({ _id: oid, recipientId: recipientOid })
    .lean<INotification>()
    .exec();
};

const markAllRead = async (recipientId: string): Promise<number> => {
  if (!Types.ObjectId.isValid(recipientId)) return 0;
  const result = await NotificationModel.updateMany(
    { recipientId: new Types.ObjectId(recipientId), isRead: false },
    { $set: { isRead: true, readAt: new Date() } }
  ).exec();
  return result.modifiedCount ?? 0;
};

export default {
  createMany,
  listByRecipientPaginated,
  countUnread,
  markReadAtomically,
  markAllRead,
};
