import { describe, expect, it, vi } from "vitest";
import { TFile, TFolder, type App } from "obsidian";
import type { ToolCall } from "../types";
import { executeToolCall } from "./toolExecutor";
import { extractPdfTextWithOffsets, findPdfSection } from "obsidian-llm-hub-common/vault";
import { namedNotePaths } from "./vaultFileTypes";
import { createLocalSkillToolset, readNoteTool } from "./tools";

vi.mock("obsidian-llm-hub-common/vault", async (importOriginal) => ({
  ...(await importOriginal<typeof import("obsidian-llm-hub-common/vault")>()),
  findPdfSection: vi.fn(),
  extractPdfTextWithOffsets: vi.fn(async () => ({ text: "Extracted PDF text", numPages: 1, pageOffsets: [0] })),
}));

class MockVault {
  private files = new Map<string, TFile>();
  private folders = new Map<string, TFolder>();
  private contents = new Map<string, string>();
  private root: TFolder;

  constructor() {
    this.root = new TFolder();
    this.root.path = "/";
    this.root.name = "/";
    this.root.children = [];
  }

  addFolder(path: string): TFolder {
    let parent = this.root;
    let currentPath = "";
    for (const segment of path.split("/").filter(Boolean)) {
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      let folder = this.folders.get(currentPath);
      if (!folder) {
        folder = new TFolder();
        folder.path = currentPath;
        folder.name = segment;
        folder.children = [];
        folder.parent = parent;
        parent.children.push(folder);
        this.folders.set(currentPath, folder);
      }
      parent = folder;
    }
    return parent;
  }

  addFile(path: string, content: string, size = content.length): TFile {
    const file = new TFile();
    const name = path.split("/").pop() ?? path;
    const lastDot = name.lastIndexOf(".");
    file.path = path;
    file.name = name;
    file.basename = lastDot > 0 ? name.slice(0, lastDot) : name;
    file.extension = lastDot > 0 ? name.slice(lastDot + 1) : "";
    file.stat = { size, mtime: 0, ctime: 0 };
    const parentPath = path.substring(0, path.lastIndexOf("/"));
    const parent = parentPath ? this.addFolder(parentPath) : this.root;
    file.parent = parent;
    parent.children.push(file);
    this.files.set(path, file);
    this.contents.set(path, content);
    return file;
  }

  getFiles(): TFile[] {
    return [...this.files.values()];
  }

  getMarkdownFiles(): TFile[] {
    return this.getFiles().filter((file) => file.extension === "md");
  }

  getAbstractFileByPath(path: string): TFile | TFolder | null {
    return this.files.get(path) ?? this.folders.get(path) ?? null;
  }

  getRoot(): TFolder {
    return this.root;
  }

  async cachedRead(file: TFile): Promise<string> {
    return this.contents.get(file.path) ?? "";
  }

  async read(file: TFile): Promise<string> {
    return this.cachedRead(file);
  }

  async readBinary(file: TFile): Promise<ArrayBuffer> {
    return new TextEncoder().encode(this.contents.get(file.path) ?? "").buffer;
  }

  async create(path: string, content: string): Promise<TFile> {
    return this.addFile(path, content);
  }

  async createFolder(path: string): Promise<void> {
    this.addFolder(path);
  }

  async modify(file: TFile, content: string): Promise<void> {
    this.contents.set(file.path, content);
    file.stat.size = content.length;
  }

  async process(file: TFile, transform: (current: string) => string): Promise<string> {
    const result = transform(await this.read(file));
    await this.modify(file, result);
    return result;
  }

  rename(oldPath: string, newPath: string): void {
    const file = this.files.get(oldPath);
    if (!file) return;
    const content = this.contents.get(oldPath) ?? "";
    this.files.delete(oldPath);
    this.contents.delete(oldPath);
    file.path = newPath;
    file.name = newPath.split("/").pop() ?? newPath;
    const lastDot = file.name.lastIndexOf(".");
    file.basename = lastDot > 0 ? file.name.slice(0, lastDot) : file.name;
    file.extension = lastDot > 0 ? file.name.slice(lastDot + 1) : "";
    this.files.set(newPath, file);
    this.contents.set(newPath, content);
  }
}

function createApp(vault: MockVault, openFile = vi.fn(), openAfterApply?: string): App {
  return {
    vault,
    loadLocalStorage: () => openAfterApply,
    workspace: {
      getLeaf: () => ({ openFile }),
      getActiveFile: () => null,
    },
    fileManager: {
      renameFile: async (file: TFile, newPath: string) => vault.rename(file.path, newPath),
    },
  } as unknown as App;
}

function call(name: string, args: Record<string, unknown>): ToolCall {
  return { id: "test", name, args };
}

describe("executeToolCall vault files", () => {
  it("finds the literal Japanese title before content matches and reuses the returned path for edits", async () => {
    const vault = new MockVault();
    const title = "エージェントからの声 obsidianもどき";
    const variant = "エージェントからの声 obsidian もどき";
    vault.addFile("Notes/Chat.md", variant);
    const note = vault.addFile(`Notes/${title}.md`, "Before");
    vault.addFile(`Private/${title}.md`, "Private");
    const options = { app: createApp(vault), vaultToolAllowedFolders: ["Notes"], onProposeEdit: vi.fn(async () => true) };
    const request = `${title} を日本語に書き換えて`;
    expect(namedNotePaths(options.app, request, ["Notes"])).toEqual([note.path]);
    expect(namedNotePaths(options.app, request)).toContain(`Private/${title}.md`);
    for (const query of [variant, variant.replace(/ /g, "%20")]) {
      const found = await executeToolCall(call("search_notes", { query, limit: "1" }), options);
      expect(found.result).toBe(`[${note.path}]\nBefore`);
      const wrongPath = `Notes/${query}.md`;
      const missing = await executeToolCall(call("read_note", { path: wrongPath }), options);
      expect(missing.success).toBe(false);
      expect(missing.result).toContain(JSON.stringify([note.path]));
      const noSearch = await executeToolCall(call("read_note", { path: wrongPath }), { ...options, vaultToolMode: "noSearch" });
      expect(noSearch.result).not.toContain("Matching paths");
      expect((await executeToolCall(call("propose_edit", { path: wrongPath, content: "Wrong" }), options)).success).toBe(false);
    }
    const listed = await executeToolCall(call("list_notes", { recursive: true }), options);
    expect(listed.result.split("\n")).toContain(note.path);
    expect((await executeToolCall(call("read_note", { path: note.path }), options)).result).toBe("Before");
    expect((await executeToolCall(call("propose_edit", { path: note.path, content: "翻訳" }), options)).success).toBe(true);
    expect(await vault.cachedRead(note)).toBe("翻訳");
    expect(options.onProposeEdit).toHaveBeenCalledTimes(1);
  });

  it("repairs a mistyped path only for an explicitly named note, then edits the same file it read", async () => {
    const vault = new MockVault();
    const note = vault.addFile("エージェントからの声 obsidianもどき.md", "Before");
    const path = "エージェントからの声 obsidian もどき.md";
    const app = createApp(vault);
    const paths = namedNotePaths(app, "エージェントからの声 obsidianもどき を日本語に書き換えて");
    const options = { app, namedNoteTurn: { paths, readFiles: new Set<TFile>() }, onProposeEdit: vi.fn(async () => true) };
    const edit = call("propose_edit", { path, content: "翻訳" });
    expect((await executeToolCall(edit, options)).success).toBe(false);
    expect((await executeToolCall(call("read_note", { path }), options)).result).toContain(note.path);
    expect((await executeToolCall(edit, options)).success).toBe(true);
    expect(options.onProposeEdit).toHaveBeenCalledWith(note.path, "Before", "翻訳");
    expect(await vault.cachedRead(note)).toBe("翻訳");
    vault.addFile(note.path, "Replacement");
    expect((await executeToolCall(edit, options)).success).toBe(false);
    const other = vault.addFile(path, "Separate note");
    expect((await executeToolCall(call("read_note", { path: note.path }), options)).success).toBe(true);
    expect((await executeToolCall(edit, options)).success).toBe(false);
    expect(await vault.cachedRead(other)).toBe("Separate note");
  });

  it("exposes text line ranges to the model", () => {
    expect(readNoteTool.function.parameters.properties).toMatchObject({
      startLine: { type: "integer" },
      endLine: { type: "integer" },
    });
  });

  it.each(["md", "txt", "json", "canvas"])("reads an inclusive line range from a %s file", async extension => {
    const vault = new MockVault();
    const path = `Notes/My File.${extension}`;
    vault.addFile(path, "first\nsecond\nthird\nfourth");
    const result = await executeToolCall(call("read_note", { path, startLine: 2, endLine: 3 }), { app: createApp(vault) });
    expect(result).toEqual({ success: true, result: `Lines 2-3 of 4 from "${path}"\n\nsecond\nthird\n` });
  });

  it.each([
    [{ endLine: 2 }, "Lines 1-2 of 3", "one\r\ntwo\r\n"],
    [{ startLine: 2 }, "Lines 2-3 of 3", "two\r\nthree\r\n"],
    [{ startLine: 2, endLine: 100 }, "Lines 2-3 of 3", "two\r\nthree\r\n"],
    [{ startLine: "2", endLine: "2" }, "Lines 2-2 of 3", "two\r\n"],
  ])("supports open ranges, numeric strings and CRLF: %j", async (range, header, selected) => {
    const vault = new MockVault();
    vault.addFile("Notes/Test.txt", "one\r\ntwo\r\nthree\r\n");
    const result = await executeToolCall(call("read_note", { path: "Notes/Test.txt", ...range }), { app: createApp(vault) });
    expect(result.success).toBe(true);
    expect(result.result).toBe(`${header} from "Notes/Test.txt"\n\n${selected}`);
  });

  it("preserves full text reads when no range is supplied", async () => {
    const vault = new MockVault();
    vault.addFile("Notes/Test.md", "one\ntwo\n");
    const result = await executeToolCall(call("read_note", { path: "Notes/Test.md" }), { app: createApp(vault) });
    expect(result).toEqual({ success: true, result: "one\ntwo\n" });
  });

  it.each([0, -1, 1.5, "invalid", "", true, [2], Number.MAX_SAFE_INTEGER + 1])("rejects invalid line numbers: %j", async startLine => {
    const vault = new MockVault();
    const read = vi.spyOn(vault, "read");
    vault.addFile("Notes/Test.md", "one\ntwo");
    const result = await executeToolCall(call("read_note", { path: "Notes/Test.md", startLine }), { app: createApp(vault) });
    expect(result.success).toBe(false);
    expect(result.result).toContain("positive integers");
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    [{ startLine: 3, endLine: 2 }, "less than or equal"],
    [{ startLine: 5 }, "past the end"],
    [{ startLine: 1, startPage: 1 }, "Do not mix"],
    [{ endPage: 1 }, "Page ranges are supported for PDFs only"],
  ])("rejects unusable or mismatched text ranges: %j", async (range, error) => {
    const vault = new MockVault();
    vault.addFile("Notes/Test.md", "one\ntwo");
    const result = await executeToolCall(call("read_note", { path: "Notes/Test.md", ...range }), { app: createApp(vault) });
    expect(result.success).toBe(false);
    expect(result.result).toContain(error);
  });

  it("rejects line ranges for PDFs", async () => {
    const vault = new MockVault();
    vault.addFile("Docs/report.pdf", "%PDF");
    const result = await executeToolCall(call("read_note", { path: "Docs/report.pdf", startLine: 1 }), { app: createApp(vault) });
    expect(result.success).toBe(false);
    expect(result.result).toContain("Use startPage and endPage");
  });

  it("keeps folder restrictions for partial reads", async () => {
    const vault = new MockVault();
    const read = vi.spyOn(vault, "read");
    vault.addFile("Private/Secret.md", "private text");
    const result = await executeToolCall(call("read_note", { path: "Private/Secret.md", startLine: 1 }), {
      app: createApp(vault), vaultToolAllowedFolders: ["Public"],
    });
    expect(result.success).toBe(false);
    expect(result.result).toContain("Access denied");
    expect(read).not.toHaveBeenCalled();
  });

  it("returns only the requested lines of a large file", async () => {
    const vault = new MockVault();
    vault.addFile("Notes/Large.md", Array.from({ length: 10000 }, (_, i) => `line ${i + 1}`).join("\n"));
    const result = await executeToolCall(call("read_note", { path: "Notes/Large.md", startLine: 5000, endLine: 5001 }), { app: createApp(vault) });
    expect(result).toEqual({ success: true, result: 'Lines 5000-5001 of 10000 from "Notes/Large.md"\n\nline 5000\nline 5001\n' });
  });

  it("rewrites the Japanese-named note read this turn after focus moves elsewhere", async () => {
    const vault = new MockVault();
    const file = vault.addFile("メモ/各AIエージェントからの声!.md", "# 見出し\n本文です。");
    const other = vault.addFile("メモ/別のノート.md", "別の本文");
    const app = createApp(vault);
    vi.spyOn(app.workspace, "getActiveFile").mockReturnValue(other);
    const onProposeEdit = vi.fn(async () => true);
    const options = { app, activeNoteTurn: { file }, onProposeEdit };
    const edit = call("replace_active_note", { content: "# Heading\nBody text." });

    expect((await executeToolCall(edit, options)).success).toBe(false);
    const read = await executeToolCall(call("get_active_note", {}), options);
    expect(read.result).toContain(file.path);
    expect((await executeToolCall(edit, options)).success).toBe(true);
    expect(onProposeEdit).toHaveBeenCalledWith(file.path, "# 見出し\n本文です。", "# Heading\nBody text.");
    expect(await vault.read(file)).toBe("# Heading\nBody text.");
    expect(await vault.read(other)).toBe("別の本文");
  });

  it("honors folder restrictions, read-only mode and cancellation for active note rewrites", async () => {
    const vault = new MockVault();
    const file = vault.addFile("メモ/原文.md", "原文");
    const onProposeEdit = vi.fn(async () => ({ accepted: false, cancelled: true }));
    const options = { app: createApp(vault), activeNoteTurn: { file }, onProposeEdit };
    const edit = call("replace_active_note", { content: "translation" });

    await executeToolCall(call("get_active_note", {}), options);
    for (const vaultToolMode of ["none", "readOnly"] as const) {
      expect((await executeToolCall(edit, { ...options, vaultToolMode })).success).toBe(false);
    }
    expect((await executeToolCall(edit, { ...options, vaultToolAllowedFolders: ["Other"] })).success).toBe(false);
    expect(onProposeEdit).not.toHaveBeenCalled();
    expect((await executeToolCall(edit, options)).cancelled).toBe(true);
    expect(await vault.read(file)).toBe("原文");
  });

  it("preserves edits made after reading or during approval", async () => {
    const vault = new MockVault();
    const file = vault.addFile("原稿.md", "初稿");
    const options = { app: createApp(vault), activeNoteTurn: { file } };
    const read = call("get_active_note", {});
    const edit = call("replace_active_note", { content: "translation" });

    await executeToolCall(read, options);
    await vault.modify(file, "改訂版");
    expect((await executeToolCall(edit, options)).success).toBe(false);
    await executeToolCall(read, options);
    const result = await executeToolCall(edit, {
      ...options,
      onProposeEdit: async () => { await vault.modify(file, "最終版"); return true; },
    });
    expect(result.success).toBe(false);
    expect(await vault.read(file)).toBe("最終版");
  });

  it("asks for confirmation before update_note changes a file", async () => {
    const vault = new MockVault();
    const file = vault.addFile("Notes/Test.md", "before");
    const onProposeEdit = vi.fn(async () => false);

    const result = await executeToolCall(
      call("update_note", { path: "Notes/Test.md", content: "after", mode: "replace" }),
      { app: createApp(vault), onProposeEdit },
    );

    expect(onProposeEdit).toHaveBeenCalledWith("Notes/Test.md", "before", "after");
    expect(result).toEqual({ success: false, result: "Edit was rejected by the user." });
    expect(await vault.cachedRead(file)).toBe("before");
  });

  it("applies a confirmed append from update_note", async () => {
    const vault = new MockVault();
    const file = vault.addFile("Notes/Test.md", "before");

    const result = await executeToolCall(
      call("update_note", { path: "Notes/Test.md", content: "after", mode: "append" }),
      { app: createApp(vault), onProposeEdit: async () => true },
    );

    expect(result.success).toBe(true);
    expect(await vault.cachedRead(file)).toBe("before\nafter");
  });

  it("returns edit feedback to the model without changing the file", async () => {
    const vault = new MockVault();
    const file = vault.addFile("Notes/Test.md", "before");

    const result = await executeToolCall(
      call("update_note", { path: "Notes/Test.md", content: "after" }),
      {
        app: createApp(vault),
        onProposeEdit: async () => ({ accepted: false, feedback: "Keep the heading." }),
      },
    );

    expect(result.success).toBe(false);
    expect(result.result).toContain("Keep the heading.");
    expect(result.result).toContain("propose it again");
    expect(await vault.cachedRead(file)).toBe("before");
  });

  it("marks a cancelled edit so the chat can stop the tool loop", async () => {
    const vault = new MockVault();
    const file = vault.addFile("Notes/Test.md", "before");

    const result = await executeToolCall(
      call("update_note", { path: "Notes/Test.md", content: "after" }),
      {
        app: createApp(vault),
        onProposeEdit: async () => ({ accepted: false, cancelled: true }),
      },
    );

    expect(result.cancelled).toBe(true);
    expect(await vault.cachedRead(file)).toBe("before");
  });

  it.each(["true", "false"])("respects open-file preference %s for automatically approved notes", async preference => {
    const vault = new MockVault();
    const openFile = vi.fn();
    const options = {
      app: createApp(vault, openFile, preference), onProposeEdit: vi.fn(),
      chatWriteApproval: { enabled: true, target: "Notes/" },
    };
    const path = "Notes/Entry.md";
    for (const name of ["create_note", "update_note", "propose_edit"]) {
      const result = await executeToolCall(call(name, { path, content: name }), options);
      expect(result.success).toBe(true);
      expect(await vault.cachedRead(vault.getAbstractFileByPath(path) as TFile)).toBe(name);
      expect(openFile).toHaveBeenCalledTimes(preference === "true" ? 1 : 0);
      if (preference === "true") expect(openFile).toHaveBeenCalledWith(vault.getAbstractFileByPath(path));
      openFile.mockClear();
    }
    expect(options.onProposeEdit).not.toHaveBeenCalled();
  });

  it("auto-approves creation and edits with Any, within the allowed Vault scope", async () => {
    const vault = new MockVault();
    const onProposeEdit = vi.fn(async () => false);
    const options = {
      app: createApp(vault), onProposeEdit, chatWriteApproval: { enabled: true, target: "" },
      vaultToolAllowedFolders: ["Notes"],
    };
    for (const name of ["create_note", "update_note", "propose_edit"]) {
      const result = await executeToolCall(call(name, { path: "Notes/New.md", content: name }), options);
      expect(result.success).toBe(true);
    }
    const outside = call("create_note", { path: "Private/New.md", content: "outside" });
    expect((await executeToolCall(outside, options)).success).toBe(false);
    for (const mode of ["none", "readOnly"] as const) {
      const write = call("update_note", { path: "Notes/New.md", content: "blocked" });
      expect((await executeToolCall(write, { ...options, vaultToolMode: mode })).success).toBe(false);
    }
    expect(onProposeEdit).not.toHaveBeenCalled();
    for (const name of ["delete_note", "rename_note"]) {
      const args = name === "delete_note" ? { path: "Notes/New.md" } : { oldPath: "Notes/New.md", newPath: "Notes/Old.md" };
      expect((await executeToolCall(call(name, args), options)).success).toBe(false);
    }
    expect(onProposeEdit).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["Diary/", "Diary/2026/Entry.md", "Diary-old/Entry.md"],
    ["Notes/A.md", "Notes/A.md", "Notes/A.md.bak"],
  ])("checks target %s independently for each bulk edit", async (target, inside, outside) => {
    const vault = new MockVault();
    const approved = vault.addFile(inside, "before");
    const untouched = vault.addFile(outside, "before");
    const onProposeEdit = vi.fn(async () => false);
    await executeToolCall(call("bulk_propose_edit", {
      edits: [inside, outside].map(path => ({ path, content: "after" })),
    }), { app: createApp(vault), onProposeEdit, chatWriteApproval: { enabled: true, target } });
    expect(await vault.cachedRead(approved)).toBe("after");
    expect(await vault.cachedRead(untouched)).toBe("before");
    expect(onProposeEdit).toHaveBeenCalledTimes(1);
  });

  it("requires confirmation before creating a note", async () => {
    const vault = new MockVault();
    const onProposeEdit = vi.fn(async () => ({ accepted: false, cancelled: true }));

    const result = await executeToolCall(
      call("create_note", { path: "Notes/New.md", content: "new" }),
      { app: createApp(vault), onProposeEdit },
    );

    expect(result.cancelled).toBe(true);
    expect(onProposeEdit).toHaveBeenCalledWith(
      "Notes/New.md", "", "new", { mode: "create" },
    );
    expect(vault.getAbstractFileByPath("Notes/New.md")).toBeNull();
  });

  it("requires confirmation before renaming a note", async () => {
    const vault = new MockVault();
    vault.addFile("Notes/Old.md", "content");

    const result = await executeToolCall(
      call("rename_note", { oldPath: "Notes/Old.md", newPath: "Notes/New.md" }),
      { app: createApp(vault), onProposeEdit: async () => false },
    );

    expect(result.success).toBe(false);
    expect(vault.getAbstractFileByPath("Notes/Old.md")).toBeInstanceOf(TFile);
    expect(vault.getAbstractFileByPath("Notes/New.md")).toBeNull();
  });

  it("stops remaining bulk edits after cancellation", async () => {
    const vault = new MockVault();
    const first = vault.addFile("Notes/One.md", "one");
    const second = vault.addFile("Notes/Two.md", "two");

    const result = await executeToolCall(
      call("bulk_propose_edit", {
        edits: [
          { path: "Notes/One.md", content: "changed one" },
          { path: "Notes/Two.md", content: "changed two" },
        ],
      }),
      { app: createApp(vault), onProposeEdit: async () => ({ accepted: false, cancelled: true }) },
    );

    expect(result.cancelled).toBe(true);
    expect(await vault.cachedRead(first)).toBe("one");
    expect(await vault.cachedRead(second)).toBe("two");
  });

  it("allows the whole vault when no allowed folders are configured", async () => {
    const vault = new MockVault();
    vault.addFile("Private/Secret.md", "secret");

    const result = await executeToolCall(call("read_note", { path: "Private/Secret.md" }), {
      app: createApp(vault),
      vaultToolAllowedFolders: [],
    });

    expect(result.success).toBe(true);
    expect(result.result).toBe("secret");
  });

  it("blocks reads and writes outside allowed folders", async () => {
    const vault = new MockVault();
    vault.addFile("Private/Secret.md", "secret");
    const options = {
      app: createApp(vault),
      vaultToolAllowedFolders: ["Public"],
    };

    const readResult = await executeToolCall(call("read_note", { path: "Private/Secret.md" }), options);
    const createResult = await executeToolCall(call("create_note", {
      path: "Private/New.md",
      content: "private",
    }), options);

    expect(readResult.success).toBe(false);
    expect(readResult.result).toContain("Access denied");
    expect(createResult.success).toBe(false);
    expect(createResult.result).toContain("Access denied");
    expect(vault.getAbstractFileByPath("Private/New.md")).toBeNull();
  });

  it("filters search results to allowed folders", async () => {
    const vault = new MockVault();
    vault.addFile("Public/Plan.md", "shared needle");
    vault.addFile("Private/Plan.md", "private needle");

    const result = await executeToolCall(call("search_notes", { query: "needle" }), {
      app: createApp(vault),
      vaultToolAllowedFolders: ["Public"],
    });

    expect(result.success).toBe(true);
    expect(result.result).toContain("Public/Plan.md");
    expect(result.result).not.toContain("Private/Plan.md");
  });

  it("lists only the ancestor chain and descendants of a nested allowed folder", async () => {
    const vault = new MockVault();
    vault.addFolder("Public/Docs/Projects");
    vault.addFolder("Public/Private");
    vault.addFolder("Unrelated");
    const options = {
      app: createApp(vault),
      vaultToolAllowedFolders: ["Public/Docs"],
    };

    const rootResult = await executeToolCall(call("list_folders", {}), options);
    const publicResult = await executeToolCall(call("list_folders", { folder: "Public" }), options);

    expect(rootResult).toEqual({ success: true, result: "Public" });
    expect(publicResult).toEqual({ success: true, result: "Public/Docs" });
  });

  it("blocks renaming a note out of an allowed folder", async () => {
    const vault = new MockVault();
    vault.addFile("Public/Note.md", "public");

    const result = await executeToolCall(call("rename_note", {
      oldPath: "Public/Note.md",
      newPath: "Private/Note.md",
    }), {
      app: createApp(vault),
      vaultToolAllowedFolders: ["Public"],
    });

    expect(result.success).toBe(false);
    expect(result.result).toContain("Access denied");
    expect(vault.getAbstractFileByPath("Public/Note.md")).toBeInstanceOf(TFile);
  });

  it("reads Dashboard Hub Timeline activity through the dedicated AI tool", async () => {
    const vault = new MockVault();
    vault.addFile("Dashboards/Timeline/Timeline/2026-07-23.md", "2026-07-23T01:00:00.000Z\nid: memo-1\n\nMemo created");
    vault.addFile("Dashboards/Timeline/Timeline/2026-07-30.md", "2026-07-23T02:00:00.000Z\nid: event-1\n\n<!-- calendar-event: 2026-07-30 -->\n> Planned review");

    const result = await executeToolCall(call("read_timeline", { date: "2026-07-23" }), {
      app: createApp(vault),
    });

    expect(result.success).toBe(true);
    expect(result.result).toContain("Entries: 2");
    expect(result.result).toContain("Memo created");
    expect(result.result).toContain("Planned review");
  });

  it("searches non-markdown text files", async () => {
    const vault = new MockVault();
    vault.addFile("Board.canvas", '{"nodes":[{"text":"needle"}]}');
    vault.addFile("Daily.md", "plain note");
    const result = await executeToolCall(call("search_notes", { query: "needle" }), {
      app: createApp(vault),
    });

    expect(result.success).toBe(true);
    expect(result.result).toContain("Board.canvas");
  });

  it("lists non-markdown text files", async () => {
    const vault = new MockVault();
    vault.addFile("Board.canvas", "{}");
    vault.addFile("Image.png", "binary");
    const result = await executeToolCall(call("list_notes", { recursive: "true" }), {
      app: createApp(vault),
    });

    expect(result.success).toBe(true);
    expect(result.result).toContain("Board.canvas");
    expect(result.result).not.toContain("Image.png");
  });

  it("keeps explicit extension when renaming", async () => {
    const vault = new MockVault();
    vault.addFile("Board.canvas", "{}");
    const result = await executeToolCall(
      call("rename_note", { oldPath: "Board.canvas", newPath: "Archive/Board.canvas" }),
      { app: createApp(vault) },
    );

    expect(result.success).toBe(true);
    expect(vault.getAbstractFileByPath("Archive/Board.canvas")).toBeInstanceOf(TFile);
    expect(vault.getAbstractFileByPath("Archive/Board.canvas.md")).toBeNull();
  });

  it("extracts PDF text in the default mode", async () => {
    const vault = new MockVault();
    vault.addFile("Docs/report.pdf", "%PDF");
    const result = await executeToolCall(call("read_note", { path: "Docs/report.pdf" }), {
      app: createApp(vault),
    });

    expect(result).toEqual({ success: true, result: "Extracted PDF text" });
  });

  it("reads a bookmarked section of the open PDF without treating the binary as text", async () => {
    const vault = new MockVault();
    const file = vault.addFile("Docs/book.pdf", "%PDF");
    const app = createApp(vault);
    vi.spyOn(app.workspace, "getActiveFile").mockReturnValue(file);
    const cachedRead = vi.spyOn(vault, "cachedRead");
    const active = await executeToolCall(call("get_active_note", {}), { app });
    expect(active.result).toContain(file.path);
    expect(cachedRead).not.toHaveBeenCalled();
    vi.mocked(findPdfSection).mockResolvedValueOnce({ startPage: 23, endPage: 36 });
    vi.mocked(extractPdfTextWithOffsets).mockResolvedValueOnce({ text: "Introduction", numPages: 40, pageOffsets: [0] });
    const read = await executeToolCall(call("read_note", { path: file.path, section: "Introduction" }), { app });
    expect(read.result).toContain("PDF pages 23-36");
    expect(extractPdfTextWithOffsets).toHaveBeenLastCalledWith(app, file.path, 23, 36);
  });

  it("passes the selected page range to PDF text extraction", async () => {
    vi.mocked(extractPdfTextWithOffsets).mockResolvedValueOnce({
      text: "Selected PDF text",
      numPages: 10,
      pageOffsets: [0, 10, 20, 30, 40],
    });
    const vault = new MockVault();
    const file = vault.addFile("Docs/report.pdf", "%PDF");

    const result = await executeToolCall(call("read_note", { path: "Docs/report.pdf", startPage: 3, endPage: 7 }), {
      app: createApp(vault),
    });

    expect(extractPdfTextWithOffsets).toHaveBeenLastCalledWith(expect.anything(), file.path, 3, 7);
    expect(result.result).toContain("PDF pages 3-7");
  });

  it("rejects invalid PDF page ranges", async () => {
    const vault = new MockVault();
    vault.addFile("Docs/report.pdf", "%PDF");

    const result = await executeToolCall(
      call("read_note", { path: "Docs/report.pdf", startPage: 5, endPage: 2 }),
      { app: createApp(vault) },
    );

    expect(result.success).toBe(false);
    expect(result.result).toContain("less than or equal");
  });

  it("returns a native PDF attachment when explicitly enabled", async () => {
    const vault = new MockVault();
    vault.addFile("Docs/report.pdf", "%PDF");
    const result = await executeToolCall(call("read_note", { path: "Docs/report.pdf" }), {
      app: createApp(vault),
      pdfInputMode: "native",
    });

    expect(result.success).toBe(true);
    expect(result.attachments).toEqual([expect.objectContaining({
      name: "report.pdf",
      type: "pdf",
      mimeType: "application/pdf",
    })]);
  });

  it("falls back to extracted text when a native PDF exceeds the size limit", async () => {
    const vault = new MockVault();
    vault.addFile("Docs/huge.pdf", "%PDF", 40 * 1024 * 1024);
    const result = await executeToolCall(call("read_note", { path: "Docs/huge.pdf" }), {
      app: createApp(vault),
      pdfInputMode: "native",
    });

    expect(result).toEqual({ success: true, result: "Extracted PDF text" });
    expect(result.attachments).toBeUndefined();
  });

  it("truncates a very long PDF text layer", async () => {
    const longText = "x".repeat(80_000);
    vi.mocked(extractPdfTextWithOffsets).mockResolvedValueOnce({ text: longText, numPages: 400, pageOffsets: [0, 40_000, 70_000] });
    const vault = new MockVault();
    vault.addFile("Docs/long.pdf", "%PDF");
    const result = await executeToolCall(call("read_note", { path: "Docs/long.pdf" }), {
      app: createApp(vault),
    });

    expect(result.success).toBe(true);
    expect(result.result.length).toBeLessThan(longText.length);
    expect(result.result).toContain("of 400 pages");
  });

  it("lists and finds PDFs alongside text files", async () => {
    const vault = new MockVault();
    vault.addFile("Docs/note.md", "hello");
    vault.addFile("Docs/report.pdf", "%PDF");
    const app = createApp(vault);

    const listed = await executeToolCall(call("list_notes", { folder: "Docs" }), { app });
    expect(listed.result.split("\n")).toEqual(["Docs/note.md", "Docs/report.pdf"]);

    const found = await executeToolCall(call("search_notes", { query: "report" }), { app });
    expect(found.result).toContain("Docs/report.pdf");
    expect(found.result).toContain("read_note");
  });

  it("rejects unsupported binary files instead of returning mojibake", async () => {
    const vault = new MockVault();
    vault.addFile("Assets/photo.png", "binary");
    const result = await executeToolCall(call("read_note", { path: "Assets/photo.png" }), {
      app: createApp(vault),
    });

    expect(result.success).toBe(false);
    expect(result.result).toContain("not a readable note");
  });

  it("explains when a scanned PDF has no extractable text", async () => {
    vi.mocked(extractPdfTextWithOffsets).mockResolvedValueOnce(null);
    const vault = new MockVault();
    vault.addFile("Docs/scanned.pdf", "%PDF");
    const result = await executeToolCall(call("read_note", { path: "Docs/scanned.pdf" }), {
      app: createApp(vault),
    });

    expect(result.success).toBe(false);
    expect(result.result).toContain("no extractable text");
  });
});

describe("create_note in a dot-folder", () => {
  it("writes into a folder that exists on disk but not in the Vault index", async () => {
    const onDisk = new Set([".skills", ".skills/my-profile", ".skills/my-profile/SKILL.md"]);
    const createFolder = vi.fn();
    const app = {
      vault: {
        getAbstractFileByPath: () => null,
        createFolder,
        create: async (path: string) => { onDisk.add(path); return null; },
        adapter: { exists: async (path: string) => onDisk.has(path) },
      },
      workspace: { getActiveFile: () => null },
    } as unknown as App;

    const created = await executeToolCall(call("create_note", { path: ".skills/my-profile/SYSTEM.md", content: "- Yokohama" }), { app });
    expect(created).toMatchObject({ success: true });
    expect(createFolder).not.toHaveBeenCalled();
    expect(onDisk.has(".skills/my-profile/SYSTEM.md")).toBe(true);

    const duplicate = await executeToolCall(call("create_note", { path: ".skills/my-profile/SKILL.md", content: "x" }), { app });
    expect(duplicate).toMatchObject({ success: false, result: "File already exists: .skills/my-profile/SKILL.md" });
  });
});

it("offers scoped skill reads and registered workflow IDs in OpenAI format with Vault tools off", async () => {
  const vault = new MockVault();
  const app = createApp(vault);
  const file = vault.addFile("skills/kobun/SKILL.md", "Translate.");
  const ref = { path: "workflows/workflow.md", description: "Translate", inputVariables: ["text"] };
  const skillTools = createLocalSkillToolset(app, [{
    name: "kobun", description: "", folderPath: "skills/kobun", skillFilePath: file.path,
    instructions: "", references: [], scripts: [], workflows: [ref],
  }], ["Allowed"]);
  const options = { app, skillTools, vaultToolMode: "none" as const };
  expect(skillTools.tools.map(tool => tool.function.name)).toEqual(["read_skill", "run_skill_workflow"]);
  const id = "kobun/workflows_workflow";
  expect(skillTools.tools[1].function.parameters.properties.workflowId.enum).toEqual([id]);
  const read = await executeToolCall(call("read_skill", { skillName: "kobun" }), options);
  expect(JSON.parse(read.result)).toMatchObject({ instructions: "Translate.", workflows: [{ ...ref, workflowId: id }] });
  expect((await executeToolCall(call("read_skill", { skillName: "inactive" }), options)).success).toBe(false);
  expect((await executeToolCall(call("read_note", { path: file.path }), options)).success).toBe(false);
  const run = await executeToolCall(call("run_skill_workflow", { workflowId: "kobun/workflow" }), options);
  expect(JSON.parse(run.result)).toMatchObject({ workflowId: id, workflowPath: "skills/kobun/workflows/workflow.md" });
  expect((await executeToolCall(call("run_skill_workflow", { workflowId: id }), { app })).success).toBe(false);
});
