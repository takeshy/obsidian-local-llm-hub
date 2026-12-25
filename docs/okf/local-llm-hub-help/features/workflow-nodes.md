---
type: Reference
title: Workflow nodes
description: Workflow node categories and common node behavior.
tags:
  - workflows
  - nodes
  - reference
timestamp: 2026-07-05
---

# Workflow nodes

Workflows are YAML documents made of ordered nodes. Users can usually ask AI to create or modify workflows, but these node properties are the stable reference when editing YAML directly.

Top-level options:

- `name`: workflow display name.
- `options.showProgress`: `true` by default. Set `false` to hide the execution progress modal when launched from hotkey or workflow list.
- `nodes`: list of node records. Each node needs `id` and `type`. Most nodes can use `next` to jump to another node.

Variable interpolation uses `{{name}}` inside string fields.

## MCP approval and Vault access

The `command` node accepts `confirm: "false"` to skip MCP approval, including automatic execution. Otherwise each server's approval settings apply. `vaultTools` accepts `noSearch` (default), `all`, `readOnly`, or `none`. Read-only mode allows Vault search and reading without file changes; external MCP and skill tools have separate permissions. `enableTools: "false"` disables all tools for the node. These settings do not change the `note` node's own confirmation behavior.

The HTTP `mcp` node calls `tool` at `url` with optional JSON `args` and `headers`. Use `saveTo` for returned text and `saveImageTo` for returned images. For example, set `saveImageTo: photo`, then set `attachments: photo` on a `command` node with a vision model and a fixed prompt. The command receives every image in the response in order. To create one note per image, request one image per loop iteration and pass the command's text output to a `note` node. To save files without calling a model, set `saveFileTo: files` on the MCP node and follow it with `file-save`, `source: files`, and `path: Exports/`. This writes inline audio/images, embedded text/binary resources, and linked resources to the chosen folder. A single file also accepts an explicit output path. Existing destination files are overwritten.

## Core nodes

- `command`: sends `prompt` to the configured local or OpenAI-compatible chat model and stores the text response in `saveTo`. It can use `attachments` from `file-explorer` data. Use this for LLM reasoning, summaries, rewrites, extraction, and generated Markdown or HTML.
- `variable`: declares a value. Common fields are `name` and `value`.
- `set`: updates a variable. Common fields are `name` and `value`.
- `if`: branches on a condition. It uses condition fields plus branch targets such as `then` and `else`.
- `while`: repeats nodes while a condition remains true. Use explicit counters or limits to avoid accidental infinite loops.
- `sleep`: pauses execution for a configured duration.

## Ontology rules

Evaluate an ontology in the vault locally with `type: ontology`. It uses onto-ts and works without a model or an active chat ontology. Give the vault-relative `path` to a Markdown ontology, JSON-LD or JSON schema, the subject `individual`, one or more fixed concept IDs in `concepts`, and an onto-ts `facts` object or JSON variable. Only use facts from the current case. Leave unknown values out. Zero and false are known facts.

```yaml
- id: check
  type: ontology
  path: Knowledge/Seats.md
  individual: event
  concepts: HasSeats
  facts: {individuals: {event: {types: [Event], values: {seatsLeft: 2}}}}
  saveTo: verdict
  branches: {entailed: available, refuted: full, unknown: ask}
```

Quoted placeholders in `facts` always become strings. To insert a number, boolean or object, write `facts` as JSON text and leave the placeholder unquoted, for example `'{"individuals":{"event":{"types":["Event"],"values":{"seatsLeft":{{count}}}}}}'`. The variable must hold one complete JSON value and may be wrapped in a JSON code fence. Names support letters, digits and underscores with `.field` or `[index]` paths. Any other placeholder left in the facts stops the workflow. The execution log and history record the facts that were judged.

Define each branch target as a node ID or `end`. Omit `branches` to save the result and continue via `next`. Later nodes can read `{{verdict.status}}`, `{{verdict.explanation}}`, `{{verdict.missing}}`, `{{verdict.citations}}` and, when available, `{{verdict.nextQuestion.question}}` or `{{verdict.decision.outcome}}`. Invalid facts, contradictions or errors reading the rules stop the workflow.

For multiple action candidates such as `concepts: [AskPeers, ShowAnswers]`, map each ID and the three routes `unknown`, `refuted` and `ambiguous`. Only one entailed action can select its ID. Several matches take the ambiguous route. With no matches, any unresolved candidate gives unknown and all refuted gives refuted. Use `{{verdict.route}}` to select an action and `{{verdict.concepts[0].status}}` to read an individual result.

## Vault and note nodes

- `note`: writes `content` to `path`. `mode` can be `overwrite`, `append`, or `create`. `confirm` controls whether the user is asked before writing. `history` controls whether edit history is recorded.
- `note-read`: reads a note from `path` into `saveTo`. Encrypted files prompt for the password if it is not cached in the current Obsidian session.
- `note-search`: searches note names, and optionally contents, using `query`, `searchContent`, `limit`, and `saveTo`.
- `note-list`: lists notes using filters such as `folder`, `recursive`, `tags`, `tagMatch`, `createdWithin`, `modifiedWithin`, `sortBy`, `sortOrder`, `limit`, and `saveTo`.
- `folder-list`: lists folders under `folder` and stores `{ folders, count }` in `saveTo`.
- `open`: opens a vault file at `path`. Markdown extension is added when omitted.

Use these deterministic nodes when the workflow must reliably read or write vault files, especially with local models that cannot call chat tools.

## File, prompt, and UI nodes

- `file-explorer`: opens a file picker for vault files or attachments and stores selected file data for later nodes.
- `file-save`: writes binary or text file data returned by another node.
- `prompt-file`: asks the user to pick a file.
- `prompt-selection`: asks the user for a text selection or selection-derived input.
- `dialog`: shows a title, message, optional Markdown rendering, and buttons. Use it for final confirmations or user-visible results.

Workflows invoked through integrations such as Dashboard Hub should avoid interactive nodes such as `prompt-*` and `dialog`, because they run headlessly.

## Data and integration nodes

- `http`: sends an HTTP request. Typical fields include `url`, `method`, `headers`, request body fields, and `saveTo`.
- `json`: parses, extracts, or transforms JSON from variables.
- `script`: runs sandboxed JavaScript in an iframe. Prefer built-in nodes for vault operations; use script for transformations that are awkward in YAML.
- `obsidian-command`: runs an Obsidian command by command id.
- `workflow`: calls another workflow as a sub-workflow and can pass variables through.
- `rag-sync`: syncs notes to the RAG store. Omit `path` or leave it empty for a full incremental sync; set a path to sync one file. `ragSetting` accepts a literal setting name or `{{variable}}`; omitted or empty values use the selected setting. `saveTo` stores the sync result as JSON.

## Output conventions

Nodes that produce data usually write to `saveTo`. Skill workflows return every variable whose name does not start with `__` to chat tool results, so prefix private intermediate values with `__`.
