import { Template, defaultBuildLogger } from "e2b";
import { template as nextJSTemplate } from "./template";

import "dotenv/config";

Template.build(nextJSTemplate, "prompt-forge", {
  cpuCount: 4,
  memoryMB: 4096,
  onBuildLogs: defaultBuildLogger(),
  apiKey:
    process.env.E2B_API_KEY,
});
