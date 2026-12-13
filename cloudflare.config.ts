import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/worker.js" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
  worker: {
    name: "rta-replay",
    entrypoint,
    compatibilityDate: "2026-12-12",
    env: {
      DB: bindings.d1({ name: "rta-replay-index" }),
      ...(mode === "approved-ingest" ? { ARCHIVE: bindings.r2({ name: "rta-replay-private" }) } : {}),
      ROLLING_ARCHIVE: bindings.text("false"),
      INGEST_ENABLED: bindings.text("false"),
      PUBLIC_DATA_ENABLED: bindings.text("false"),
    },
    triggers: mode === "approved-ingest" ? [triggers.scheduled({ cron: "* * * * *" })] : [],
    observability: { enabled: true, traces: { enabled: true, headSamplingRate: 0.01 } },
  },
}));
