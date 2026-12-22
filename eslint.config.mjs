import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/build/**",
      "**/node_modules/**",
      "**/coverage/**",
      "services/ai/**",
      "demo-servers/**",
      "infra/k6/**",
      ".github/actions/**",
      "scripts/**",
      "apps/web/scripts/**",
      "**/*.config.js",
      "**/*.config.mjs",
      "**/*.config.cjs"
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Node-side runtime server shipped inside the web image.
    files: ["apps/web/runtime-server.mjs"],
    languageOptions: {
      globals: { process: "readonly", console: "readonly", URL: "readonly" },
    },
  },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }
      ],
      "@typescript-eslint/no-explicit-any": "warn",
      "no-console": "off"
    }
  }
);
