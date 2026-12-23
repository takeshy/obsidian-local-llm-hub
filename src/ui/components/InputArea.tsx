import type { TargetedClipboardEvent, TargetedEvent, TargetedKeyboardEvent } from "preact";
import type { ChatWriteApproval } from "obsidian-llm-hub-common/core";
import { chooseWriteApprovalTarget } from "obsidian-llm-hub-common/vault";
import {
  acceptedAttachmentTypes,
  attachmentKindFor,
  detectComposerTrigger,
  fileToAttachment,
  isAttachmentRejection,
  type AttachmentKind,
} from "obsidian-llm-hub-common/chat";
import type { VoiceChatSettings, VoiceConversationSession } from "obsidian-llm-hub-common/chat";
import { clampReadAloudRate, MAX_READ_ALOUD_RATE, MIN_READ_ALOUD_RATE } from "obsidian-llm-hub-common/chat";
import { InputArea as SharedInputArea } from "obsidian-llm-hub-common";
import { Composer, Autocomplete, Attachments, VaultToolControl, WriteApprovalChip, ChipRow, ReadAloudChip, VoiceConversationChip, InputButtons, SearchSelector, ModelRow } from "obsidian-llm-hub-common";
import { useState, useRef, useEffect, forwardRef, useImperativeHandle } from "preact/compat";
import type { LocalLlmHubPlugin } from "src/plugin";
import { useChatSelection } from "./chat/useChatSelection";
import { Notice, Platform } from "obsidian";
import type { Attachment, VaultToolMode } from "src/types";
import type { McpServerInfo } from "src/core/mcpManager";
import type { SkillMetadata } from "src/core/skillsLoader";
import type { OkfBundle } from "src/core/okfLoader";
import { RagSourceModal } from "./RagSourceModal";
import SkillSelector from "./SkillSelector";
import { KnowledgeSelector } from "obsidian-llm-hub-common/modals";
import ModelSelector from "./ModelSelector";
import { t } from "src/i18n";
import { readMacClipboardImage } from "./chat/macClipboardImage";
import { isCaretOnFirstLine, isCaretOnLastLine } from "./chat/chatUtils";
import { formatComposerMention } from "obsidian-llm-hub-common/chat";

interface SlashCommandItem {
  name: string;
  description: string;
  promptTemplate: string;
  vaultToolMode?: VaultToolMode | null;
  skillPath?: string;
  isSkillCommand?: boolean;
}

interface InputAreaProps {
  onSelectionHover: () => (() => void) | void;
  onSend: (content: string, attachments?: Attachment[], skillPath?: string) => void | Promise<void>;
  onStop?: () => void;
  onCompact?: () => void;
  isLoading: boolean;
  isCompacting?: boolean;
  messageCount?: number;
  currentModel: string;
  availableModels: string[];
  onModelChange: (model: string) => void;
  ragSettingNames: string[];
  selectedRagSetting: string | null;
  onRagSettingChange: (setting: string | null) => void;
  ragSearchAvailable: boolean;
  chatWriteApproval: ChatWriteApproval;
  onWriteApprovalChange: (approval: ChatWriteApproval) => void;
  writeTargetFolders?: string[];
  vaultToolMode: VaultToolMode;
  onSlashVaultModeChange: (mode: VaultToolMode | null) => void;
  vaultToolsUnavailable: boolean;
  onVaultToolModeChange: (mode: VaultToolMode) => void;
  mcpServerInfos: McpServerInfo[];
  enabledMcpServerIds: Set<string>;
  onMcpServerToggle: (serverId: string, enabled: boolean) => void;
  vaultFiles: string[];
  plugin: LocalLlmHubPlugin;
  slashCommands?: SlashCommandItem[];
  availableSkills?: SkillMetadata[];
  activeSkillPaths?: string[];
  onToggleSkill?: (folderPath: string) => void;
  okfBundles?: OkfBundle[];
  activeOkfBundleIds?: string[];
  onToggleOkfBundle?: (bundleId: string) => void;
  maxPreviousMessages: number;
  onMaxPreviousMessagesChange: (count: number) => void;
  inputHistory: string[];
  onInputHistoryAdd: (prompt: string) => void;
  voiceChatSettings: VoiceChatSettings;
  voiceConversation: VoiceConversationSession;
  onAutoReadAloudChange: (enabled: boolean) => void;
  onReadAloudRateChange: (rate: number) => void;
}

export interface InputAreaHandle {
  setInputValue: (value: string) => void;
  getInputValue: () => string;
  focus: () => void;
  addAttachments: (attachments: Attachment[]) => void;
}

// Mention candidates
interface MentionItem {
  value: string;
  description: string;
  kind: "variable" | "mention" | "wikilink";
}

// Local models take no audio or video, so those kinds are not offered here.
const ATTACHMENT_KINDS: readonly AttachmentKind[] = ["image", "pdf", "text"];

/** Least restricted first: the Vault tool button reads as inactive only on the first. */
const VAULT_TOOL_MODES = [
  { id: "all" as VaultToolMode, label: t("input.vaultToolAll"), description: t("input.vaultToolAllDesc") },
  { id: "noSearch" as VaultToolMode, label: t("input.vaultToolNoSearch"), description: t("input.vaultToolNoSearchDesc") },
  { id: "readOnly" as VaultToolMode, label: t("input.vaultToolReadOnly"), description: t("input.vaultToolReadOnlyDesc") },
  { id: "none" as VaultToolMode, label: t("input.vaultToolNone"), description: t("input.vaultToolNoneDesc") },
];

const InputArea = forwardRef<InputAreaHandle, InputAreaProps>(function InputArea({
  onSend,
  onStop,
  onCompact,
  isLoading,
  messageCount,
  currentModel,
  availableModels,
  onModelChange,
  ragSettingNames,
  selectedRagSetting,
  ragSearchAvailable,
  onRagSettingChange,
  chatWriteApproval,
  onWriteApprovalChange,
  writeTargetFolders,
  vaultToolMode,
  onVaultToolModeChange,
  onSlashVaultModeChange,
  vaultToolsUnavailable,
  mcpServerInfos,
  enabledMcpServerIds,
  onMcpServerToggle,
  vaultFiles,
  plugin,
  onSelectionHover,
  slashCommands,
  availableSkills,
  activeSkillPaths,
  onToggleSkill,
  okfBundles = [],
  activeOkfBundleIds = [],
  onToggleOkfBundle,
  maxPreviousMessages,
  onMaxPreviousMessagesChange,
  inputHistory,
  onInputHistoryAdd,
  voiceChatSettings,
  voiceConversation,
  onAutoReadAloudChange,
  onReadAloudRateChange,
}, ref) {
  const [input, setInput] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [pendingSkillPath, setPendingSkillPath] = useState<string | undefined>();
  const [showVaultToolMenu, setShowVaultToolMenu] = useState(false);
  // Mention autocomplete state
  const [showMentionAutocomplete, setShowMentionAutocomplete] = useState(false);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [filteredMentions, setFilteredMentions] = useState<MentionItem[]>([]);
  const [mentionStartPos, setMentionStartPos] = useState(0);
  // Slash command autocomplete state
  const [showSlashAutocomplete, setShowSlashAutocomplete] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const [filteredSlashCommands, setFilteredSlashCommands] = useState<SlashCommandItem[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { app } = plugin;
  const { hasSelection, prefillSelection } = useChatSelection(plugin, textareaRef, setInput);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mentionAutocompleteRef = useRef<HTMLDivElement>(null);
  const vaultToolMenuRef = useRef<HTMLDivElement>(null);
  const historyIndexRef = useRef<number | null>(null);
  const historyDraftRef = useRef("");

  useEffect(() => {
    if (showMentionAutocomplete && mentionAutocompleteRef.current) {
      const container = mentionAutocompleteRef.current;
      const activeItem = container.children[mentionIndex] as HTMLElement;
      if (activeItem) {
        activeItem.scrollIntoView({ block: "nearest" });
      }
    }
  }, [mentionIndex, showMentionAutocomplete]);

  // Close vault tool menu on click outside
  useEffect(() => {
    if (!showVaultToolMenu) return;
    const handleClick = (e: MouseEvent) => {
      if (vaultToolMenuRef.current && !vaultToolMenuRef.current.contains(e.target as Node)) {
        setShowVaultToolMenu(false);
      }
    };
    activeDocument.addEventListener("mousedown", handleClick);
    return () => activeDocument.removeEventListener("mousedown", handleClick);
  }, [showVaultToolMenu]);

  useImperativeHandle(ref, () => ({
    setInputValue: (value: string) => setInput(value),
    getInputValue: () => input,
    focus: () => textareaRef.current?.focus(),
    addAttachments: (attachments: Attachment[]) => setPendingAttachments(prev => [...prev, ...attachments]),
  }));

  // Auto-resize textarea
  useEffect(() => {
    // Only measure the inline editor. The dialog fills the visible chat panel.
    // The shared stylesheet reads the height from a variable, so the expanded
    // input's own height rule is not overridden by an inline style.
    const textarea = textareaRef.current;
    if (!textarea || textarea.closest('[role="dialog"]')) return;
    textarea.setCssProps({ "--llm-hub-input-height": "auto" });
    const height = `${Math.min(textarea.scrollHeight, 200)}px`;
    textarea.setCssProps({ "--llm-hub-input-height": height });
  }, [input]);

  const buildMentionCandidates = (query: string): MentionItem[] => {
    const hasActiveNote = !!app.workspace.getActiveFile();
    const variables: MentionItem[] = [
      ...(hasSelection ? [{ value: "{selection}", description: t("input.selectionVariable"), kind: "variable" as const }] : []),
      ...(hasActiveNote ? [{ value: "{content}", description: t("input.contentVariable"), kind: "variable" as const }] : []),
    ];
    const files: MentionItem[] = vaultFiles.map((f) => ({
      value: f,
      description: "Vault file",
      kind: "mention",
    }));
    const all = [...variables, ...files];
    if (!query) return all.slice(0, 10);
    const lowerQuery = query.toLowerCase();
    return all.filter((item) => item.value.toLowerCase().includes(lowerQuery)).slice(0, 10);
  };

  const buildWikilinkCandidates = (query: string): MentionItem[] => {
    const lowerQuery = query.toLowerCase();
    return vaultFiles
      .filter((file) => !lowerQuery || file.toLowerCase().includes(lowerQuery))
      .slice(0, 10)
      .map((file) => ({
        value: file,
        description: "Vault file",
        kind: "wikilink" as const,
      }));
  };

  const handleSubmit = () => {
    if (isLoading) return;

    // Check for /skillName [message] pattern on submit
    const skillSlashMatch = input.match(/^\/(\S+)(\s+[\s\S]*)?$/);
    if (skillSlashMatch) {
      const cmdName = skillSlashMatch[1].toLowerCase();
      const allCommands = slashCommands || [];
      const skillCmd = allCommands.find(
        (cmd) => cmd.isSkillCommand && cmd.skillPath && cmd.name.toLowerCase() === cmdName
      );
      if (skillCmd?.skillPath) {
        const message = skillSlashMatch[2]?.trim() || "";
        if (input.trim()) onInputHistoryAdd(input);
        void onSend(message, pendingAttachments.length > 0 ? pendingAttachments : undefined, skillCmd.skillPath);
        setInput("");
        setPendingAttachments([]);
        historyIndexRef.current = null;
        historyDraftRef.current = "";
        return;
      }
    }

    if (input.trim() || pendingAttachments.length > 0) {
      if (input.trim()) onInputHistoryAdd(input);
      void onSend(input, pendingAttachments.length > 0 ? pendingAttachments : undefined, pendingSkillPath);
      setInput("");
      setPendingAttachments([]);
      setPendingSkillPath(undefined);
      historyIndexRef.current = null;
      historyDraftRef.current = "";
    }
  };

  // Text from a popup opened for a conversation that has since ended, or one
  // that answered while a turn was still running: keep the words at the caret
  // instead of sending them.
  const insertDictation = (text: string) => {
    const caret = textareaRef.current?.selectionStart ?? input.length;
    const end = textareaRef.current?.selectionEnd ?? caret;
    const before = input.slice(0, caret);
    const separator = before && !/\s$/.test(before) ? " " : "";
    const next = before + separator + text + input.slice(end);
    setInput(next);
    const position = before.length + separator.length + text.length;
    window.setTimeout(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(position, position);
    }, 0);
  };

  const handleVoiceSubmit = (content: string) => {
    if (!content.trim() || isLoading) return;
    onInputHistoryAdd(content);
    void onSend(content, pendingAttachments.length > 0 ? pendingAttachments : undefined);
    setInput("");
    setPendingAttachments([]);
    historyIndexRef.current = null;
    historyDraftRef.current = "";
  };

  const handleInputChange = (e: TargetedEvent<HTMLTextAreaElement>) => {
    const value = (e.target as HTMLInputElement).value;
    const cursorPos = (e.target as HTMLTextAreaElement).selectionStart;
    setInput(value);
    if (!value.trim()) onSlashVaultModeChange(null);
    historyIndexRef.current = null;

    // Check for / slash command trigger (only at start of input)
    const slashMatch = value.match(/^\/(\S*)(\s.*)?$/);
    if (slashMatch) {
      const query = slashMatch[1].toLowerCase();
      const hasTrailingContent = !!slashMatch[2];
      // Built-in commands
      const builtIn: SlashCommandItem[] = [];
      if (onCompact && (messageCount ?? 0) >= 2) {
        builtIn.push({ name: "compact", description: t("command.compact"), promptTemplate: "" });
      }
      const allCommands = [...builtIn, ...(slashCommands || [])];

      const filtered = allCommands.filter(
        (cmd) => cmd.name.toLowerCase().includes(query)
      );
      setFilteredSlashCommands(filtered);
      setShowSlashAutocomplete(filtered.length > 0 && !hasTrailingContent);
      setSlashIndex(0);
      setShowMentionAutocomplete(false);
      return;
    }
    setShowSlashAutocomplete(false);

    // Which menu the text calls for is decided in the shared library, so the
    // three plugins cannot disagree about when one opens.
    const trigger = detectComposerTrigger(value, cursorPos);
    if (trigger && trigger.kind !== "command") {
      const mentions = trigger.kind === "wikilink"
        ? buildWikilinkCandidates(trigger.query)
        : buildMentionCandidates(trigger.query);
      setFilteredMentions(mentions);
      setMentionStartPos(trigger.startPos);
      setShowMentionAutocomplete(mentions.length > 0);
      setMentionIndex(0);
      return;
    }
    setShowMentionAutocomplete(false);
  };

  const selectMention = (mention: MentionItem) => {
    const cursorPos = textareaRef.current?.selectionStart || input.length;
    const before = input.substring(0, mentionStartPos);
    const after = input.substring(cursorPos);
    const inserted = formatComposerMention(mention.value, mention.kind);
    const newInput = before + inserted + after;
    setInput(newInput);
    setShowMentionAutocomplete(false);
    window.setTimeout(() => {
      const newPos = mentionStartPos + inserted.length;
      textareaRef.current?.setSelectionRange(newPos, newPos);
      textareaRef.current?.focus();
    }, 0);
  };

  const selectSlashCommand = (cmd: SlashCommandItem) => {
    if (cmd.name === "compact") {
      setInput("");
      setPendingSkillPath(undefined);
      setShowSlashAutocomplete(false);
      onCompact?.();
      return;
    }
    // Skill slash commands: put "/<skill> " in the input so the request can be
    // written after it; submitting then sends it with the skill (handleSubmit).
    if (cmd.isSkillCommand && cmd.skillPath) {
      const text = `/${cmd.name} `;
      setInput(text);
      setPendingSkillPath(undefined);
      setShowSlashAutocomplete(false);
      window.setTimeout(() => {
        const textarea = textareaRef.current;
        if (!textarea) return;
        textarea.focus();
        textarea.setSelectionRange(text.length, text.length);
      }, 0);
      return;
    }
    setInput(cmd.promptTemplate);
    setPendingSkillPath(cmd.skillPath || undefined);
    setShowSlashAutocomplete(false);
    onSlashVaultModeChange(cmd.vaultToolMode ?? null);
    window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 0);
  };

  const handleKeyDown = (e: TargetedKeyboardEvent<HTMLTextAreaElement>) => {
    if (Platform.isMacOS && e.isTrusted && e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey
      && e.key.toLowerCase() === "v" && !isLoading) {
      const image = readMacClipboardImage();
      if (image) {
        e.preventDefault();
        e.stopPropagation();
        void addFiles([image]);
        return;
      }
    }
    // Slash command autocomplete
    if (showSlashAutocomplete) {
      if (e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey)) {
        e.preventDefault();
        setSlashIndex((prev) => Math.min(prev + 1, filteredSlashCommands.length - 1));
        return;
      }
      if (e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey)) {
        e.preventDefault();
        setSlashIndex((prev) => Math.max(prev - 1, 0));
        return;
      }
      if (e.key === "Enter" && !e.isComposing && filteredSlashCommands.length > 0) {
        e.preventDefault();
        selectSlashCommand(filteredSlashCommands[slashIndex]);
        return;
      }
      if (e.key === "Escape") {
        setShowSlashAutocomplete(false);
        return;
      }
    }

    // Mention autocomplete
    if (showMentionAutocomplete) {
      if (e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey)) {
        e.preventDefault();
        setMentionIndex((prev) =>
          Math.min(prev + 1, filteredMentions.length - 1)
        );
        return;
      }
      if (e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey)) {
        e.preventDefault();
        setMentionIndex((prev) => Math.max(prev - 1, 0));
        return;
      }
      if (e.key === "Enter" && !e.isComposing && filteredMentions.length > 0) {
        e.preventDefault();
        selectMention(filteredMentions[mentionIndex]);
        return;
      }
      if (e.key === "O" && e.ctrlKey && e.shiftKey && filteredMentions.length > 0) {
        e.preventDefault();
        const mention = filteredMentions[mentionIndex];
        if (mention && mention.kind !== "variable") {
          void app.workspace.openLinkText(mention.value, "", true);
          window.setTimeout(() => textareaRef.current?.focus(), 100);
        }
        return;
      }
      if (e.key === "Escape") {
        setShowMentionAutocomplete(false);
        return;
      }
    }

    if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && inputHistory.length > 0
      && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
      const caret = e.currentTarget.selectionStart;
      if (e.key === "ArrowUp" && isCaretOnFirstLine(input, caret)) {
        e.preventDefault();
        const nextIndex = historyIndexRef.current === null
          ? inputHistory.length - 1
          : Math.max(0, historyIndexRef.current - 1);
        if (historyIndexRef.current === null) historyDraftRef.current = input;
        historyIndexRef.current = nextIndex;
        setInput(inputHistory[nextIndex]);
        return;
      }
      if (e.key === "ArrowDown" && historyIndexRef.current !== null && isCaretOnLastLine(input, caret)) {
        e.preventDefault();
        const nextIndex = historyIndexRef.current + 1;
        if (nextIndex >= inputHistory.length) {
          historyIndexRef.current = null;
          setInput(historyDraftRef.current);
        } else {
          historyIndexRef.current = nextIndex;
          setInput(inputHistory[nextIndex]);
        }
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const addFiles = async (files: File[]) => {
    const attachments: Attachment[] = [];
    for (const file of files) {
      const attachment = await processFile(file);
      if (attachment) attachments.push(attachment);
    }
    if (attachments.length) setPendingAttachments(prev => [...prev, ...attachments]);
  };

  const handleImagePaste = (event: TargetedClipboardEvent<HTMLTextAreaElement>) => {
    if (isLoading) return;
    if (!event.clipboardData) return;
    const { files, items } = event.clipboardData;
    const clipboardFiles = files.length ? Array.from(files) : Array.from(items)
      .filter(item => item.kind === "file")
      .map(item => item.getAsFile())
      .filter((file): file is File => file !== null);
    const images = clipboardFiles.filter(file => attachmentKindFor(file, ["image"]));
    if (!images.length && Platform.isMacOS && event.isTrusted && !event.clipboardData.getData("text/plain")) {
      const image = readMacClipboardImage();
      if (image) images.push(image);
    }
    if (!images.length) return;

    event.preventDefault();
    void addFiles(images);
  };

  const handleFileSelect = async (e: TargetedEvent<HTMLInputElement>) => {
    const files = (e.target as HTMLInputElement).files;
    if (!files) return;
    await addFiles(Array.from(files));

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const processFile = async (file: File): Promise<Attachment | null> => {
    const result = await fileToAttachment(file, ATTACHMENT_KINDS);
    if (isAttachmentRejection(result)) {
      if (result.reason === "too-large") new Notice(t("input.fileTooLarge", { name: file.name }));
      return null;
    }
    return result;
  };

  const removeAttachment = (index: number) => {
    setPendingAttachments(prev => prev.filter((_, i) => i !== index));
  };

  const getAllAcceptedTypes = () => {
    return acceptedAttachmentTypes(ATTACHMENT_KINDS);
  };


  const writesAvailable = (vaultToolMode === "all" || vaultToolMode === "noSearch");
  return (
    <SharedInputArea classPrefix="llm-hub"
      beforeInput={<>
      <ChipRow classPrefix="llm-hub">
        {writesAvailable && chatWriteApproval.enabled && <WriteApprovalChip classPrefix="llm-hub" target={chatWriteApproval.target} />}
        {/* Reading aloud stays visible outside the transcript while it is on */}
        {voiceChatSettings.autoReadAloud && <ReadAloudChip
          classPrefix="llm-hub"
          label={t("input.readAloudChip")}
          removeTitle={t("input.readAloudChipOff")}
          onDisable={() => onAutoReadAloudChange(false)}
        />}

        {voiceConversation.active && <VoiceConversationChip
          classPrefix="llm-hub"
          label={t("input.voiceConversationChip")}
          removeTitle={t("input.voiceConversationEnd")}
          onEnd={voiceConversation.end}
        />}

      </ChipRow>

      {/* Pending attachments display */}
      <Attachments
        classPrefix="llm-hub"
        pending
        attachments={pendingAttachments.map((attachment, index) => ({
          type: attachment.type,
          name: attachment.name,
          // RAG sources keep their origin note, so the chip opens it for review.
          open: attachment.sourcePath ? {
            title: t("ragSource.clickToView"),
            onOpen: () => {
              new RagSourceModal(app, attachment, (result) => {
                setPendingAttachments(prev => {
                  const next = [...prev];
                  next[index] = result.attachment;
                  return next;
                });
              }).open();
            },
          } : undefined,
        }))}
        onRemove={removeAttachment}
        removeLabel={t("input.removeAttachment")}
      />

      </>}
      accessories={<>
        {/* Slash command autocomplete */}
        {showSlashAutocomplete && (
          <Autocomplete classPrefix="llm-hub"
            items={filteredSlashCommands.map(cmd => ({ id: cmd.name, label: `/${cmd.name}`, description: cmd.description || cmd.promptTemplate.slice(0, 40) }))}
            activeIndex={slashIndex} onSelect={index => selectSlashCommand(filteredSlashCommands[index])} onHover={setSlashIndex} />
        )}

        {/* Mention autocomplete */}
        {showMentionAutocomplete && (
          <Autocomplete classPrefix="llm-hub" containerRef={mentionAutocompleteRef}
            items={filteredMentions.map(mention => ({ id: mention.value, label: mention.kind === "wikilink" ? `[[${mention.value}]]` : mention.value, description: mention.description }))}
            activeIndex={mentionIndex} onSelect={index => selectMention(filteredMentions[index])} onHover={setMentionIndex} />
        )}

        <InputButtons
          classPrefix="llm-hub"
          attach={{
            title: t("input.attach"),
            accept: getAllAcceptedTypes(),
            inputRef: fileInputRef,
            disabled: isLoading,
            onOpenPicker: () => fileInputRef.current?.click(),
            onSelect: (event) => {
              void handleFileSelect(event);
            },
          }}
        >
          <VaultToolControl<VaultToolMode>
            classPrefix="llm-hub"
            containerRef={vaultToolMenuRef}
            title={t("input.vaultToolTitle")}
            open={showVaultToolMenu}
            onToggle={setShowVaultToolMenu}
            disabled={isLoading}
            modes={VAULT_TOOL_MODES}
            mode={vaultToolMode}
            lockedTo={vaultToolsUnavailable ? "none" : undefined}
            onModeChange={onVaultToolModeChange}
            writeApproval={writesAvailable ? {
              ...chatWriteApproval,
              app,
              onToggle: enabled => onWriteApprovalChange({ ...chatWriteApproval, enabled }),
              onChooseTarget: () => chooseWriteApprovalTarget(app, writeTargetFolders,
                target => onWriteApprovalChange({ ...chatWriteApproval, target })),
            } : undefined}
            historyLimit={{
              label: t("input.historyLimit"),
              value: maxPreviousMessages,
              onChange: onMaxPreviousMessagesChange,
            }}
            autoReadAloud={{
              label: t("input.autoReadAloud"),
              enabled: voiceChatSettings.autoReadAloud,
              onChange: onAutoReadAloudChange,
              rate: {
                label: t("input.readAloudRate"),
                value: clampReadAloudRate(voiceChatSettings.readAloudRate),
                min: MIN_READ_ALOUD_RATE,
                max: MAX_READ_ALOUD_RATE,
                step: 0.1,
                onChange: onReadAloudRateChange,
              },
            }}
          />
        </InputButtons>

        </>}
      composer={<Composer classPrefix="llm-hub" textareaRef={textareaRef} onSelectionHover={onSelectionHover}
          textarea={{ value: input,
          onFocus: prefillSelection,
          onChange: handleInputChange,
          onPaste: handleImagePaste,
          onKeyDown: handleKeyDown,
          placeholder: t("input.placeholder") }}
          isLoading={isLoading}
          canSend={!!input.trim() || pendingAttachments.length > 0}
          voiceConversation={{
            available: voiceConversation.available,
            active: voiceConversation.active,
            label: t("input.voiceConversation"),
            onOpen: voiceConversation.open,
            onSubmit: handleVoiceSubmit,
            onEnd: voiceConversation.end,
            onInsert: insertDictation,
          }}
          voiceSubmit={{
            enabled: voiceChatSettings.submitOnPaste && !isLoading,
            phrase: voiceChatSettings.submitPhrase,
            onSubmit: handleVoiceSubmit,
          }}
          onSend={handleSubmit} onStop={onStop}
          sendLabel={t("input.send")} stopLabel={t("input.stop")}

        />}
      footer={<>

      {/* Model & RAG selector */}
      {(availableModels.length > 1 || ragSettingNames.length > 0) && (
        <ModelRow classPrefix="llm-hub" label={availableModels.length > 1 ? t("input.model") : undefined}>
          {availableModels.length > 1 && (
            <ModelSelector
              models={availableModels}
              value={currentModel}
              onChange={onModelChange}
              disabled={isLoading || !ragSearchAvailable}
            />
          )}
          {ragSettingNames.length > 0 && (
            <SearchSelector
              classPrefix="llm-hub"
              ownerDocument={activeDocument}
              disabled={isLoading}
              labels={{
                rag: (name) => t("input.rag", { name }),
                ragNone: t("input.rag", { name: t("common.none") }),
                none: t("input.searchNone"),
                webSearch: "",
              }}
              rag={{
                settings: ragSettingNames,
                selected: selectedRagSetting,
                disabled: false,
              }}
              onChange={(selection) => onRagSettingChange(selection.ragSetting)}
            />
          )}
        </ModelRow>
      )}

      {((onToggleSkill && !!availableSkills?.length) || mcpServerInfos.length > 0) && (
        <SkillSelector
          servers={mcpServerInfos}
          enabledServerIds={enabledMcpServerIds}
          onToggleServer={onMcpServerToggle}
          skills={onToggleSkill ? availableSkills ?? [] : []}
          activeSkillPaths={activeSkillPaths || []}
          onToggleSkill={onToggleSkill}
          disabled={isLoading}
          app={app}
        />
      )}
      {onToggleOkfBundle && (
        <KnowledgeSelector classPrefix="llm-hub"
          bundles={okfBundles}
          activeBundleIds={activeOkfBundleIds}
          onToggleBundle={onToggleOkfBundle}
          disabled={isLoading}
        />
      )}
    </>}
    />
  );
});

export default InputArea;
