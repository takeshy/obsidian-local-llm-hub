import type { LocalLlmConfig } from "../types";

function httpOrigin(baseUrl: string): string | undefined {
  try {
    const url = new URL(baseUrl);
    if (url.protocol === "http:" || url.protocol === "https:") return url.origin;
  } catch {
    // An invalid or incomplete URL must not inherit credentials.
  }
  return undefined;
}

export function resolveEmbeddingConnection(config: LocalLlmConfig, override?: string) {
  // Leave path normalization to each request builder. Model discovery already does it.
  const baseUrl = override || config.baseUrl;
  const chatOrigin = httpOrigin(config.baseUrl);
  return {
    baseUrl,
    apiKey: chatOrigin && chatOrigin === httpOrigin(baseUrl) ? config.apiKey : undefined,
    framework: override ? undefined : config.framework,
  };
}
