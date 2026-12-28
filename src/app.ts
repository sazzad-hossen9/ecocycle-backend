import { toNodeHandler } from "better-auth/node";
import cors from "cors";
import express, { type Express, type Request, type Response } from "express";
import helmet from "helmet";
import { env, trustedOrigins } from "./config/env.ts";
import type { EcoCycleAuth } from "./lib/auth.ts";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.ts";
import apiRouter from "./routes/index.ts";

export function createApp(auth: EcoCycleAuth): Express {
  const app: Express = express();

  if (env.NODE_ENV === "production") {
    // Ensure express-rate-limit and request metadata read client IP behind reverse proxies.
    app.set("trust proxy", 1);
  }

  app.use(helmet());
  app.use(
    cors({
      origin: trustedOrigins,
      credentials: true,
    })
  );

  // Better Auth MUST be mounted BEFORE body parsers consume the request stream.
  app.all("/api/auth/{*any}", toNodeHandler(auth));

  app.use(express.urlencoded({ extended: true }));
  app.use(express.json({ limit: "1mb" }));

  app.get("/", (_req: Request, res: Response) => {
    res.json({
      name: "EcoCycle API",
      status: "ok",
      health: "/api/v1/health",
    });
  });

  app.use("/api/v1", apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
