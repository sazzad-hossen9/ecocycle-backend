import { Types } from "mongoose";
import { AppError } from "../../lib/http-error.ts";
import { buildPaginationMeta } from "../../lib/pagination.ts";
import type { PaymentStatus, RequestStatus } from "../../lib/statuses.ts";
import { calculateLineFeeMinor, sumSafeIntegers } from "../../lib/weight.ts";
import { minorToBdtString } from "../../lib/money.ts";
import { gramsToKgString } from "../../lib/weight.ts";
import notificationService from "../notification/notification.service.ts";
import requestRepository, {
  toAdminRequestDetailDTO,
  type AdminOperatorSnippet,
  type AdminRequestDetailDTO,
} from "../collection-request/collection-request.repository.ts";
import recyclingCenterRepository from "../recycling-center/recycling-center.repository.ts";
import uploadService from "../upload/upload.service.ts";
import userRepository from "../user/user.repository.ts";
import recyclingRepository, {
  toOperatorRequestDetailDTO,
  toOperatorRequestSummaryDTO,
  type OperatorOverviewDTO,
  type OperatorRequestDetailDTO,
} from "./recycling.repository.ts";
import type {
  AdminZeroFeeResolutionInput,
  OperatorCollectInput,
  OperatorScheduleInput,
  UpsertRecyclingItemInput,
} from "./recycling.validation.ts";

const getOperatorOverview = async (
  operatorId: string
): Promise<OperatorOverviewDTO> =>
  recyclingRepository.getOperatorOverview(operatorId);

const listAssignedRequests = async (params: {
  operatorId: string;
  page: number;
  pageSize: number;
  search?: string;
  requestStatus?: RequestStatus;
  paymentStatus?: PaymentStatus;
  sortBy: "createdAt" | "preferredPickupDate" | "scheduledPickupDate";
  sortOrder: 1 | -1;
}) => {
  const skip = (params.page - 1) * params.pageSize;
  const { items, totalItems } =
    await recyclingRepository.listAssignedPaginated({
      ...params,
      skip,
      limit: params.pageSize,
    });

  return {
    data: items.map(toOperatorRequestSummaryDTO),
    pagination: buildPaginationMeta(params.page, params.pageSize, totalItems),
  };
};

const getAssignedRequestDetails = async (
  id: string,
  operatorId: string
): Promise<OperatorRequestDetailDTO> => {
  const doc = await recyclingRepository.findByIdAndOperator(id, operatorId);
  if (!doc) {
    throw new AppError(404, "NOT_FOUND", "Assigned request not found.");
  }
  const summary = await requestRepository.getRecyclingSummaryForRequest(
    doc._id
  );
  return toOperatorRequestDetailDTO(doc, summary);
};

const scheduleOrReschedule = async (
  id: string,
  operatorId: string,
  input: OperatorScheduleInput
): Promise<OperatorRequestDetailDTO> => {
  const current = await recyclingRepository.findByIdAndOperator(id, operatorId);
  if (!current) {
    throw new AppError(404, "NOT_FOUND", "Assigned request not found.");
  }
  if (
    current.requestStatus !== "APPROVED" &&
    current.requestStatus !== "SCHEDULED"
  ) {
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      `Only APPROVED or SCHEDULED requests can be scheduled (current status: ${current.requestStatus}).`
    );
  }

  const updated = await recyclingRepository.scheduleOrRescheduleAtomically({
    id,
    operatorId,
    expectedStatus: current.requestStatus,
    scheduledPickupDate: input.scheduledPickupDate,
    scheduledTimeSlot: input.scheduledTimeSlot,
    previousDate: current.scheduledPickupDate ?? null,
    previousSlot: current.scheduledTimeSlot ?? null,
    note: input.note ?? null,
  });

  if (!updated) {
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      "Request changed status or assignment concurrently. Refresh and try again."
    );
  }

  const isReschedule = current.requestStatus === "SCHEDULED";
  await notificationService.notifySafe([
    {
      recipientId: updated.customerId,
      type: "PICKUP_SCHEDULED",
      title: isReschedule
        ? `Pickup rescheduled (${updated.requestNumber})`
        : `Pickup scheduled (${updated.requestNumber})`,
      message: `Your pickup is scheduled for ${input.scheduledPickupDate} (${input.scheduledTimeSlot}).`,
      entityType: "COLLECTION_REQUEST",
      entityId: updated._id,
      actionUrl: `/dashboard/requests/${updated._id.toHexString()}`,
    },
  ]);

  const summary = await requestRepository.getRecyclingSummaryForRequest(
    updated._id
  );
  return toOperatorRequestDetailDTO(updated, summary);
};

const recordCollection = async (
  id: string,
  operatorId: string,
  input: OperatorCollectInput
): Promise<OperatorRequestDetailDTO> => {
  const current = await recyclingRepository.findByIdAndOperator(id, operatorId);
  if (!current) {
    throw new AppError(404, "NOT_FOUND", "Assigned request not found.");
  }
  if (current.requestStatus !== "SCHEDULED") {
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      `Waste collection can only be recorded for SCHEDULED requests (current status: ${current.requestStatus}).`
    );
  }

  // Ensure exact category set match (no missing or foreign categories)
  if (input.items.length !== current.items.length) {
    throw new AppError(
      400,
      "CATEGORY_SET_MISMATCH",
      "Provide actual collected weights for every category in the request."
    );
  }
  const actualByCategory = new Map(
    input.items.map((item) => [item.categoryId, item.actualWeightKg])
  );
  for (const existingItem of current.items) {
    if (!actualByCategory.has(existingItem.categoryId.toHexString())) {
      throw new AppError(
        400,
        "CATEGORY_SET_MISMATCH",
        `Missing actual collected weight for category "${existingItem.categoryNameSnapshot}".`
      );
    }
  }

  // Verify collection proof asset strictly against EcoCycle Cloudinary account (ecocycle/proofs/)
  let verifiedProofUrl: string | null = null;
  let verifiedProofPublicId: string | null = null;
  if (input.collectionProofUrl && input.collectionProofPublicId) {
    const verified = await uploadService.verifyUploadedProofAsset(
      input.collectionProofUrl,
      input.collectionProofPublicId
    );
    verifiedProofUrl = verified.url;
    verifiedProofPublicId = verified.publicId;
  }

  const updatedItems = current.items.map((item) => {
    const actualWeightGrams = actualByCategory.get(
      item.categoryId.toHexString()
    )!;
    const actualLineFeeMinor = calculateLineFeeMinor(
      actualWeightGrams,
      item.unitPricePerKgMinorSnapshot
    );
    return {
      ...item,
      actualWeightGrams,
      actualLineFeeMinor,
    };
  });

  const totalActualWeightGrams = sumSafeIntegers(
    updatedItems.map((i) => i.actualWeightGrams)
  );
  const finalFeeMinor = sumSafeIntegers(
    updatedItems.map((i) => i.actualLineFeeMinor)
  );

  const updated = await recyclingRepository.recordCollectionAtomically({
    id,
    operatorId,
    updatedItems,
    totalActualWeightGrams,
    finalFeeMinor,
    collectionProofUrl: verifiedProofUrl,
    collectionProofPublicId: verifiedProofPublicId,
    collectionNotes: input.collectionNotes ?? null,
  });

  if (!updated) {
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      "Request changed status or assignment concurrently. Refresh and try again."
    );
  }

  if (totalActualWeightGrams === 0) {
    await notificationService.notifySafe([
      {
        recipientId: updated.customerId,
        type: "REQUEST_CANCELLED",
        title: `Request cancelled — no waste collected (${updated.requestNumber})`,
        message: "The Operator recorded 0 kg collected, so this request has been cancelled with no fee.",
        entityType: "COLLECTION_REQUEST",
        entityId: updated._id,
        actionUrl: `/dashboard/requests/${updated._id.toHexString()}`,
      },
    ]);
  } else {
    await notificationService.notifySafe([
      {
        recipientId: updated.customerId,
        type: "WASTE_COLLECTED",
        title: `Waste collected (${updated.requestNumber})`,
        message:
          finalFeeMinor > 0
            ? `Actual weight: ${gramsToKgString(totalActualWeightGrams)} kg. Final fee: BDT ${minorToBdtString(finalFeeMinor)}. Please complete payment to begin recycling.`
            : `Actual weight: ${gramsToKgString(totalActualWeightGrams)} kg. Final fee is BDT 0.00 and awaits Admin zero-fee review.`,
        entityType: "COLLECTION_REQUEST",
        entityId: updated._id,
        actionUrl: `/dashboard/requests/${updated._id.toHexString()}`,
      },
    ]);
    if (finalFeeMinor === 0) {
      await notificationService.notifyActiveAdminsSafe({
        type: "ZERO_FEE_RESOLVED",
        title: `Zero-fee review needed (${updated.requestNumber})`,
        message: `Collected ${gramsToKgString(totalActualWeightGrams)} kg with BDT 0.00 final fee. Record a one-time resolution.`,
        entityType: "COLLECTION_REQUEST",
        entityId: updated._id,
        actionUrl: `/admin/requests/${updated._id.toHexString()}`,
      });
    }
  }

  return toOperatorRequestDetailDTO(updated, []);
};

const listRecyclingQueue = async (params: {
  operatorId: string;
  page: number;
  pageSize: number;
  search?: string;
  queueFilter?: "ALL" | "PENDING" | "COMPLETED";
}) => {
  const skip = (params.page - 1) * params.pageSize;
  const { items, totalItems } =
    await recyclingRepository.listRecyclingQueuePaginated({
      operatorId: params.operatorId,
      search: params.search,
      queueFilter: params.queueFilter,
      skip,
      limit: params.pageSize,
    });

  return {
    data: items,
    pagination: buildPaginationMeta(params.page, params.pageSize, totalItems),
  };
};

const upsertRecyclingItem = async (
  requestId: string,
  categoryId: string,
  operatorId: string,
  input: UpsertRecyclingItemInput
): Promise<OperatorRequestDetailDTO> => {
  let recyclingCenterId: Types.ObjectId | null = null;
  let recyclingCenterNameSnapshot: string | null = null;

  if (input.recyclingCenterId) {
    const center = await recyclingCenterRepository.findById(
      input.recyclingCenterId
    );
    if (!center || !center.isActive) {
      throw new AppError(
        400,
        "INVALID_RECYCLING_CENTER",
        "Select an active recycling center."
      );
    }
    // User decision #2: if acceptedCategoryIds is non-empty, enforce membership;
    // if empty, any active category is accepted.
    if (
      center.acceptedCategoryIds.length > 0 &&
      !center.acceptedCategoryIds.some(
        (cid) => cid.toHexString() === categoryId
      )
    ) {
      throw new AppError(
        400,
        "CENTER_CATEGORY_NOT_ACCEPTED",
        `Recycling center "${center.name}" does not accept this waste category.`
      );
    }
    recyclingCenterId = center._id;
    recyclingCenterNameSnapshot = center.name;
  }

  const { request } =
    await recyclingRepository.upsertRecyclingRecordInTransaction({
      requestId,
      categoryId,
      operatorId,
      recyclableWeightGrams: input.recyclableWeightKg,
      nonRecyclableWeightGrams: input.nonRecyclableWeightKg,
      recyclingCenterId,
      recyclingCenterNameSnapshot,
      notes: input.notes ?? null,
    });

  const summary = await requestRepository.getRecyclingSummaryForRequest(
    request._id
  );
  return toOperatorRequestDetailDTO(request, summary);
};

const completeRequest = async (
  requestId: string,
  operatorId: string
): Promise<OperatorRequestDetailDTO> => {
  const completed = await recyclingRepository.completeRequestInTransaction({
    requestId,
    operatorId,
  });

  await notificationService.notifySafe([
    {
      recipientId: completed.customerId,
      type: "RECYCLING_COMPLETED",
      title: `Recycling completed (${completed.requestNumber})`,
      message: "All waste categories have been sorted and processed. View your recycling summary in request details.",
      entityType: "COLLECTION_REQUEST",
      entityId: completed._id,
      actionUrl: `/dashboard/requests/${completed._id.toHexString()}`,
    },
  ]);

  const summary = await requestRepository.getRecyclingSummaryForRequest(
    completed._id
  );
  return toOperatorRequestDetailDTO(completed, summary);
};

const resolveZeroFee = async (
  id: string,
  adminId: string,
  input: AdminZeroFeeResolutionInput
): Promise<AdminRequestDetailDTO> => {
  const updated = await recyclingRepository.resolveZeroFeeAtomically({
    id,
    adminId,
    decision: input.decision,
    reason: input.reason,
  });

  if (!updated) {
    const existing = await requestRepository.findById(id);
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Collection request not found.");
    }
    if (existing.zeroFeeResolution !== null) {
      throw new AppError(
        409,
        "ZERO_FEE_ALREADY_RESOLVED",
        "Zero-fee resolution is immutable and has already been recorded."
      );
    }
    throw new AppError(
      409,
      "ZERO_FEE_NOT_ELIGIBLE",
      "Only collected AWAITING_PAYMENT + UNPAID requests with positive weight and BDT 0.00 final fee can be resolved."
    );
  }

  let operatorInfo: AdminOperatorSnippet | null = null;
  if (updated.operatorId) {
    const op = await userRepository.findByIdAndRole(
      updated.operatorId.toHexString(),
      "OPERATOR"
    );
    operatorInfo = {
      id: updated.operatorId.toHexString(),
      name: op?.name ?? updated.operatorNameSnapshot ?? "Assigned Operator",
      email: op?.email ?? "",
      phone: op?.phone ?? null,
      image: op?.image ?? null,
      isActive: op?.isActive ?? false,
    };
  }

  const resolutionItems = [
    {
      recipientId: updated.customerId,
      type: "ZERO_FEE_RESOLVED" as const,
      title: `Zero-fee resolution recorded (${updated.requestNumber})`,
      message:
        input.decision === "WAIVED_FOR_RECYCLING"
          ? "Admin waived the BDT 0.00 fee so recycling can proceed (no payment document created)."
          : "Admin closed this zero-fee request as cancelled while preserving collected weight records.",
      entityType: "COLLECTION_REQUEST" as const,
      entityId: updated._id,
      actionUrl: `/dashboard/requests/${updated._id.toHexString()}`,
    },
  ];
  if (updated.operatorId) {
    resolutionItems.push({
      recipientId: updated.operatorId,
      type: "ZERO_FEE_RESOLVED" as const,
      title: `Zero-fee resolution recorded (${updated.requestNumber})`,
      message:
        input.decision === "WAIVED_FOR_RECYCLING"
          ? "Fee waived for recycling. You may now sort and process this request in Recycling Queue."
          : "This zero-fee request was closed by Admin.",
      entityType: "COLLECTION_REQUEST" as const,
      entityId: updated._id,
      actionUrl: `/operator/requests/${updated._id.toHexString()}`,
    });
  }
  await notificationService.notifySafe(resolutionItems);

  const summary = await requestRepository.getRecyclingSummaryForRequest(
    updated._id
  );
  return toAdminRequestDetailDTO(updated, operatorInfo, summary);
};

export default {
  getOperatorOverview,
  listAssignedRequests,
  getAssignedRequestDetails,
  scheduleOrReschedule,
  recordCollection,
  listRecyclingQueue,
  upsertRecyclingItem,
  completeRequest,
  resolveZeroFee,
};
