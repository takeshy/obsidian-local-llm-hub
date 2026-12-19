// The OKF ontology tools live in the shared library. They are offered with
// read_okf_document, so the okf-ontology skill can validate what it writes
// and chats can classify facts against a bundle's ontology.md.
// Local models are told about tools in the OpenAI wire shape, as with read_okf_document.
import type { App } from "obsidian";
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
): Promise<Record<string, unknown>> {
  return executeOntologyTool(name, args, createOkfOntologyToolContext(app, root, activeBundleIds, getLocale()));
}
