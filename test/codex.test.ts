import { describe, expect, it } from "vitest";

import { planCodex } from "../src/providers/codex.js";
import type { ProviderInputs } from "../src/providers/claude.js";
import type { McpServer } from "../src/catalog/discover.js";

const baseInputs = (
  rawMcpServers: Record<string, McpServer>,
): ProviderInputs => ({
  targetRoot: "/tmp/x",
  agentsRoot: "/tmp/x/.agents",
  selected: { skills: [], commands: [], mcp: [], plugins: [] },
  rawMcpServers,
  claudeSettings: null,
  opencodeConfig: null,
  tuiConfig: null,
});

describe("planCodex", () => {
  it("preserves the Bearer scheme and separates full environment headers and literals", () => {
    const plan = planCodex(
      baseInputs({
        neon: {
          transport: "http",
          url: "https://mcp.neon.tech/mcp",
          headers: {
            Authorization: "Bearer ${NEON_API_KEY}",
            "X-Secret": "${MY_SECRET}",
            "X-Static": "literal",
          },
        },
      }),
    );
    const toml = plan.files[0]!.content;
    expect(toml).toContain("[mcp_servers.neon.env_http_headers]");
    expect(toml).toContain('bearer_token_env_var = "NEON_API_KEY"');
    expect(toml).not.toContain('Authorization = "NEON_API_KEY"');
    expect(toml).toContain('X-Secret = "MY_SECRET"');
    expect(toml).toContain('X-Static = "literal"');
  });

  it("emits stdio servers with command/args and no shims", () => {
    const plan = planCodex(
      baseInputs({
        playwright: {
          transport: "stdio",
          command: "npx",
          args: ["-y", "@playwright/mcp@latest"],
        },
      }),
    );
    expect(plan.files[0]!.content).toContain("[mcp_servers.playwright]");
    expect(plan.symlinks).toHaveLength(0);
    expect(plan.managedDirs).toHaveLength(0);
  });

  it("uses a separate full-header variable for Basic credentials", () => {
    const plan = planCodex(baseInputs({
      privateService: {
        transport: "http", url: "https://example.test/mcp",
        headers: { Authorization: "Basic ${SERVICE_TOKEN}" },
      },
    }));
    expect(plan.files[0]!.content).toContain('Authorization = "SERVICE_TOKEN_HEADER"');
    expect(plan.files[0]!.content).not.toContain('Authorization = "SERVICE_TOKEN"');
  });

  it("schedules removal of config.toml when no servers", () => {
    const plan = planCodex(baseInputs({}));
    expect(plan.files).toHaveLength(0);
    expect(plan.removeFiles).toHaveLength(1);
    expect(plan.removeFiles[0]).toContain(".codex/config.toml");
  });
});
