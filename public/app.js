const state = {
  conversations: [],
  currentConversationId: "",
  pending: false,
  streamController: null,
  settingsModels: [],
  settingsView: "api",
};

const themeStorageKey = "zpagent_theme_mode";
const conversationStorageKey = "zpagent_conversations_v2";
const legacyConversationStorageKey = "zpagent_conversation_v1";

const openSettingsButton = document.getElementById("openSettingsButton");
const closeSettingsButton = document.getElementById("closeSettingsButton");
const settingsModal = document.getElementById("settingsModal");
const settingsNavItems = Array.from(document.querySelectorAll(".settings-nav-item"));
const settingsApiView = document.getElementById("settingsApiView");
const settingsThemeView = document.getElementById("settingsThemeView");
const themeMode = document.getElementById("themeMode");

const openAddModelButton = document.getElementById("openAddModelButton");
const addModelModal = document.getElementById("addModelModal");
const closeAddModelButton = document.getElementById("closeAddModelButton");
const addModelForm = document.getElementById("addModelForm");
const addModelLabel = document.getElementById("addModelLabel");
const addModelBaseUrl = document.getElementById("addModelBaseUrl");
const addModelSelect = document.getElementById("addModelSelect");
const customModelField = document.getElementById("customModelField");
const addModelCustomName = document.getElementById("addModelCustomName");
const addModelApiKey = document.getElementById("addModelApiKey");
const addModelStatus = document.getElementById("addModelStatus");

const conversationList = document.getElementById("conversationList");
const chatTitle = document.getElementById("chatTitle");
const chatSubtitle = document.getElementById("chatSubtitle");
const chatThread = document.getElementById("chatThread");
const chatEmptyState = document.getElementById("chatEmptyState");
const chatForm = document.getElementById("chatForm");
const userInput = document.getElementById("userInput");
const sendButton = document.getElementById("sendButton");
const stopButton = document.getElementById("stopButton");
const newChatButton = document.getElementById("newChatButton");
const statusPill = document.getElementById("statusPill");
const messageTemplate = document.getElementById("messageTemplate");

const systemPrompt = document.getElementById("systemPrompt");
const configForm = document.getElementById("configForm");
const agentNameInput = document.getElementById("agentName");
const configStatus = document.getElementById("configStatus");
const modelsList = document.getElementById("modelsList");

const modelDefaults = {
  "deepseek-chat": { label: "DeepSeek", baseUrl: "https://api.deepseek.com" },
  "deepseek-reasoner": { label: "DeepSeek", baseUrl: "https://api.deepseek.com" },
  "gpt-4.1-mini": { label: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  "qwen-plus": { label: "Qwen", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
  "glm-4-plus": { label: "Zhipu", baseUrl: "https://open.bigmodel.cn/api/paas/v4" },
};

boot();

async function boot() {
  bindEvents();
  applyTheme(themeMode.value || "business_light");
  hydrateConversations();
  await loadSettings();
  render();
  await refreshHealth();
}

function bindEvents() {
  chatForm.addEventListener("submit", handleSubmit);
  userInput.addEventListener("keydown", handleComposerKeydown);
  userInput.addEventListener("input", autoResize);
  newChatButton.addEventListener("click", createNewConversation);
  stopButton.addEventListener("click", stopGeneration);
  conversationList.addEventListener("click", handleConversationListClick);

  configForm.addEventListener("submit", saveSettings);

  openSettingsButton.addEventListener("click", openSettings);
  closeSettingsButton.addEventListener("click", closeSettings);
  settingsModal.addEventListener("click", (event) => {
    if (event.target === settingsModal) {
      closeSettings();
    }
  });

  for (const navItem of settingsNavItems) {
    navItem.addEventListener("click", () => switchSettingsView(navItem.dataset.settingsView || "api"));
  }

  themeMode.addEventListener("change", () => {
    applyTheme(themeMode.value);
  });

  openAddModelButton.addEventListener("click", openAddModel);
  closeAddModelButton.addEventListener("click", closeAddModel);
  addModelModal.addEventListener("click", (event) => {
    if (event.target === addModelModal) {
      closeAddModel();
    }
  });
  addModelSelect.addEventListener("change", handleAddModelSelectChange);
  addModelForm.addEventListener("submit", handleAddModelSubmit);

  modelsList.addEventListener("change", handleModelChange);
  modelsList.addEventListener("click", handleModelAction);
}

function openSettings() {
  settingsModal.classList.remove("hidden");
}

function closeSettings() {
  settingsModal.classList.add("hidden");
}

function switchSettingsView(viewName) {
  state.settingsView = viewName;
  settingsApiView.classList.toggle("active", viewName === "api");
  settingsThemeView.classList.toggle("active", viewName === "theme");

  for (const navItem of settingsNavItems) {
    navItem.classList.toggle("active", navItem.dataset.settingsView === viewName);
  }
}

function applyTheme(mode) {
  const nextMode = mode === "business_dark" ? "business_dark" : "business_light";
  document.documentElement.setAttribute("data-theme", nextMode);
  themeMode.value = nextMode;
  localStorage.setItem(themeStorageKey, nextMode);
}

function hydrateConversations() {
  const savedTheme = localStorage.getItem(themeStorageKey);
  if (savedTheme) {
    applyTheme(savedTheme);
  }

  try {
    const raw = localStorage.getItem(conversationStorageKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      state.conversations = normalizePersistedConversations(parsed?.conversations);
      state.currentConversationId = resolveCurrentConversationId(parsed?.currentConversationId, state.conversations);
      if (state.conversations.length) {
        return;
      }
    }
  } catch {
    state.conversations = [];
  }

  migrateLegacyConversation();
  if (!state.conversations.length) {
    const conversation = createConversation();
    state.conversations = [conversation];
    state.currentConversationId = conversation.id;
  }
  persistConversations();
}

function migrateLegacyConversation() {
  try {
    const raw = localStorage.getItem(legacyConversationStorageKey);
    if (!raw) {
      return;
    }
    const parsed = JSON.parse(raw);
    const messages = normalizePersistedMessages(parsed?.messages);
    if (!messages.length) {
      localStorage.removeItem(legacyConversationStorageKey);
      return;
    }
    const conversation = createConversation(messages);
    conversation.title = deriveConversationTitle(messages);
    state.conversations = [conversation];
    state.currentConversationId = conversation.id;
    localStorage.removeItem(legacyConversationStorageKey);
  } catch {
    localStorage.removeItem(legacyConversationStorageKey);
  }
}

function normalizePersistedConversations(conversations) {
  if (!Array.isArray(conversations)) {
    return [];
  }

  return conversations
    .map((conversation) => {
      const messages = normalizePersistedMessages(conversation?.messages);
      return {
        id: typeof conversation?.id === "string" && conversation.id ? conversation.id : createConversationId(),
        title: deriveConversationTitle(messages, conversation?.title),
        updatedAt: Number(conversation?.updatedAt) || Date.now(),
        messages,
      };
    })
    .sort((left, right) => right.updatedAt - left.updatedAt);
}

function normalizePersistedMessages(messages) {
  if (!Array.isArray(messages)) {
    return [];
  }

  return messages
    .filter((message) => ["user", "assistant"].includes(message?.role))
    .map((message) => ({
      role: message.role,
      content: typeof message.content === "string" ? message.content : "",
      toolTrace: Array.isArray(message.toolTrace) ? message.toolTrace : [],
    }))
    .filter((message) => message.content.trim());
}

function resolveCurrentConversationId(savedId, conversations) {
  if (typeof savedId === "string" && conversations.some((conversation) => conversation.id === savedId)) {
    return savedId;
  }
  return conversations[0]?.id || "";
}

function persistConversations() {
  const normalizedConversations = state.conversations.map((conversation) => {
    const messages = normalizePersistedMessages(conversation.messages);
    return {
      id: conversation.id,
      title: deriveConversationTitle(messages, conversation.title),
      updatedAt: conversation.updatedAt,
      messages,
    };
  });

  localStorage.setItem(
    conversationStorageKey,
    JSON.stringify({
      conversations: normalizedConversations,
      currentConversationId: state.currentConversationId,
    }),
  );
}

function createConversation(messages = []) {
  return {
    id: createConversationId(),
    title: deriveConversationTitle(messages),
    updatedAt: Date.now(),
    messages: normalizePersistedMessages(messages),
  };
}

function createNewConversation() {
  stopGeneration();

  const currentConversation = getCurrentConversation();
  if (currentConversation && currentConversation.messages.length === 0) {
    userInput.focus();
    return;
  }

  const conversation = createConversation();
  state.conversations = [conversation, ...state.conversations];
  state.currentConversationId = conversation.id;
  persistConversations();
  render();
  userInput.focus();
}

function handleConversationListClick(event) {
  const deleteButton = event.target.closest("[data-action='delete-conversation']");
  if (deleteButton) {
    deleteConversation(deleteButton.dataset.conversationId || "");
    return;
  }

  const item = event.target.closest(".conversation-item");
  if (!item) {
    return;
  }

  const nextId = item.dataset.conversationId;
  if (!nextId || nextId === state.currentConversationId) {
    return;
  }

  stopGeneration();
  state.currentConversationId = nextId;
  persistConversations();
  render();
}

function deleteConversation(conversationId) {
  if (!conversationId) {
    return;
  }

  const isCurrentConversation = conversationId === state.currentConversationId;
  if (isCurrentConversation) {
    stopGeneration();
  }

  state.conversations = state.conversations.filter((conversation) => conversation.id !== conversationId);

  if (!state.conversations.length) {
    const conversation = createConversation();
    state.conversations = [conversation];
    state.currentConversationId = conversation.id;
  } else if (isCurrentConversation || !getCurrentConversation()) {
    state.currentConversationId = state.conversations[0].id;
  }

  persistConversations();
  render();
}

function getCurrentConversation() {
  return state.conversations.find((conversation) => conversation.id === state.currentConversationId) || null;
}

function updateCurrentConversation(mutator) {
  const currentConversation = getCurrentConversation();
  if (!currentConversation) {
    return null;
  }

  let updatedConversation = null;
  state.conversations = state.conversations
    .map((conversation) => {
      if (conversation.id !== currentConversation.id) {
        return conversation;
      }
      updatedConversation = {
        ...conversation,
        messages: conversation.messages.map((message) => ({ ...message })),
      };
      mutator(updatedConversation);
      updatedConversation.title = deriveConversationTitle(updatedConversation.messages, updatedConversation.title);
      updatedConversation.updatedAt = Date.now();
      return updatedConversation;
    })
    .sort((left, right) => right.updatedAt - left.updatedAt);

  persistConversations();
  return updatedConversation;
}

function deriveConversationTitle(messages, fallbackTitle = "新对话") {
  const firstUserMessage = messages.find((message) => message.role === "user" && message.content.trim());
  if (!firstUserMessage) {
    return fallbackTitle;
  }

  const compact = firstUserMessage.content.replace(/\s+/g, " ").trim();
  return compact.length > 22 ? `${compact.slice(0, 22)}...` : compact;
}

function formatConversationTime(timestamp) {
  const date = new Date(timestamp);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();

  if (sameDay) {
    return date.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  return date.toLocaleDateString("zh-CN", {
    month: "numeric",
    day: "numeric",
  });
}

function openAddModel() {
  addModelForm.reset();
  addModelStatus.textContent = "";
  customModelField.classList.add("hidden");
  addModelSelect.value = "deepseek-chat";
  addModelLabel.value = "DeepSeek";
  addModelBaseUrl.value = modelDefaults["deepseek-chat"].baseUrl;
  addModelModal.classList.remove("hidden");
}

function closeAddModel() {
  addModelModal.classList.add("hidden");
}

function handleAddModelSelectChange() {
  const selected = addModelSelect.value;
  const isCustom = selected === "custom";
  customModelField.classList.toggle("hidden", !isCustom);

  if (isCustom) {
    if (!addModelLabel.value.trim()) {
      addModelLabel.value = "Custom Model";
    }
    return;
  }

  const defaults = modelDefaults[selected];
  if (defaults && !addModelLabel.value.trim()) {
    addModelLabel.value = defaults.label;
  }
  if (defaults && !addModelBaseUrl.value.trim()) {
    addModelBaseUrl.value = defaults.baseUrl;
  }
}

function handleAddModelSubmit(event) {
  event.preventDefault();
  addModelStatus.textContent = "";

  const selected = addModelSelect.value;
  const modelName = selected === "custom" ? addModelCustomName.value.trim() : selected;
  if (!modelName) {
    addModelStatus.textContent = "请选择或填写模型名";
    return;
  }

  const model = {
    id: createLocalModelId(),
    label: addModelLabel.value.trim() || "Model",
    model: modelName,
    baseUrl: addModelBaseUrl.value.trim(),
    apiKey: addModelApiKey.value.trim(),
    hasApiKey: Boolean(addModelApiKey.value.trim()),
    enabled: state.settingsModels.length === 0,
  };

  state.settingsModels = ensureSingleEnabled([...state.settingsModels, model]);
  renderModelsList();
  closeAddModel();
  persistAfterModelAction("新增模型后已自动保存");
}

async function refreshHealth() {
  try {
    const response = await fetch("/api/health");
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "Health check failed");
    }

    if (!data.model) {
      statusPill.textContent = "未启用模型";
      return;
    }

    if (!data.hasApiKey) {
      statusPill.textContent = `已选模型: ${data.model}`;
      return;
    }

    statusPill.textContent = `已启用: ${data.modelLabel ? `${data.modelLabel} / ${data.model}` : data.model}`;
  } catch {
    statusPill.textContent = "服务未连接";
  }
}

async function loadSettings() {
  try {
    const response = await fetch("/api/settings");
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "Load settings failed");
    }

    agentNameInput.value = data.name || "ZPagent";
    systemPrompt.value = data.systemPrompt || systemPrompt.value;
    applyModelsFromSettings(data.models, data.activeModelId);
    configStatus.textContent = state.settingsModels.length ? "已加载模型配置" : "未保存配置";
    syncBrand(data.name || "ZPagent");
  } catch {
    configStatus.textContent = "配置读取失败";
    syncBrand("ZPagent");
  }
}

function applyModelsFromSettings(models, activeModelId) {
  const drafts = Array.isArray(models)
    ? models.map((model) => ({
        id: model.id || createLocalModelId(),
        label: model.label || "Model",
        model: model.model || "",
        baseUrl: model.baseUrl || "",
        apiKey: "",
        hasApiKey: Boolean(model.hasApiKey),
        enabled: Boolean(model.enabled),
      }))
    : [];

  state.settingsModels = ensureSingleEnabled(drafts, activeModelId);
  renderModelsList();
}

function renderModelsList() {
  if (!state.settingsModels.length) {
    modelsList.innerHTML = `<div class="models-empty">还没有模型，点击右上角 + 新增。</div>`;
    return;
  }

  modelsList.innerHTML = state.settingsModels
    .map((model) => {
      const modelName = model.label || model.model || "Model";
      const keyState = model.hasApiKey ? "已配置 Key" : "未配置 Key";

      return `
        <article class="model-card" data-model-id="${escapeHtml(model.id)}">
          <div class="model-row">
            <div class="model-meta">
              <strong class="model-name">${escapeHtml(modelName)}</strong>
              <span class="model-note">${escapeHtml(keyState)}</span>
            </div>
            <div class="model-actions">
              <label class="model-active">
                <input type="radio" name="activeModel" data-action="activate" ${model.enabled ? "checked" : ""} />
                启用
              </label>
              <button type="button" class="model-delete" data-action="delete">删除</button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function handleModelChange(event) {
  const action = event.target?.dataset?.action;
  if (action !== "activate") {
    return;
  }

  const card = event.target.closest(".model-card");
  if (!card) {
    return;
  }

  const id = card.dataset.modelId;
  state.settingsModels = ensureSingleEnabled(state.settingsModels, id);
  renderModelsList();
  persistAfterModelAction("切换启用模型后已自动保存");
}

function handleModelAction(event) {
  const action = event.target?.dataset?.action;
  if (action !== "delete") {
    return;
  }

  const card = event.target.closest(".model-card");
  if (!card) {
    return;
  }

  const id = card.dataset.modelId;
  state.settingsModels = ensureSingleEnabled(state.settingsModels.filter((model) => model.id !== id));
  renderModelsList();
  persistAfterModelAction("删除模型后已自动保存");
}

function ensureSingleEnabled(models, preferredId) {
  if (!models.length) {
    return [];
  }

  let activeIndex = models.findIndex((model) => model.id === preferredId);
  if (activeIndex < 0) {
    activeIndex = models.findIndex((model) => model.enabled);
  }
  if (activeIndex < 0) {
    activeIndex = 0;
  }

  return models.map((model, index) => ({
    ...model,
    enabled: index === activeIndex,
  }));
}

async function saveSettings(event) {
  event.preventDefault();
  configStatus.textContent = "正在保存...";

  try {
    const settings = await persistSettings("设置已保存");
    configStatus.textContent = settings?.models?.length ? "设置已保存" : "设置已保存，当前无模型";
    await refreshHealth();
  } catch (error) {
    configStatus.textContent = `保存失败：${error.message}`;
  }
}

async function persistAfterModelAction(successMessage) {
  try {
    await persistSettings(successMessage);
    await refreshHealth();
  } catch {
    configStatus.textContent = "自动保存失败，请点击“保存设置”重试";
  }
}

function buildSettingsPayload() {
  const models = ensureSingleEnabled(state.settingsModels).map((model) => ({
    id: model.id,
    label: model.label.trim(),
    model: model.model.trim(),
    baseUrl: model.baseUrl.trim(),
    apiKey: model.apiKey.trim(),
    enabled: model.enabled,
  }));

  const activeModel = models.find((model) => model.enabled) || null;
  return {
    name: agentNameInput.value.trim(),
    systemPrompt: systemPrompt.value.trim(),
    models,
    activeModelId: activeModel?.id || "",
  };
}

async function persistSettings(successMessage) {
  const response = await fetch("/api/settings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(buildSettingsPayload()),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || "Save settings failed");
  }

  applyModelsFromSettings(data.settings?.models, data.settings?.activeModelId);
  systemPrompt.value = data.settings?.systemPrompt || systemPrompt.value;
  syncBrand(data.settings?.name || agentNameInput.value || "ZPagent");
  configStatus.textContent = successMessage;
  return data.settings;
}

function stopGeneration() {
  if (state.streamController) {
    state.streamController.abort();
  }
}

function autoResize() {
  userInput.style.height = "auto";
  userInput.style.height = `${Math.min(userInput.scrollHeight, 220)}px`;
}

function handleComposerKeydown(event) {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    chatForm.requestSubmit();
  }
}

async function handleSubmit(event) {
  event.preventDefault();
  const content = userInput.value.trim();
  if (!content || state.pending) {
    return;
  }

  ensureCurrentConversation();
  const requestMessages = getCurrentConversation().messages.map((message) => ({
    role: message.role,
    content: message.content,
  }));

  appendMessageToCurrentConversation({
    role: "user",
    content,
    toolTrace: [],
  });

  requestMessages.push({
    role: "user",
    content,
  });

  appendMessageToCurrentConversation({
    role: "assistant",
    content: "",
    toolTrace: [],
  });

  userInput.value = "";
  autoResize();
  state.pending = true;
  render();

  const controller = new AbortController();
  state.streamController = controller;

  try {
    await requestAssistantReply(
      {
        systemPrompt: systemPrompt.value.trim(),
        messages: requestMessages,
      },
      controller.signal,
    );
  } catch (error) {
    if (error?.name === "AbortError") {
      finalizeStoppedMessage();
    } else {
      replaceOrAppendAssistant(`请求失败：${error.message}`);
    }
  } finally {
    state.pending = false;
    state.streamController = null;
    persistConversations();
    render();
  }
}

async function requestAssistantReply(payload, signal) {
  const streamResponse = await fetch("/api/chat/stream", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    signal,
    body: JSON.stringify(payload),
  });

  if (streamResponse.status === 404) {
    await requestAssistantReplyFallback(payload, signal);
    return;
  }

  if (!streamResponse.ok) {
    const errorText = await streamResponse.text();
    throw new Error(parseErrorMessage(errorText));
  }

  await consumeChatStream(streamResponse);
}

async function requestAssistantReplyFallback(payload, signal) {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    signal,
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || "Request failed");
  }

  finalizeAssistantMessage(data?.content || "", data?.toolTrace || []);
}

function ensureCurrentConversation() {
  if (getCurrentConversation()) {
    return;
  }
  const conversation = createConversation();
  state.conversations = [conversation, ...state.conversations];
  state.currentConversationId = conversation.id;
  persistConversations();
}

function appendMessageToCurrentConversation(message) {
  updateCurrentConversation((conversation) => {
    conversation.messages.push({
      role: message.role,
      content: typeof message.content === "string" ? message.content : "",
      toolTrace: Array.isArray(message.toolTrace) ? message.toolTrace : [],
    });
  });
}

function render() {
  renderConversationList();

  const currentConversation = getCurrentConversation();
  const messages = currentConversation?.messages || [];
  const hasMessages = messages.length > 0;

  chatTitle.textContent = currentConversation?.title || "新对话";
  chatSubtitle.textContent = hasMessages
    ? `共 ${messages.length} 条消息`
    : "这里会显示当前对话。";

  chatEmptyState.style.display = hasMessages || state.pending ? "none" : "grid";
  chatThread.innerHTML = "";

  for (const message of messages) {
    chatThread.appendChild(createMessageNode(message));
  }

  sendButton.disabled = state.pending;
  sendButton.textContent = state.pending ? "生成中..." : "发送";
  stopButton.classList.toggle("hidden", !state.pending);
  chatThread.scrollTop = chatThread.scrollHeight;
}

function renderConversationList() {
  if (!state.conversations.length) {
    conversationList.innerHTML = `<div class="conversation-empty">还没有对话，点击“新建对话”开始。</div>`;
    return;
  }

  conversationList.innerHTML = state.conversations
    .map((conversation) => {
      const activeClass = conversation.id === state.currentConversationId ? " active" : "";
      return `
        <article class="conversation-entry${activeClass}">
          <button type="button" class="conversation-item${activeClass}" data-conversation-id="${escapeHtml(conversation.id)}">
            <span class="conversation-item-title">${escapeHtml(conversation.title)}</span>
            <span class="conversation-item-meta">${escapeHtml(formatConversationTime(conversation.updatedAt))}</span>
          </button>
          <button
            type="button"
            class="conversation-delete"
            data-action="delete-conversation"
            data-conversation-id="${escapeHtml(conversation.id)}"
            aria-label="删除对话"
            title="删除对话"
          >
            删除
          </button>
        </article>
      `;
    })
    .join("");
}

async function consumeChatStream(response) {
  if (!response.body) {
    throw new Error("Stream is not available.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });

    while (true) {
      const match = buffer.match(/\r?\n\r?\n/);
      if (!match || match.index === undefined) {
        break;
      }
      const rawBlock = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      handleStreamBlock(rawBlock);
    }
  }

  if (buffer.trim()) {
    handleStreamBlock(buffer);
  }
}

function handleStreamBlock(rawBlock) {
  let eventName = "message";
  const dataLines = [];

  for (const line of rawBlock.split(/\r?\n/)) {
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
    }
    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trim());
    }
  }

  if (!dataLines.length) {
    return;
  }

  let payload;
  try {
    payload = JSON.parse(dataLines.join("\n"));
  } catch {
    return;
  }

  if (eventName === "delta") {
    appendAssistantDelta(payload?.text || "");
    return;
  }

  if (eventName === "meta") {
    updateAssistantToolTrace(payload?.toolTrace || []);
    return;
  }

  if (eventName === "done") {
    finalizeAssistantMessage(payload?.content || "", payload?.toolTrace || []);
    return;
  }

  if (eventName === "error") {
    throw new Error(payload?.message || "Stream request failed");
  }
}

function appendAssistantDelta(text) {
  if (!text) {
    return;
  }
  updateCurrentConversation((conversation) => {
    const assistantMessage = conversation.messages.at(-1);
    if (!assistantMessage || assistantMessage.role !== "assistant") {
      return;
    }
    assistantMessage.content += text;
  });
  render();
}

function updateAssistantToolTrace(toolTrace) {
  updateCurrentConversation((conversation) => {
    const assistantMessage = conversation.messages.at(-1);
    if (!assistantMessage || assistantMessage.role !== "assistant") {
      return;
    }
    assistantMessage.toolTrace = Array.isArray(toolTrace) ? toolTrace : [];
  });
  render();
}

function finalizeAssistantMessage(content, toolTrace) {
  updateCurrentConversation((conversation) => {
    const assistantMessage = conversation.messages.at(-1);
    if (!assistantMessage || assistantMessage.role !== "assistant") {
      return;
    }
    assistantMessage.content = content || assistantMessage.content || "";
    assistantMessage.toolTrace = Array.isArray(toolTrace) ? toolTrace : assistantMessage.toolTrace || [];
  });
  render();
}

function finalizeStoppedMessage() {
  updateCurrentConversation((conversation) => {
    const assistantMessage = conversation.messages.at(-1);
    if (!assistantMessage || assistantMessage.role !== "assistant") {
      return;
    }
    if (!assistantMessage.content.trim()) {
      conversation.messages.pop();
    }
  });
}

function replaceOrAppendAssistant(content) {
  updateCurrentConversation((conversation) => {
    const assistantMessage = conversation.messages.at(-1);
    if (assistantMessage?.role === "assistant" && !assistantMessage.content.trim()) {
      assistantMessage.content = content;
      assistantMessage.toolTrace = [];
      return;
    }
    conversation.messages.push({
      role: "assistant",
      content,
      toolTrace: [],
    });
  });
}

function syncBrand(name) {
  const brand = name && name.trim() ? name.trim() : "ZPagent";
  document.title = brand;
  const heading = document.querySelector(".brand-row h1");
  if (heading) {
    heading.textContent = brand;
  }
}

function createMessageNode(message) {
  const fragment = messageTemplate.content.cloneNode(true);
  const article = fragment.querySelector(".message");
  const avatar = fragment.querySelector(".avatar");
  const roleLabel = fragment.querySelector(".role-label");
  const bubble = fragment.querySelector(".bubble");
  const toolBadge = fragment.querySelector(".tool-badge");

  article.classList.add(message.role);
  if (state.pending && message.role === "assistant" && !message.content.trim()) {
    article.classList.add("pending");
  }

  avatar.textContent = message.role === "user" ? "你" : "AI";
  roleLabel.textContent = message.role === "user" ? "你" : "ZPagent";
  bubble.textContent = message.content || "";

  if (Array.isArray(message.toolTrace) && message.toolTrace.length) {
    toolBadge.classList.remove("hidden");
    toolBadge.textContent = `工具: ${message.toolTrace.join(", ")}`;
  }

  return fragment;
}

function parseErrorMessage(errorText) {
  try {
    const parsed = JSON.parse(errorText);
    return parsed?.error || "Request failed";
  } catch {
    return errorText || "Request failed";
  }
}

function createConversationId() {
  return `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function createLocalModelId() {
  return `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
