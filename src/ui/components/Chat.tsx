import { getKnowledgeSource } from "../settings/knowledgeSettings";
import { OntologyContext, useOntologyChat } from "obsidian-llm-hub-common/modals";
import { standaloneOntologyPrompt } from "obsidian-llm-hub-common/skills";
import { asLocalMcpServer } from "src/types";
import { ChatHeader } from "obsidian-llm-hub-common";
import { ChatLayout, HistoryList, HeaderButton, SidebarWidthButton, SaveNoteButton } from "obsidian-llm-hub-common";
import {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  forwardRef,
  useImperativeHandle,
} from "preact/compat";
import { TFile, Notice } from "obsidian";
import { Plus, History, Trash2 } from "lucide-preact";
import { showChatSelectionPreview } from "obsidian-llm-hub-common/chat";
import type { LocalLlmHubPlugin } from "src/plugin";
import {
  type Message,
  type Attachment,
  type KnowledgeSource,
  type VaultToolMode,
  type ToolCall,
  type ToolResult,
  type RagCitation,
  WORKSPACE_FOLDER,
} from "src/types";
import { localLlmChatStream } from "src/core/localLlmProvider";
import {
  accumulateStreamChunk,
  createStreamAccumulation,
  generateChatId,
  runChatTurn,
  FILE_MENTION_TOOL_PROMPT,
  useChatHistories,
  useChatStreamSessions,
  useAutoReadAloud,
  useReadAloudRate,
  clampReadAloudRate,
  useVoiceConversation,
  buildReadAloudSystemPrompt,
  type ChatStorageHost,
  type CommandVariableSources,
} from "obsidian-llm-hub-common/chat";
import { getChatVaultMode, getVaultTools, createLocalSkillToolset, replaceActiveNoteTool, REWRITE_ACTIVE_NOTE_PROMPT, SKILL_WORKFLOW_TOOL_NAME } from "src/core/tools";
import { isVaultReadableFile, isVaultTextFile, namedNotePaths } from "src/core/vaultFileTypes";
import { EXECUTE_JAVASCRIPT_TOOL } from "src/core/sandboxExecutor";
import { executeToolCall, type ToolExecutionResult } from "src/core/toolExecutor";
import { GET_WORKFLOW_SPEC_TOOL, GET_WORKFLOW_SPEC_TOOL_NAME, handleGetWorkflowSpec } from "src/workflow/workflowSpec";
import { searchLocalRagResults, type RagSearchResult } from "src/core/ragStore";
import {
  formatRagSearchToolResult,
  MAX_DYNAMIC_RAG_RESULTS,
  MAX_RAG_SEARCHES_PER_TURN,
  mergeRagCitations,
  RAG_SEARCH_TOOL,
  RAG_SEARCH_TOOL_NAME,
  trimRagSearchHistory,
} from "src/core/ragSearchTool";
import { discoverSkills, loadSkill, buildSkillSystemPrompt, buildChatSystemPromptSuffix, watchSkillFiles, type SkillMetadata, type LoadedSkill } from "src/core/skillsLoader";
import { resolveAgentPluginMcpServers } from "src/core/agentPlugins";
import { DEFAULT_BUILTIN_SKILL_IDS, builtinFolderPath, restoredSkillPaths, prunedSkillPaths, getBuiltinSkillMetadata, fileSkillFor, type FileSkill } from "src/core/builtinSkills";
import { buildBuiltinOkfSystemPrompt, buildOkfSystemPrompt, discoverOkfBundles, getBuiltinOkfBundle, isBuiltinOkfBundleId, type OkfBundle } from "src/core/okfLoader";
import { executeReadOkfDocumentTool, READ_OKF_DOCUMENT_TOOL, READ_OKF_DOCUMENT_TOOL_NAME } from "src/core/okfDocumentTool";
import { executeOkfOntologyTool, isOntologyToolName, ONTOLOGY_TOOLS } from "src/core/okfOntologyTools";
import type { McpServerInfo } from "src/core/mcpManager";
import { EditConfirmationModal } from "./workflow/EditConfirmationModal";
import { promptForValue } from "./workflow/ValuePromptModal";
import { buildErrorMessage, limitConversationHistory, type ChatHistory } from "./chat/chatUtils";
import {
  parseMarkdownToMessages,
  formatHistoryDate,
} from "./chat/chatHistory";
import { withRequestedSkillPath, useSkillPathPersistence } from "./chat/contextSkills";
import { buildNoDiscoverySystemPrompt } from "./chat/noDiscoveryPrompt";
import { retryToolRound } from "./chat/toolContinuation";
import { resolveChatFileMentions, messagesForModel, forkChatAt } from "obsidian-llm-hub-common/chat";
import { createOllamaRequestWriter } from "../../core/ollamaRequestCapture";
import MessageList from "./MessageList";
import InputArea, { type InputAreaHandle } from "./InputArea";
import { t } from "src/i18n";
import { formatError } from "obsidian-llm-hub-common/core";
import { decodeBase64Utf8 } from "src/utils/base64";
import { extractPdfTextWithOffsets, formatExtractedPdfText } from "obsidian-llm-hub-common/vault";

export interface ChatRef {
  addAttachments: (attachments: Attachment[]) => void;
  clearRag: () => void;
}

interface ChatProps {
  plugin: LocalLlmHubPlugin;
  onToggleSidebarWidth: () => boolean;
}

const Chat = forwardRef<ChatRef, ChatProps>(({ plugin, onToggleSidebarWidth }, ref) => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [maxPreviousMessages, setMaxPreviousMessages] = useState(() => {
    const saved = plugin.wsManager.workspaceState.maxPreviousMessages;
    return typeof saved === "number" ? Math.max(0, Math.min(99, Math.trunc(saved))) : 99;
  });
  const [sentPromptHistory, setSentPromptHistory] = useState<string[]>(() => {
    const saved = plugin.wsManager.workspaceState.sentPromptHistory;
    return Array.isArray(saved)
      ? saved.filter(prompt => typeof prompt === "string" && prompt.trim()).slice(-100)
      : [];
  });
  // Where this plugin keeps its chats. Everything that reads or writes them is shared.
  const chatStorageHost: ChatStorageHost = {
    app: plugin.app,
    getChatHistoryFolder: () => `${plugin.settings.workspaceFolder || WORKSPACE_FOLDER}/chats`,
    getManualChatSaveFolder: () => plugin.settings.manualChatSaveFolder,
    isHistoryEnabled: () => plugin.settings.saveChatHistory,
    getMaxSavedChatHistories: () => plugin.settings.maxSavedChatHistories,
    // Chat history encryption is configured per plugin; this one stores plaintext.
    getEncryption: () => undefined,
  };
  const {
    chatHistories,
    currentChatId,
    setCurrentChatId,
    saveNoteState,
    loadChatHistories,
    saveChatToDisk,
    saveCurrentChat,
    deleteChat: deleteChatFromHistory,
    saveAsNote,
  } = useChatHistories(chatStorageHost);
  const [showHistory, setShowHistory] = useState(false);
  const [isSidebarWide, setIsSidebarWide] = useState(false);

  const [currentModel, setCurrentModel] = useState(plugin.settings.llmConfig.model);
  const [ragSettingNames, setRagSettingNames] = useState<string[]>(plugin.getRagSettingNames());
  const [selectedRagSetting, setSelectedRagSetting] = useState<string | null>(plugin.getSelectedRagSettingName());
  const [chatWriteApproval, setChatWriteApproval] = useState(plugin.settings.chatWriteApproval);
  const [preferredVaultMode, setPreferredVaultMode] = useState<VaultToolMode>(plugin.settings.vaultToolMode ?? "all");
  const [slashVaultMode, setSlashVaultMode] = useState<VaultToolMode | null>(null);
  const [unsupportedModel, setUnsupportedModel] = useState<string | null>(null);
  const [vaultFiles, setVaultFiles] = useState<string[]>([]);

  const [availableSkills, setAvailableSkills] = useState<SkillMetadata[]>(getBuiltinSkillMetadata);
  // Chats carry over the previous skill selection, even an empty one; only a
  // user who never touched the list starts from the shipped defaults.
  const [activeSkillPaths, setActiveSkillPaths] = useState<string[]>(
    () => restoredSkillPaths(plugin.settings.activeSkillPaths, DEFAULT_BUILTIN_SKILL_IDS.map(builtinFolderPath)),
  );
  useSkillPathPersistence(activeSkillPaths, (paths) => {
    plugin.settings.activeSkillPaths = [...paths];
    void plugin.saveSettings();
  });
  const [okfBundles, setOkfBundles] = useState<OkfBundle[]>([]);
  const [activeOkfBundleIds, setActiveOkfBundleIds] = useState<string[]>([]);
  const [mcpServerInfos, setMcpServerInfos] = useState<McpServerInfo[]>([]);
  const [enabledMcpServerIds, setEnabledMcpServerIds] = useState<Set<string>>(() => {
    // Reconstruct the allowed set from the persisted opt-out map on mount: a server is
    // enabled UNLESS it has an explicit `false`, so absent keys keep the old default of
    // "enabled" and never flip fresh / uninitialised users onto an all-off list.
    const allowed = new Set<string>();
    for (const id of plugin.mcpManager.getServerInfos().map(info => info.id)) {
      if (plugin.settings.mcpServerEnabled?.[id] !== false) allowed.add(id);
    }
    return allowed;
  });
  const [currentDashboard, setCurrentDashboard] = useState<TFile | null>(null);
  // The file open in the editor and the skill that fits it. The skill is only
  // offered on the empty chat; opening a file never switches it on.
  const [editorFile, setEditorFile] = useState<{ file: TFile; skill: FileSkill } | null>(null);
  const getEffectiveSkillPathsForSend = useCallback((skillPath?: string) =>
    withRequestedSkillPath(activeSkillPaths, skillPath), [activeSkillPaths]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const {
    isLoading,
    setIsLoading,
    streamingMcpImages,
    setStreamingMcpImages,
    streamingContent,
    setStreamingContent,
    streamingThinking,
    setStreamingThinking,
    abortControllerRef,
    createStreamSession,
    abortActiveStream,
    leaveCurrentChat,
  } = useChatStreamSessions({ setMessages, saveChatToDisk, currentChatId });
  const inputAreaRef = useRef<InputAreaHandle>(null);
  const [voiceChatSettings, setVoiceChatSettings] = useState(() => ({ ...plugin.settings.voiceChat }));
  useAutoReadAloud(messages, isLoading, voiceChatSettings.autoReadAloud);
  useReadAloudRate(voiceChatSettings.readAloudRate);
  const handleAutoReadAloudChange = useCallback((enabled: boolean) => {
    setVoiceChatSettings((previous) => {
      const next = { ...previous, autoReadAloud: enabled };
      plugin.settings.voiceChat = next;
      void plugin.saveSettings();
      return next;
    });
  }, [plugin]);
  const handleReadAloudRateChange = useCallback((rate: number) => {
    setVoiceChatSettings((previous) => {
      const next = { ...previous, readAloudRate: clampReadAloudRate(rate) };
      plugin.settings.voiceChat = next;
      void plugin.saveSettings();
      return next;
    });
  }, [plugin]);
  // The transcript arrives as a paste from speech-popup, so the session only
  // has to open the popup again once each answer lands.
  const voiceConversation = useVoiceConversation(messages, isLoading, {
    command: voiceChatSettings.speechPopupCommand,
    chatId: currentChatId,
    readAloud: voiceChatSettings.autoReadAloud,
    onError: (message: string) => { new Notice(message); },
    onOpened: () => inputAreaRef.current?.focus(),
    onStarted: () => handleAutoReadAloudChange(true),
  });
  // Set to true once user interacts (newChat, loadChat, sendMessage)
  // so the mount-time restore doesn't overwrite their action.
  // The mount-time restore must not overwrite a chat the user has already acted on.
  const userInteractedRef = useRef(false);

  const baseLlmConfig = plugin.settings.llmConfig;
  const llmConfig = { ...baseLlmConfig, model: currentModel || baseLlmConfig.model };
  const modelKey = JSON.stringify([llmConfig.framework, llmConfig.baseUrl, llmConfig.model]);
  const vaultToolMode = getChatVaultMode(preferredVaultMode, slashVaultMode,
    llmConfig.framework === "anythingllm" || unsupportedModel === modelKey);
  const ragAvailable = ragSettingNames.length > 0;
  const availableModels = plugin.settings.availableModels || [];

  useImperativeHandle(ref, () => ({
    addAttachments: (attachments: Attachment[]) => inputAreaRef.current?.addAttachments(attachments),
    clearRag: () => {
      setSelectedRagSetting(null);
      void plugin.selectRagSetting(null);
    },
  }));

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingMcpImages, streamingContent, streamingThinking]);

  // Listen for settings updates
  useEffect(() => {
    const onSettingsUpdate = () => {
      refreshVaultFiles();
      // Sync model if changed externally (e.g. in settings)
      setCurrentModel(plugin.settings.llmConfig.model);
      // Sync RAG settings
      setRagSettingNames(plugin.getRagSettingNames());
      setSelectedRagSetting(plugin.getSelectedRagSettingName());
      setChatWriteApproval(plugin.settings.chatWriteApproval);
      setPreferredVaultMode(plugin.settings.vaultToolMode ?? "all");
      setVoiceChatSettings({ ...plugin.settings.voiceChat });
    };
    const onRagChanged = () => {
      setRagSettingNames(plugin.getRagSettingNames());
      setSelectedRagSetting(plugin.getSelectedRagSettingName());
    };
    plugin.settingsEmitter.on("settings-updated", onSettingsUpdate);
    plugin.settingsEmitter.on("rag-setting-changed", onRagChanged);
    plugin.settingsEmitter.on("workspace-state-loaded", onRagChanged);
    return () => {
      plugin.settingsEmitter.off("settings-updated", onSettingsUpdate);
      plugin.settingsEmitter.off("rag-setting-changed", onRagChanged);
      plugin.settingsEmitter.off("workspace-state-loaded", onRagChanged);
    };
  }, [plugin]);

  // Listen for "send-to-chat" events (from text processing commands)
  useEffect(() => {
    const onSendToChat = (message: unknown) => {
      if (typeof message === "string") {
        inputAreaRef.current?.setInputValue(message);
        inputAreaRef.current?.focus();
      }
    };
    plugin.settingsEmitter.on("send-to-chat", onSendToChat);
    return () => {
      plugin.settingsEmitter.off("send-to-chat", onSendToChat);
    };
  }, [plugin]);

  // Load vault files
  useEffect(() => {
    refreshVaultFiles();
  }, []);

  // Restore last active chat on mount
  useEffect(() => {
    let cancelled = false;
    const lastId = plugin.lastActiveChatId;
    if (!lastId) return;

    void (async () => {
      try {
        const folder = `${plugin.settings.workspaceFolder || WORKSPACE_FOLDER}/chats`;
        const filePath = `${folder}/${lastId}.md`;
        if (!(await plugin.app.vault.adapter.exists(filePath)) || cancelled || userInteractedRef.current) return;

        const content = await plugin.app.vault.adapter.read(filePath);
        if (cancelled || userInteractedRef.current) return;
        const parsed = parseMarkdownToMessages(content);
        if (parsed?.messages && parsed.messages.length > 0) {
          setMessages(parsed.messages);
          setCurrentChatId(lastId);
        }
      } catch (e) {
        console.warn("Failed to restore last active chat:", e);
      }
    })();

    return () => { cancelled = true; };
  }, [plugin]);

  // Sync currentChatId → plugin.lastActiveChatId (in-memory, cleared on restart)
  useEffect(() => {
    plugin.lastActiveChatId = currentChatId;
  }, [currentChatId, plugin]);

  // Discover skills (on mount + when skills-changed is emitted)
  const refreshSkills = useCallback(() => {
    void discoverSkills(plugin.app, plugin.settings.skillsFolder).then((skills) => {
      setAvailableSkills(skills);
      // A saved selection outlives the folders it names: a skill can be
      // renamed, deleted, or belong to an agent plugin that is now off.
      setActiveSkillPaths((previous) => {
        const pruned = prunedSkillPaths(previous, skills);
        return pruned.length === previous.length ? previous : pruned;
      });
    });
  }, [plugin]);

  useEffect(() => {
    refreshSkills();
    plugin.settingsEmitter.on("skills-changed", refreshSkills);
    // A skill created from chat (skill-creator) shows up without a reload.
    const stopWatchingSkillFiles = watchSkillFiles(plugin.app, refreshSkills);
    return () => {
      plugin.settingsEmitter.off("skills-changed", refreshSkills);
      stopWatchingSkillFiles();
    };
  }, [plugin, refreshSkills]);

  // Load MCP server infos (on mount + when settings change)
  const refreshMcpServerInfos = useCallback(() => {
    const infos = plugin.mcpManager.getServerInfos();
    setMcpServerInfos(infos);
    const connectedIds = new Set(infos.map(info => info.id));
    // The persisted opt-out MAP is the single source of truth for which connected
    // servers are enabled. Absence of a key means the default (enabled), so:
    //  - fresh / first-time users (no key) keep the old "connected servers start
    //    enabled" behaviour (Bug 1: [] no longer means "disable everything");
    //  - an explicitly disabled server stays disabled even across reconnects,
    //    because the map is NOT rebuilt from connection state (Bug 2).
    const saved = plugin.settings.mcpServerEnabled || {};
    const next = new Set<string>();
    for (const id of connectedIds) {
      if (saved[id] !== false) next.add(id);
    }
    setEnabledMcpServerIds(next);
  }, [plugin]);

  useEffect(() => {
    refreshMcpServerInfos();
    plugin.settingsEmitter.on("settings-updated", refreshMcpServerInfos);
    return () => {
      plugin.settingsEmitter.off("settings-updated", refreshMcpServerInfos);
    };
  }, [plugin, refreshMcpServerInfos]);

  const handleToggleSkill = useCallback((folderPath: string) => {
    setActiveSkillPaths(prev =>
      prev.includes(folderPath)
        ? prev.filter(p => p !== folderPath)
        : [...prev, folderPath]
    );
  }, []);

  const handleEnableSkill = useCallback((folderPath: string) => {
    setActiveSkillPaths(prev => prev.includes(folderPath) ? prev : [...prev, folderPath]);
  }, []);
  const ontology = useOntologyChat(plugin, source => {
    handleEnableSkill(builtinFolderPath("ontology"));
    const input = inputAreaRef.current;
    const text = [input?.getInputValue(), t("ontology.prompt"), source].filter(Boolean).join("\n\n");
    input?.setInputValue(text);
    input?.focus();
  }, () => getKnowledgeSource(plugin.settings.knowledgeSources).path);
  const { files: ontologyFiles, clear: clearOntologies } = ontology;

  const getOkfSource = useCallback((): KnowledgeSource | null => {
    const source = getKnowledgeSource(plugin.settings.knowledgeSources);
    return source.enabled ? source : null;
  }, [plugin]);

  const getOkfRoot = useCallback((): string | null => {
    return getOkfSource()?.path.trim() || null;
  }, [getOkfSource]);

  const saveActiveOkfBundleIds = useCallback((activeBundleIds: string[]) => {
    const source = getOkfSource();
    if (!source) return;
    const externalBundleIds = activeBundleIds.filter(id => !isBuiltinOkfBundleId(id));
    plugin.settings.knowledgeSources = plugin.settings.knowledgeSources.map(item =>
      item.id === source.id ? { ...item, activeBundleIds: externalBundleIds } : item
    );
    void plugin.saveSettings();
  }, [getOkfSource, plugin]);

  const refreshOkfBundles = useCallback(() => {
    const builtinBundle = getBuiltinOkfBundle();
    const source = getOkfSource();
    if (!source) {
      setOkfBundles([builtinBundle]);
      setActiveOkfBundleIds(prev => prev.filter(isBuiltinOkfBundleId));
      return;
    }
    const root = source.path.trim();
    const savedActiveBundleIds = source.activeBundleIds;
    void discoverOkfBundles(plugin.app, root)
      .then((bundles) => {
        const allBundles = [builtinBundle, ...bundles];
        setOkfBundles(allBundles);
        setActiveOkfBundleIds(prev => {
          const validIds = new Set(allBundles.map(bundle => bundle.id));
          if (savedActiveBundleIds) {
            const builtinSelection = prev.filter(isBuiltinOkfBundleId);
            return [...builtinSelection, ...savedActiveBundleIds.filter(id => validIds.has(id))];
          }
          const kept = prev.filter(id => validIds.has(id));
          return kept.length > 0 ? kept : bundles.map(bundle => bundle.id);
        });
      })
      .catch((e) => {
        console.warn("Failed to discover OKF bundles:", e);
        setOkfBundles([builtinBundle]);
        setActiveOkfBundleIds(prev => prev.filter(isBuiltinOkfBundleId));
      });
  }, [getOkfSource, plugin]);

  useEffect(() => {
    refreshOkfBundles();
    plugin.settingsEmitter.on("settings-updated", refreshOkfBundles);
    return () => {
      plugin.settingsEmitter.off("settings-updated", refreshOkfBundles);
    };
  }, [plugin, refreshOkfBundles]);

  useEffect(() => {
    const refreshDashboard = () => {
      // The chat lives in a sidebar, so the editor file is the one in the most
      // recent leaf of the main area, not whatever leaf has focus.
      const leafFile = (plugin.app.workspace.getMostRecentLeaf()?.view as { file?: TFile | null } | undefined)?.file;
      const editorFile = leafFile instanceof TFile ? leafFile : null;
      const skill = fileSkillFor(editorFile?.extension);
      setEditorFile(editorFile && skill ? { file: editorFile, skill } : null);
      if (editorFile?.extension === "dashboard") {
        setCurrentDashboard(editorFile);
        return;
      }
      let openDashboard: TFile | null = null;
      plugin.app.workspace.iterateAllLeaves((leaf) => {
        const file = (leaf.view as { file?: TFile | null }).file;
        if (!openDashboard && file instanceof TFile && file.extension === "dashboard") {
          openDashboard = file;
        }
      });
      if (openDashboard) {
        setCurrentDashboard(openDashboard);
        return;
      }
      const dashboards = plugin.app.vault.getFiles()
        .filter(file => file.extension === "dashboard")
        .sort((a, b) => b.stat.mtime - a.stat.mtime);
      setCurrentDashboard(dashboards[0] ?? null);
    };
    refreshDashboard();
    plugin.app.vault.on("create", refreshDashboard);
    plugin.app.vault.on("delete", refreshDashboard);
    plugin.app.vault.on("rename", refreshDashboard);
    plugin.app.workspace.on("active-leaf-change", refreshDashboard);
    plugin.app.workspace.on("file-open", refreshDashboard);
    return () => {
      plugin.app.vault.off("create", refreshDashboard);
      plugin.app.vault.off("delete", refreshDashboard);
      plugin.app.vault.off("rename", refreshDashboard);
      plugin.app.workspace.off("active-leaf-change", refreshDashboard);
      plugin.app.workspace.off("file-open", refreshDashboard);
    };
  }, [plugin]);

  const handleToggleOkfBundle = useCallback((bundleId: string) => {
    setActiveOkfBundleIds(prev => {
      const next = prev.includes(bundleId)
        ? prev.filter(id => id !== bundleId)
        : [...prev, bundleId];
      saveActiveOkfBundleIds(next);
      return next;
    });
  }, [saveActiveOkfBundleIds]);

  const handleModelChange = useCallback((model: string) => {
    setCurrentModel(model);
    plugin.settings.llmConfig.model = model;
    void plugin.saveSettings();
  }, [plugin]);

  const handleVaultToolModeChange = useCallback((mode: VaultToolMode) => {
    setSlashVaultMode(null);
    setUnsupportedModel(null);
    setPreferredVaultMode(mode);
    plugin.settings.vaultToolMode = mode;
    void plugin.saveSettings().catch(error => new Notice(formatError(error)));
  }, [plugin]);

  const handleMcpServerToggle = useCallback((serverId: string, enabled: boolean) => {
    setEnabledMcpServerIds(prev => {
      const next = new Set(prev);
      if (enabled) {
        next.add(serverId);
      } else {
        next.delete(serverId);
      }
      return next;
    });

    // Persist only explicit opt-outs. An absent key keeps the default enabled
    // behavior for new servers while false survives reloads and reconnects.
    const map = { ...(plugin.settings.mcpServerEnabled || {}) };
    if (enabled) {
      delete map[serverId];
    } else {
      map[serverId] = false;
    }
    plugin.settings.mcpServerEnabled = map;
    void plugin.saveSettings();
  }, [plugin]);

  const handleOpenDashboard = useCallback(() => {
    if (currentDashboard) void plugin.app.workspace.getLeaf(true).openFile(currentDashboard);
  }, [currentDashboard, plugin]);

  const handleCreateDashboard = useCallback(() => {
    void promptForValue(plugin.app, t("dashboard.createNamePrompt"), "Dashboard", false).then((name) => {
      if (name === null) return;
      void plugin.createDashboard(name).then((file) => {
        if (file) setCurrentDashboard(file);
      });
    });
  }, [plugin]);

  const editorFileSkill = useMemo(() => {
    if (!editorFile) return null;
    const skill = availableSkills.find(s => s.folderPath === editorFile.skill.skillPath);
    if (!skill) return null;
    return {
      fileName: editorFile.file.name,
      kind: editorFile.skill.kind,
      skillName: skill.name,
      enabled: activeSkillPaths.includes(skill.folderPath),
      onEnable: () => handleEnableSkill(skill.folderPath),
    };
  }, [editorFile, availableSkills, activeSkillPaths, handleEnableSkill]);

  const handleAskHelp = useCallback(() => {
    const builtinBundle = getBuiltinOkfBundle();
    setActiveOkfBundleIds(prev => prev.includes(builtinBundle.id) ? prev : [...prev, builtinBundle.id]);
    inputAreaRef.current?.setInputValue(t("chat.helpQuestionDraft"));
    inputAreaRef.current?.focus();
  }, []);

  const refreshVaultFiles = useCallback(() => {
    const files = plugin.app.vault.getFiles()
      .filter(file => file.extension === "md" || file.extension === "pdf")
      .map(f => f.path)
      .sort();
    setVaultFiles(files);
  }, [plugin]);

  // References use read_note when vault tools are enabled; otherwise inline text.
  const commandVariableSources = useCallback((): CommandVariableSources => ({
    takeExternalSelection: () => null,
    getLastSelection: () => plugin.getSelection() ?? "",
    getSelectionLocation: () => plugin.getSelectionLocation(),
  }), [plugin]);

  const resolveMessageVariables = useCallback((content: string): ReturnType<typeof resolveChatFileMentions> =>
    resolveChatFileMentions(plugin.app, content, commandVariableSources(), {
      inlineFileMentions: vaultToolMode === "none"
        || plugin.settings.llmConfig.framework === "anythingllm",
      readMentionText: async (file) => {
        if (file.extension.toLowerCase() !== "pdf") return plugin.app.vault.cachedRead(file);
        // Keep the same PDF extraction cap used by read_note.
        const extracted = await extractPdfTextWithOffsets(plugin.app, file.path);
        return extracted ? formatExtractedPdfText(extracted) : null;
      },
    }), [plugin, vaultToolMode, commandVariableSources]);

  // Save chat history
  // Load a chat from history
  const loadChat = useCallback((history: ChatHistory) => {
    userInteractedRef.current = true;
    leaveCurrentChat();
    setSlashVaultMode(null);
    clearOntologies();
    setMessages(history.messages);
    setCurrentChatId(history.id);
    setShowHistory(false);
  }, [leaveCurrentChat, clearOntologies, plugin]);

  // New chat
  const newChat = useCallback(() => {
    userInteractedRef.current = true;
    leaveCurrentChat();
    setSlashVaultMode(null);
    clearOntologies();
    setMessages([]);
    setCurrentChatId(null);
    setStreamingContent("");
    setStreamingThinking("");
    setShowHistory(false);
    // A new chat keeps the previous chat's skill selection as is.
    setActiveSkillPaths(restoredSkillPaths(plugin.settings.activeSkillPaths, DEFAULT_BUILTIN_SKILL_IDS.map(builtinFolderPath)));
  }, [leaveCurrentChat, clearOntologies]);

  // Fork: a new chat with the history before a user message, and that message
  // back in the input to edit and send again. The original chat is untouched.
  const forkFromMessage = useCallback((messageIndex: number) => {
    if (isLoading) return;
    const fork = forkChatAt(messages, messageIndex);
    if (!fork) return;
    userInteractedRef.current = true;
    leaveCurrentChat();
    setSlashVaultMode(null);
    clearOntologies();
    const newChatId = generateChatId();
    setCurrentChatId(newChatId);
    setMessages(fork.history);
    setStreamingContent("");
    setStreamingThinking("");
    setShowHistory(false);
    if (fork.history.length > 0) void saveCurrentChat(fork.history, { chatId: newChatId });
    inputAreaRef.current?.setInputValue(fork.draft.text);
    if (fork.draft.attachments.length > 0) inputAreaRef.current?.addAttachments(fork.draft.attachments);
    inputAreaRef.current?.focus();
  }, [isLoading, messages, leaveCurrentChat, clearOntologies, setCurrentChatId, saveCurrentChat]);

  // Delete a chat
  const deleteChat = useCallback(async (history: ChatHistory) => {
    await deleteChatFromHistory(history.id);
    if (currentChatId === history.id) {
      newChat();
    }
  }, [currentChatId, deleteChatFromHistory, newChat]);

  // Stop generation
  const handleStop = abortActiveStream;

  // Compact conversation
  const [isCompacting, setIsCompacting] = useState(false);

  const handleCompact = useCallback(async () => {
    if (messages.length < 2 || isLoading || isCompacting) return;
    if (!plugin.settings.llmVerified) {
      new Notice(t("chat.toolsNotSupported"));
      return;
    }

    setIsCompacting(true);
    try {
      // Save current chat first
      await saveCurrentChat(messages);

      const conversationText = messages.map(msg => {
        const role = msg.role === "user" ? "User" : "Assistant";
        return `${role}: ${msg.content}`;
      }).join("\n\n");

      const summaryPrompt: Message = {
        role: "user",
        content: `Summarize the following conversation concisely. Preserve key information, decisions, file paths, and context that would be needed to continue the conversation. Output the summary in the same language as the conversation.\n\n---\n${conversationText}\n---`,
        timestamp: Date.now(),
      };

      const systemPrompt = "You are a conversation summarizer. Output only the summary without any preamble.";
      let summary = "";

      for await (const chunk of localLlmChatStream(llmConfig, [summaryPrompt], systemPrompt)) {
        if (chunk.type === "text") {
          summary += chunk.content || "";
        } else if (chunk.type === "error") {
          throw new Error(chunk.error);
        } else if (chunk.type === "done") {
          break;
        }
      }

      if (!summary.trim()) {
        new Notice(t("chat.compactFailed"));
        return;
      }

      const now = Date.now();
      const beforeCount = messages.length;
      const newMessages: Message[] = [
        { role: "user", content: "/compact", timestamp: now },
        { role: "assistant", content: `[${t("chat.compactedContext")}]\n\n${summary}`, timestamp: now + 1 },
      ];

      const newChatId = generateChatId();
      setCurrentChatId(newChatId);
      setMessages(newMessages);

      await saveCurrentChat(newMessages);
      new Notice(t("chat.compacted", { before: String(beforeCount), after: "2" }));
    } catch (error) {
      const msg = error instanceof Error ? error.message : t("chat.unknownError");
      new Notice(t("chat.compactFailed") + ": " + msg);
    } finally {
      setIsCompacting(false);
    }
  }, [messages, isLoading, isCompacting, plugin, llmConfig, saveCurrentChat]);

  // Decode text attachments and build context string for LLM
  const buildAttachmentContext = (atts?: Attachment[]): string => {
    if (!atts || atts.length === 0) return "";
    const sections = atts.map((att) => {
      const header = `Attachment: ${att.name} (${att.mimeType || att.type})`;
      if (att.type === "text") {
        try {
          const decoded = decodeBase64Utf8(att.data).trim();
          const content = decoded.length > 12000
            ? `${decoded.slice(0, 12000)}\n[Truncated]`
            : decoded;
          return `--- ${header} ---\n${content || "[Empty text attachment]"}\n--- End Attachment ---`;
        } catch {
          return `--- ${header} ---\n[Failed to decode]\n--- End Attachment ---`;
        }
      }
      return `--- ${header} ---\nBinary attachment metadata only.\n--- End Attachment ---`;
    });
    return `\n\nAttached files:\n\n${sections.join("\n\n")}`;
  };

  // Send message
  const sendMessage = useCallback(async (content: string, attachments?: Attachment[], skillPath?: string) => {
    userInteractedRef.current = true;
    setSlashVaultMode(null);
    if (!plugin.settings.llmVerified) {
      new Notice(t("chat.llmNotVerified"));
      return;
    }

    // Populated while the turn runs; the teardown has to reach it whichever
    // way the turn ended.
    const temporaryAgentPluginServerIds: string[] = [];
    const openFile = plugin.app.workspace.getActiveFile();
    const activeNoteTurn = openFile && isVaultReadableFile(openFile) ? { file: openFile } : undefined;

    await runChatTurn<{ startTime: number; namedPaths: string[] }>({
      messages, setMessages, setIsLoading, setStreamingContent, setStreamingThinking, setStreamingMcpImages,
      abortControllerRef, createStreamSession,
      describeError: buildErrorMessage,
    }, {
      prepare: async () => {
        // Activate skill if specified via slash command
        if (skillPath) {
          setActiveSkillPaths(prev =>
            prev.includes(skillPath) ? prev : [...prev, skillPath]
          );
        }

        const { displayContent: resolvedDisplayContent, llmContent: resolvedContent } = content
          ? await resolveMessageVariables(content)
          : { displayContent: "", llmContent: "" };

        // Determine display content for the user message
        let displayContent = resolvedDisplayContent.trim();
        if (!displayContent && skillPath) {
          const skill = availableSkills.find(s => s.folderPath === skillPath);
          displayContent = skill ? `/${skill.name}` : `/${skillPath}`;
        }
        if (!displayContent && attachments) {
          displayContent = `[${attachments.length} file(s) attached]`;
        }

        // Build LLM content including decoded text attachments
        const contextAttachments = llmConfig.framework === "ollama"
          ? attachments?.filter(file => file.type === "text") : attachments;
        const canDiscoverNotes = (vaultToolMode === "all" || vaultToolMode === "readOnly") && llmConfig.framework !== "anythingllm";
        const namedPaths = canDiscoverNotes ? namedNotePaths(plugin.app, content, plugin.settings.vaultToolAllowedFolders) : [];
        const namedContext = namedPaths.length ? "\n\nVault paths matching titles in this request (JSON): " + JSON.stringify(namedPaths) : "";
        const llmContent = `${resolvedContent}${namedContext}${buildAttachmentContext(contextAttachments)}`.trim();

        const userMessage: Message = {
          role: "user",
          content: displayContent,
          llmContent: llmContent || displayContent,
          timestamp: Date.now(),
          attachments,
        };

        return {
          userMessage,
          trace: { name: "chat-message", input: llmContent || displayContent },
          context: { startTime: Date.now(), namedPaths },
        };
      },

      run: async (turn, { startTime, namedPaths }) => {
        const namedNoteTurn = { paths: namedPaths, readFiles: new Set<TFile>() };
        const { abortController, session, userMessage } = turn;
          // Build system prompt
          let systemPrompt = "You are a helpful AI assistant integrated with Obsidian.";

          if (plugin.settings.systemPrompt) {
            systemPrompt += `\n\nAdditional instructions: ${plugin.settings.systemPrompt}`;
          }

          if (activeOkfBundleIds.some(isBuiltinOkfBundleId)) {
            systemPrompt += buildBuiltinOkfSystemPrompt();
          }
          const okfRoot = getOkfRoot();
          const externalOkfBundleIds = activeOkfBundleIds.filter(id => !isBuiltinOkfBundleId(id));
          if (okfRoot && externalOkfBundleIds.length > 0) {
            systemPrompt += await buildOkfSystemPrompt(plugin.app, okfRoot, externalOkfBundleIds, { ontologyTools: true });
          }

          let ragSources: string[] | undefined;
          let ragCitations: RagCitation[] | undefined;
          const hasRagContext = false;
          let ragSearchCount = 0;
          const activeRagSetting = selectedRagSetting
            ? plugin.getRagSearchSetting(selectedRagSetting)
            : undefined;

          // Skill instructions injection (include skillPath from slash command even if state hasn't updated yet)
          let skillsUsedNames: string[] | undefined;
          let loadedSkillsList: LoadedSkill[] = [];
          const effectiveSkillPaths = getEffectiveSkillPathsForSend(skillPath);
          if (effectiveSkillPaths.length > 0) {
            const activeMetadata = availableSkills.filter(s => effectiveSkillPaths.includes(s.folderPath));
            loadedSkillsList = activeMetadata.map(m => loadSkill(plugin.app, m));
            const skillPrompt = buildSkillSystemPrompt(loadedSkillsList);
            if (skillPrompt) {
              systemPrompt += skillPrompt;
              skillsUsedNames = loadedSkillsList.map(s => s.name);
            }
          }

          if (vaultToolMode === "noSearch") {
            systemPrompt += buildNoDiscoverySystemPrompt({
              activeNoteTool: "get_active_note",
              ragRequested: Boolean(selectedRagSetting),
              hasRagContext,
            });
          }
          if (plugin.settings.voiceChat.autoReadAloud) systemPrompt += buildReadAloudSystemPrompt();

          // Tested Agent Plugin MCP servers are connected only for turns where a
          // skill from the same enabled package is active.
          const resolvedMcpServers = resolveAgentPluginMcpServers(plugin.settings.mcpServers, effectiveSkillPaths, plugin.settings.agentPlugins);
          for (const server of resolvedMcpServers) {
            const persisted = plugin.settings.mcpServers.find(item => item.id === server.id);
            if (!server.enabled || !server.agentPlugin || persisted?.enabled) continue;
            const result = await plugin.mcpManager.connectServer(server);
            if (result.success) temporaryAgentPluginServerIds.push(asLocalMcpServer(server).id);
          }

          // Get vault tools based on mode + MCP tools (MCP always available if servers enabled)
          // AnythingLLM does not support OpenAI function calling — skip tools entirely
          const isAnythingLlm = llmConfig.framework === "anythingllm";
          const vaultTools = isAnythingLlm ? [] : getVaultTools(vaultToolMode);
          const mcpTools = isAnythingLlm
            ? []
            : plugin.mcpManager.getAllTools([...enabledMcpServerIds, ...temporaryAgentPluginServerIds]);
          if (isAnythingLlm && (vaultToolMode !== "none" || enabledMcpServerIds.size > 0)) {
            new Notice(t("chat.anythingLlmToolsNotSupported"));
          }
          const tools = [...vaultTools, ...mcpTools];
          if (activeNoteTurn && isVaultTextFile(activeNoteTurn.file) && vaultTools.some(tool => tool.function.name === "propose_edit")) {
            tools.push(replaceActiveNoteTool);
            systemPrompt += REWRITE_ACTIVE_NOTE_PROMPT;
          }

          // read_skill is limited to active skills, including when Vault tools are off.
          const skillTools = isAnythingLlm ? undefined
            : createLocalSkillToolset(plugin.app, loadedSkillsList, plugin.settings.vaultToolAllowedFolders);
          if (skillTools) tools.push(...skillTools.tools);

          // Referenced files are supplied as exact paths for read_note to fetch.
          if (vaultToolMode !== "none" && !isAnythingLlm) {
            tools.push(EXECUTE_JAVASCRIPT_TOOL);
            systemPrompt += FILE_MENTION_TOOL_PROMPT;
            if (namedPaths.length) {
              systemPrompt += "\nFor a note named in the request, use the supplied matching Vault path in read_note. Copy spaces literally. If multiple paths could be the intended note, clarify before editing.";
              if (vaultToolMode === "all") systemPrompt += " For a requested in-place rewrite, read the file, then submit its revised body with propose_edit using the same exact path.";
            }
          }

          // Workflow spec lookup tool — enables the LLM to fetch authoritative
          // node docs on demand (e.g. when debugging workflows or generating YAML).
          if (vaultToolMode !== "none" && !isAnythingLlm) {
            tools.push(GET_WORKFLOW_SPEC_TOOL);
          }

          if (activeOkfBundleIds.length > 0 && !isAnythingLlm) {
            tools.push(READ_OKF_DOCUMENT_TOOL);
          }
          if (!isAnythingLlm && (activeOkfBundleIds.length || ontologyFiles.length || effectiveSkillPaths.includes(builtinFolderPath("ontology")))) {
            tools.push(...ONTOLOGY_TOOLS);
            systemPrompt += standaloneOntologyPrompt(ontologyFiles);
          }

          if (selectedRagSetting && activeRagSetting && !isAnythingLlm) {
            tools.push(RAG_SEARCH_TOOL);
            systemPrompt += `\n\nThe selected RAG index is available through the ${RAG_SEARCH_TOOL_NAME} tool. Use it with a self-contained, focused semantic query when the user's request may depend on indexed vault knowledge. Do not claim that the index lacks relevant information before searching it. At most ${MAX_RAG_SEARCHES_PER_TURN} RAG searches are allowed per turn; each search returns at most ${MAX_DYNAMIC_RAG_RESULTS} chunks.`;
          }

          // Last: the active skills' systemPrompt files, then the current
          // date and time (computed per request so it survives midnight).
          systemPrompt += await buildChatSystemPromptSuffix(plugin.app, loadedSkillsList);

          // Conversation messages for the API (includes tool call/result messages)
          const conversationMessages: Message[] = messagesForModel(limitConversationHistory([...trimRagSearchHistory(messages), userMessage], maxPreviousMessages));
          let fullContent = "";
          let thinkingContent = "";
          let currentRoundThinking = "";
          let stopped = false;
          let usage: Message["usage"] | undefined;
          const allToolCalls: ToolCall[] = [];
          const allToolResults: ToolResult[] = [];
          // Stream one round from the LLM, returns collected tool calls
          const streamOneRound = async (useTools: boolean): Promise<{
            toolCalls: ToolCall[];
            incompleteToolCall: boolean;
            emptyText: boolean;
            finishReason?: string;
          }> => {
            // Thinking is shown for the whole turn, so each round appends to what
            // the earlier rounds already said; the text starts over each round.
            const priorThinking = thinkingContent;
            const round = createStreamAccumulation();
            fullContent = "";
            currentRoundThinking = "";
            let finishReason: string | undefined;

            for await (const chunk of localLlmChatStream(
              llmConfig,
              conversationMessages,
              systemPrompt,
              abortController.signal,
              useTools && tools.length > 0 ? tools : undefined,
              plugin.manifest.dir
                ? createOllamaRequestWriter(plugin.app.vault.adapter, plugin.manifest.dir)
                : undefined,
            )) {
              if (abortController.signal.aborted) {
                stopped = true;
                break;
              }

              accumulateStreamChunk(round, chunk);
              if (chunk.type === "done") finishReason = chunk.finishReason;
              fullContent = round.text;
              currentRoundThinking = round.thinking;
              thinkingContent = priorThinking + round.thinking;

              if (session.isActive()) {
                if (chunk.type === "text" || chunk.type === "replace_text") setStreamingContent(fullContent);
                else if (chunk.type === "thinking") setStreamingThinking(thinkingContent);
                else if (chunk.type === "tool_call" && chunk.toolCall) {
                  setStreamingContent(fullContent + `\n\n🔧 ${chunk.toolCall.name}(${Object.values(chunk.toolCall.args).join(", ")})...`);
                }
              }
            }
            // Only the final chunk carries the totals; a retried round replaces them.
            if (round.usage) usage = round.usage;

            return {
              toolCalls: round.toolCalls,
              incompleteToolCall: round.incompleteToolCall,
              emptyText: fullContent.trim().length === 0,
              finishReason,
            };
          };

          const streamOneRoundWithRetry = (useTools: boolean, retryEmptyText = false): Promise<ToolCall[]> =>
            retryToolRound(() => streamOneRound(useTools), retryEmptyText, abortController.signal);

          // First round - try with tools
          let pendingToolCalls: ToolCall[];
          try {
            pendingToolCalls = await streamOneRoundWithRetry(tools.length > 0);
          } catch (firstError) {
            if (tools.length > 0 && firstError instanceof Error && /does not support tools|tools? (?:are |is )?not supported/i.test(firstError.message)) {
              // Tools not supported by this model - set mode to none and show notice
              new Notice(t("chat.toolsNotSupported"));
              setUnsupportedModel(modelKey);
            }
            throw firstError;
          }

          // Tool call loop: execute tools → send results → stream again
          while (!stopped && pendingToolCalls.length > 0) {
            allToolCalls.push(...pendingToolCalls);
            const assistantMsg: Message = {
              role: "assistant",
              content: fullContent,
              timestamp: Date.now(),
              thinking: currentRoundThinking || undefined,
              toolCalls: pendingToolCalls,
            };
            conversationMessages.push(assistantMsg);

            for (const tc of pendingToolCalls) {
              if (session.isActive()) setStreamingContent(fullContent + `\n\n🔧 ${tc.name}...`);

              const result: ToolExecutionResult = tc.name === RAG_SEARCH_TOOL_NAME
                ? await (async () => {
                  if (!selectedRagSetting || !activeRagSetting) {
                    return { success: false, result: "RAG is not enabled for this turn." };
                  }
                  if (ragSearchCount >= MAX_RAG_SEARCHES_PER_TURN) {
                    return {
                      success: false,
                      result: `RAG search limit reached (${MAX_RAG_SEARCHES_PER_TURN} searches per turn).`,
                    };
                  }
                  const query = typeof tc.args.query === "string" ? tc.args.query.trim() : "";
                  if (!query) return { success: false, result: "A non-empty query is required." };

                  let results: RagSearchResult[];
                  try {
                    results = await searchLocalRagResults(
                      selectedRagSetting,
                      query,
                      { ...activeRagSetting, topK: Math.min(activeRagSetting.topK, MAX_DYNAMIC_RAG_RESULTS) },
                      llmConfig,
                      plugin.app,
                    );
                  } catch (err) {
                    // Not counted against the budget: the index was never reached.
                    return { success: false, result: `RAG search failed: ${formatError(err)}` };
                  }
                  ragSearchCount++;
                  if (results.length > 0) {
                    ragSources = [...new Set([...(ragSources ?? []), ...results.map(item => item.filePath)])];
                    // A refined query usually overlaps the automatic one, so the same
                    // chunk must not produce a second citation.
                    ragCitations = mergeRagCitations(ragCitations, results.map(item => ({
                      filePath: item.filePath,
                      ...(item.heading ? { heading: item.heading } : {}),
                      startOffset: item.startOffset,
                      ...(item.pageLabel ? { pageLabel: item.pageLabel } : {}),
                    })));
                  }
                  return {
                    success: true,
                    result: formatRagSearchToolResult(
                      query,
                      results,
                      MAX_RAG_SEARCHES_PER_TURN - ragSearchCount,
                    ),
                  };
                })()
                : tc.name === GET_WORKFLOW_SPEC_TOOL_NAME
                ? { success: true, result: handleGetWorkflowSpec(tc.args, plugin) }
                : isOntologyToolName(tc.name)
                  ? {
                    success: true,
                    result: JSON.stringify(await executeOkfOntologyTool(plugin.app, getOkfRoot(), activeOkfBundleIds, tc.name, tc.args, ontologyFiles)),
                  }
                : tc.name === READ_OKF_DOCUMENT_TOOL_NAME
                  ? {
                    success: true,
                    result: JSON.stringify(await executeReadOkfDocumentTool(
                      plugin.app,
                      getOkfRoot(),
                      activeOkfBundleIds,
                      typeof tc.args.bundleId === "string" ? tc.args.bundleId : "",
                      typeof tc.args.path === "string" ? tc.args.path : "",
                    )),
                  }
                  : await executeToolCall(tc, {
                  app: plugin.app,
                  activeNoteTurn,
                  namedNoteTurn,
                  mcpManager: plugin.mcpManager,
                  vaultToolMode,
                  chatWriteApproval: plugin.settings.chatWriteApproval,
                  vaultToolAllowedFolders: plugin.settings.vaultToolAllowedFolders,
                  pdfInputMode: llmConfig.pdfInputMode === "native" && llmConfig.framework !== "ollama"
                    ? "native"
                    : "extract-text",
                  onProposeEdit: async (path, oldContent, newContent, context) => {
                    const displayPath = context?.mode === "rename" && context.targetPath
                      ? `${path} → ${context.targetPath}`
                      : path;
                    const modal = new EditConfirmationModal(
                      plugin.app,
                      displayPath,
                      newContent,
                      context?.mode ?? "overwrite",
                      oldContent,
                    );
                    const response = await modal.openAndWait();
                    if (response.action === "save") {
                      return { accepted: true, openFile: response.openFile };
                    }
                    if (response.action === "edit") {
                      return { accepted: false, feedback: response.additionalRequest };
                    }
                    return { accepted: false, cancelled: true };
                  },
                  skillTools,
                });
              if (plugin.mcpManager.hasTool(tc.name)) turn.addMcpImages(result.attachments);
              const toolResultMsg: Message = {
                role: "tool",
                content: result.result,
                timestamp: Date.now(),
                toolCallId: tc.id,
                toolName: tc.name,
                attachments: result.attachments,
              };
              conversationMessages.push(toolResultMsg);

              let parsedResult: unknown = result.result;
              if (tc.name === SKILL_WORKFLOW_TOOL_NAME && typeof result.result === "string") {
                const trimmed = result.result.trim();
                if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
                  try {
                    parsedResult = JSON.parse(trimmed);
                  } catch {
                    // keep raw string
                  }
                }
              }
              // Keep tool images in the live request only; saved history retains the text.
              const historyAttachments = result.attachments?.filter(a => a.type !== "image");
              allToolResults.push({ toolCallId: tc.id, result: parsedResult,
                ...(historyAttachments?.length ? { attachments: historyAttachments } : {}) });
              if (result.cancelled) {
                stopped = true;
                break;
              }
            }

            if (session.isActive()) setStreamingContent("");

            if (stopped) break;
            // A continuation with neither text nor another tool call is not a
            // useful completion. Retry it for every tool instead of maintaining a
            // partial allowlist of read tools (which omitted list_notes and
            // list_folders).
            pendingToolCalls = await streamOneRoundWithRetry(true, true);
          }

          if (stopped) {
            fullContent = fullContent
              ? `${fullContent}\n\n${t("chat.generationStopped")}`
              : t("chat.generationStopped");
          }

          const elapsedMs = Date.now() - startTime;

          const assistantMessage: Message = {
            role: "assistant",
            content: fullContent,
            timestamp: Date.now(),
            model: llmConfig.model || "local-llm",
            thinking: thinkingContent || undefined,
            ragUsed: !!ragSources,
            ragSources,
            ragCitations,
            skillsUsed: skillsUsedNames,
            toolCalls: allToolCalls.length > 0 ? allToolCalls : undefined,
            toolResults: allToolResults.length > 0 ? allToolResults : undefined,
            usage,
            elapsedMs,
          };

          // Only this message reaches the chat: the tool call and result
          // messages are internal to the turn.
          return assistantMessage;
      },

      onSettled: async () => {
        for (const id of temporaryAgentPluginServerIds) await plugin.mcpManager.disconnectServer(id);
      },
    });
  }, [messages, plugin, llmConfig, modelKey, selectedRagSetting, vaultToolMode, ragAvailable, resolveMessageVariables, saveCurrentChat, getEffectiveSkillPathsForSend, availableSkills, enabledMcpServerIds, getOkfRoot, activeOkfBundleIds, ontologyFiles]);

  return (
    <OntologyContext.Provider value={ontology}><ChatLayout classPrefix="llm-hub">
      {/* Header */}
      <ChatHeader classPrefix="llm-hub" >
          <SidebarWidthButton
            classPrefix="llm-hub"
            wide={isSidebarWide}
            title={isSidebarWide ? t("chat.narrowSidebar") : t("chat.widenSidebar")}
            onClick={() => setIsSidebarWide(onToggleSidebarWidth())}
          />
          <SaveNoteButton
            classPrefix="llm-hub"
            state={saveNoteState}
            disabled={messages.length === 0}
            title={saveNoteState === "saved" ? t("chat.savedAsNote", { path: "" }) : t("chat.saveAsNote")}
            onClick={() => { void saveAsNote(messages); }}
          />
          <HeaderButton classPrefix="llm-hub" title={t("chat.newChat")} disabled={isLoading} onClick={newChat}>
            <Plus size={16} />
          </HeaderButton>
          <HeaderButton
            classPrefix="llm-hub"
            title={t("chat.history")}
            onClick={() => {
              setShowHistory(!showHistory);
              if (!showHistory) {
                void loadChatHistories();
              }
            }}
          >
            <History size={16} />
          </HeaderButton>
        </ChatHeader>

      {/* History panel */}
      {showHistory && <HistoryList classPrefix="llm-hub"
        entries={chatHistories.map(history => ({ ...history, dateLabel: formatHistoryDate(history.updatedAt) }))}
        currentId={currentChatId} emptyLabel={t("chat.noChats")} deleteLabel={t("chat.deleteChat")}
        onSelect={history => { void loadChat(history); }}
        onDelete={(history) => { void deleteChat(history); }}
        panel deleteIcon={<Trash2 size={12} />}

      />}

      {/* Messages */}
      <MessageList
        ref={messagesEndRef}
        messages={messages}
        streamingMcpImages={streamingMcpImages}
        streamingContent={streamingContent}
        streamingThinking={streamingThinking}
        isLoading={isLoading}
        app={plugin.app}
        skillsFolder={plugin.settings.skillsFolder}
        currentDashboard={currentDashboard ? {
          basename: currentDashboard.basename,
          path: currentDashboard.path,
        } : null}
        onOpenDashboard={currentDashboard ? handleOpenDashboard : undefined}
        fileSkill={editorFileSkill}
        onCreateDashboard={handleCreateDashboard}
        onAskHelp={handleAskHelp}
        onForkFromMessage={forkFromMessage}
      />

      {/* Input */}
      <InputArea
        ref={inputAreaRef}
        onSelectionHover={() => showChatSelectionPreview(plugin.app, () => plugin.getSelection())}
        onSend={sendMessage}
        onStop={handleStop}
        onCompact={() => { void handleCompact(); }}
        isLoading={isLoading || isCompacting}
        isCompacting={isCompacting}
        messageCount={messages.length}
        currentModel={currentModel}
        availableModels={availableModels}
        onModelChange={handleModelChange}
        ragSettingNames={ragSettingNames}
        selectedRagSetting={selectedRagSetting}
        ragSearchAvailable={llmConfig.framework !== "anythingllm"}
        onRagSettingChange={(setting) => {
          setSelectedRagSetting(setting);
          void plugin.selectRagSetting(setting);
        }}
        chatWriteApproval={chatWriteApproval}
        writeTargetFolders={plugin.settings.vaultToolAllowedFolders}
        onWriteApprovalChange={approval => {
          setChatWriteApproval(approval);
          plugin.settings.chatWriteApproval = approval;
          void plugin.saveSettings();
        }}
        vaultToolMode={vaultToolMode}
        onVaultToolModeChange={handleVaultToolModeChange}
        onSlashVaultModeChange={setSlashVaultMode}
        vaultToolsUnavailable={llmConfig.framework === "anythingllm"}
        vaultFiles={vaultFiles}
        plugin={plugin}
        mcpServerInfos={mcpServerInfos}
        enabledMcpServerIds={enabledMcpServerIds}
        onMcpServerToggle={handleMcpServerToggle}
        availableSkills={availableSkills}
        activeSkillPaths={activeSkillPaths}
        onToggleSkill={handleToggleSkill}
        okfBundles={okfBundles}
        activeOkfBundleIds={activeOkfBundleIds}
        onToggleOkfBundle={handleToggleOkfBundle}
        slashCommands={[
          ...plugin.settings.slashCommands.map(cmd => ({
            name: cmd.name,
            description: cmd.description || "",
            promptTemplate: cmd.promptTemplate,
            vaultToolMode: cmd.vaultToolMode,
            skillPath: cmd.skillPath || undefined,
          })),
          ...availableSkills.map(skill => ({
            name: skill.name,
            description: skill.description || t("skills.skill"),
            promptTemplate: "",
            skillPath: skill.folderPath,
            isSkillCommand: true,
          })),
        ]}
        maxPreviousMessages={maxPreviousMessages}
        onMaxPreviousMessagesChange={(count) => {
          setMaxPreviousMessages(count);
          plugin.wsManager.workspaceState.maxPreviousMessages = count;
          void plugin.wsManager.saveWorkspaceState();
        }}
        inputHistory={sentPromptHistory}
        onInputHistoryAdd={(prompt) => {
          setSentPromptHistory(previous => {
            const next = [...previous, prompt].slice(-100);
            plugin.wsManager.workspaceState.sentPromptHistory = next;
            void plugin.wsManager.saveWorkspaceState();
            return next;
          });
        }}
        voiceChatSettings={voiceChatSettings}
        voiceConversation={voiceConversation}
        onAutoReadAloudChange={handleAutoReadAloudChange}
        onReadAloudRateChange={handleReadAloudRateChange}
      />
    </ChatLayout></OntologyContext.Provider>
  );
});

Chat.displayName = "Chat";

export default Chat;
