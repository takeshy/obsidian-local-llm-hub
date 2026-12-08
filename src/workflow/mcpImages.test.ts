import { afterEach, expect, it, vi } from "vitest";
import { App } from "obsidian";
import { McpHttpClient } from "obsidian-llm-hub-common/mcp";
import { workflowHost, type ExecutionContext } from "obsidian-llm-hub-common/workflow";
import { buildOllamaMessages } from "obsidian-llm-hub-common/core";
import { DEFAULT_SETTINGS, type Message } from "../types";
import type { LocalLlmHubPlugin } from "../plugin";
import { configureLocalWorkflowHost } from "./host";

const stream = vi.hoisted(() => vi.fn(function* (..._args: unknown[]) {
  yield { type: "text", content: "Photo description" };
}));
vi.mock("../core/localLlmProvider", () => ({ localLlmChatStream: stream }));
afterEach(() => vi.restoreAllMocks());

it("sends the MCP image with the command prompt and saves the resulting description", async () => {
  vi.spyOn(McpHttpClient.prototype, "callToolRaw").mockResolvedValue({
    content: [{ type: "image", data: "QUJD", mimeType: "image/png" }],
  });
  const context: ExecutionContext = { variables: new Map(), logs: [] };
  const plugin = { settings: DEFAULT_SETTINGS } as LocalLlmHubPlugin;
  configureLocalWorkflowHost(plugin);
  const app = new App();
  const host = workflowHost();
  await host.runMcpNode!({ app, node: {
    id: "read", canvasNodeId: "read", type: "mcp",
    properties: { url: "https://example.test/mcp", tool: "read_photo", saveImageTo: "photo" },
  }, context });
  await host.runCommandNode({ app, context, traceId: null, node: {
    id: "describe", canvasNodeId: "describe", type: "command",
    properties: { prompt: "Describe the photo", attachments: "photo", saveTo: "description",
      model: "vision", ragSetting: "__none__", vaultTools: "none", enableTools: "false" },
  } });
  const messages = stream.mock.calls[0][1] as Message[];
  expect(messages[0].content).toBe("Describe the photo");
  expect(buildOllamaMessages(messages, "")[0].images).toEqual(["QUJD"]);
  expect(context.variables.get("description")).toBe("Photo description");
});
