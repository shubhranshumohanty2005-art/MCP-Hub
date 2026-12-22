/**
 * Explicit CLI script to seed built-in policies into MongoDB.
 * NEVER run automatically on import; invoke manually when bootstrapping an environment:
 *   MONGO_URI=... node dist/scripts/seed.js
 */
import { connectMongo, disconnectMongo } from "@mcphub/db";
import { seedDefaultPolicies, DEFAULT_POLICIES } from "../services/policySeed.js";

async function main(): Promise<void> {
  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) {
    console.error("ERROR: MONGO_URI environment variable is required.");
    process.exit(1);
  }
  await connectMongo(mongoUri);
  try {
    const inserted = await seedDefaultPolicies();
    console.log(
      `Seeded default policies: ${inserted} inserted (${DEFAULT_POLICIES.length} total defined).`,
    );
  } finally {
    await disconnectMongo();
  }
}

main().catch((err) => {
  console.error("Seed script failed:", err);
  process.exit(1);
});
