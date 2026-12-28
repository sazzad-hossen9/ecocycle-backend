import type { IncomingMessage, ServerResponse } from "node:http";
import type { Express } from "express";
import { createApp } from "./app.ts";
import {
  connectToDatabase,
  getDatabaseStatus,
  sanitizeErrorMessage,
} from "./config/db.ts";
import { initAuth } from "./lib/auth.ts";
import { ServiceAreaModel } from "./modules/area/area.model.ts";
import { WasteCategoryModel } from "./modules/category/category.model.ts";
import { CollectionRequestModel } from "./modules/collection-request/collection-request.model.ts";
import { NotificationModel } from "./modules/notification/notification.model.ts";
import { PaymentModel } from "./modules/payment/payment.model.ts";
import { RecyclingRecordModel } from "./modules/recycling/recycling.model.ts";
import { RecyclingCenterModel } from "./modules/recycling-center/recycling-center.model.ts";
import { UserModel } from "./modules/user/user.model.ts";

let appPromise: Promise<Express> | null = null;

async function bootstrap(): Promise<Express> {
  const { db, client } = await connectToDatabase();
  await Promise.all([
    UserModel.init(),
    WasteCategoryModel.init(),
    ServiceAreaModel.init(),
    RecyclingCenterModel.init(),
    CollectionRequestModel.init(),
    RecyclingRecordModel.init(),
    PaymentModel.init(),
    NotificationModel.init(),
  ]);
  const auth = initAuth(db, client);
  return createApp(auth);
}

/**
 * Vercel Node.js serverless handler wrapping the Express 5 application.
 * Reuses the Mongoose connection pool, native MongoClient, Better Auth instance,
 * and initialized Express app across warm invocations.
 */
export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  if (!appPromise) {
    appPromise = bootstrap().catch((err) => {
      // Clear cached rejection so subsequent invocations can recover cleanly.
      appPromise = null;
      console.error(
        "Vercel serverless bootstrap failed:",
        sanitizeErrorMessage(err)
      );
      throw err;
    });
  }

  let app: Express;
  try {
    app = await appPromise;
    // Re-establish the pooled Atlas connection if a thawed container dropped its socket.
    if (getDatabaseStatus() !== "connected") {
      await connectToDatabase();
    }
  } catch (err) {
    console.error(
      "Vercel serverless database readiness error:",
      sanitizeErrorMessage(err)
    );
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(
        JSON.stringify({
          error: {
            code: "SERVER_INIT_ERROR",
            message: "Backend initialization failed.",
          },
        })
      );
    }
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const done = () => resolve();
    res.once("finish", done);
    res.once("close", done);
    res.once("error", reject);
    app(req as never, res as never);
  });
}
