import path from "node:path";
import vinext from "vinext";
import { defineConfig } from "vite";

// Id fixo do banco D1 local (simulado pelo Miniflare): mantém os dados salvos em .wrangler/state.
const LOCAL_DATABASE_ID = "e44dedfd-038f-471c-9bae-2760b0e861d5";

const wranglerDefaults = {
  CLOUDFLARE_CF_FETCH_ENABLED: "false",
  WRANGLER_SEND_METRICS: "false",
  WRANGLER_WRITE_LOGS: "false",
  WRANGLER_LOG_PATH: path.join(process.cwd(), ".wrangler", "logs"),
};

export default defineConfig(async () => {
  for (const [name, value] of Object.entries(wranglerDefaults)) {
    process.env[name] ??= value;
  }

  // O Wrangler lê o caminho de log ao importar o plugin, então ele vem depois das variáveis acima.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    server: { host: "127.0.0.1", port: 5173 },
    plugins: [
      vinext(),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        inspectorPort: false,
        config: {
          main: "vinext/server/fetch-handler",
          compatibility_flags: ["nodejs_compat"],
          d1_databases: [
            {
              binding: "DB",
              database_name: "portaria-agil",
              database_id: LOCAL_DATABASE_ID,
            },
          ],
        },
      }),
    ],
  };
});
