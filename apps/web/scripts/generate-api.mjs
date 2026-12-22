/* global console, process */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import openapiTS, { astToString } from "openapi-typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const inputPath = path.resolve(__dirname, "../../../docs/contracts/openapi.yaml");
const outputPath = path.resolve(__dirname, "../src/lib/api/schema.d.ts");

if (!fs.existsSync(inputPath)) {
  console.error(`OpenAPI spec not found at ${inputPath}`);
  process.exit(1);
}

const ast = await openapiTS(pathToFileURL(inputPath), {
  exportType: true,
});
const banner = [
  "/**",
  " * AUTO-GENERATED FILE — DO NOT EDIT MANUALLY.",
  " * Generated from docs/contracts/openapi.yaml via `pnpm --filter @mcphub/web generate:api`.",
  " */",
  "",
].join("\n");

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, banner + astToString(ast), "utf8");
console.log(`Generated ${outputPath} from ${inputPath}`);
