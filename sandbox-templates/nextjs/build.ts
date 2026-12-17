import { Template, defaultBuildLogger } from "e2b";
import { template as nextJSTemplate } from "./template";

import "dotenv/config";

Template.build(nextJSTemplate, "prompt-forge", {
  cpuCount: 4,
  memoryMB: 4096,
  onBuildLogs: defaultBuildLogger(),
  apiKey:
    process.env.E2B_API_KEY ?? "e2b_c54d4249049a487e7179a085281910297a5590ae",
});
