import mongoose from "mongoose";

export interface ConnectMongoOptions {
  maxRetries?: number;
  retryDelayMs?: number;
}

export async function connectMongo(
  uri: string,
  options?: ConnectMongoOptions,
): Promise<typeof mongoose> {
  mongoose.set("strictQuery", true);
  const maxRetries = options?.maxRetries ?? 5;
  const retryDelayMs = options?.retryDelayMs ?? 3000;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await mongoose.connect(uri, {
        maxPoolSize: 20,
        serverSelectionTimeoutMS: 15000,
        socketTimeoutMS: 30000,
      });
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        const delay = retryDelayMs * attempt;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }
  throw lastError;
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}

export function isMongoConnected(): boolean {
  return mongoose.connection.readyState === 1;
}
