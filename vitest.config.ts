import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Until T16 adds the first module there is nothing to test; remove this flag then.
    passWithNoTests: true,
  },
});
