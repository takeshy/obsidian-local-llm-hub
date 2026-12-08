import { TFile, type App } from "obsidian";
import { isFileAllowedForVaultTools } from "obsidian-llm-hub-common/core";

const TEXT_VAULT_EXTENSIONS = new Set([
  "base",
  "canvas",
  "css",
  "csv",
  "dashboard",
  "html",
  "js",
  "json",
  "md",
  "svg",
  "ts",
  "tsx",
  "txt",
  "xml",
  "yaml",
  "yml",
]);

export function isVaultTextFile(file: TFile): boolean {
  return TEXT_VAULT_EXTENSIONS.has(file.extension.toLowerCase());
}

export function getVaultTextFiles(app: App): TFile[] {
  return app.vault.getFiles().filter(isVaultTextFile);
}

/** Files read_note can return: text files plus PDFs (attached or text-extracted). */
export function isVaultReadableFile(file: TFile): boolean {
  return isVaultTextFile(file) || file.extension.toLowerCase() === "pdf";
}

export function getVaultReadableFiles(app: App): TFile[] {
  return app.vault.getFiles().filter(isVaultReadableFile);
}

export function hasExplicitExtension(filePath: string): boolean {
  const normalized = filePath.trim().replace(/\/+$/, "");
  const lastSlash = normalized.lastIndexOf("/");
  const name = lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
  const lastDot = name.lastIndexOf(".");
  return lastDot > 0 && lastDot < name.length - 1;
}

export function ensureMarkdownExtensionIfMissing(filePath: string): string {
  return hasExplicitExtension(filePath) ? filePath : `${filePath}.md`;
}

// Match a title that the user actually typed. Pass paths as data in the user
// message, while leaving Vault access and all mutations to the regular tools.
export function namedNotePaths(app: App, request: string, allowedFolders?: string[]): string[] {
  if (!request.trim()) return [];
  const paths: string[] = [];
  for (const file of app.vault.getMarkdownFiles()) {
    if (!file.basename || !request.includes(file.basename) || !isFileAllowedForVaultTools(file, allowedFolders)) continue;
    // Avoid interpreting short names embedded in unrelated words as references.
    const title = file.basename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!new RegExp(`(?:^|[^\\p{L}\\p{N}_])${title}(?=$|[^\\p{L}\\p{N}_]|[をはにがの])`, "u").test(request)) continue;
    paths.push(file.path);
    if (paths.length > 5) return [];
  }
  return paths;
}
