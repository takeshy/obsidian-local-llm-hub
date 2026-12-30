---
type: Feature
title: Chat
description: Chat with configured local or OpenAI-compatible models inside Obsidian.
tags:
  - chat
  - local-models
timestamp: 2026-07-05
---

# Chat

The Chat view sends the conversation to the selected configured model. Local LLM Hub supports Ollama through its native `/api/chat` endpoint and also supports OpenAI-compatible chat endpoints such as LM Studio, vLLM, AnythingLLM, and other compatible servers.

Attach files or paste images to insert highlighted references such as `[Image 1]`, `[PDF 1]` and `[File 1]` at the cursor. Select a chip to reuse its reference. Removing a chip clears its references and keeps the other numbers unchanged.

Chat can include context from the vault through RAG and from enabled OKF bundles. If RAG is selected, semantic search results are injected into the prompt. If OKF bundles are enabled in the input area, their curated Markdown summaries are added as domain context.

Users should start a new chat when switching topics if they do not want prior conversation history included.

Each of your messages has a fork button (shown on hover). It starts a new chat that carries over the conversation before that message and puts the message, with its attachments, back in the input so you can edit it and send it again. The original chat stays unchanged.

Each chat request ends its system prompt with the current local date and time, for example `2026-11-29 (Sunday) 09:40 (UTC+09:00)`, so the model can answer questions about today and resolve relative dates. It is recalculated for every request, so a chat that continues past midnight uses the new date. Before it come the base system prompt from settings and then the `systemPrompt` files of active skills.

The expand/shrink control toggles a desktop sidebar between normal and expanded widths. Save as note exports a non-empty conversation as compact Markdown named `YYYYMMDD-HHmmss_Chat title.md`, without history frontmatter or restoration metadata. Saving the same chat again during the session overwrites the export. Chat settings control its vault-relative destination; blank uses the vault root.

Automatic history is separate. Its maximum saved chat setting removes oldest histories above the limit; zero is unlimited. Existing installations default to unlimited, while new installations default to 100.

## MCP approval and read-only tools

Use **Skills & MCP** in the chat input to select skills and servers. The **All**, **Skills** and **MCP** filters change the visible list while keeping checked items active.

The Vault tool menu and slash commands support read-only mode for search and reading without file changes. MCP calls require approval unless the server has Always approve enabled or the tool is in its allowed list. The dialog shows the server, tool, and arguments and offers Allow once, Always allow this tool, or Deny. Closing it denies the call. Remove an allowed tool in MCP server settings and save to require approval again.
