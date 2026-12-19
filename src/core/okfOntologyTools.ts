// Standalone files and OKF bundles use the same tool definitions.
import type { App, TFile } from "obsidian";
import { toOpenAiTool } from "obsidian-llm-hub-common/core";
import { getLocale } from "obsidian-llm-hub-common/i18n";
import {
  ONTOLOGY_TOOLS as SHARED_ONTOLOGY_TOOLS,
  createOkfOntologyToolContext,
  executeOntologyTool,
  isOntologyToolName,
} from "obsidian-llm-hub-common/skills";
import type { ToolDefinition } from "src/types";

export { isOntologyToolName };

export const ONTOLOGY_TOOLS: ToolDefinition[] = SHARED_ONTOLOGY_TOOLS.map(tool => toOpenAiTool(tool));

export function executeOkfOntologyTool(
  app: App,
  root: string | null,
  activeBundleIds: readonly string[],
  name: string,
  args: Record<string, unknown>,
  files: readonly TFile[] = [],
): Promise<Record<string, unknown>> {
  return executeOntologyTool(name, args, createOkfOntologyToolContext(app, root, activeBundleIds, getLocale(), files));
}
