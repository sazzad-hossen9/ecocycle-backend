import { randomUUID } from "node:crypto";
import type { Response } from "express";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown
): void {
  const errorBody: Record<string, unknown> = {
    code,
    message,
    requestId: `req_${randomUUID()}`,
  };

  if (details !== undefined) {
    errorBody.details = details;
  }

  res.status(status).json({ error: errorBody });
}
