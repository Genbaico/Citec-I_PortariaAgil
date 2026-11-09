import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

export function getDb() {
  if (!env.DB) {
    throw new Error(
      "Banco D1 indisponível: configure o binding `DB` (veja vite.config.ts no desenvolvimento ou o wrangler na publicação)."
    );
  }

  return drizzle(env.DB, { schema });
}
