import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { resolve } from "node:path";
import { env } from "../env";
import { db } from "./client";

migrate(db, { migrationsFolder: resolve(env.root, "drizzle") });
console.log("migrated", env.dbPath);
