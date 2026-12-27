import type { NextFunction, Request, Response } from "express";
import { AppError, sendError } from "../lib/http-error.ts";

export function notFoundHandler(req: Request, res: Response): void {
  sendError(
    res,
    404,
    "NOT_FOUND",
    `Route not found: ${req.method} ${req.originalUrl}`
  );
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    sendError(res, err.statusCode, err.code, err.message, err.details);
    return;
  }

  console.error("Unhandled backend error:", err);
  sendError(res, 500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred.");
}
