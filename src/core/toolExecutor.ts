import { isVaultToolAllowed } from "./tools";
import { TFile, TFolder, type App } from "obsidian";
import type { Attachment, PdfInputMode, ToolCall } from "../types";
import type { McpManager } from "./mcpManager";
import { getEditHistoryManager } from "./editHistory";
import { EMPTY_JAVASCRIPT_RESULT, executeSandboxedJS } from "./sandboxExecutor";
import { ensureMarkdownExtensionIfMissing, getVaultReadableFiles, isVaultReadableFile, isVaultTextFile } from "./vaultFileTypes";
import { readTimelineEntriesForDay, sanitizeTimelineName } from "./timelineReader";
import { formatError } from "obsidian-llm-hub-common/core";
import { workflowHost } from "obsidian-llm-hub-common/workflow";
import {
  extractPdfTextWithOffsets,
  formatExtractedPdfText,
  getOpenFileAfterApplyPreference,
  openSavedNote,
  readPdfAttachment,
  findPdfSection,
  MAX_NATIVE_PDF_BYTES,
  readNote,
} from "obsidian-llm-hub-common/vault";
import {
  autoApprovesNoteWrite,
  type ChatWriteApproval,
  assertVaultToolFileAllowed,
  assertVaultToolFolderNavigable,
  assertVaultToolPathAllowed,
  isFileAllowedForVaultTools,
  isPathNavigableForVaultTools,
} from "obsidian-llm-hub-common/core";

export interface ToolExecutionResult {
  success: boolean;
  result: string;
  cancelled?: boolean;
  attachments?: Attachment[];
}

/** Base64 inflates by 4/3, while compatible gateways commonly cap requests near 32 MB. */

export type ProposeEditDecision = boolean | {
  accepted: boolean;
  feedback?: string;
  cancelled?: boolean;
  openFile?: boolean;
};

// Callback for edit confirmation. A feedback-bearing rejection asks the model to revise its proposal.
export type ProposeEditCallback = (
  path: string,
  oldContent: string,
  newContent: string,
  context?: { mode: "create" | "overwrite" | "rename"; targetPath?: string },
) => Promise<ProposeEditDecision>;

// Callback for skill workflow execution
export type SkillWorkflowExecutor = (workflowId: string, variablesJson?: string) => Promise<string>;

export interface ToolExecutorOptions {
  app: App;
  onProposeEdit?: ProposeEditCallback;
  namedNoteTurn?: { paths: string[]; readFiles: Set<TFile> };
  activeNoteTurn?: { file: TFile; readContent?: string };
  chatWriteApproval?: ChatWriteApproval;
  mcpManager?: McpManager;
  onRunSkillWorkflow?: SkillWorkflowExecutor;
  vaultToolAllowedFolders?: string[];
  pdfInputMode?: PdfInputMode;
  skipMcpApproval?: boolean;
  vaultToolMode?: import("../types").VaultToolMode;
}

async function confirmNoteWrite(
  options: ToolExecutorOptions, ...proposal: Parameters<ProposeEditCallback>
): Promise<ProposeEditDecision> {
  if (!options.onProposeEdit) return true;
  if (autoApprovesNoteWrite(proposal[0], options.chatWriteApproval)) {
    return { accepted: true, openFile: getOpenFileAfterApplyPreference(options.app) };
  }
  return options.onProposeEdit(...proposal);
}

function rejectedEditResult(decision: ProposeEditDecision): ToolExecutionResult | null {
  const accepted = typeof decision === "boolean" ? decision : decision.accepted;
  if (accepted) return null;

  const feedback = typeof decision === "boolean" ? "" : decision.feedback?.trim() || "";
  const result: ToolExecutionResult = {
    success: false,
    result: feedback
      ? `Edit was not applied. The user requested these changes:\n${feedback}\nRevise the edit and propose it again.`
      : "Edit was rejected by the user.",
  };
  if (typeof decision !== "boolean" && decision.cancelled === true) result.cancelled = true;
  return result;
}

async function openFileIfRequested(app: App, file: TFile, decision?: ProposeEditDecision): Promise<void> {
  if (typeof decision !== "boolean" && decision?.openFile) {
    await openSavedNote(app, file);
  }
}

// Comparison key only. Vault operations receive the original, indexed path.
function searchablePath(path: string): string {
  return path.replace(/%20/gi, " ").normalize("NFC").replace(/\s+/gu, "").toLowerCase();
}

// A small model can reinsert spaces even after seeing the exact title. Only repair
// a path to a note explicitly named this turn, and only write after a full read.
function namedNotePath(options: ToolExecutorOptions, requested: string, forWrite: boolean): string {
  const turn = options.namedNoteTurn;
  if (!turn?.paths.length || typeof requested !== "string" || turn.paths.includes(requested)) return requested;
  const key = searchablePath(ensureMarkdownExtensionIfMissing(requested));
  const matches = turn.paths.filter(path => searchablePath(path) === key);
  if (matches.length !== 1) return requested;
  const file = options.app.vault.getAbstractFileByPath(matches[0]);
  if (!(file instanceof TFile) || (forWrite && !turn.readFiles.has(file))) return requested;
  if (options.app.vault.getAbstractFileByPath(requested)) {
    throw new Error(`"${requested}" and "${file.path}" are different existing paths. Use the exact path named in the request.`);
  }
  return file.path;
}

export async function executeToolCall(
  toolCall: ToolCall,
  options: ToolExecutorOptions,
): Promise<ToolExecutionResult> {
  const { app } = options;
  const args = toolCall.args;
  const allowedFolders = options.vaultToolAllowedFolders;

  try {
    if (options.vaultToolMode && !isVaultToolAllowed(toolCall.name, options.vaultToolMode)) {
      return { success: false, result: `Vault tool is disabled in ${options.vaultToolMode} mode: ${toolCall.name}` };
    }
    switch (toolCall.name) {
      case "read_timeline": {
        const timelineName = sanitizeTimelineName((args.timelineName as string | undefined) || "Timeline");
        assertVaultToolPathAllowed(`Dashboards/Timeline/${timelineName}`, allowedFolders);
        const now = new Date();
        const pad = (value: number) => String(value).padStart(2, "0");
        const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
        const date = (args.date as string | undefined) || today;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          return { success: false, result: "date must use YYYY-MM-DD format" };
        }
        const entries = await readTimelineEntriesForDay(app.vault, timelineName, date);
        return {
          success: true,
          result: entries.length > 0
            ? `Timeline: ${timelineName}\nDate: ${date}\nEntries: ${entries.length}\n\n${entries.join("\n\n---\n\n")}`
            : `No Timeline activity found for ${date} in ${timelineName}.`,
        };
      }

      case "read_note": {
        const path = namedNotePath(options, args.path as string, false);
        let startPage = args.startPage == null ? undefined : Number(args.startPage);
        let endPage = args.endPage == null ? undefined : Number(args.endPage);
        const startLine = args.startLine == null ? undefined : Number(args.startLine);
        const endLine = args.endLine == null ? undefined : Number(args.endLine);
        const hasLineRange = startLine !== undefined || endLine !== undefined;
        const hasPageRange = startPage !== undefined || endPage !== undefined;
        if (["startLine", "endLine"].some(key => args[key] != null
          && ((typeof args[key] !== "number" && typeof args[key] !== "string")
            || !Number.isSafeInteger(Number(args[key])) || Number(args[key]) < 1))) {
          return { success: false, result: "startLine and endLine must be positive integers" };
        }
        if (startLine !== undefined && endLine !== undefined && startLine > endLine) {
          return { success: false, result: "startLine must be less than or equal to endLine" };
        }
        if (hasLineRange && hasPageRange) {
          return { success: false, result: "Do not mix text line ranges with PDF page ranges." };
        }
        if ((startPage !== undefined && (!Number.isInteger(startPage) || startPage < 1))
          || (endPage !== undefined && (!Number.isInteger(endPage) || endPage < 1))) {
          return { success: false, result: "startPage and endPage must be positive integers" };
        }
        if (startPage !== undefined && endPage !== undefined && startPage > endPage) {
          return { success: false, result: "startPage must be less than or equal to endPage" };
        }
        assertVaultToolPathAllowed(path, allowedFolders);
        const file = app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) {
          const canSuggest = options.vaultToolMode === undefined || options.vaultToolMode === "all" || options.vaultToolMode === "readOnly";
          const requested = typeof path === "string" ? searchablePath(ensureMarkdownExtensionIfMissing(path)) : "";
          const candidates = canSuggest && requested ? getVaultReadableFiles(app)
            .filter(file => isFileAllowedForVaultTools(file, allowedFolders) &&
              (searchablePath(file.path) === requested || searchablePath(file.name) === requested))
            .slice(0, 5).map(file => file.path) : [];
          const hint = candidates.length ? ` Matching paths: ${JSON.stringify(candidates)}.` : "";
          return { success: false, result: `File not found: ${path}.${hint} Use the exact vault-relative path including its extension and literal spaces.` };
        }
        assertVaultToolFileAllowed(file, allowedFolders);
        const extension = file.extension.toLowerCase();
        if (!isVaultReadableFile(file)) {
          return {
            success: false,
            result: `"${file.path}" is not a readable note (unsupported file type "${extension || "none"}").`,
          };
        }
        if (args.section != null) {
          if (extension !== "pdf" || typeof args.section !== "string" || !args.section.trim() || hasLineRange || hasPageRange) {
            return { success: false, result: "Specify a PDF bookmark title without page or line ranges." };
          }
          ({ startPage, endPage } = await findPdfSection(app, file, args.section));
        }
        if (extension === "pdf") {
          const selectedPages = startPage !== undefined || endPage !== undefined;
          if (hasLineRange) {
            return { success: false, result: "Line ranges are supported for text files only. Use startPage and endPage for PDFs." };
          }
          // Oversized PDFs use their text layer instead of creating an
          // over-limit request or a very large temporary base64 string.
          if (options.pdfInputMode === "native" && (selectedPages || (file.stat?.size ?? 0) <= MAX_NATIVE_PDF_BYTES)) {
            let attached: Awaited<ReturnType<typeof readPdfAttachment>>;
            try {
              attached = await readPdfAttachment(app, file, startPage, endPage);
            } catch (error) {
              return { success: false, result: formatError(error) };
            }
            if (attached) {
              return {
                success: true,
                result: `PDF${attached.pageRange ? ` pages ${attached.pageRange}` : ""} attached: ${file.path}`,
                attachments: [attached.attachment],
              };
            }
          }
          const extracted = await extractPdfTextWithOffsets(app, file.path, startPage, endPage);
          if (!extracted?.text.trim()) {
            return {
              success: false,
              result: "The PDF has no extractable text. Enable native PDF input with a PDF-capable local server and model to read scanned pages, images, charts, or diagrams.",
            };
          }
          const pageRange = selectedPages
            ? `PDF pages ${startPage ?? 1}-${Math.min(endPage ?? extracted.numPages, extracted.numPages)}\n\n`
            : "";
          return { success: true, result: pageRange + formatExtractedPdfText(extracted) };
        }
        if (hasPageRange) {
          return { success: false, result: "Page ranges are supported for PDFs only. Use startLine and endLine for text files." };
        }
        if (hasLineRange) {
          const selected = await readNote(
            app, file.path, false, Number.POSITIVE_INFINITY, "extract-text",
            undefined, undefined, startLine, endLine,
          );
          if (!selected.success) {
            return { success: false, result: selected.error ?? "Could not read the requested line range." };
          }
          if ((selected.startLine ?? 1) > (selected.totalLines ?? 1)) {
            return {
              success: false,
              result: `Line ${selected.startLine} is past the end of "${file.path}" (${selected.totalLines} lines).`,
            };
          }
          return {
            success: true,
            result: `Lines ${selected.startLine}-${selected.endLine} of ${selected.totalLines} from "${file.path}"\n\n${selected.content ?? ""}`,
          };
        }
        const content = await app.vault.cachedRead(file);
        if (options.namedNoteTurn?.paths.includes(file.path)) options.namedNoteTurn.readFiles.add(file);
        return { success: true, result: path === args.path ? content : `Path: ${file.path}\n\n${content}` };
      }

      case "create_note": {
        const path = ensureMarkdownExtensionIfMissing(args.path as string);
        assertVaultToolPathAllowed(path, allowedFolders);
        const content = args.content as string;
        // Obsidian keeps dot-folders (e.g. a ".skills" skills folder) out of
        // its Vault index, so ask the adapter as well before deciding a file
        // or folder does not exist.
        const existsOnDisk = async (target: string) => {
          try { return await app.vault.adapter?.exists(target) ?? false; } catch { return false; }
        };
        if (app.vault.getAbstractFileByPath(path) || await existsOnDisk(path)) {
          return { success: false, result: `File already exists: ${path}` };
        }
        const decision = await confirmNoteWrite(options, path, "", content, { mode: "create" });
        const rejection = rejectedEditResult(decision);
        if (rejection) return rejection;
        // Ensure parent folder exists
        const parentPath = path.substring(0, path.lastIndexOf("/"));
        if (parentPath && !app.vault.getAbstractFileByPath(parentPath) && !await existsOnDisk(parentPath)) {
          await app.vault.createFolder(parentPath);
        }
        const created = await app.vault.create(path, content);
        // Vault events do not fire inside dot-folders, so tell the chat to
        // rediscover skills when one was created (e.g. by skill-creator).
        if (path === "SKILL.md" || path.endsWith("/SKILL.md")) workflowHost().notifySkillsChanged();
        await openFileIfRequested(app, created, decision);
        return { success: true, result: `Created: ${path}` };
      }

      case "search_notes": {
        const query = (args.query as string).toLowerCase();
        const limit = parseInt(args.limit as string || "10", 10);
        const files = getVaultReadableFiles(app)
          .filter((file) => isFileAllowedForVaultTools(file, allowedFolders));
        const results: { path: string; snippet: string }[] = [];

        // Search paths first so a mention in a chat history cannot displace the note itself.
        // Tolerate spacing differences during discovery, and always return the real path.
        const titleQuery = searchablePath(query);
        const pathMatches = files.filter(file => file.path.toLowerCase().includes(query)
          || (titleQuery.length > 0 && searchablePath(file.path).includes(titleQuery)));
        for (const file of pathMatches) {
          if (results.length >= limit) break;
          const snippet = isVaultTextFile(file) ? (await app.vault.cachedRead(file)).slice(0, 200) : "(PDF — call read_note for its contents)";
          results.push({ path: file.path, snippet });
        }
        const foundByPath = new Set(pathMatches);
        for (const file of files) {
          if (results.length >= limit) break;
          if (foundByPath.has(file) || !isVaultTextFile(file)) continue;
          // Check content
          const content = await app.vault.cachedRead(file);
          const idx = content.toLowerCase().indexOf(query);
          if (idx !== -1) {
            const start = Math.max(0, idx - 50);
            const end = Math.min(content.length, idx + query.length + 150);
            results.push({ path: file.path, snippet: `...${content.slice(start, end)}...` });
          }
        }

        if (results.length === 0) {
          return { success: true, result: "No readable vault files found matching the query." };
        }
        return {
          success: true,
          result: results.map(r => `[${r.path}]\n${r.snippet}`).join("\n\n---\n\n"),
        };
      }

      case "list_notes": {
        const folder = (args.folder as string) || "";
        if (folder) assertVaultToolPathAllowed(folder, allowedFolders);
        const recursive = args.recursive === true || args.recursive === "true";
        const files = getVaultReadableFiles(app)
          .filter((file) => isFileAllowedForVaultTools(file, allowedFolders))
          .filter(f => {
            if (!folder) return recursive || !f.path.includes("/");
            if (recursive) return f.path.startsWith(folder + "/");
            const dir = f.path.substring(0, f.path.lastIndexOf("/"));
            return dir === folder;
          })
          .map(f => f.path)
          .sort();

        return { success: true, result: files.length > 0 ? files.join("\n") : "No readable vault files found." };
      }

      case "list_folders": {
        const parentFolder = (args.folder as string) || "";
        if (parentFolder) assertVaultToolFolderNavigable(parentFolder, allowedFolders);
        const folders: string[] = [];
        const root = parentFolder
          ? app.vault.getAbstractFileByPath(parentFolder)
          : app.vault.getRoot();

        if (root instanceof TFolder) {
          for (const child of root.children) {
            if (child instanceof TFolder) {
              if (isPathNavigableForVaultTools(child.path, allowedFolders)) {
                folders.push(child.path);
              }
            }
          }
        }
        return { success: true, result: folders.length > 0 ? folders.sort().join("\n") : "No subfolders found." };
      }

      case "get_active_note": {
        const activeFile = options.activeNoteTurn?.file ?? app.workspace.getActiveFile();
        if (!activeFile) {
          return { success: true, result: "No vault file is currently open." };
        }
        assertVaultToolFileAllowed(activeFile, allowedFolders);
        if (activeFile.extension.toLowerCase() === "pdf") {
          return { success: true, result: `Open PDF: ${activeFile.path}. Use read_note with this path and the requested startPage/endPage or section title.` };
        }
        const content = await app.vault.cachedRead(activeFile);
        if (options.activeNoteTurn) options.activeNoteTurn.readContent = content;
        return {
          success: true,
          result: `Path: ${activeFile.path}\nSize: ${activeFile.stat.size} bytes\nModified: ${new Date(activeFile.stat.mtime).toISOString()}\n\n${content}`,
        };
      }

      case "update_note": {
        const path = namedNotePath(options, args.path as string, true);
        assertVaultToolPathAllowed(path, allowedFolders);
        const content = args.content as string;
        const mode = (args.mode as string) || "replace";
        const file = app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) {
          return { success: false, result: `File not found: ${path}` };
        }
        assertVaultToolFileAllowed(file, allowedFolders);
        const existing = await app.vault.cachedRead(file);
        let newContent: string;
        if (mode === "append") {
          newContent = `${existing}\n${content}`;
        } else if (mode === "prepend") {
          newContent = `${content}\n${existing}`;
        } else {
          newContent = content;
        }

        const decision = await confirmNoteWrite(options, path, existing, newContent);
        const rejection = rejectedEditResult(decision);
        if (rejection) return rejection;

        const historyManager = getEditHistoryManager();
        if (historyManager) {
          await historyManager.ensureSnapshot(path);
          historyManager.saveEdit({ path, modifiedContent: newContent, source: "propose_edit" });
        }
        await app.vault.modify(file, newContent);
        await openFileIfRequested(app, file, decision);
        return { success: true, result: `Updated ${path} (${mode})` };
      }

      case "rename_note": {
        const oldPath = args.oldPath as string;
        const newPath = ensureMarkdownExtensionIfMissing(args.newPath as string);
        assertVaultToolPathAllowed(oldPath, allowedFolders);
        assertVaultToolPathAllowed(newPath, allowedFolders);
        const file = app.vault.getAbstractFileByPath(oldPath);
        if (!(file instanceof TFile)) {
          return { success: false, result: `File not found: ${oldPath}` };
        }
        assertVaultToolFileAllowed(file, allowedFolders);
        if (app.vault.getAbstractFileByPath(newPath)) {
          return { success: false, result: `File already exists: ${newPath}` };
        }
        let decision: ProposeEditDecision | undefined;
        if (options.onProposeEdit) {
          const content = await app.vault.cachedRead(file);
          decision = await options.onProposeEdit(oldPath, content, content, {
            mode: "rename",
            targetPath: newPath,
          });
          const rejection = rejectedEditResult(decision);
          if (rejection) return rejection;
        }
        await app.fileManager.renameFile(file, newPath);
        await openFileIfRequested(app, file, decision);
        return { success: true, result: `Renamed ${oldPath} → ${newPath}` };
      }

      case "create_folder": {
        const path = args.path as string;
        assertVaultToolPathAllowed(path, allowedFolders);
        if (app.vault.getAbstractFileByPath(path)) {
          return { success: false, result: `Folder already exists: ${path}` };
        }
        await app.vault.createFolder(path);
        return { success: true, result: `Created folder: ${path}` };
      }

      case "replace_active_note":
      case "propose_edit": {
        const activeNote = toolCall.name === "replace_active_note" ? options.activeNoteTurn : undefined;
        if (toolCall.name === "replace_active_note" && activeNote?.readContent === undefined) {
          return { success: false, result: "Read the open note with get_active_note before replacing it." };
        }
        const path = activeNote?.file.path ?? namedNotePath(options, args.path as string, true);
        assertVaultToolPathAllowed(path, allowedFolders);
        const newContent = args.content;
        if (typeof newContent !== "string") return { success: false, result: "content must be the full revised text." };
        const file = app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile) || (activeNote && file !== activeNote.file)) {
          return { success: false, result: `File not found: ${path}` };
        }
        assertVaultToolFileAllowed(file, allowedFolders);
        if (activeNote && !isVaultTextFile(file)) {
          return { success: false, result: "Only text notes can be rewritten." };
        }
        const oldContent = await app.vault.cachedRead(file);
        const changedMessage = "The note has changed. Read it again before proposing another edit.";
        if (activeNote && oldContent !== activeNote.readContent) {
          return { success: false, result: changedMessage };
        }

        const decision = await confirmNoteWrite(options, path, oldContent, newContent);
        const rejection = rejectedEditResult(decision);
        if (rejection) return rejection;

        const historyManager = getEditHistoryManager();
        if (historyManager) await historyManager.ensureSnapshot(path);
        if (activeNote) {
          await app.vault.process(file, current => {
            if (file.path !== path || current !== oldContent) throw new Error(changedMessage);
            return newContent;
          });
          activeNote.readContent = newContent;
        } else {
          await app.vault.modify(file, newContent);
        }
        historyManager?.saveEdit({ path, modifiedContent: newContent, source: "propose_edit" });
        await openFileIfRequested(app, file, decision);
        return { success: true, result: `Edit applied to ${path}` };
      }

      case "delete_note": {
        const path = args.path as string;
        assertVaultToolPathAllowed(path, allowedFolders);
        const file = app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) return { success: false, result: `File not found: ${path}` };
        assertVaultToolFileAllowed(file, allowedFolders);
        const oldContent = await app.vault.cachedRead(file);
        if (options.onProposeEdit) {
          const decision = await options.onProposeEdit(path, oldContent, "", { mode: "overwrite" });
          const rejection = rejectedEditResult(decision);
          if (rejection) return rejection;
        }
        await app.fileManager.trashFile(file);
        return { success: true, result: `Moved to trash: ${path}` };
      }

      case "bulk_propose_edit":
      case "bulk_delete_notes":
      case "bulk_rename_notes": {
        const calls: ToolCall[] = [];
        if (toolCall.name === "bulk_propose_edit") {
          for (const edit of (args.edits as Array<Record<string, unknown>> | undefined) ?? []) {
            calls.push({ id: toolCall.id, name: "propose_edit", args: edit });
          }
        } else if (toolCall.name === "bulk_delete_notes") {
          for (const path of (args.paths as string[] | undefined) ?? []) {
            calls.push({ id: toolCall.id, name: "delete_note", args: { path } });
          }
        } else {
          for (const rename of (args.renames as Array<Record<string, unknown>> | undefined) ?? []) {
            calls.push({ id: toolCall.id, name: "rename_note", args: rename });
          }
        }

        if (calls.length === 0) return { success: false, result: "No operations were provided." };
        const results: ToolExecutionResult[] = [];
        for (const call of calls) {
          const result = await executeToolCall(call, options);
          results.push(result);
          if (result.cancelled) {
            return { success: false, cancelled: true, result: JSON.stringify(results) };
          }
        }
        return {
          success: results.every(result => result.success),
          result: JSON.stringify(results),
        };
      }

      case "execute_javascript": {
        try {
          const code = args.code as string;
          const input = args.input as string | undefined;
          const result = await executeSandboxedJS(code, input);
          return { success: true, result: result === "" ? EMPTY_JAVASCRIPT_RESULT : result };
        } catch (err) {
          return { success: false, result: err instanceof Error ? err.message : "JavaScript execution failed" };
        }
      }

      case "run_skill_workflow": {
        if (!options.onRunSkillWorkflow) {
          return { success: false, result: "Skill workflow execution is not available" };
        }
        try {
          const result = await options.onRunSkillWorkflow(
            args.workflowId as string,
            args.variables as string | undefined,
          );
          return { success: true, result };
        } catch (err) {
          return { success: false, result: `Workflow error: ${err instanceof Error ? err.message : String(err)}` };
        }
      }

      default: {
        // Try MCP tools
        if (options.mcpManager?.hasTool(toolCall.name)) {
          try {
            const output = await options.mcpManager.callToolWithAttachments(toolCall.name, args, options.skipMcpApproval);
            return { success: true, ...output };
          } catch (err) {
            console.error("[MCP tool error]", toolCall.name, err);
            return { success: false, result: `MCP error: ${err instanceof Error ? err.message : String(err)}` };
          }
        }
        return { success: false, result: `Unknown tool: ${toolCall.name}` };
      }
    }
  } catch (err) {
    return { success: false, result: `Error: ${err instanceof Error ? err.message : String(err)}` };
  }
}
