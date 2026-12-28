import { jsonDigest } from "./digest.js";
import type { Catalog, CatalogMcp, HttpServer, McpServer } from "./discover.js";

interface Preset {
  server: McpServer;
  description: string;
  docs: string;
  setup?: string;
}

const oauth = (url: string, client: HttpServer["oauth"] = {}): HttpServer =>
  ({ transport: "http", url, oauth: client });

const google = {
  clientIdEnv: "GOOGLE_MCP_CLIENT_ID",
  clientSecretEnv: "GOOGLE_MCP_CLIENT_SECRET",
  callbackPort: 19876,
};

const googleSetup = (service: string) =>
  `Enable the ${service} API and ${service} MCP API in Google Cloud. ` +
  "Create an AI-agent OAuth client or reuse one for Gmail, Calendar and Drive.";

// These are data only. Discovery, installation and setup advice never execute
// a local server, register an app or start a browser login.
const presets: Record<string, Preset> = {
  calendar: {
    server: oauth("https://calendarmcp.googleapis.com/mcp/v1", {
      ...google, scopes: ["https://www.googleapis.com/auth/calendar.calendarlist.readonly", "https://www.googleapis.com/auth/calendar.events.readonly"],
    }),
    description: "Google Calendar events and invitations",
    docs: "https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server",
    setup: googleSetup("Calendar"),
  },
  context7: {
    server: oauth("https://mcp.context7.com/mcp/oauth"),
    description: "Current library documentation",
    docs: "https://context7.com/docs/howto/oauth",
  },
  drive: {
    server: oauth("https://drivemcp.googleapis.com/mcp/v1", {
      ...google, scopes: ["https://www.googleapis.com/auth/drive.readonly", "offline_access"],
    }),
    description: "Search and read Google Drive files",
    docs: "https://developers.google.com/workspace/drive/api/guides/configure-mcp-server",
    setup: googleSetup("Drive"),
  },
  excalidraw: {
    server: { transport: "http", url: "https://mcp.excalidraw.com" },
    description: "Sketches and diagrams (hosted MCP App)",
    docs: "https://github.com/excalidraw/excalidraw-mcp",
    setup: "Interactive diagrams require an MCP Apps client. Drawings go to the hosted service.",
  },
  github: {
    // The official binary includes a registered OAuth client for github.com.
    // The hosted endpoint requires each MCP host to register its own app.
    server: { transport: "stdio", command: "github-mcp-server", args: ["stdio"] },
    description: "Repositories, issues and pull requests",
    docs: "https://github.com/github/github-mcp-server/blob/main/docs/oauth-login.md",
    setup: "Use the official GitHub MCP binary with OAuth support. On first tool use, authorize in the browser or follow the device prompt. Restarting the server can require sign-in again.",
  },
  gmail: {
    server: oauth("https://gmailmcp.googleapis.com/mcp/v1", {
      ...google, scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    }),
    description: "Gmail messages and drafts",
    docs: "https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server",
    setup: googleSetup("Gmail"),
  },
  langfuse: {
    server: {
      transport: "http", url: "https://cloud.langfuse.com/api/public/mcp",
      oauth: false, headers: { Authorization: "Bearer ${LANGFUSE_SECRET_KEY}" },
    },
    description: "Langfuse Cloud EU traces and evaluations",
    docs: "https://langfuse.com/docs/api-and-data-platform/features/mcp-server",
    setup: "Use the secret key from Langfuse EU → Project Settings → API Keys. Supply the key without the Bearer prefix.",
  },
  "langfuse-docs": {
    server: { transport: "http", url: "https://langfuse.com/api/mcp" },
    description: "Langfuse documentation",
    docs: "https://langfuse.com/docs/docs-mcp",
  },
  linear: {
    server: oauth("https://mcp.linear.app/mcp"),
    description: "Linear issues and projects",
    docs: "https://linear.app/docs/mcp",
  },
  neon: {
    server: oauth("https://mcp.neon.tech/mcp"),
    description: "Neon databases and branches",
    docs: "https://neon.com/docs/ai/connect-mcp-clients-to-neon",
  },
  notion: {
    server: oauth("https://mcp.notion.com/mcp"),
    description: "Notion pages and databases",
    docs: "https://developers.notion.com/guides/mcp/common-mcp-clients",
  },
  playwright: {
    server: { transport: "stdio", command: "npx", args: ["-y", "@playwright/mcp@latest", "--isolated"] },
    description: "Browser automation in an isolated profile",
    docs: "https://github.com/microsoft/playwright-mcp",
  },
  posthog: {
    server: oauth("https://mcp.posthog.com/mcp"),
    description: "Product analytics and feature flags",
    docs: "https://posthog.com/docs/model-context-protocol",
  },
  sentry: {
    server: oauth("https://mcp.sentry.dev/mcp"),
    description: "Sentry issues and errors",
    docs: "https://docs.sentry.io/product/sentry-mcp",
  },
  slack: {
    server: oauth("https://mcp.slack.com/mcp", {
      clientIdEnv: "SLACK_MCP_CLIENT_ID", clientSecretEnv: "SLACK_MCP_CLIENT_SECRET", callbackPort: 19877,
      scopes: ["channels:read", "channels:history", "search:read.public"],
    }),
    description: "Slack messages and channels",
    docs: "https://docs.slack.dev/ai/slack-mcp-server/connect-to-harnesses",
    setup: "In your internal or Marketplace Slack app, enable Agents → Slack MCP Server. Set user scopes and redirects under OAuth & Permissions. Get the client ID and secret from Basic Information. Your workspace may require admin approval.",
  },
  vercel: {
    server: oauth("https://mcp.vercel.com"),
    description: "Vercel deployments and domains",
    docs: "https://vercel.com/docs/agent-resources/vercel-mcp",
  },
};

export const builtinMcps = (): CatalogMcp[] => Object.entries(presets).map(([name, preset]) => ({
  name, builtin: true, server: structuredClone(preset.server), configDigest: jsonDigest(preset.server),
}));

export const builtinCatalog = (): Catalog => ({
  config: {}, configPath: "", skills: [], commands: [], plugins: [], mcp: builtinMcps(),
});

// A custom server can have the same ID. Never direct someone to grant access
// or provide credentials for a service identified by its name alone.
export const matchingPreset = (name: string, server: McpServer): Preset | undefined => {
  const preset = Object.hasOwn(presets, name) ? presets[name] : undefined;
  if (!preset) return;
  const expected = preset.server;
  if (expected.transport === "http" && server.transport === "http") {
    return expected.url === server.url ? preset : undefined;
  }
  return jsonDigest(expected) === jsonDigest(server) ? preset : undefined;
};
