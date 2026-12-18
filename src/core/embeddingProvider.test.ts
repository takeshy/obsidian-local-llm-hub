import { beforeEach, describe, expect, it, vi } from "vitest";

const requestUrl = vi.hoisted(() => vi.fn());

vi.mock("obsidian", () => ({ requestUrl }));

import { generateEmbeddings } from "./embeddingProvider";
import { DEFAULT_RAG_SETTING, type LocalLlmConfig } from "../types";

const config: LocalLlmConfig = {
  framework: "ollama",
  baseUrl: "http://localhost:11434",
  apiKey: "",
  model: "",
};

describe("generateEmbeddings", () => {
  beforeEach(() => {
    requestUrl.mockReset();
    requestUrl.mockResolvedValue({
      json: { data: [{ embedding: [1, 2, 3], index: 0 }] },
    });
  });

  it("removes a trailing slash from the embedding server URL", async () => {
    await generateEmbeddings(
      ["test"],
      {
        ...DEFAULT_RAG_SETTING,
        embeddingBaseUrl: "http://localhost:11434/",
        embeddingModel: "nomic-embed-text:latest",
      },
      config,
    );

    expect(requestUrl).toHaveBeenCalledWith(expect.objectContaining({
      url: "http://localhost:11434/v1/embeddings",
    }));
  });

  it.each([
    [undefined, "https://chat.example.test", true],
    ["https://CHAT.example.test:443/embeddings/", "https://CHAT.example.test:443/embeddings", true],
    ["https://chat.example.test/team/v1/v1/", "https://chat.example.test/team/v1", true],
    ["https://embedding.example.test", "https://embedding.example.test", false],
    ["https://chat.example.test:8443", "https://chat.example.test:8443", false],
    ["http://chat.example.test", "http://chat.example.test", false],
  ])("scopes the chat credential when the embedding URL is %s", async (override, target, hasAuth) => {
    await generateEmbeddings(["test"], {
      ...DEFAULT_RAG_SETTING,
      embeddingBaseUrl: override ?? "",
      embeddingModel: "embedding-model",
    }, { ...config, baseUrl: "https://chat.example.test", apiKey: "test-chat-key" });

    expect(requestUrl).toHaveBeenCalledWith(expect.objectContaining({
      url: `${target}/v1/embeddings`,
      headers: {
        "Content-Type": "application/json",
        ...(hasAuth ? { Authorization: "Bearer test-chat-key" } : {}),
      },
    }));
  });

  it.each(["invalid URL", "ftp://chat.example.test"])(
    "withholds the key even when both servers use %s",
    async (baseUrl) => {
      await generateEmbeddings(["test"], DEFAULT_RAG_SETTING, {
        ...config, baseUrl, apiKey: "test-chat-key",
      });
      expect(requestUrl.mock.calls[0][0].headers).not.toHaveProperty("Authorization");
    },
  );

  it.each([
    ["", "/v1/openai/embeddings"],
    [config.baseUrl, "/v1/embeddings"],
  ])("uses the AnythingLLM embedding path only without an override (%s)", async (embeddingBaseUrl, path) => {
    await generateEmbeddings(["test"], { ...DEFAULT_RAG_SETTING, embeddingBaseUrl }, {
      ...config, framework: "anythingllm",
    });
    expect(requestUrl).toHaveBeenCalledWith(expect.objectContaining({
      url: config.baseUrl + path,
    }));
  });
});
