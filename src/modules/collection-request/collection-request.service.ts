import { Types } from "mongoose";
import { AppError } from "../../lib/http-error.ts";
import { buildPaginationMeta } from "../../lib/pagination.ts";
import { generateRequestNumber } from "../../lib/request-number.ts";
import type { PaymentStatus, RequestStatus } from "../../lib/statuses.ts";
import { calculateLineFeeMinor, sumSafeIntegers } from "../../lib/weight.ts";
import areaRepository from "../area/area.repository.ts";
import categoryRepository from "../category/category.repository.ts";
import notificationService from "../notification/notification.service.ts";
import userRepository from "../user/user.repository.ts";
import type { ICollectionRequestItem } from "./collection-request.model.ts";
import requestRepository, {
  toAdminRequestDetailDTO,
  toAdminRequestSummaryDTO,
  toRequestDetailDTO,
  toRequestSummaryDTO,
  type AdminOperatorSnippet,
  type AdminRequestDetailDTO,
  type CustomerOverviewDTO,
  type RequestDetailDTO,
} from "./collection-request.repository.ts";
import type {
  AdminApproveRequestInput,
  AdminCancelRequestInput,
  AdminReassignRequestInput,
  AdminRejectRequestInput,
  CancelRequestInput,
  CreateRequestInput,
} from "./collection-request.validation.ts";

const createCustomerRequest = async (
  customerId: string,
  input: CreateRequestInput
): Promise<RequestDetailDTO> => {
  const customer = await userRepository.findById(customerId);
  if (!customer || !customer.isActive || customer.role !== "CUSTOMER") {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Only active Customer accounts can submit waste collection requests."
    );
  }

  const area = await areaRepository.findById(input.areaId);
  if (!area || !area.isActive) {
    throw new AppError(
      400,
      "INVALID_SERVICE_AREA",
      "Select an active service area for pickup."
    );
  }

  const items: ICollectionRequestItem[] = [];
  for (const itemInput of input.items) {
    const category = await categoryRepository.findById(itemInput.categoryId);
    if (!category || !category.isActive) {
      throw new AppError(
        400,
        "INVALID_CATEGORY",
        "One or more selected waste categories are unavailable or inactive."
      );
    }

    const estimatedWeightGrams = itemInput.estimatedWeightKg; // already transformed to integer grams by Zod
    const estimatedLineFeeMinor = calculateLineFeeMinor(
      estimatedWeightGrams,
      category.pricePerKgMinor
    );

    items.push({
      categoryId: category._id,
      categoryNameSnapshot: category.name,
      categorySlugSnapshot: category.slug,
      unitPricePerKgMinorSnapshot: category.pricePerKgMinor,
      estimatedWeightGrams,
      estimatedLineFeeMinor,
      actualWeightGrams: null,
      actualLineFeeMinor: null,
      description: itemInput.description ?? null,
      wasteImageUrl: itemInput.wasteImageUrl ?? null,
      wasteImagePublicId: itemInput.wasteImagePublicId ?? null,
      processingStatus: "PENDING",
    });
  }

  const totalEstimatedWeightGrams = sumSafeIntegers(
    items.map((item) => item.estimatedWeightGrams)
  );
  const estimatedFeeMinor = sumSafeIntegers(
    items.map((item) => item.estimatedLineFeeMinor)
  );

  const requestNumber = await generateRequestNumber();
  const now = new Date();
  const customerOid = new Types.ObjectId(customer._id);

  const created = await requestRepository.create({
    requestNumber,
    customerId: customerOid,
    customerNameSnapshot: customer.name,
    customerEmailSnapshot: customer.email,
    customerPhoneSnapshot: customer.phone ?? null,
    operatorId: null,
    operatorNameSnapshot: null,
    areaId: area._id,
    areaNameSnapshot: area.name,
    areaCitySnapshot: area.city,
    pickupAddress: input.pickupAddress,
    preferredPickupDate: input.preferredPickupDate,
    preferredTimeSlot: input.preferredTimeSlot,
    scheduledPickupDate: null,
    scheduledTimeSlot: null,
    instructions: input.instructions ?? null,
    items,
    totalEstimatedWeightGrams,
    estimatedFeeMinor,
    totalActualWeightGrams: null,
    finalFeeMinor: null,
    requestStatus: "REQUESTED",
    paymentStatus: "UNPAID",
    activePaymentTranId: null,
    zeroFeeResolution: null,
    collectedAt: null,
    collectionNotes: null,
    collectionProofUrl: null,
    collectionProofPublicId: null,
    rejectionReason: null,
    cancelledAt: null,
    cancelledBy: null,
    cancellationReason: null,
    statusHistory: [
      {
        status: "REQUESTED",
        changedBy: customerOid,
        changedByRole: "CUSTOMER",
        note: "Collection request submitted.",
        at: now,
      },
    ],
  });

  await notificationService.notifyActiveAdminsSafe({
    type: "REQUEST_CREATED",
    title: `New collection request (${created.requestNumber})`,
    message: `${created.customerNameSnapshot} submitted a pickup request in ${created.areaNameSnapshot} (${created.preferredPickupDate}).`,
    entityType: "COLLECTION_REQUEST",
    entityId: created._id,
    actionUrl: `/admin/requests/${created._id.toHexString()}`,
  });

  return toRequestDetailDTO(created, null, []);
};

const listMyRequests = async (params: {
  customerId: string;
  page: number;
  pageSize: number;
  search?: string;
  requestStatus?: RequestStatus;
  paymentStatus?: PaymentStatus;
  sortBy: "createdAt" | "preferredPickupDate";
  sortOrder: 1 | -1;
}) => {
  const skip = (params.page - 1) * params.pageSize;
  const { items, totalItems } = await requestRepository.listByCustomerPaginated({
    customerId: params.customerId,
    search: params.search,
    requestStatus: params.requestStatus,
    paymentStatus: params.paymentStatus,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    skip,
    limit: params.pageSize,
  });

  return {
    data: items.map(toRequestSummaryDTO),
    pagination: buildPaginationMeta(params.page, params.pageSize, totalItems),
  };
};

const getMyRequestDetails = async (
  id: string,
  customerId: string
): Promise<RequestDetailDTO> => {
  const doc = await requestRepository.findByIdAndCustomer(id, customerId);
  if (!doc) {
    throw new AppError(404, "NOT_FOUND", "Collection request not found.");
  }

  let operatorInfo: {
    name: string;
    phone: string | null;
    image: string | null;
  } | null = null;
  if (doc.operatorId) {
    const op = await userRepository.findById(doc.operatorId.toHexString());
    operatorInfo = {
      name: op?.name ?? doc.operatorNameSnapshot ?? "Assigned Operator",
      phone: op?.phone ?? null,
      image: op?.image ?? null,
    };
  }

  const recyclingSummary = await requestRepository.getRecyclingSummaryForRequest(
    doc._id
  );

  return toRequestDetailDTO(doc, operatorInfo, recyclingSummary);
};

const cancelMyRequest = async (
  id: string,
  customerId: string,
  input: CancelRequestInput
): Promise<RequestDetailDTO> => {
  const cancelled = await requestRepository.cancelAtomicallyByCustomer({
    id,
    customerId,
    reason: input.reason ?? null,
  });

  if (!cancelled) {
    const existing = await requestRepository.findByIdAndCustomer(id, customerId);
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Collection request not found.");
    }
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      `Requests in ${existing.requestStatus} status cannot be cancelled by the customer.`
    );
  }

  await notificationService.notifyActiveAdminsSafe({
    type: "REQUEST_CANCELLED",
    title: `Request cancelled by Customer (${cancelled.requestNumber})`,
    message: input.reason
      ? `Reason: ${input.reason}`
      : `${cancelled.customerNameSnapshot} cancelled this request before collection.`,
    entityType: "COLLECTION_REQUEST",
    entityId: cancelled._id,
    actionUrl: `/admin/requests/${cancelled._id.toHexString()}`,
  });
  if (cancelled.operatorId) {
    await notificationService.notifySafe([
      {
        recipientId: cancelled.operatorId,
        type: "REQUEST_CANCELLED",
        title: `Assigned pickup cancelled (${cancelled.requestNumber})`,
        message: "The Customer cancelled this request before collection.",
        entityType: "COLLECTION_REQUEST",
        entityId: cancelled._id,
        actionUrl: `/operator/requests/${cancelled._id.toHexString()}`,
      },
    ]);
  }

  return toRequestDetailDTO(cancelled, null, []);
};

const getCustomerOverview = async (
  customerId: string
): Promise<CustomerOverviewDTO> => requestRepository.getCustomerOverview(customerId);

// --- Phase 5: Admin Request Management ---

async function requireActiveOperator(operatorId: string) {
  const operator = await userRepository.findByIdAndRole(operatorId, "OPERATOR");
  if (!operator || !operator.isActive || operator.banned) {
    throw new AppError(
      400,
      "INVALID_OPERATOR",
      "Select an active, non-banned Operator account."
    );
  }
  return operator;
}

async function buildAdminDetail(
  doc: NonNullable<Awaited<ReturnType<typeof requestRepository.findById>>>
): Promise<AdminRequestDetailDTO> {
  let operatorInfo: AdminOperatorSnippet | null = null;
  if (doc.operatorId) {
    const op = await userRepository.findByIdAndRole(
      doc.operatorId.toHexString(),
      "OPERATOR"
    );
    operatorInfo = {
      id: doc.operatorId.toHexString(),
      name: op?.name ?? doc.operatorNameSnapshot ?? "Assigned Operator",
      email: op?.email ?? "",
      phone: op?.phone ?? null,
      image: op?.image ?? null,
      isActive: op?.isActive ?? false,
    };
  }
  const recyclingSummary = await requestRepository.getRecyclingSummaryForRequest(
    doc._id
  );
  return toAdminRequestDetailDTO(doc, operatorInfo, recyclingSummary);
}

const listAdminRequests = async (params: {
  page: number;
  pageSize: number;
  search?: string;
  requestStatus?: RequestStatus;
  paymentStatus?: PaymentStatus;
  sortBy: "createdAt" | "preferredPickupDate";
  sortOrder: 1 | -1;
}) => {
  const skip = (params.page - 1) * params.pageSize;
  const { items, totalItems } = await requestRepository.listAdminPaginated({
    search: params.search,
    requestStatus: params.requestStatus,
    paymentStatus: params.paymentStatus,
    sortBy: params.sortBy,
    sortOrder: params.sortOrder,
    skip,
    limit: params.pageSize,
  });

  return {
    data: items.map(toAdminRequestSummaryDTO),
    pagination: buildPaginationMeta(params.page, params.pageSize, totalItems),
  };
};

const getAdminRequestDetails = async (
  id: string
): Promise<AdminRequestDetailDTO> => {
  const doc = await requestRepository.findById(id);
  if (!doc) {
    throw new AppError(404, "NOT_FOUND", "Collection request not found.");
  }
  return buildAdminDetail(doc);
};

const approveAndAssignRequest = async (
  id: string,
  adminId: string,
  input: AdminApproveRequestInput
): Promise<AdminRequestDetailDTO> => {
  const operator = await requireActiveOperator(input.operatorId);
  const updated = await requestRepository.approveAndAssignAtomically({
    id,
    adminId,
    operatorId: new Types.ObjectId(operator._id),
    operatorName: operator.name,
    note: input.note ?? null,
  });

  if (!updated) {
    const existing = await requestRepository.findById(id);
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Collection request not found.");
    }
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      `Only REQUESTED requests can be approved (current status: ${existing.requestStatus}).`
    );
  }

  await notificationService.notifySafe([
    {
      recipientId: updated.customerId,
      type: "REQUEST_APPROVED",
      title: `Request approved (${updated.requestNumber})`,
      message: `Assigned to Operator ${operator.name}. Pickup scheduling is coming next.`,
      entityType: "COLLECTION_REQUEST",
      entityId: updated._id,
      actionUrl: `/dashboard/requests/${updated._id.toHexString()}`,
    },
    {
      recipientId: operator._id,
      type: "REQUEST_APPROVED",
      title: `New pickup assigned (${updated.requestNumber})`,
      message: `You were assigned a pickup in ${updated.areaNameSnapshot} (${updated.preferredPickupDate}). Confirm the schedule.`,
      entityType: "COLLECTION_REQUEST",
      entityId: updated._id,
      actionUrl: `/operator/requests/${updated._id.toHexString()}`,
    },
  ]);

  return buildAdminDetail(updated);
};

const rejectRequest = async (
  id: string,
  adminId: string,
  input: AdminRejectRequestInput
): Promise<AdminRequestDetailDTO> => {
  const updated = await requestRepository.rejectAtomically({
    id,
    adminId,
    reason: input.reason,
  });

  if (!updated) {
    const existing = await requestRepository.findById(id);
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Collection request not found.");
    }
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      `Requests in ${existing.requestStatus} status cannot be rejected.`
    );
  }

  await notificationService.notifySafe([
    {
      recipientId: updated.customerId,
      type: "REQUEST_REJECTED",
      title: `Request rejected (${updated.requestNumber})`,
      message: `Reason: ${input.reason}`,
      entityType: "COLLECTION_REQUEST",
      entityId: updated._id,
      actionUrl: `/dashboard/requests/${updated._id.toHexString()}`,
    },
  ]);

  return buildAdminDetail(updated);
};

const reassignOperator = async (
  id: string,
  adminId: string,
  input: AdminReassignRequestInput
): Promise<AdminRequestDetailDTO> => {
  const current = await requestRepository.findById(id);
  if (!current) {
    throw new AppError(404, "NOT_FOUND", "Collection request not found.");
  }

  if (
    current.requestStatus !== "APPROVED" &&
    current.requestStatus !== "SCHEDULED"
  ) {
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      `Operators can only be reassigned on APPROVED or SCHEDULED requests (current status: ${current.requestStatus}).`
    );
  }

  const newOperator = await requireActiveOperator(input.operatorId);
  if (
    current.operatorId &&
    current.operatorId.toHexString() === newOperator._id.toHexString()
  ) {
    throw new AppError(
      400,
      "SAME_OPERATOR",
      "Select a different active Operator to reassign this request."
    );
  }

  const updated = await requestRepository.reassignOperatorAtomically({
    id,
    adminId,
    expectedStatus: current.requestStatus,
    newOperatorId: new Types.ObjectId(newOperator._id),
    newOperatorName: newOperator.name,
    previousOperatorName: current.operatorNameSnapshot ?? "previous Operator",
    reason: input.reason ?? null,
  });

  if (!updated) {
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      "This request changed status while reassigning. Refresh and try again."
    );
  }

  const reassignNotes = [
    {
      recipientId: updated.customerId,
      type: "OPERATOR_REASSIGNED" as const,
      title: `Operator updated (${updated.requestNumber})`,
      message: `Assigned to ${newOperator.name}.${current.requestStatus === "SCHEDULED" ? " Your pickup schedule has been reset and will be re-confirmed." : ""}`,
      entityType: "COLLECTION_REQUEST" as const,
      entityId: updated._id,
      actionUrl: `/dashboard/requests/${updated._id.toHexString()}`,
    },
    {
      recipientId: newOperator._id,
      type: "OPERATOR_REASSIGNED" as const,
      title: `Pickup reassigned to you (${updated.requestNumber})`,
      message: `Please review and confirm pickup schedule in ${updated.areaNameSnapshot}.`,
      entityType: "COLLECTION_REQUEST" as const,
      entityId: updated._id,
      actionUrl: `/operator/requests/${updated._id.toHexString()}`,
    },
  ];
  if (current.operatorId) {
    reassignNotes.push({
      recipientId: current.operatorId,
      type: "OPERATOR_REASSIGNED" as const,
      title: `Pickup reassigned away (${updated.requestNumber})`,
      message: `This request has been reassigned to ${newOperator.name}.`,
      entityType: "COLLECTION_REQUEST" as const,
      entityId: updated._id,
      actionUrl: "/operator/requests",
    });
  }
  await notificationService.notifySafe(reassignNotes);

  return buildAdminDetail(updated);
};

const cancelRequestByAdmin = async (
  id: string,
  adminId: string,
  input: AdminCancelRequestInput
): Promise<AdminRequestDetailDTO> => {
  const updated = await requestRepository.cancelAtomicallyByAdmin({
    id,
    adminId,
    reason: input.reason ?? null,
  });

  if (!updated) {
    const existing = await requestRepository.findById(id);
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Collection request not found.");
    }
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      `Requests in ${existing.requestStatus} status cannot be cancelled.`
    );
  }

  const cancelItems = [
    {
      recipientId: updated.customerId,
      type: "REQUEST_CANCELLED" as const,
      title: `Request cancelled by Admin (${updated.requestNumber})`,
      message: input.reason
        ? `Reason: ${input.reason}`
        : "Admin cancelled this request before collection.",
      entityType: "COLLECTION_REQUEST" as const,
      entityId: updated._id,
      actionUrl: `/dashboard/requests/${updated._id.toHexString()}`,
    },
  ];
  if (updated.operatorId) {
    cancelItems.push({
      recipientId: updated.operatorId,
      type: "REQUEST_CANCELLED" as const,
      title: `Assigned pickup cancelled (${updated.requestNumber})`,
      message: "Admin cancelled this request before collection.",
      entityType: "COLLECTION_REQUEST" as const,
      entityId: updated._id,
      actionUrl: `/operator/requests/${updated._id.toHexString()}`,
    });
  }
  await notificationService.notifySafe(cancelItems);

  return buildAdminDetail(updated);
};

export default {
  createCustomerRequest,
  listMyRequests,
  getMyRequestDetails,
  cancelMyRequest,
  getCustomerOverview,
  listAdminRequests,
  getAdminRequestDetails,
  approveAndAssignRequest,
  rejectRequest,
  reassignOperator,
  cancelRequestByAdmin,
};
