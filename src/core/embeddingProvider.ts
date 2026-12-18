/**
 * Embedding Provider
 * Generates embeddings via OpenAI-compatible /v1/embeddings endpoint
 * Uses Obsidian's requestUrl to bypass CORS
 */

import { requestUrl } from "obsidian";
import { authHeaders, normalizeServerBaseUrl, openaiPathPrefix } from "obsidian-llm-hub-common/core";
import type { LocalLlmConfig, RagSetting } from "../types";
import { resolveEmbeddingConnection } from "./embeddingConnection";

interface EmbeddingResponse {
  data: { embedding: number[]; index: number }[];
  usage?: { prompt_tokens?: number; total_tokens?: number };
}

/**
 * Generate embeddings for a batch of texts
 */
export async function generateEmbeddings(
  texts: string[],
  ragSetting: RagSetting,
  llmConfig: LocalLlmConfig,
): Promise<number[][]> {
  const { baseUrl, apiKey, framework } = resolveEmbeddingConnection(llmConfig, ragSetting.embeddingBaseUrl);
  const response = await requestUrl({
    url: `${normalizeServerBaseUrl(baseUrl)}${openaiPathPrefix(framework)}/embeddings`,
    method: "POST",
    headers: authHeaders(apiKey),
    body: JSON.stringify({
      model: ragSetting.embeddingModel,
      input: texts,
    }),
  });

  const data = response.json as EmbeddingResponse;
  // Sort by index to maintain order
  const sorted = [...data.data].sort((a, b) => a.index - b.index);
  return sorted.map(d => d.embedding);
}

/**
 * Generate embedding for a single text
 */
export async function generateEmbedding(
  text: string,
  ragSetting: RagSetting,
  llmConfig: LocalLlmConfig,
): Promise<number[]> {
  const results = await generateEmbeddings([text], ragSetting, llmConfig);
  return results[0];
}
