import { defineConfig } from "vitest/config";

process.env.DATABASE_URL = "postgres://tren_owner:tren_owner@localhost:5433/tren_test";
process.env.APP_DATABASE_URL = "postgres://tren_app:tren_app@localhost:5433/tren_test";

export default defineConfig({
  test: { globalSetup: "./test/migrate.ts" },
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
});
