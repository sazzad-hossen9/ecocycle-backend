import mongoose from "mongoose";
import { env } from "./env.ts";

/**
 * RFC 3986 percent-encoding for MongoDB URI userinfo components so special
 * characters (including ! ' ( ) * @ : / ? # % + spaces) never break parsing.
 */
export function encodeMongoCredential(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/**
 * Builds the MongoDB Atlas SRV connection URI from validated environment
 * variables. Never log the returned string because it contains credentials.
 */
export function buildMongoUri(
  options: Pick<
    typeof env,
    "MONGODB_USERNAME" | "MONGODB_PASSWORD" | "MONGODB_HOST" | "MONGODB_DB_NAME"
  > = env
): string {
  const username = encodeMongoCredential(options.MONGODB_USERNAME);
  const password = encodeMongoCredential(options.MONGODB_PASSWORD);
  const dbName = encodeURIComponent(options.MONGODB_DB_NAME);

  return `mongodb+srv://${username}:${password}@${options.MONGODB_HOST}/${dbName}?retryWrites=true&w=majority&appName=Cluster0`;
}

/**
 * Strips any MongoDB connection URI before logging an error message.
 */
export function sanitizeErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error ? `${error.name}: ${error.message}` : "Unknown error";
  return raw.replace(/mongodb(\+srv)?:\/\/[^\s"'`]+/gi, "mongodb+srv://[REDACTED]");
}

/**
 * Connects Mongoose once and returns the shared native Db and MongoClient
 * so Better Auth (Phase 1) can reuse the exact same connection pool.
 */
export async function connectToDatabase() {
  if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
    return {
      mongoose,
      db: mongoose.connection.db,
      client: mongoose.connection.getClient(),
    };
  }

  const uri = buildMongoUri();

  await mongoose.connect(uri, {
    dbName: env.MONGODB_DB_NAME,
    serverSelectionTimeoutMS: 5000,
  });

  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("Mongoose connected without exposing a native Db instance.");
  }

  return {
    mongoose,
    db,
    client: mongoose.connection.getClient(),
  };
}

export async function disconnectFromDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export function getDatabaseStatus():
  | "connected"
  | "connecting"
  | "disconnecting"
  | "disconnected" {
  switch (mongoose.connection.readyState) {
    case 1:
      return "connected";
    case 2:
      return "connecting";
    case 3:
      return "disconnecting";
    default:
      return "disconnected";
  }
}
