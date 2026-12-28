import { createApp } from "./app.ts";
import {
  connectToDatabase,
  disconnectFromDatabase,
  sanitizeErrorMessage,
} from "./config/db.ts";
import { env, sslcommerzGatewayMode } from "./config/env.ts";
import { initAuth } from "./lib/auth.ts";
import { ServiceAreaModel } from "./modules/area/area.model.ts";
import { WasteCategoryModel } from "./modules/category/category.model.ts";
import { CollectionRequestModel } from "./modules/collection-request/collection-request.model.ts";
import { NotificationModel } from "./modules/notification/notification.model.ts";
import { PaymentModel } from "./modules/payment/payment.model.ts";
import { RecyclingRecordModel } from "./modules/recycling/recycling.model.ts";
import { RecyclingCenterModel } from "./modules/recycling-center/recycling-center.model.ts";
import { UserModel } from "./modules/user/user.model.ts";

async function startServer(): Promise<void> {
  let auth;
  try {
    const { db, client } = await connectToDatabase();
    // Ensure all collections and indexes (including partial unique payment indexes) exist before traffic.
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
    auth = initAuth(db, client);
    console.log(
      `Connected to MongoDB Atlas (database: ${env.MONGODB_DB_NAME}).`
    );
  } catch (error) {
    const safeError = sanitizeErrorMessage(error);
    console.error(`Failed to initialize database and auth: ${safeError}`);
    process.exit(1);
  }

  const app = createApp(auth);
  const server = app.listen(env.PORT, () => {
    console.log(
      `EcoCycle backend listening on http://localhost:${env.PORT} (env: ${env.NODE_ENV}, sslcommerz: ${sslcommerzGatewayMode})`
    );
  });

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}. Shutting down gracefully...`);
    server.close(async () => {
      await disconnectFromDatabase();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void startServer();
