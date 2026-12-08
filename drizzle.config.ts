import { defineConfig } from "drizzle-kit";

// Each owner declares its tables in its own schema.ts. Name every migration
// <owner>_<description> (pnpm db:generate --name platform_add_x) and keep it to
// that owner's table prefix.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/**/schema.ts",
  out: "./drizzle",
});
