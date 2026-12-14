import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Plugin } from "@opencode/plugin";

const execFileAsync = promisify(execFile);

// RTK OpenCode plugin. All rewrite logic lives in `rtk rewrite`, which keeps
// this adapter aligned with the installed RTK version.
export default Plugin.define({
  id: "rtk",
  async setup(ctx) {
    await ctx.tool.hook("execute.before", async (event) => {
      const tool = String(event.tool).toLowerCase();
      if (tool !== "bash" && tool !== "shell") return;
      const args = event.input;
      if (!args || typeof args !== "object") return;

      const command = (args as Record<string, unknown>).command;
      if (typeof command !== "string" || !command) return;

      try {
        const result = await execFileAsync("rtk", ["rewrite", "--", command], {
          timeout: 5000,
          maxBuffer: 1024 * 1024,
        }).catch((error: { code?: number; stdout?: string }) => {
          // Exit 3 is a valid rewrite; approval stays with OpenCode.
          if (error.code === 3 && typeof error.stdout === "string") {
            return { stdout: error.stdout };
          }
          throw error;
        });
        const rewritten = result.stdout.trim();
        if (rewritten && rewritten !== command) {
          (args as Record<string, unknown>).command = rewritten;
        }
      } catch {
        // Rewrite failures pass the original command through unchanged.
      }
    });
  },
});
