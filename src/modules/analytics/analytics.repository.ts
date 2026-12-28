import { minorToBdtString } from "../../lib/money.ts";
import { REQUEST_STATUSES, type RequestStatus } from "../../lib/statuses.ts";
import { gramsToKgString } from "../../lib/weight.ts";
import { CollectionRequestModel } from "../collection-request/collection-request.model.ts";
import { PaymentModel, type GatewayMode } from "../payment/payment.model.ts";
import { RecyclingRecordModel } from "../recycling/recycling.model.ts";
import { UserModel } from "../user/user.model.ts";

const DHAKA_TIMEZONE = "Asia/Dhaka";

export interface MonthlyCollectionPoint {
  month: string; // YYYY-MM
  label: string; // e.g. "Dec 2026"
  requestCount: number;
  collectedWeightGrams: number;
  collectedWeightKg: string;
}

export interface MonthlyRevenuePoint {
  month: string; // YYYY-MM
  label: string;
  revenueMinor: number;
  revenueBdt: string;
  paidCount: number;
}

export interface CategoryCollectionPoint {
  categoryId: string;
  categoryName: string;
  collectedWeightGrams: number;
  collectedWeightKg: string;
  itemCount: number;
}

export interface AreaCollectionPoint {
  areaId: string;
  areaName: string;
  areaCity: string;
  requestCount: number;
  collectedWeightGrams: number;
  collectedWeightKg: string;
}

export interface RecyclingCenterPerformancePoint {
  recyclingCenterId: string;
  recyclingCenterName: string;
  processedRecords: number;
  actualWeightGrams: number;
  actualWeightKg: string;
  recyclableWeightGrams: number;
  recyclableWeightKg: string;
  nonRecyclableWeightGrams: number;
  nonRecyclableWeightKg: string;
  recyclingRatePercent: number;
}

export interface AdminAnalyticsOverviewDTO {
  months: number;
  kpis: {
    totalCustomers: number;
    totalOperators: number;
    totalRequests: number;
    pendingRequests: number;
    scheduledPickups: number;
    completedRequests: number;
    totalWasteCollectedGrams: number;
    totalWasteCollectedKg: string;
    totalRecycledWasteGrams: number;
    totalRecycledWasteKg: string;
    totalNonRecycledWasteGrams: number;
    totalNonRecycledWasteKg: string;
    actualRevenueMinor: number;
    actualRevenueBdt: string;
    actualPaidCount: number;
    sandboxPaidMinor: number;
    sandboxPaidBdt: string;
    sandboxPaidCount: number;
    zeroFeeWaivedRequestCount: number;
  };
  monthlyCollections: MonthlyCollectionPoint[];
  monthlyRevenue: MonthlyRevenuePoint[];
  wasteByCategory: CategoryCollectionPoint[];
  recyclingSplit: {
    recyclableWeightGrams: number;
    recyclableWeightKg: string;
    nonRecyclableWeightGrams: number;
    nonRecyclableWeightKg: string;
    recyclingRatePercent: number;
  };
  statusDistribution: {
    status: RequestStatus;
    count: number;
  }[];
  areaStats: AreaCollectionPoint[];
  centerPerformance: RecyclingCenterPerformancePoint[];
}

function buildRecentDhakaMonths(months: number): {
  buckets: { key: string; label: string }[];
  rangeStart: Date;
} {
  const formatter = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "2-digit",
    timeZone: DHAKA_TIMEZONE,
  });
  const parts = formatter.formatToParts(new Date());
  const curYear = Number(parts.find((p) => p.type === "year")?.value ?? 2026);
  const curMonth = Number(parts.find((p) => p.type === "month")?.value ?? 1);

  const labelFmt = new Intl.DateTimeFormat("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

  const buckets: { key: string; label: string }[] = [];
  for (let offset = months - 1; offset >= 0; offset--) {
    const dt = new Date(Date.UTC(curYear, curMonth - 1 - offset, 1));
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
    buckets.push({
      key: `${y}-${m}`,
      label: labelFmt.format(dt),
    });
  }

  const firstBucket = buckets[0]!;
  // Start 1 day early in UTC so Asia/Dhaka midnight (+06:00) on the 1st is safely covered.
  const [fy, fm] = firstBucket.key.split("-").map(Number);
  const rangeStart = new Date(Date.UTC(fy!, fm! - 1, 1) - 24 * 60 * 60 * 1000);
  return { buckets, rangeStart };
}

function safeNonNegInt(val: unknown): number {
  return typeof val === "number" && Number.isSafeInteger(val) && val >= 0
    ? val
    : 0;
}

function calcPercent(part: number, whole: number): number {
  if (whole <= 0 || part <= 0) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

const getAdminOverview = async (
  months: number
): Promise<AdminAnalyticsOverviewDTO> => {
  const { buckets, rangeStart } = buildRecentDhakaMonths(months);
  const bucketKeys = new Set(buckets.map((b) => b.key));

  const [
    totalCustomers,
    totalOperators,
    requestFacets,
    recyclingFacets,
    paymentFacets,
  ] = await Promise.all([
    UserModel.countDocuments({ role: "CUSTOMER" }).exec(),
    UserModel.countDocuments({ role: "OPERATOR" }).exec(),
    CollectionRequestModel.aggregate<{
      statusCounts: { _id: RequestStatus; count: number }[];
      totalCollected: { totalGrams: number }[];
      zeroFeeWaived: { count: number }[];
      monthlyRequests: { _id: string; count: number }[];
      monthlyCollected: { _id: string; totalGrams: number }[];
      byCategory: {
        _id: { toHexString(): string };
        categoryName: string;
        collectedWeightGrams: number;
        itemCount: number;
      }[];
      byArea: {
        _id: { toHexString(): string };
        areaName: string;
        areaCity: string;
        requestCount: number;
        collectedWeightGrams: number;
      }[];
    }>([
      {
        $facet: {
          statusCounts: [
            { $group: { _id: "$requestStatus", count: { $sum: 1 } } },
          ],
          // Strictly use collectedAt + recorded integer grams (includes CANCEL_ZERO_FEE).
          totalCollected: [
            {
              $match: {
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
          ],
          zeroFeeWaived: [
            {
              $match: {
                "zeroFeeResolution.decision": "WAIVED_FOR_RECYCLING",
              },
            },
            { $count: "count" },
          ],
          monthlyRequests: [
            { $match: { createdAt: { $gte: rangeStart } } },
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: "%Y-%m",
                    date: "$createdAt",
                    timezone: DHAKA_TIMEZONE,
                  },
                },
                count: { $sum: 1 },
              },
            },
          ],
          monthlyCollected: [
            {
              $match: {
                collectedAt: { $ne: null, $gte: rangeStart },
                totalActualWeightGrams: { $type: "number", $gte: 0 },
              },
            },
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: "%Y-%m",
                    date: "$collectedAt",
                    timezone: DHAKA_TIMEZONE,
                  },
                },
                totalGrams: { $sum: "$totalActualWeightGrams" },
              },
            },
          ],
          byCategory: [
            { $match: { collectedAt: { $ne: null } } },
            { $unwind: "$items" },
            {
              $match: {
                "items.actualWeightGrams": { $type: "number", $gte: 0 },
              },
            },
            {
              $group: {
                _id: "$items.categoryId",
                categoryName: { $last: "$items.categoryNameSnapshot" },
                collectedWeightGrams: { $sum: "$items.actualWeightGrams" },
                itemCount: { $sum: 1 },
              },
            },
            { $sort: { collectedWeightGrams: -1 } },
          ],
          byArea: [
            {
              $group: {
                _id: "$areaId",
                areaName: { $last: "$areaNameSnapshot" },
                areaCity: { $last: "$areaCitySnapshot" },
                requestCount: { $sum: 1 },
                collectedWeightGrams: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $ne: ["$collectedAt", null] },
                          { $isNumber: "$totalActualWeightGrams" },
                          { $gte: ["$totalActualWeightGrams", 0] },
                        ],
                      },
                      "$totalActualWeightGrams",
                      0,
                    ],
                  },
                },
              },
            },
            { $sort: { requestCount: -1, collectedWeightGrams: -1 } },
          ],
        },
      },
    ]).exec(),
    RecyclingRecordModel.aggregate<{
      totals: {
        recyclableGrams: number;
        nonRecyclableGrams: number;
      }[];
      byCenter: {
        _id: { toHexString(): string };
        recyclingCenterName: string;
        processedRecords: number;
        actualWeightGrams: number;
        recyclableWeightGrams: number;
        nonRecyclableWeightGrams: number;
      }[];
    }>([
      {
        $facet: {
          totals: [
            { $match: { processingStatus: "PROCESSED" } },
            {
              $group: {
                _id: null,
                recyclableGrams: { $sum: "$recyclableWeightGrams" },
                nonRecyclableGrams: { $sum: "$nonRecyclableWeightGrams" },
              },
            },
          ],
          byCenter: [
            {
              $match: {
                processingStatus: "PROCESSED",
                recyclingCenterId: { $ne: null },
              },
            },
            {
              $group: {
                _id: "$recyclingCenterId",
                recyclingCenterName: {
                  $last: "$recyclingCenterNameSnapshot",
                },
                processedRecords: { $sum: 1 },
                actualWeightGrams: { $sum: "$actualWeightGrams" },
                recyclableWeightGrams: { $sum: "$recyclableWeightGrams" },
                nonRecyclableWeightGrams: { $sum: "$nonRecyclableWeightGrams" },
              },
            },
            { $sort: { recyclableWeightGrams: -1, processedRecords: -1 } },
          ],
        },
      },
    ]).exec(),
    PaymentModel.aggregate<{
      byMode: { _id: GatewayMode; totalMinor: number; count: number }[];
      monthlyLive: { _id: string; totalMinor: number; count: number }[];
    }>([
      {
        $facet: {
          byMode: [
            { $match: { paymentStatus: "PAID" } },
            {
              $group: {
                _id: "$gatewayMode",
                totalMinor: { $sum: "$amountMinor" },
                count: { $sum: 1 },
              },
            },
          ],
          // Strictly LIVE + PAID for actual monthly revenue (zero SANDBOX leakage).
          monthlyLive: [
            {
              $match: {
                paymentStatus: "PAID",
                gatewayMode: "LIVE",
                paidAt: { $ne: null, $gte: rangeStart },
              },
            },
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: "%Y-%m",
                    date: "$paidAt",
                    timezone: DHAKA_TIMEZONE,
                  },
                },
                totalMinor: { $sum: "$amountMinor" },
                count: { $sum: 1 },
              },
            },
          ],
        },
      },
    ]).exec(),
  ]);

  const rf = requestFacets[0];
  const recF = recyclingFacets[0];
  const payF = paymentFacets[0];

  const statusMap = Object.fromEntries(
    REQUEST_STATUSES.map((st) => [st, 0])
  ) as Record<RequestStatus, number>;
  let totalRequests = 0;
  for (const row of rf?.statusCounts ?? []) {
    if (row._id in statusMap) {
      statusMap[row._id] = safeNonNegInt(row.count);
      totalRequests += safeNonNegInt(row.count);
    }
  }

  const totalWasteCollectedGrams = safeNonNegInt(
    rf?.totalCollected[0]?.totalGrams
  );
  const zeroFeeWaivedRequestCount = safeNonNegInt(rf?.zeroFeeWaived[0]?.count);

  const reqByMonth = new Map<string, number>();
  for (const row of rf?.monthlyRequests ?? []) {
    if (bucketKeys.has(row._id)) reqByMonth.set(row._id, safeNonNegInt(row.count));
  }
  const colByMonth = new Map<string, number>();
  for (const row of rf?.monthlyCollected ?? []) {
    if (bucketKeys.has(row._id)) {
      colByMonth.set(row._id, safeNonNegInt(row.totalGrams));
    }
  }

  const monthlyCollections: MonthlyCollectionPoint[] = buckets.map((b) => {
    const grams = colByMonth.get(b.key) ?? 0;
    return {
      month: b.key,
      label: b.label,
      requestCount: reqByMonth.get(b.key) ?? 0,
      collectedWeightGrams: grams,
      collectedWeightKg: gramsToKgString(grams),
    };
  });

  let actualRevenueMinor = 0;
  let actualPaidCount = 0;
  let sandboxPaidMinor = 0;
  let sandboxPaidCount = 0;
  for (const row of payF?.byMode ?? []) {
    if (row._id === "LIVE") {
      actualRevenueMinor = safeNonNegInt(row.totalMinor);
      actualPaidCount = safeNonNegInt(row.count);
    } else if (row._id === "SANDBOX") {
      sandboxPaidMinor = safeNonNegInt(row.totalMinor);
      sandboxPaidCount = safeNonNegInt(row.count);
    }
  }

  const liveRevByMonth = new Map<string, { minor: number; count: number }>();
  for (const row of payF?.monthlyLive ?? []) {
    if (bucketKeys.has(row._id)) {
      liveRevByMonth.set(row._id, {
        minor: safeNonNegInt(row.totalMinor),
        count: safeNonNegInt(row.count),
      });
    }
  }

  const monthlyRevenue: MonthlyRevenuePoint[] = buckets.map((b) => {
    const entry = liveRevByMonth.get(b.key) ?? { minor: 0, count: 0 };
    return {
      month: b.key,
      label: b.label,
      revenueMinor: entry.minor,
      revenueBdt: minorToBdtString(entry.minor),
      paidCount: entry.count,
    };
  });

  const recyclableGrams = safeNonNegInt(recF?.totals[0]?.recyclableGrams);
  const nonRecyclableGrams = safeNonNegInt(recF?.totals[0]?.nonRecyclableGrams);

  const wasteByCategory: CategoryCollectionPoint[] = (rf?.byCategory ?? []).map(
    (row) => {
      const grams = safeNonNegInt(row.collectedWeightGrams);
      return {
        categoryId: row._id.toHexString(),
        categoryName: row.categoryName,
        collectedWeightGrams: grams,
        collectedWeightKg: gramsToKgString(grams),
        itemCount: safeNonNegInt(row.itemCount),
      };
    }
  );

  const areaStats: AreaCollectionPoint[] = (rf?.byArea ?? []).map((row) => {
    const grams = safeNonNegInt(row.collectedWeightGrams);
    return {
      areaId: row._id.toHexString(),
      areaName: row.areaName,
      areaCity: row.areaCity,
      requestCount: safeNonNegInt(row.requestCount),
      collectedWeightGrams: grams,
      collectedWeightKg: gramsToKgString(grams),
    };
  });

  const centerPerformance: RecyclingCenterPerformancePoint[] = (
    recF?.byCenter ?? []
  ).map((row) => {
    const actualG = safeNonNegInt(row.actualWeightGrams);
    const recG = safeNonNegInt(row.recyclableWeightGrams);
    const nonRecG = safeNonNegInt(row.nonRecyclableWeightGrams);
    return {
      recyclingCenterId: row._id.toHexString(),
      recyclingCenterName: row.recyclingCenterName ?? "Recycling Center",
      processedRecords: safeNonNegInt(row.processedRecords),
      actualWeightGrams: actualG,
      actualWeightKg: gramsToKgString(actualG),
      recyclableWeightGrams: recG,
      recyclableWeightKg: gramsToKgString(recG),
      nonRecyclableWeightGrams: nonRecG,
      nonRecyclableWeightKg: gramsToKgString(nonRecG),
      recyclingRatePercent: calcPercent(recG, recG + nonRecG),
    };
  });

  return {
    months,
    kpis: {
      totalCustomers,
      totalOperators,
      totalRequests,
      pendingRequests: statusMap.REQUESTED,
      scheduledPickups: statusMap.SCHEDULED,
      completedRequests: statusMap.COMPLETED,
      totalWasteCollectedGrams,
      totalWasteCollectedKg: gramsToKgString(totalWasteCollectedGrams),
      totalRecycledWasteGrams: recyclableGrams,
      totalRecycledWasteKg: gramsToKgString(recyclableGrams),
      totalNonRecycledWasteGrams: nonRecyclableGrams,
      totalNonRecycledWasteKg: gramsToKgString(nonRecyclableGrams),
      actualRevenueMinor,
      actualRevenueBdt: minorToBdtString(actualRevenueMinor),
      actualPaidCount,
      sandboxPaidMinor,
      sandboxPaidBdt: minorToBdtString(sandboxPaidMinor),
      sandboxPaidCount,
      zeroFeeWaivedRequestCount,
    },
    monthlyCollections,
    monthlyRevenue,
    wasteByCategory,
    recyclingSplit: {
      recyclableWeightGrams: recyclableGrams,
      recyclableWeightKg: gramsToKgString(recyclableGrams),
      nonRecyclableWeightGrams: nonRecyclableGrams,
      nonRecyclableWeightKg: gramsToKgString(nonRecyclableGrams),
      recyclingRatePercent: calcPercent(
        recyclableGrams,
        recyclableGrams + nonRecyclableGrams
      ),
    },
    statusDistribution: REQUEST_STATUSES.map((status) => ({
      status,
      count: statusMap[status],
    })),
    areaStats,
    centerPerformance,
  };
};

export default {
  getAdminOverview,
};
