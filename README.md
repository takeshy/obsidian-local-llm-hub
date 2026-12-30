# Local LLM Hub for Obsidian

**Your company's security policy blocks cloud APIs. But you refuse to give up AI-powered note automation.**

Local LLM Hub brings the full power of [Gemini Helper](https://github.com/takeshy/obsidian-gemini-helper)'s workflow automation, RAG, MCP integration, and agent skills to a **completely local** environment. Ollama, LM Studio, vLLM, or AnythingLLM — your data never leaves your machine.

![Workflow Execution](docs/images/execute_workflow.png)

---

## Why Local?

Every byte stays on your machine. No API keys sent to the cloud. No vault contents uploaded anywhere. This isn't a privacy "option" — it's the architecture.

| What | Where it stays |
|------|---------------|
| Chat history | Markdown files in your vault |
| RAG index | Local embeddings in workspace folder |
| LLM requests | `localhost` only (Ollama / LM Studio / vLLM / AnythingLLM) |
| MCP servers | Local child processes via stdio |
| Encrypted files | Encrypted/decrypted locally |
| Edit history | In-memory (cleared on restart) |

> If you use [Gemini Helper](https://github.com/takeshy/obsidian-gemini-helper) at home but need something for work — this is it. Same workflow engine, same UX, zero cloud dependency.

---

## Workflow Automation — The Core Feature

Describe what you want in plain language. The AI builds the workflow. No YAML knowledge required.

### Create Workflows & Skills with AI

![Create Workflow with AI](docs/images/create_workflow.png)

1. Open the **Workflow / skill** tab
2. Click **Create workflow with AI** (or **Create skill with AI** for an agent skill)
3. Describe: *"Convert the current page into an infographic and save it"*
4. Click **Generate**
5. The AI produces a plain-language **plan** first — review it and click **OK** to proceed, **Re-plan** to give feedback and regenerate the plan, or **Cancel** to abort
6. After generation, the AI runs a **review** over the result. If issues are found you can **OK** (with a confirmation prompt), **Refine** (regenerate using the review feedback), or **Cancel**. Clean reviews proceed automatically
7. If the LLM produces invalid YAML, the plugin automatically re-prompts it with the parse error (up to 2 retries) before surfacing a recoverable failure view with the raw output
8. The workflow is saved once you accept the final preview

Don't have a powerful local model? Click **Copy Prompt**, paste into Claude/GPT/Gemini, paste the response back, and click **Apply**.

![Create Skill with External LLM](docs/images/create_skill_with_external_llm.png)

**Create workflow / skill from any file:**

When opening the Workflow / skill tab with a file that has no workflow code block, separate **Create workflow with AI** and **Create skill with AI** buttons are displayed. The header of an active `SKILL.md` also exposes **Create skill with AI** alongside **Modify skill with AI** so you can spin up a new skill without leaving the panel.

### Modify with AI

Load any workflow, click **AI Modify**, describe the change. The same plan → generate → review flow runs. You can **Refine** the review result as many times as you want; each Refine triggers a new generation pass and a fresh review so the review always matches the final YAML. Reference execution history to debug failures.

**Modify Skill with AI:** When the active file is a `SKILL.md`, the Workflow / skill tab shows a **Modify skill with AI** button. It updates the SKILL.md instructions body *and* the referenced workflow file in a single pass, preserving the skill's frontmatter (name, description, workflow entries).

![Modify Workflow with AI](docs/images/modify_workflow.png)

### Visual Node Editor

25 node types across 12 categories:

| Category | Nodes |
|----------|-------|
| Variables | `variable`, `set` |
| Control | `if`, `ontology`, `while` |
| LLM | `command` |
| Data | `http`, `json` |
| Notes | `note`, `note-read`, `note-search`, `note-list`, `folder-list`, `open` |
| Files | `file-explorer`, `file-save` |
| Prompts | `prompt-file`, `prompt-selection`, `dialog` |
| Composition | `workflow` (sub-workflows) |
| RAG | `rag-sync` |
| Script | `script` (sandboxed JavaScript) |
| External | `mcp`, `obsidian-command` |
| Utility | `sleep` |

The `ontology` node evaluates a vault ontology locally with onto-ts. It can branch on entailed, refuted or unknown and choose a single matching action from a list.

![Workflow Panel](docs/images/workflow.png)

### Event Triggers & Hotkeys

- **Event triggers** — auto-run workflows on startup or file create / modify / delete / rename / open
- **Hotkey support** — assign keyboard shortcuts to any named workflow
- **Execution history** — review past runs with step-by-step details

#### Example: Sync a RAG Index on Startup

Create a workflow with a `rag-sync` node, select the RAG setting you want to update, and leave the path empty to run a full sync.

The `path` property can be omitted entirely. `ragSetting` accepts a setting name or a `{{variable}}` expression; omit it or leave it empty to use the selected setting.

```yaml
nodes:
  - id: sync-to-rag
    type: rag-sync
    ragSetting: "my-rag-store"
    saveTo: syncResult
```

![RAG sync workflow](docs/images/rag_workflow.png)

Open **Configure event triggers**, enable **Startup**, and save. The workflow will run once the Obsidian workspace is ready.

![Startup event trigger](docs/images/rag_event_trigger.png)

Use **History** to confirm that the sync completed and to review its input, output, and duration.

![RAG sync execution history](docs/images/rag_execute_log.png)

See the OKF workflow node reference at
[docs/okf/local-llm-hub-help/features/workflow-nodes.md](docs/okf/local-llm-hub-help/features/workflow-nodes.md).

---

## Dashboard Hub Integration

Dashboard functionality is provided by the separate [Dashboard Hub](https://github.com/takeshy/obsidian-dashboard-hub) plugin. When both plugins are enabled, Local LLM Hub supplies its configured models, Chat handoff, Base generation, text rewriting, and Workflow generation/execution. Dashboard Hub also contributes its `dashboard` Agent Skill to Local LLM Hub at runtime.

Existing `.dashboard` files remain compatible. See the [Dashboard Hub documentation](https://github.com/takeshy/obsidian-dashboard-hub/blob/main/docs/dashboard.md) for dashboard features, widgets, storage, and schema.

---

## Discussion Hub Integration

[Discussion Hub](https://github.com/takeshy/obsidian-discussion-hub) brings multiple AI providers into a shared conversation. When both plugins are enabled, Local LLM Hub automatically registers its configured text models with Discussion Hub. Responses are streamed into the discussion, and message attachments and the discussion system prompt are passed through to the selected model.

Configure your LLM server and models in Local LLM Hub, then select a Local LLM Hub model when creating or editing a Discussion Hub discussion. No additional integration settings are required.

---

## AI Chat

Streaming chat with your local LLM. Thinking display, file attachments, `@` mentions for vault notes, multiple sessions. Use the chat input to open and test [ontology rules](#ontologies) locally.

Select text in a note and focus an empty chat input to insert `{selection}` automatically. Type your request after it, or delete it to leave the selection out. Hover over the highlighted `{selection}` to preview the first 48 characters of the selected text.

To discuss a note, type `@` and select it, or enter `[[Note]]` / `[[folder/Note.md]]`. Selecting a file inserts a visible wikilink. Sent chat messages retain the original references, including paths with spaces and multiple files. Only the model request adds type and byte size beside each tool-readable reference; file contents and reading instructions are not added to the displayed message. Manually typed `@folder/Note.md` is also supported (use the full vault-relative path). With Vault tools enabled, references are sent as exact vault-relative paths and the model is instructed to use `read_note` to fetch their contents; this requires a model that supports tool calling. The request includes file type and byte size without reading the body. Avoiding automatic full-file expansion prevents large files from consuming excessive tokens; the model can choose partial reads where supported. With Vault tools disabled, or when using AnythingLLM, the referenced text is included directly instead. References do not appear as attachment chips. To supply a note's text directly regardless of Vault tool settings, use the attachment button. PDF text is extracted when available.

Attaching a file or pasting an image inserts a reference such as `[Image 1]`, `[PDF 1]` or `[File 1]` at the cursor. For example, ask `Compare [Image 1] with [Image 2]`. Select an attachment chip to insert its reference again. Removing the chip also removes its references from the draft.

With Ollama, directly attached PDFs contribute their extractable text and images are sent as images. Both remain available for follow-up questions while their original message is in the chat history sent to the model. Scanned pages need a text layer for PDF text extraction.

The header includes an expand/shrink control for the sidebar and a **Save as note** action. Manual exports use `YYYYMMDD-HHmmss_Chat title.md`, contain compact conversation content without history metadata, and overwrite the same chat's export when saved again.

![Chat with RAG](docs/images/chat_with_rag.png)

### Voice Input and Read-Aloud

**Read answers aloud** — Turn on *Read responses aloud* in the Vault tool menu. While it is on, a chip above the input says so and its ✕ switches it off. Each assistant bubble also has a speaker button to read that answer on demand, or stop one mid-sentence. Reading speed is adjustable right under the switch, and in Settings → Chat (0.5x to 5x; how fast a voice actually goes varies by voice - Windows voices typically stop speeding up past about 4x). While reading is on, the system prompt asks the model for a short spoken answer instead of Markdown, headings, lists, code or URLs.

**Send dictated text** — Turn on *Send dictated text automatically* in Settings to submit when pasted or dictated text ends with the send phrase (`send it` in English, editable per language). It works with OS dictation, Aqua Voice and similar tools.

**Voice conversation** — Install [speech-popup](https://github.com/takeshy/speech-popup) and a microphone button appears above the send button. It always just opens the popup, so a popup you closed is one click away. While a conversation runs:

- Speak, then send from the popup. speech-popup marks what it pastes with `⟦voice-chat⟧` (`show --append`), so the chat submits it as your message; an ordinary clipboard paste is left in the composer, and so is one that arrives while an answer is still being generated.
- The answer is read aloud (turned on with the conversation), and the popup reopens about 2.5 seconds after the reading stops, so your own speech is not recorded back.
- Turning read-aloud off with its chip keeps the conversation going: the popup still reopens after each answer, silently.
- **To finish**: say the send phrase without dictating anything else (`I'm done speaking` by default). speech-popup closes as it always does, the chat receives an empty turn and reads it as "I'm done", so nothing has to be clicked. Pressing Enter on an empty popup, the ✕ on the voice conversation chip, and opening another chat end it too.
- Finishing leaves the popup open. What it pastes afterwards keeps its words and loses the marker: the text lands in the composer without being sent, which is how you dictate a long message in several parts and send it yourself.
- If Obsidian's PATH does not find the app, set the full path in Settings → Chat → *speech-popup command*. Failures are reported with the command and its own error.
- On Flatpak Obsidian, allow the host portal once with `flatpak override --user --talk-name=org.freedesktop.Flatpak md.obsidian.Obsidian`, then set the binary's full host path (for example `/home/you/.local/bin/speech-popup`) as the command above; the plugin sends its commands through `flatpak-spawn --host`. Snap has no equivalent portal - use the AppImage or the Flatpak.

[Watch the voice conversation demo on YouTube](https://www.youtube.com/watch?v=w8uyateB-0s)

### Vault Tools (Function Calling)

Models with function calling support (Qwen, Llama 3.1+, Mistral) can directly interact with your vault:

`read_timeline` · `read_note` · `create_note` · `update_note` · `rename_note` · `create_folder` · `search_notes` · `list_notes` · `list_folders` · `get_active_note` · `replace_active_note` · `propose_edit` · `execute_javascript`

For large text files, `read_note` supports inclusive, 1-based `startLine` / `endLine` ranges, for example `{"path":"Notes/Large.md","startLine":100,"endLine":150}`. The result includes the selected range and total line count so the model can request more lines as needed, without sending the entire file to the model. Omitting `startLine` starts at line 1; omitting `endLine` reads to the end. With both omitted, the full text is returned. For PDFs, use `startPage` / `endPage` instead; line and page ranges cannot be combined.

Open the Vault menu next to the chat input to choose **All**, **No discovery**, **Read only**, or **Off**.

Chat remembers the last mode you chose in the Vault menu across new chats, model changes, reopening the view, and Obsidian restarts. The initial mode is **All**. Model restrictions and slash commands only override your choice temporarily.

In **All** or **Read only** mode, you can name a Markdown note directly in your request. For example, “Translate Project notes into Japanese” gives the model matching paths for the title “Project notes” within the allowed folders. Include the folder if several notes share a title.

Turn on **Auto-approve note creation and edits** in that menu to skip write confirmations in chat. The initial target, **Any**, covers all locations allowed by the Vault tools. Select a file to limit approval to that file, or a folder to include its subfolders. The input shows the active target, and the selection carries over to the next chat. Deleting, moving, and renaming notes still require confirmation.

Turn off **Open file after applying** in the Vault tools menu to keep your current note in view during AI edits. The edit confirmation dialog shares this setting. It defaults to on.

In **Settings -> Workspace -> LLM vault tool folders**, you can restrict LLM vault tools and LLM-triggered skill workflows to selected vault-relative folders. Leave it empty to allow the whole vault. This setting is separate from the RAG index folders setting and does not restrict RAG, manual attachments, `@note` mentions, MCP tools, or scripts.

The selected Vault mode controls the model's built-in Vault tools. **Vault: no discovery** disables `search_notes` and `list_notes`, avoiding slow, token-heavy Vault exploration while keeping direct access to explicitly referenced/current notes. It does not disable RAG; use the separate RAG toggle to control retrieval from the RAG index.

<img src="docs/images/vault.png" width="504" alt="Vault menu with the four access modes, read-aloud checkbox and previous message count">

**Vault: read only** allows search and reading while blocking built-in tools that create, edit, delete, or rename files and folders. Select it in the chat Vault tool menu or a slash command. External MCP and skill tools retain their own permissions.

### MCP Servers

Click **+** in the chat row with the sparkles icon to choose skills and MCP servers. Filter by **All**, **Skills** or **MCP**. Checked items stay enabled when you switch filters.

<img src="docs/images/mcp_skills.png" width="490" alt="Skill and MCP selector with All, Skills and MCP filters and the obsidian-markdown skill checked">

Connect local [MCP](https://modelcontextprotocol.io/) servers to extend the AI with external tools. MCP tools are merged with vault tools and routed via function calling — all running as **local child processes**.

Agent Plugins can contribute stdio MCP servers alongside namespaced skills. A tested plugin-managed server stays disabled normally and is started only for a chat turn where a skill from the same enabled package is active.

### RAG (Local Embeddings)

Index your vault with a local embedding model (e.g. `nomic-embed-text`). Relevant notes and PDFs are automatically included as context. PDF text is extracted via PDF.js and chunked alongside Markdown files. Everything computed and stored locally.

#### Hybrid search (BM25 + vector + RRF)

Enable **Hybrid search** separately for each RAG setting (off by default). In the RAG search tab, select an index and open the gear beside its name to change this setting. It combines keyword and vector rankings using reciprocal rank fusion, then applies Top K. **Candidates per search** defaults to 30 per channel; RRF k defaults to 60. The cosine threshold applies only to vector candidates, so exact keyword matches can still appear below it. Fused scores are RRF scores, not cosine similarities.

The first hybrid search or enabled sync automatically creates `bm25.json` beside the existing index files using their stored text, without re-embedding. Subsequent syncs update added, changed, and deleted chunks. Combined and external indexes build their keyword index in memory and do not write to external directories. Disabling hybrid search keeps vector-only retrieval and skips BM25 cache I/O.

Japanese and other CJK text use word segmentation with `Intl.Segmenter`; older runtimes fall back to overlapping two-character tokens. Identifiers such as `PRJ-123` and `snake_case` are retained whole and split into components. Bigrams use more memory and may match partial words. A query embedding is still required. PDF text is searched when extraction is available. Existing keyword filters/search are unchanged.

### RAG Search

A dedicated search interface for semantic vector search with keyword filtering, chunk editing, and AI-powered refinement.

![RAG Search](docs/images/rag-search.png)

- **Keyword filter** — Narrow semantic search results by text or file path
- **Chunk editor** — Edit result text, load adjacent chunks with automatic overlap removal
- **AI refine** — Automatically expand context and clean up text using your local LLM

See the OKF RAG Search reference at
[docs/okf/local-llm-hub-help/features/rag-search.md](docs/okf/local-llm-hub-help/features/rag-search.md).

### Agent Skills

Inject reusable instructions into the system prompt via `SKILL.md` files. Activate per conversation. Skills can also expose workflows that the AI can invoke as tools during chat.

Create skills the same way as workflows — click **Create skill with AI** in the Workflow / skill tab and describe what you want. The AI generates both the `SKILL.md` instructions and the workflow. To edit an existing skill, open its `SKILL.md` and click **Modify skill with AI** in the Workflow / skill tab — the AI updates both the instructions body and the referenced workflow together.

**Clickable skill chips:** Active skill chips in the chat input area and on assistant messages are clickable and jump to the matching `SKILL.md` (built-in skills are shown as static labels).

**Workflow error recovery:** If a skill workflow fails during a chat, the failing tool call shows an **Open workflow** button. Clicking it opens the workflow file *and* switches to the Workflow / skill tab so you can immediately edit and re-run. Use **Modify workflow with AI** together with **Reference execution history** to let the AI fix the failing step.

**Agent Plugins:** Open **Settings → Agent plugins**, enter `owner/repository` or a public GitHub URL, and preview the Agent Plugin v1.0.0 package before installation. Packages are pinned to the reviewed commit and stored under `.local-llm-hub/agent-plugins/`; persistent package data is stored separately under `.local-llm-hub/agent-plugin-data/`. Installed skills appear as `<plugin>.<skill>`.

Plugin stdio MCP entries support `${PLUGIN_ROOT}` and `${PLUGIN_DATA}`. Local LLM Hub validates commands, arguments, environment variables, working directories, symlinks, paths, and package sizes before use. Successfully tested servers are activated only while a skill from the same enabled plugin is active.

![Agent Skills](docs/images/skill.png)

See the OKF agent skills reference at
[docs/okf/local-llm-hub-help/features/agent-skills.md](docs/okf/local-llm-hub-help/features/agent-skills.md).

### Ontologies

An ontology defines concepts and the rules that connect them. In the [member discount sample](docs/examples/member-discount.md), an order qualifies if it totals at least ¥3,000 and the buyer has an active membership and at least five purchases.

**Try the sample without AI**

1. Download the raw Markdown file from the link above and save it in the **Knowledge folder** (default `Knowledge/`) or a subfolder. Keep its `type: Ontology` frontmatter. The same folder is used for OKF bundles. You can select ontologies even with OKF disabled.
2. Click **+** next to **Knowledge** in chat, choose **Ontologies**, and select **Member discount**. You can select multiple notes.
3. Click the selected name below the chat input. The diagram shows the OWL rules in the note’s JSON-LD block (`jsonld`). Use **Edit comments** to add a note (`rdfs:comment`) to the whole ontology or to any concept. Comments do not affect the verdict.

<img src="docs/images/ontology-graph.png" alt="The discount rule links an eligible order to a preferred member and shows both sets of conditions" width="544">

The dialog automatically runs the tests (`individuals`) and compares them with the expected results (`expected`) on your device. All five checks in the sample match. Each `json` test block is independent, so cases can reuse IDs.

<img src="docs/images/ontology-tests.png" alt="Five matching results, including an ineligible order and an order with missing information" width="544">

Select the **Preferred member** row for `ren` to see that the purchase count is missing. Enter `5` and click **Try value** to see the result without changing the test data.

<img src="docs/images/ontology-reason.png" alt="Ren’s purchase count is missing, so membership in the preferred group is unknown." width="544">

In **Diagram**, click the order total condition `≥ 3000`, change it to `2999` and click **Apply**. Expected results stay fixed. Only `orderB` changes to **Applies** and shows ✗.

Under **Test cases**, select **Duplicate** and edit the inputs and expectations on a card. You can also edit the **JSON** directly. Check any expectations generated by **＋ Add boundary tests** against your requirements. Choose **Review changes** → **Overwrite file** to save diagram or card edits. Close without saving to discard them.

**Use or create rules in chat**

Use a local model that supports tool calls. Chat tools are unavailable with AnythingLLM. You can still run the tests locally in the dialog. With the sample selected, ask “Aki has an active membership and five purchases. Does a ¥4,500 order qualify for the discount?”

- **Standalone note** — Under **Knowledge → + → Create an ontology**, choose **Draft with AI**. This enables the `ontology` skill. Describe your rules, send the message, then choose **Review and save** on the validation card and **Save and use in chat**.
- **OKF bundle** — Select the bundle under **Knowledge → + → OKF**, enable `okf-ontology`, and ask it to build rules from the bundle’s documents and cite the sources. Save the validated document as `ontology.md` beside the bundle’s `index.md`.
- **Update rules** — Select the ontology under **Knowledge** and ask for a revision. Click **Review and save** on the validation card, select the file under **Save to**, then click **Review changes**. Check the rules and tests before clicking **Overwrite file**.
- **Overview** — Choose **Show ontology overview** to see how concepts connect. **Export to Canvas** saves a new `.canvas` beside the source file. Choosing a result for color coding also includes its individuals and values in the export.
- **Right-click shortcuts** — Right-click a note in the File explorer to use, validate, test, view or generate an ontology. **Generate an ontology from this note** fills the chat input for you to review and send. In the Markdown editor, these actions appear only in notes with `type: Ontology` or a valid ontology definition in a code block.

Both skills ask the model to include boundary tests and expected results. Tests are optional, so check that the draft includes both blocks before saving. Here’s a prompt for a new standalone note.

> Orders of ¥5,000 or more qualify for free shipping. Create the ontology and include tests for ¥4,999, ¥5,000 and a missing total. The expected results are “Does not apply”, “Applies” and “Unknown”, in that order.

For the full illustrated walkthrough (rule diagrams, comments, local testing, and chat integration), see the [Ontology Guide](https://takeshy.github.io/obsidian-llm-hub-common/#/guides/ontology).

### Slash Commands & Compact History

- Custom prompt templates triggered by `/`
- `/compact` to compress long conversations while preserving context

### File Encryption

Password-protect sensitive notes. Encrypted files are invisible to AI chat tools but accessible to workflows with password prompt — ideal for storing API keys or credentials.

### Edit History

Automatic tracking of AI-made changes with diff view and one-click restore.

---

## Setup

### Requirements

- [Ollama](https://ollama.com/), [LM Studio](https://lmstudio.ai/), [vLLM](https://docs.vllm.ai/), or [AnythingLLM](https://anythingllm.com/)
- A chat model (e.g. `ollama pull qwen3.5:4b`)
- **For RAG**: an embedding model (e.g. `ollama pull nomic-embed-text`)

### Quick Start

1. Install and start your LLM server
2. Open plugin settings → select framework (Ollama / LM Studio / vLLM / AnythingLLM)
3. Set the server URL (defaults pre-filled)
4. Fetch and select your chat model
5. Click **Verify connection**

The plugin data folder (chat history, RAG indexes, and workflow history) and the agent skills folder can both be changed under **Settings → Workspace**. Paths are relative to the vault; changing an existing folder moves its contents to the new location.

![LLM Settings](docs/images/setting_llm.png)

### RAG Setup

1. Under **Settings → Local RAG**, choose **+ New** from the RAG setting dropdown and enter a name. The dropdown starts blank when no setting is selected. The new setting is selected automatically and its embedding and index options appear.
2. Fetch and select the embedding model
3. Configure RAG index folders (optional — defaults to entire vault; this does not restrict Vault tools)
4. Click **Sync** to build the index

The chat API key is reused only when the embedding URL has the same scheme, host, and port as the chat URL. A different origin is contacted without that key for both model discovery and embeddings.

For Ollama, enter the server root URL as `http://localhost:11434`. Do not append `/v1`; the plugin adds the required API paths automatically. A trailing slash is optional.

For large vaults, create multiple RAG settings for separate folders, sync each one, then create another RAG setting and enable **Combine internal RAG settings**. Select the synced source settings to search them together from one chat/search selector. Combined settings use the embedding server and model from the first selected source setting.

During sync, changed files are processed and saved in small file batches so large first-time indexes can recover from an Obsidian crash without starting over. This is separate from the RAG chunk size setting. If a PDF cannot be extracted, it is listed after sync, its checksum is saved, and it appears in the indexed file list with `0 chunks`. It will not be retried on later syncs unless the PDF file changes. To force re-import, rename the PDF, modify the file, or clear/rebuild the RAG index.

You can also enable **Use external index** and enter one external index directory per line. Each directory must contain `rag-index.json` and `rag-vectors.bin`.

![RAG Settings](docs/images/setting_rag_and_command.png)

### MCP Server Setup

1. Settings → **MCP servers** → **Add server**
2. Configure: name, command (e.g. `npx`), arguments, optional env vars
3. Toggle on — connects automatically via stdio

Portable Agent Plugin MCP servers are managed from **Settings → Agent plugins** instead of being added manually. Package updates are reviewed and installed as a new commit-pinned version.

**Tool approval:** Calls require approval by default. The dialog shows the server, tool, and arguments and offers **Allow once**, **Always allow this tool**, and **Deny**. Closing it denies the call. Enable **Always approve** in a server’s settings to skip all confirmations, or remove a tool from its allowed list and save to require approval again. Servers not saved in MCP settings only support one-time approval.

Images returned by MCP tools appear in the chat as soon as they arrive and remain in saved chat history. With a vision-capable model, chat can analyze images returned by an MCP tool in the same turn.

Workflow `command` and `mcp` nodes accept `confirm: "false"` to skip MCP approval, including automatic execution. Set `vaultTools: "readOnly"` to limit built-in Vault tools to search and reading; the default remains `noSearch`. These options are available in the node editor. Set `saveImageTo: photo` on the HTTP `mcp` node and `attachments: photo` on the next `command` node to send the returned images to a vision model. Use `saveTo` for the returned text. To save files directly to the vault, set `saveFileTo: files` on the MCP node, followed by a `file-save` node with `source: files` and `path: Exports/`. This also reads resource links through the same MCP server.

![MCP & Encryption Settings](docs/images/setting_mcp_server_and_encryption.png)

### Workspace Settings

Use **LLM vault tool folders** to control which folders automatic LLM vault operations can access. An empty value allows the whole vault.

Automatic chat history can be limited to a maximum number of saved chats; `0` keeps all histories. Existing installations default to unlimited and new installations to 100.

### Chat Settings

Set **Manual chat save folder** to a vault-relative destination for Save as note. Leave it blank to use the vault root.

![Workspace Settings](docs/images/setting_workspace.png)

### Supported Frameworks

| Framework | Chat Endpoint | Streaming | Thinking | Function Calling |
|-----------|--------------|-----------|----------|-----------------|
| Ollama | `/api/chat` (native) | Real-time | `message.thinking` field | `tools` parameter |
| LM Studio (OpenAI compatible) | `/v1/chat/completions` | SSE | `<think>` tags | `tools` parameter |
| vLLM | `/v1/chat/completions` | SSE | `<think>` tags | `tools` parameter |
| AnythingLLM | `/v1/openai/chat/completions` | SSE | `<think>` tags | `tools` parameter |

### Troubleshooting Ollama tool responses

If a tool runs but the answer stays empty, open Obsidian's developer console,
enable the **Verbose** log level, and filter for `[llm-hub] Ollama`. Reproduce the
request and include the following entries in a bug report:

- **Ollama server**: server version, checked once per server per plugin session.
- **Ollama request**: model, configured token limit, whether this is a tool
  continuation, tool call count, and the character length of each tool result
  included in the request.
- **Ollama response**: finish reason, whether a terminal event arrived, text and
  thinking character counts, tool call count, and token usage when provided.

These diagnostics omit prompts, message and tool-result contents, and API keys.
If version discovery reports `unavailable`, include the output of `ollama --version`.

For an exact replay of a stalled chat request, edit the Ollama connection and
enable **Save chat requests for diagnosis**. Start a new chat and reproduce
the problem. Each round (including retries and tool continuations) saves the exact
JSON request body before sending it, under
`.obsidian/plugins/local-llm-hub/diagnostics/` (or your custom plugin directory).
Enable **Verbose** in the developer console and look for
`[llm-hub] Ollama request saved` to find the file. The `requestId` links the file to
the request, first response line, and final response logs; the latter two also
report elapsed milliseconds since sending began. Files remain available even if
generation never completes. A save failure is logged and generation continues.

**Full request capture is off by default.** Unlike the metadata logs above, these
files include full prompts, conversations, tool definitions, tool results, and
any attachment data sent to Ollama. Connection URLs, headers, and the configured
API key are not saved, but secrets already present in conversation or tool content
will be included. Review files before sharing, disable capture after diagnosis,
and delete the files manually when finished. The hidden plugin folder may still
be included in vault backups or sync.

Stop the pending chat before replaying to avoid queueing behind it. From a terminal
that can reach the same Ollama server, send the saved file without editing its
contents (replace the filename and URL as needed):

```bash
curl -N http://localhost:11434/api/chat \
  -H 'Content-Type: application/json' \
  --data-binary @ollama-REQUEST-ID.json
```

On Windows PowerShell, use `curl.exe` instead of `curl`. Copy the file to the
terminal's working directory first, or supply its full path. If your server
requires authentication, provide it separately. This replays model generation
only; it does not execute any tools the model requests. Compare whether the
replay returns a `tool_calls` event or answer, and the final `done_reason`, against
the plugin's result. A successful replay alone does not establish the original
failure's cause.

An empty response with finish reason `length` reached the output token limit;
the plugin reports this immediately instead of retrying the same request.
Increase **Max tokens** in the local LLM connection settings, or leave it blank
to use the server default, and check the server's output limit. Thinking also
uses the generation budget. Other empty tool continuations are attempted up
to three times, with the finish reason included in the warning.

---

## Installation

### BRAT (Recommended)
1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin
2. Open BRAT settings → "Add Beta plugin"
3. Enter: `https://github.com/takeshy/obsidian-local-llm-hub`
4. Enable the plugin in Community plugins settings

### Manual
1. Download `main.js`, `manifest.json`, `styles.css` from releases
2. Create `local-llm-hub` folder in `.obsidian/plugins/`
3. Copy files and enable in Obsidian settings

### From Source
```bash
git clone https://github.com/takeshy/obsidian-local-llm-hub
cd obsidian-local-llm-hub
npm install
npm run build
```

---

## Gemini Helper との関係 / Relationship to Gemini Helper

This plugin is the **local-only sibling** of [obsidian-gemini-helper](https://github.com/takeshy/obsidian-gemini-helper). Same workflow engine, same UX patterns, but designed for environments where cloud APIs are not an option.

| | Gemini Helper | Local LLM Hub |
|---|---|---|
| LLM Backend | Google Gemini API / CLI | Ollama / LM Studio / vLLM / AnythingLLM / OpenAI-compatible APIs |
| Data destination | Google servers | `localhost` only |
| Workflow engine | ✅ | ✅ (same architecture) |
| RAG | Google File Search | Local embeddings |
| MCP | ✅ | ✅ (stdio only) |
| Agent Skills | ✅ | ✅ |
| Image generation | ✅ (Gemini) | — |
| Web search | ✅ (Google) | — |
| Cost | Free / Pay-per-use | **Free forever** (your hardware) |

Choose Gemini Helper when you want cutting-edge cloud models. Choose Local LLM Hub when **privacy is non-negotiable**.
