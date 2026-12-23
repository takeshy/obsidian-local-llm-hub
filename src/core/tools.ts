import { toOpenAiTool } from "obsidian-llm-hub-common/core";
import type { App } from "obsidian";
import type { LoadedSkill } from "obsidian-llm-hub-common/skills";
import { createSkillToolset } from "obsidian-llm-hub-common/workflow";
import type { ToolDefinition, VaultToolMode } from "../types";

const readTimeline: ToolDefinition = {
  type: "function",
  function: {
    name: "read_timeline",
    description: "Read activity recorded by Dashboard Hub in an Obsidian Timeline for a day. Use this when asked what the user did today or on a specific date. Includes manual Timeline posts, Calendar plans created that day, memo activity, and Kanban status changes.",
    parameters: {
      type: "object",
      properties: {
        date: { type: "string", description: "Local date in YYYY-MM-DD format. Defaults to today." },
        timelineName: { type: "string", description: "Timeline name. Defaults to Timeline." },
      },
      required: [],
    },
  },
};

// All vault tool definitions
export const readNoteTool: ToolDefinition = {
  type: "function",
  function: {
    name: "read_note",
    description: "Read a supported vault file by its path. For large text files, use startLine and endLine to read only the relevant lines and reduce token usage; the response includes the selected range and total line count. Omit both to read the full text. PDFs are attached for PDF-capable models or have their text extracted as a fallback; select pages with startPage and endPage (set both for one page), or use section for a PDF bookmark title. Do not mix line and page ranges.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path relative to vault root (e.g. 'folder/note.md', 'folder/board.canvas', or 'folder/document.pdf')" },
        startLine: { type: "integer", description: "For text files, the 1-based first line to read (inclusive). Defaults to line 1." },
        endLine: { type: "integer", description: "For text files, the 1-based last line to read (inclusive). Defaults to the final line." },
        section: { type: "string", description: "PDF bookmark title, e.g. Introduction. Includes subsections. On shared pages, use only content under the requested heading. Omit page and line ranges." },
        startPage: { type: "integer", description: "For PDFs, the 1-based first page to read (inclusive). Defaults to page 1." },
        endPage: { type: "integer", description: "For PDFs, the 1-based last page to read (inclusive). Defaults to the final page." },
      },
      required: ["path"],
    },
  },
};

const createNote: ToolDefinition = {
  type: "function",
  function: {
    name: "create_note",
    description: "Create a new text-based vault file with the given content. Fails if the file already exists.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path for the new vault file. If no extension is provided, .md is added automatically." },
        content: { type: "string", description: "Text content for the file (for example Markdown, Canvas JSON, Bases YAML, or plain text)" },
      },
      required: ["path", "content"],
    },
  },
};

const searchNotes: ToolDefinition = {
  type: "function",
  function: {
    name: "search_notes",
    description: "Search vault files containing the given query text in their content or filename. PDFs match by filename only — read their contents with read_note.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
        limit: { type: "string", description: "Max results to return (default: 10)" },
      },
      required: ["query"],
    },
  },
};

const listNotes: ToolDefinition = {
  type: "function",
  function: {
    name: "list_notes",
    description: "List readable vault files (text files and PDFs) in a folder. Copy returned paths exactly into read_note, including literal spaces.",
    parameters: {
      type: "object",
      properties: {
        folder: { type: "string", description: "Folder path (empty string for vault root)" },
        recursive: { type: "string", description: "'true' to include subfolders (default: 'false')" },
      },
      required: [],
    },
  },
};

const listFolders: ToolDefinition = {
  type: "function",
  function: {
    name: "list_folders",
    description: "List subfolders of a given folder.",
    parameters: {
      type: "object",
      properties: {
        folder: { type: "string", description: "Parent folder path (empty string for vault root)" },
      },
      required: [],
    },
  },
};

const getActiveNote: ToolDefinition = {
  type: "function",
  function: {
    name: "get_active_note",
    description: "Get information about the currently active (open) vault file, including its path and text content. For a request about a page or section of the open PDF, use this tool to get its path, then use read_note.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
};

const updateNote: ToolDefinition = {
  type: "function",
  function: {
    name: "update_note",
    description: "Propose an update to an existing text-based vault file. Supports replace, append, or prepend modes; the user reviews the resulting diff before it is applied.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path of the vault file to update" },
        content: { type: "string", description: "The new content" },
        mode: { type: "string", description: "Update mode", enum: ["replace", "append", "prepend"] },
      },
      required: ["path", "content"],
    },
  },
};

const renameNote: ToolDefinition = {
  type: "function",
  function: {
    name: "rename_note",
    description: "Rename or move a text-based vault file to a new path.",
    parameters: {
      type: "object",
      properties: {
        oldPath: { type: "string", description: "Current file path" },
        newPath: { type: "string", description: "New file path" },
      },
      required: ["oldPath", "newPath"],
    },
  },
};

const createFolder: ToolDefinition = {
  type: "function",
  function: {
    name: "create_folder",
    description: "Create a new folder in the vault.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Folder path to create" },
      },
      required: ["path"],
    },
  },
};

const proposeEdit: ToolDefinition = {
  type: "function",
  function: {
    name: "propose_edit",
    description: "Propose an edit to an existing text-based vault file. Provide the full new content. The user will review the diff before applying.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path of the vault file to edit" },
        content: { type: "string", description: "The full new content of the vault file" },
      },
      required: ["path", "content"],
    },
  },
};

export const REWRITE_ACTIVE_NOTE_PROMPT = "\n\nWhen the user asks you to change the open note (including rewriting or translating it in place), call get_active_note, then call replace_active_note. Put only the revised note body in content. Keep its Markdown structure and leave the user request, commentary and translation labels out of the file. Report completion only after the tool succeeds. If the user only asks for an example or a translation in chat, reply in chat.";

export const replaceActiveNoteTool: ToolDefinition = {
  type: "function",
  function: {
    name: "replace_active_note",
    description: "Save a rewrite of the open note read by get_active_note this turn. Use for in-place edits or translations of the open note. For a different note named in the request, use read_note and propose_edit with its path.",
    parameters: {
      type: "object",
      properties: {
        content: { type: "string", description: "Only the complete new file contents. Preserve Markdown formatting and unaffected text." },
      },
      required: ["content"],
    },
  },
};

const deleteNote: ToolDefinition = {
  type: "function",
  function: {
    name: "delete_note",
    description: "Propose moving an existing text-based vault file to the trash. The user reviews its removal before it is applied.",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "File path to delete" } },
      required: ["path"],
    },
  },
};

const bulkProposeEdit: ToolDefinition = {
  type: "function",
  function: {
    name: "bulk_propose_edit",
    description: "Propose full-content edits to multiple existing vault files. The chat write approval setting applies to each file.",
    parameters: {
      type: "object",
      properties: {
        edits: {
          type: "array",
          items: {
            type: "object",
            properties: {
              path: { type: "string" },
              content: { type: "string" },
            },
            required: ["path", "content"],
          },
        },
      },
      required: ["edits"],
    },
  },
};

const bulkDeleteNotes: ToolDefinition = {
  type: "function",
  function: {
    name: "bulk_delete_notes",
    description: "Propose moving multiple vault files to the trash. Each deletion requires user confirmation.",
    parameters: {
      type: "object",
      properties: { paths: { type: "array", items: { type: "string" } } },
      required: ["paths"],
    },
  },
};

const bulkRenameNotes: ToolDefinition = {
  type: "function",
  function: {
    name: "bulk_rename_notes",
    description: "Propose renaming multiple vault files. Each rename requires user confirmation.",
    parameters: {
      type: "object",
      properties: {
        renames: {
          type: "array",
          items: {
            type: "object",
            properties: {
              oldPath: { type: "string" },
              newPath: { type: "string" },
            },
            required: ["oldPath", "newPath"],
          },
        },
      },
      required: ["renames"],
    },
  },
};

export { SKILL_WORKFLOW_TOOL_NAME } from "obsidian-llm-hub-common/skills";

/** Local models expect OpenAI function declarations but share the skill dispatcher. */
export function createLocalSkillToolset(app: App, skills: LoadedSkill[], vaultToolAllowedFolders: string[] | undefined) {
  const set = createSkillToolset(app, skills, { readSkillMarker: false, vaultToolAllowedFolders });
  return { ...set, tools: set.tools.map(toOpenAiTool) };
}

// Search tools (excluded in "noSearch" mode)
const searchToolNames = new Set(["search_notes", "list_notes"]);

// All vault tools
const allVaultTools: ToolDefinition[] = [
  readTimeline, readNoteTool, createNote, updateNote, renameNote, createFolder,
  searchNotes, listNotes, listFolders, getActiveNote, proposeEdit, deleteNote,
  bulkProposeEdit, bulkDeleteNotes, bulkRenameNotes,
];

/** A model rejecting tools or a one-turn slash command never changes the saved mode. */
export function getChatVaultMode(preferred: VaultToolMode, override: VaultToolMode | null, unavailable: boolean): VaultToolMode {
  if (unavailable) return "none";
  const mode = override ?? preferred;
  return ["all", "noSearch", "readOnly", "none"].includes(mode) ? mode : "none";
}

/**
 * Get vault tools based on the current mode.
 * - "all": all tools
 * - "noSearch": all tools except search_notes and list_notes
 * - "readOnly": search and read tools only
 * - "none": no tools
 */
export function getVaultTools(mode: VaultToolMode): ToolDefinition[] {
  if (mode === "readOnly") return allVaultTools.filter(tool => isVaultToolAllowed(tool.function.name, mode));
  if (mode === "none") return [];
  if (mode === "noSearch") return allVaultTools.filter(t => !searchToolNames.has(t.function.name));
  return allVaultTools;
}

/** External MCP and skill tools have independent permissions. */
export function isVaultToolAllowed(name: string, mode: VaultToolMode): boolean {
  if (name === "replace_active_note") return mode === "all" || mode === "noSearch";
  if (!allVaultTools.some(tool => tool.function.name === name)) return true;
  if (mode === "none") return false;
  if (mode === "noSearch") return !searchToolNames.has(name);
  if (mode === "readOnly") return ["read_timeline", "read_note", "search_notes", "list_notes", "list_folders", "get_active_note"].includes(name);
  return true;
}
