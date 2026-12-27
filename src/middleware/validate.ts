import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";
import { sendError } from "../lib/http-error.ts";

type RequestPart = "body" | "query" | "params";

export function validateRequest(schema: ZodType, part: RequestPart = "body") {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req[part]);

    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        path: issue.path.join(".") || part,
        message: issue.message,
      }));
      sendError(
        res,
        400,
        "VALIDATION_ERROR",
        "Request validation failed.",
        details
      );
      return;
    }

    if (part === "body") {
      req.body = result.data;
    }
    next();
  };
}
