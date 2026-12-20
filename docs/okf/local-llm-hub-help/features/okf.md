---
type: Feature
title: OKF knowledge sources
description: Markdown knowledge bundles available to chat.
tags:
  - okf
  - knowledge
timestamp: 2026-07-05
---

# OKF knowledge sources

OKF is a Markdown-based knowledge bundle format. Local LLM Hub can discover bundles under the configured OKF directory and add selected bundles as compact system prompt context.

Use OKF for curated reference knowledge that should be available in chat without building a RAG index. Use RAG for semantic retrieval over larger vault content. They can be used together.

Typical setup:

1. Put bundles in the **Knowledge folder** (default `Knowledge`). The chat also finds ontology notes in this folder and its subfolders, even when OKF is off.
2. Enable OKF in Settings -> Knowledge sources.
3. Select one or more discovered bundles in the chat input area.

Bundle files are Markdown with YAML frontmatter such as `type`, `title`, `description`, and `tags`. `index.md` acts as an entry point. `log.md` is skipped.

# Testing ontology notes

Choose a note under **Knowledge**, then click its name to run tests locally. Use **Try form** to enter facts, add rows and see decisions as you type. **Save answers locally** stores the current answers for that note and subject on this device. **Restore answers** also works in Accounting in the same vault. **Add as test** adds a proposed case to the editor. Review its expectations before saving. New decision table tests check both row matches and the final outcome. Keep each decision-expected block immediately after its JSON test. Correct invalid inputs before saving, copying or adding tests. For jp-tax-okf mixed expenses, enter a percentage from 0 to 100 with up to two decimal places. For a standalone JSON-LD file use **Copy test JSON**.

Select a condition and use **Add combination tests** to try up to 24 combinations. Check the proposed results against your policy. Condition coverage tracks true and false examples. MC/DC checks whether changing one condition alone can change the result.

For a Markdown note with a `decision-table` block, use the final outcome and selected rows. Higher-priority rules can override a match. Before overwriting a note, review the results of the original saved tests on both versions, including changes to decisions and their supporting evidence.
