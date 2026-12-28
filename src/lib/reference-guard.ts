import mongoose, { Types } from "mongoose";
import { gramsToKgString } from "./weight.ts";

/**
 * Checks whether master data records are referenced by downstream collections
 * (collectionRequests / recyclingRecords). Works cleanly both before and after
 * Phases 4 and 6 populate those collections.
 */
async function safeCount(
  collectionName: string,
  filter: Record<string, unknown>
): Promise<number> {
  const db = mongoose.connection.db;
  if (!db) {
    return 0;
  }
  try {
    return await db.collection(collectionName).countDocuments(filter, {
      limit: 1,
    });
  } catch {
    return 0;
  }
}

export async function isCategoryReferenced(id: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(id)) return false;
  const oid = new Types.ObjectId(id);
  const [reqCount, recCount] = await Promise.all([
    safeCount("collectionRequests", { "items.categoryId": oid }),
    safeCount("recyclingRecords", { categoryId: oid }),
  ]);
  return reqCount > 0 || recCount > 0;
}

export async function isAreaReferenced(id: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(id)) return false;
  const oid = new Types.ObjectId(id);
  return (await safeCount("collectionRequests", { areaId: oid })) > 0;
}

export async function isRecyclingCenterReferenced(
  id: string
): Promise<boolean> {
  if (!Types.ObjectId.isValid(id)) return false;
  const oid = new Types.ObjectId(id);
  return (await safeCount("recyclingRecords", { recyclingCenterId: oid })) > 0;
}

export async function isOperatorReferenced(id: string): Promise<boolean> {
  if (!Types.ObjectId.isValid(id)) return false;
  const oid = new Types.ObjectId(id);
  const [reqCount, recCount] = await Promise.all([
    safeCount("collectionRequests", { operatorId: oid }),
    safeCount("recyclingRecords", { operatorId: oid }),
  ]);
  return reqCount > 0 || recCount > 0;
}

export interface OperatorAssignedRequestSnippet {
  id: string;
  requestNumber: string;
  customerName: string;
  areaName: string;
  preferredPickupDate: string;
  requestStatus: string;
  paymentStatus: string;
  totalActualWeightKg: string | null;
}

export async function getOperatorBasicStats(id: string): Promise<{
  assignedRequests: number;
  completedRequests: number;
  totalCollectedGrams: number;
  totalCollectedKg: string;
  recentAssignedRequests: OperatorAssignedRequestSnippet[];
}> {
  const db = mongoose.connection.db;
  if (!db || !Types.ObjectId.isValid(id)) {
    return {
      assignedRequests: 0,
      completedRequests: 0,
      totalCollectedGrams: 0,
      totalCollectedKg: "0",
      recentAssignedRequests: [],
    };
  }
  const oid = new Types.ObjectId(id);
  const col = db.collection("collectionRequests");
  const [assignedRequests, completedRequests, weightRows, recentDocs] =
    await Promise.all([
      col.countDocuments({ operatorId: oid }),
      col.countDocuments({ operatorId: oid, requestStatus: "COMPLETED" }),
      col
        .aggregate<{ totalGrams: number }>([
          {
            $match: {
              operatorId: oid,
              collectedAt: { $ne: null },
              totalActualWeightGrams: { $type: "number", $gte: 0 },
            },
          },
          {
            $group: {
              _id: null,
              totalGrams: { $sum: "$totalActualWeightGrams" },
            },
          },
        ])
        .toArray(),
      col
        .find(
          { operatorId: oid },
          {
            projection: {
              requestNumber: 1,
              customerNameSnapshot: 1,
              areaNameSnapshot: 1,
              preferredPickupDate: 1,
              requestStatus: 1,
              paymentStatus: 1,
              totalActualWeightGrams: 1,
            },
          }
        )
        .sort({ createdAt: -1, _id: -1 })
        .limit(10)
        .toArray(),
    ]);

  const rawGrams = weightRows[0]?.totalGrams ?? 0;
  const totalCollectedGrams =
    typeof rawGrams === "number" && Number.isSafeInteger(rawGrams) && rawGrams >= 0
      ? rawGrams
      : 0;

  return {
    assignedRequests,
    completedRequests,
    totalCollectedGrams,
    totalCollectedKg: gramsToKgString(totalCollectedGrams),
    recentAssignedRequests: recentDocs.map((doc) => ({
      id: String(doc._id),
      requestNumber: String(doc.requestNumber ?? ""),
      customerName: String(doc.customerNameSnapshot ?? ""),
      areaName: String(doc.areaNameSnapshot ?? ""),
      preferredPickupDate: String(doc.preferredPickupDate ?? ""),
      requestStatus: String(doc.requestStatus ?? ""),
      paymentStatus: String(doc.paymentStatus ?? ""),
      totalActualWeightKg:
        typeof doc.totalActualWeightGrams === "number" &&
        Number.isSafeInteger(doc.totalActualWeightGrams) &&
        doc.totalActualWeightGrams >= 0
          ? gramsToKgString(doc.totalActualWeightGrams)
          : null,
    })),
  };
}
