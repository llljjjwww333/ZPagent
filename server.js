const http = require("http");
const https = require("https");
const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const { URL } = require("url");
const { spawn } = require("child_process");

loadEnvFile();

const port = Number(process.env.PORT || 3000);
const publicDir = path.join(__dirname, "public");
const workspaceRoot = __dirname;
const settingsFilePath = path.join(__dirname, ".agent-config.json");

const defaultAgentSettings = {
  name: "ZPagent",
  systemPrompt: "",
  models: [],
  activeModelId: "",
};

let persistedAgentSettings = loadSavedAgentSettings();

const SYSTEM_PROMPT = [
  "You are a proactive AI agent that helps like ChatGPT and Claude, but with light tool use.",
  "Be concise, practical, and action-oriented.",
  "When a tool can improve accuracy, use it.",
  "For current facts or rankings, prefer internet tools instead of guessing.",
  "If the user asks for coding help, produce concrete implementation guidance.",
  "If the user asks to create, edit, or delete project files, use the workspace file tools to make the change when appropriate.",
].join(" ");

const toolDefinitions = [
  {
    type: "function",
    function: {
      name: "get_current_time",
      description: "Get the current date and time for a given timezone.",
      parameters: {
        type: "object",
        properties: {
          timezone: {
            type: "string",
            description: "IANA timezone like Asia/Shanghai or America/New_York",
          },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "calculate",
      description: "Evaluate a simple math expression with numbers and operators.",
      parameters: {
        type: "object",
        properties: {
          expression: {
            type: "string",
            description: "Math expression like (25 * 18) / 3",
          },
        },
        required: ["expression"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_workspace_files",
      description: "List project files, optionally filtered by a substring pattern.",
      parameters: {
        type: "object",
        properties: {
          pattern: {
            type: "string",
            description: "Optional substring to match file paths",
          },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_workspace_file",
      description: "Read a UTF-8 text file inside the current workspace.",
      parameters: {
        type: "object",
        properties: {
          file_path: {
            type: "string",
            description: "Relative file path inside the workspace",
          },
        },
        required: ["file_path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_workspace_file",
      description: "Create or overwrite a UTF-8 text file inside the current workspace.",
      parameters: {
        type: "object",
        properties: {
          file_path: {
            type: "string",
            description: "Relative file path inside the workspace",
          },
          content: {
            type: "string",
            description: "Full UTF-8 file content to write",
          },
          overwrite: {
            type: "boolean",
            description: "Whether to overwrite the file if it already exists. Defaults to true.",
          },
        },
        required: ["file_path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "replace_workspace_text",
      description: "Replace exact text inside a UTF-8 workspace file.",
      parameters: {
        type: "object",
        properties: {
          file_path: {
            type: "string",
            description: "Relative file path inside the workspace",
          },
          find_text: {
            type: "string",
            description: "Exact text to find",
          },
          replace_text: {
            type: "string",
            description: "Replacement text",
          },
          replace_all: {
            type: "boolean",
            description: "Replace every exact match instead of only the first one. Defaults to false.",
          },
          expected_matches: {
            type: "integer",
            description: "Optional safety check. If provided, the file must contain exactly this many matches before replacement.",
          },
        },
        required: ["file_path", "find_text", "replace_text"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_workspace_file",
      description: "Delete a file inside the current workspace.",
      parameters: {
        type: "object",
        properties: {
          file_path: {
            type: "string",
            description: "Relative file path inside the workspace",
          },
          missing_ok: {
            type: "boolean",
            description: "Whether deleting a missing file should still succeed. Defaults to false.",
          },
        },
        required: ["file_path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_web",
      description: "Search the web and return a small list of result titles, links, and snippets.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Search query",
          },
          limit: {
            type: "integer",
            description: "Maximum number of results to return, between 1 and 10",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_github_trending",
      description: "Get GitHub trending repositories, useful for requests like today's top GitHub hot repo.",
      parameters: {
        type: "object",
        properties: {
          since: {
            type: "string",
            description: "One of daily, weekly, or monthly",
          },
          language: {
            type: "string",
            description: "Optional language filter such as javascript, python, or go",
          },
          limit: {
            type: "integer",
            description: "Maximum number of repositories to return, between 1 and 10",
          },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "http_request",
      description: "Make a safe HTTPS request to a public API or webpage. Supports GET, POST, PUT, PATCH, and DELETE.",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "HTTPS URL to request",
          },
          method: {
            type: "string",
            description: "HTTP method such as GET, POST, PUT, PATCH, or DELETE",
          },
          headers: {
            type: "object",
            description: "Optional request headers",
          },
          json_body: {
            type: "object",
            description: "Optional JSON request body",
          },
          text_body: {
            type: "string",
            description: "Optional plain text request body",
          },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_workspace_text",
      description: "Search for exact text inside workspace files and return matching lines.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Exact text to search for in the workspace",
          },
          file_glob: {
            type: "string",
            description: "Optional glob such as *.js or src/**/*.ts to narrow the search",
          },
          case_sensitive: {
            type: "boolean",
            description: "Whether the text search should be case-sensitive",
          },
        },
        required: ["query"],
      },
    },
  },
];

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
};

const server = http.createServer(async (req, res) => {
  try {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === "GET" && requestUrl.pathname === "/api/health") {
      const agentConfig = getAgentConfig();
      return sendJson(res, 200, {
        ok: true,
        agent: agentConfig.name,
        model: agentConfig.model,
        modelLabel: agentConfig.label,
        baseUrl: agentConfig.baseUrl,
        hasApiKey: Boolean(agentConfig.apiKey),
      });
    }

    if (req.method === "GET" && requestUrl.pathname === "/api/settings") {
      return sendJson(res, 200, getPublicSettings());
    }

    if (req.method === "POST" && requestUrl.pathname === "/api/settings") {
      const body = await readJsonBody(req);
      const saved = saveAgentSettings(body);
      return sendJson(res, 200, {
        ok: true,
        settings: saved,
      });
    }

    if (req.method === "POST" && requestUrl.pathname === "/api/chat") {
      const body = await readJsonBody(req);
      return handleChat(body, res);
    }

    if (req.method === "POST" && requestUrl.pathname === "/api/chat/stream") {
      const body = await readJsonBody(req);
      return handleChatStream(body, req, res);
    }

    if (req.method === "GET") {
      return serveStaticFile(requestUrl.pathname, res);
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (error) {
    console.error(error);
    sendJson(res, 500, { error: error.message || "Internal server error" });
  }
});

server.listen(port, () => {
  console.log(`Agent server running at http://localhost:${port}`);
});

async function handleChat(body, res) {
  const agentConfig = getAgentConfig();
  const settings = getEffectiveSettings();
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const customSystemPrompt = typeof body?.systemPrompt === "string" ? body.systemPrompt.trim() : "";

  if (!agentConfig.model || !agentConfig.baseUrl) {
    return sendJson(res, 500, {
      error: "还没有启用可用模型。请打开设置，添加模型并启用其中一个。",
    });
  }

  if (!agentConfig.apiKey) {
    return sendJson(res, 500, {
      error: "当前启用模型还没有 API Key。请打开设置补充后再开始对话。",
    });
  }

  const workingMessages = [
    {
      role: "system",
      content: buildRuntimeSystemPrompt(customSystemPrompt || settings.systemPrompt),
    },
    ...messages
      .filter((message) => ["user", "assistant", "tool"].includes(message?.role))
      .map(normalizeClientMessage),
  ];

  let finalText = "";
  const toolTrace = [];

  for (let step = 0; step < 6; step += 1) {
    const completion = await requestCompletion(agentConfig, workingMessages);
    const assistantMessage = completion?.choices?.[0]?.message;

    if (!assistantMessage) {
      throw new Error("The model returned an empty response.");
    }

    const normalizedAssistant = {
      role: "assistant",
      content: normalizeTextContent(assistantMessage.content),
    };

    if (Array.isArray(assistantMessage.tool_calls) && assistantMessage.tool_calls.length > 0) {
      normalizedAssistant.tool_calls = assistantMessage.tool_calls.map((toolCall) => ({
        id: toolCall.id,
        type: toolCall.type,
        function: {
          name: toolCall.function?.name,
          arguments: toolCall.function?.arguments || "{}",
        },
      }));
    }

    workingMessages.push(normalizedAssistant);

    if (!normalizedAssistant.tool_calls?.length) {
      finalText = normalizedAssistant.content || "";
      break;
    }

    for (const toolCall of normalizedAssistant.tool_calls) {
      const toolResult = await executeTool(toolCall);
      toolTrace.push(toolResult.meta);
      workingMessages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        content: JSON.stringify(toolResult.output),
      });
    }
  }

  if (!finalText) {
    finalText = "I used the available tools but did not reach a final answer. Try asking again with a more specific prompt.";
  }

  return sendJson(res, 200, {
    content: finalText,
    toolTrace,
  });
}

async function handleChatStream(body, req, res) {
  const agentConfig = getAgentConfig();
  const settings = getEffectiveSettings();
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const customSystemPrompt = typeof body?.systemPrompt === "string" ? body.systemPrompt.trim() : "";

  if (!agentConfig.model || !agentConfig.baseUrl) {
    return sendJson(res, 500, {
      error: "还没有启用可用模型。请打开设置，添加模型并启用其中一个。",
    });
  }

  if (!agentConfig.apiKey) {
    return sendJson(res, 500, {
      error: "当前启用模型还没有 API Key。请打开设置补充后再开始对话。",
    });
  }

  const abortController = new AbortController();
  const handleAbort = () => abortController.abort();
  req.on("close", handleAbort);

  startEventStream(res);

  try {
    const workingMessages = [
      {
        role: "system",
        content: buildRuntimeSystemPrompt(customSystemPrompt || settings.systemPrompt),
      },
      ...messages
        .filter((message) => ["user", "assistant", "tool"].includes(message?.role))
        .map(normalizeClientMessage),
    ];

    const toolTrace = [];
    let readyToStream = false;

    for (let step = 0; step < 6; step += 1) {
      const completion = await requestCompletion(agentConfig, workingMessages, abortController.signal);
      const assistantMessage = completion?.choices?.[0]?.message;

      if (!assistantMessage) {
        throw new Error("The model returned an empty response.");
      }

      const normalizedAssistant = {
        role: "assistant",
        content: normalizeTextContent(assistantMessage.content),
      };

      if (Array.isArray(assistantMessage.tool_calls) && assistantMessage.tool_calls.length > 0) {
        normalizedAssistant.tool_calls = assistantMessage.tool_calls.map((toolCall) => ({
          id: toolCall.id,
          type: toolCall.type,
          function: {
            name: toolCall.function?.name,
            arguments: toolCall.function?.arguments || "{}",
          },
        }));
      }

      if (!normalizedAssistant.tool_calls?.length) {
        readyToStream = true;
        break;
      }

      workingMessages.push(normalizedAssistant);

      for (const toolCall of normalizedAssistant.tool_calls) {
        const toolResult = await executeTool(toolCall);
        toolTrace.push(toolResult.meta);
        workingMessages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: JSON.stringify(toolResult.output),
        });
      }
    }

    if (!readyToStream) {
      sendEvent(res, "error", {
        message: "工具调用轮次过多，未能得到最终回答。",
      });
      return endEventStream(res);
    }

    if (toolTrace.length) {
      sendEvent(res, "meta", { toolTrace });
    }

    let finalText = "";
    await requestCompletionStream(
      agentConfig,
      workingMessages,
      abortController.signal,
      (textDelta) => {
        finalText += textDelta;
        sendEvent(res, "delta", { text: textDelta });
      },
    );

    if (!finalText) {
      finalText = "未生成可显示内容。";
    }

    sendEvent(res, "done", {
      content: finalText,
      toolTrace,
    });
    endEventStream(res);
  } catch (error) {
    if (isAbortError(error)) {
      endEventStream(res);
      return;
    }
    sendEvent(res, "error", {
      message: error.message || "Stream request failed",
    });
    endEventStream(res);
  } finally {
    req.off("close", handleAbort);
  }
}

async function requestCompletion(agentConfig, messages, signal) {
  const response = await fetch(`${agentConfig.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${agentConfig.apiKey}`,
    },
    signal,
    body: JSON.stringify({
      model: agentConfig.model,
      messages,
      tools: toolDefinitions,
      tool_choice: "auto",
      temperature: 0.7,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Model request failed: ${response.status} ${errorText}`);
  }

  return response.json();
}

async function requestCompletionStream(agentConfig, messages, signal, onDelta) {
  const response = await fetch(`${agentConfig.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${agentConfig.apiKey}`,
    },
    signal,
    body: JSON.stringify({
      model: agentConfig.model,
      messages,
      temperature: 0.7,
      stream: true,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Model request failed: ${response.status} ${errorText}`);
  }

  if (!response.body) {
    throw new Error("The model stream is not available.");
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
      processStreamBlock(rawBlock, onDelta);
    }
  }

  if (buffer.trim()) {
    processStreamBlock(buffer, onDelta);
  }
}

function processStreamBlock(rawBlock, onDelta) {
  const lines = rawBlock.split(/\r?\n/);
  for (const line of lines) {
    if (!line.startsWith("data:")) {
      continue;
    }

    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") {
      continue;
    }

    let parsed;
    try {
      parsed = JSON.parse(payload);
    } catch {
      continue;
    }

    const deltaContent = parsed?.choices?.[0]?.delta?.content;
    if (typeof deltaContent === "string" && deltaContent) {
      onDelta(deltaContent);
    }
  }
}

async function executeTool(toolCall) {
  const toolName = toolCall.function?.name;
  const args = safeParseJson(toolCall.function?.arguments || "{}");

  switch (toolName) {
    case "get_current_time": {
      const timezone = typeof args.timezone === "string" && args.timezone ? args.timezone : "Asia/Shanghai";
      const formatter = new Intl.DateTimeFormat("zh-CN", {
        dateStyle: "full",
        timeStyle: "long",
        timeZone: timezone,
      });
      const output = {
        timezone,
        now: formatter.format(new Date()),
        iso: new Date().toISOString(),
      };
      return {
        output,
        meta: `time:${timezone}`,
      };
    }
    case "calculate": {
      const expression = String(args.expression || "").trim();
      if (!expression || !/^[0-9+\-*/%().\s]+$/.test(expression)) {
        throw new Error("Invalid math expression. Only numbers, spaces, and + - * / % ( ) are allowed.");
      }
      const value = Function(`"use strict"; return (${expression});`)();
      const output = {
        expression,
        result: value,
      };
      return {
        output,
        meta: `calc:${expression}`,
      };
    }
    case "list_workspace_files": {
      const pattern = typeof args.pattern === "string" ? args.pattern.trim() : "";
      const files = await listWorkspaceFiles(pattern);
      const output = {
        pattern,
        count: files.length,
        files: files.slice(0, 200),
      };
      return {
        output,
        meta: pattern ? `ls:${pattern}` : "ls:*",
      };
    }
    case "read_workspace_file": {
      const filePath = sanitizeWorkspaceRelativePath(args.file_path);
      const safePath = resolveInsideWorkspace(filePath);
      const content = await readWorkspaceTextFile(safePath, "read_workspace_file");
      const output = {
        file_path: path.relative(workspaceRoot, safePath).replace(/\\/g, "/"),
        content: content.slice(0, 12000),
        truncated: content.length > 12000,
      };
      return {
        output,
        meta: `read:${output.file_path}`,
      };
    }
    case "write_workspace_file": {
      const result = await writeWorkspaceFile({
        filePath: args.file_path,
        content: args.content,
        overwrite: args.overwrite,
      });
      return {
        output: result,
        meta: `write:${result.file_path}`,
      };
    }
    case "replace_workspace_text": {
      const result = await replaceWorkspaceText({
        filePath: args.file_path,
        findText: args.find_text,
        replaceText: args.replace_text,
        replaceAll: args.replace_all,
        expectedMatches: args.expected_matches,
      });
      return {
        output: result,
        meta: `replace:${result.file_path}`,
      };
    }
    case "delete_workspace_file": {
      const result = await deleteWorkspaceFile({
        filePath: args.file_path,
        missingOk: args.missing_ok,
      });
      return {
        output: result,
        meta: `delete:${result.file_path}`,
      };
    }
    case "search_web": {
      const query = sanitizeNonEmpty(args.query);
      const limit = clampInteger(args.limit, 5, 1, 10);

      if (!query) {
        throw new Error("search_web requires a non-empty query.");
      }

      const results = await searchWeb(query, limit);
      return {
        output: {
          query,
          count: results.length,
          results,
        },
        meta: `web:${query}`,
      };
    }
    case "get_github_trending": {
      const since = normalizeTrendingSince(args.since);
      const language = sanitizeNonEmpty(args.language);
      const limit = clampInteger(args.limit, 5, 1, 10);
      const repositories = await getGithubTrending({
        since,
        language,
        limit,
      });

      return {
        output: {
          since,
          language,
          count: repositories.length,
          repositories,
        },
        meta: language ? `gh-trending:${since}:${language}` : `gh-trending:${since}`,
      };
    }
    case "http_request": {
      const result = await performHttpRequest({
        url: args.url,
        method: args.method,
        headers: args.headers,
        jsonBody: args.json_body,
        textBody: args.text_body,
      });

      return {
        output: result,
        meta: `http:${result.method}:${result.url}`,
      };
    }
    case "search_workspace_text": {
      const query = sanitizeNonEmpty(args.query);
      const fileGlob = sanitizeNonEmpty(args.file_glob);
      const caseSensitive = Boolean(args.case_sensitive);

      if (!query) {
        throw new Error("search_workspace_text requires a non-empty query.");
      }

      const matches = await searchWorkspaceText({
        query,
        fileGlob,
        caseSensitive,
      });

      return {
        output: {
          query,
          file_glob: fileGlob,
          case_sensitive: caseSensitive,
          count: matches.length,
          matches,
        },
        meta: fileGlob ? `grep:${query}:${fileGlob}` : `grep:${query}`,
      };
    }
    default:
      throw new Error(`Unknown tool: ${toolName}`);
  }
}

async function listWorkspaceFiles(pattern) {
  const rgAvailable = await commandExists("rg");
  if (rgAvailable) {
    const allFiles = await runCommand("rg", ["--files"], workspaceRoot);
    return allFiles
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .filter((file) => !pattern || file.toLowerCase().includes(pattern.toLowerCase()));
  }

  const results = [];
  await walkDirectory(workspaceRoot, results);
  return results
    .map((file) => path.relative(workspaceRoot, file).replace(/\\/g, "/"))
    .filter((file) => !pattern || file.toLowerCase().includes(pattern.toLowerCase()));
}

async function searchWorkspaceText({ query, fileGlob, caseSensitive }) {
  const rgAvailable = await commandExists("rg");
  if (rgAvailable) {
    return searchWorkspaceTextWithRipgrep({ query, fileGlob, caseSensitive });
  }

  return searchWorkspaceTextFallback({ query, fileGlob, caseSensitive });
}

async function searchWeb(query, limit) {
  const searchUrl = `https://cn.bing.com/search?format=rss&q=${encodeURIComponent(query)}`;
  const xml = await downloadTextOverHttps(searchUrl, {
    "User-Agent": "Mozilla/5.0",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
  });

  return parseBingRss(xml).slice(0, limit);
}

async function getGithubTrending({ since, language, limit }) {
  const trendingUrl = new URL("https://github.com/trending");
  trendingUrl.searchParams.set("since", since);
  if (language) {
    trendingUrl.searchParams.set("l", language);
  }

  const html = await downloadTextWithSystemClient(trendingUrl.toString());
  return parseGithubTrendingHtml(html).slice(0, limit);
}

function buildRuntimeSystemPrompt(userPrompt) {
  const parts = [SYSTEM_PROMPT];

  if (sanitizeNonEmpty(userPrompt)) {
    parts.push(sanitizeNonEmpty(userPrompt));
  }

  return parts.join("\n\n");
}

function parseBingRss(xml) {
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)];
  return items
    .map((match) => parseBingRssItem(match[1]))
    .filter(Boolean);
}

function parseBingRssItem(itemXml) {
  const title = cleanXmlText(extractXmlTag(itemXml, "title"));
  const link = cleanXmlText(extractXmlTag(itemXml, "link"));
  const snippet = cleanXmlText(extractXmlTag(itemXml, "description"));
  const publishedAt = cleanXmlText(extractXmlTag(itemXml, "pubDate"));

  if (!title || !link) {
    return null;
  }

  return {
    title,
    link,
    snippet,
    published_at: publishedAt,
  };
}

function extractXmlTag(xml, tagName) {
  const match = xml.match(new RegExp(`<${tagName}>([\\s\\S]*?)<\\/${tagName}>`, "i"));
  return match?.[1] || "";
}

function cleanXmlText(value) {
  return stripHtmlTags(decodeHtmlEntities(stripCdata(String(value || "")))).replace(/\s+/g, " ").trim();
}

function parseGithubTrendingHtml(html) {
  const blocks = html.match(/<article class="Box-row">[\s\S]*?<\/article>/g) || [];
  return blocks
    .map((block) => parseGithubTrendingBlock(block))
    .filter(Boolean);
}

function parseGithubTrendingBlock(block) {
  const repoMatch = block.match(/<h2[\s\S]*?<a[^>]*href="\/([^"?#]+\/[^"?#]+)"/i);
  if (!repoMatch) {
    return null;
  }

  const fullName = repoMatch[1].trim().replace(/^\/+/, "");
  const description = cleanHtmlText((block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i) || [])[1] || "");
  const language = cleanHtmlText((block.match(/itemprop="programmingLanguage">([\s\S]*?)<\/span>/i) || [])[1] || "");
  const stars = parseCompactNumber((block.match(new RegExp(`href="/${escapeRegex(fullName)}/stargazers"[^>]*>\\s*([\\d,]+)`, "i")) || [])[1] || "");
  const forks = parseCompactNumber((block.match(new RegExp(`href="/${escapeRegex(fullName)}/forks"[^>]*>\\s*([\\d,]+)`, "i")) || [])[1] || "");
  const starsToday = parseCompactNumber((block.match(/([\d,]+)\s+stars?\s+today/i) || [])[1] || "");

  return {
    full_name: fullName,
    url: `https://github.com/${fullName}`,
    description,
    language,
    stars,
    forks,
    stars_today: starsToday,
  };
}

async function downloadTextWithSystemClient(targetUrl) {
  if (await commandExists("curl")) {
    try {
      return await runCommand("curl", ["-fsSL", "--max-time", "30", "-A", "Mozilla/5.0", targetUrl], workspaceRoot);
    } catch {
      // Fall through to the next available client.
    }
  }

  if (process.platform === "win32" && (await commandExists("powershell"))) {
    const escapedUrl = targetUrl.replace(/'/g, "''");
    try {
      return await runCommand(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          `$ProgressPreference='SilentlyContinue'; (Invoke-WebRequest -UseBasicParsing '${escapedUrl}').Content`,
        ],
        workspaceRoot,
      );
    } catch {
      // Fall through to the native HTTPS client.
    }
  }

  return downloadTextOverHttps(targetUrl, {
    "User-Agent": "Mozilla/5.0",
    "Accept-Language": "en-US,en;q=0.9",
  });
}

async function downloadFileWithSystemClient(targetUrl, destinationPath) {
  await fsp.mkdir(path.dirname(destinationPath), { recursive: true });

  if (await commandExists("curl")) {
    try {
      await runCommand(
        "curl",
        ["-fsSL", "--max-time", "45", "-A", "Mozilla/5.0", "-o", destinationPath, targetUrl],
        workspaceRoot,
      );
      return;
    } catch {
      // Fall through to the next available client.
    }
  }

  if (process.platform === "win32" && (await commandExists("powershell"))) {
    const escapedUrl = targetUrl.replace(/'/g, "''");
    const escapedPath = destinationPath.replace(/'/g, "''");
    try {
      await runCommand(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          `$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing '${escapedUrl}' -OutFile '${escapedPath}'`,
        ],
        workspaceRoot,
      );
      return;
    } catch {
      // Fall through to the native HTTPS client.
    }
  }

  const buffer = await downloadBufferOverHttps(targetUrl, {
    "User-Agent": "Mozilla/5.0",
    "Accept-Language": "en-US,en;q=0.9",
  });
  await fsp.writeFile(destinationPath, buffer);
}

function downloadTextOverHttps(targetUrl, headers, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    const request = https.get(targetUrl, { headers }, (response) => {
      const statusCode = Number(response.statusCode || 0);

      if ([301, 302, 303, 307, 308].includes(statusCode) && response.headers.location) {
        if (redirectCount >= 5) {
          response.resume();
          reject(new Error("Too many redirects while fetching internet content."));
          return;
        }

        const nextUrl = new URL(response.headers.location, targetUrl).toString();
        response.resume();
        resolve(downloadTextOverHttps(nextUrl, headers, redirectCount + 1));
        return;
      }

      if (statusCode < 200 || statusCode >= 300) {
        response.resume();
        reject(new Error(`Internet request failed with status ${statusCode}.`));
        return;
      }

      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => resolve(body));
    });

    request.setTimeout(15000, () => {
      request.destroy(new Error("Internet request timed out."));
    });

    request.on("error", reject);
  });
}

function downloadBufferOverHttps(targetUrl, headers, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    const request = https.get(targetUrl, { headers }, (response) => {
      const statusCode = Number(response.statusCode || 0);

      if ([301, 302, 303, 307, 308].includes(statusCode) && response.headers.location) {
        if (redirectCount >= 5) {
          response.resume();
          reject(new Error("Too many redirects while downloading file."));
          return;
        }

        const nextUrl = new URL(response.headers.location, targetUrl).toString();
        response.resume();
        resolve(downloadBufferOverHttps(nextUrl, headers, redirectCount + 1));
        return;
      }

      if (statusCode < 200 || statusCode >= 300) {
        response.resume();
        reject(new Error(`File download failed with status ${statusCode}.`));
        return;
      }

      const chunks = [];
      response.on("data", (chunk) => {
        chunks.push(Buffer.from(chunk));
      });
      response.on("end", () => resolve(Buffer.concat(chunks)));
    });

    request.setTimeout(20000, () => {
      request.destroy(new Error("File download timed out."));
    });

    request.on("error", reject);
  });
}

async function performHttpRequest({ url, method, headers, jsonBody, textBody }) {
  const normalizedUrl = sanitizeHttpsUrl(url);
  if (!normalizedUrl) {
    throw new Error("http_request requires a valid HTTPS URL.");
  }

  const parsedUrl = new URL(normalizedUrl);
  if (isBlockedNetworkTarget(parsedUrl.hostname)) {
    throw new Error("Requests to localhost or private network targets are blocked.");
  }

  const normalizedMethod = normalizeHttpMethod(method);
  const normalizedHeaders = sanitizeRequestHeaders(headers);
  let body = null;

  if (jsonBody !== undefined && jsonBody !== null) {
    body = JSON.stringify(jsonBody);
    if (!normalizedHeaders["content-type"]) {
      normalizedHeaders["content-type"] = "application/json";
    }
  } else if (typeof textBody === "string" && textBody.length > 0) {
    body = textBody;
    if (!normalizedHeaders["content-type"]) {
      normalizedHeaders["content-type"] = "text/plain; charset=utf-8";
    }
  }

  const response = await requestHttpsJsonOrText({
    url: normalizedUrl,
    method: normalizedMethod,
    headers: normalizedHeaders,
    body,
  });

  return {
    url: normalizedUrl,
    method: normalizedMethod,
    status: response.status,
    ok: response.status >= 200 && response.status < 300,
    headers: response.headers,
    body: response.body,
    truncated: response.truncated,
  };
}

async function searchWorkspaceTextWithRipgrep({ query, fileGlob, caseSensitive }) {
  const args = [
    "-n",
    "-F",
    "--max-count",
    "4",
    "--max-filesize",
    "1M",
    "--glob",
    "!node_modules/**",
    "--glob",
    "!.git/**",
  ];

  if (!caseSensitive) {
    args.push("-i");
  }

  if (fileGlob) {
    args.push("--glob", fileGlob);
  }

  args.push(query, ".");

  const stdout = await runCommandAllowingNoMatches("rg", args, workspaceRoot);
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 80)
    .map(parseRipgrepLine)
    .filter(Boolean);
}

async function searchWorkspaceTextFallback({ query, fileGlob, caseSensitive }) {
  const files = [];
  await walkDirectory(workspaceRoot, files);

  const normalizedNeedle = caseSensitive ? query : query.toLowerCase();
  const matches = [];

  for (const fullPath of files) {
    const relativePath = path.relative(workspaceRoot, fullPath).replace(/\\/g, "/");
    if (fileGlob && !matchesSimpleGlob(relativePath, fileGlob)) {
      continue;
    }

    let content = "";
    try {
      content = await fsp.readFile(fullPath, "utf8");
    } catch {
      continue;
    }

    const lines = content.split(/\r?\n/);
    let fileMatchCount = 0;
    for (let index = 0; index < lines.length; index += 1) {
      const haystack = caseSensitive ? lines[index] : lines[index].toLowerCase();
      if (!haystack.includes(normalizedNeedle)) {
        continue;
      }

      matches.push({
        file: relativePath,
        line: index + 1,
        text: lines[index].trim().slice(0, 240),
      });
      fileMatchCount += 1;

      if (fileMatchCount >= 4 || matches.length >= 80) {
        break;
      }
    }

    if (matches.length >= 80) {
      break;
    }
  }

  return matches;
}

function parseRipgrepLine(line) {
  const match = line.match(/^(.*?):(\d+):(.*)$/);
  if (!match) {
    return null;
  }

  return {
    file: match[1].replace(/\\/g, "/"),
    line: Number(match[2]),
    text: match[3].trim().slice(0, 240),
  };
}

function matchesSimpleGlob(filePath, globPattern) {
  const doubleStarToken = "__DOUBLE_STAR__";
  const escapedPattern = globPattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, doubleStarToken)
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, ".")
    .replace(new RegExp(doubleStarToken, "g"), ".*");

  return new RegExp(`^${escapedPattern}$`, "i").test(filePath);
}

async function walkDirectory(dir, results) {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name.startsWith(".git")) {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkDirectory(fullPath, results);
    } else {
      results.push(fullPath);
    }
  }
}

function requestHttpsJsonOrText({ url, method, headers, body, redirectCount = 0 }) {
  return new Promise((resolve, reject) => {
    const request = https.request(
      url,
      {
        method,
        headers,
      },
      (response) => {
        const statusCode = Number(response.statusCode || 0);

        if ([301, 302, 303, 307, 308].includes(statusCode) && response.headers.location) {
          if (redirectCount >= 5) {
            response.resume();
            reject(new Error("Too many redirects while performing HTTP request."));
            return;
          }

          const nextUrl = new URL(response.headers.location, url).toString();
          response.resume();
          resolve(requestHttpsJsonOrText({ url: nextUrl, method, headers, body, redirectCount: redirectCount + 1 }));
          return;
        }

        const chunks = [];
        response.on("data", (chunk) => {
          chunks.push(Buffer.from(chunk));
        });
        response.on("end", () => {
          const contentType = String(response.headers["content-type"] || "");
          const text = Buffer.concat(chunks).toString("utf8");
          const normalizedHeaders = Object.fromEntries(
            Object.entries(response.headers)
              .filter(([, value]) => typeof value === "string")
              .slice(0, 12),
          );

          let responseBody = text;
          if (/application\/json/i.test(contentType)) {
            try {
              responseBody = JSON.parse(text);
            } catch {
              responseBody = text;
            }
          }

          const serialized = typeof responseBody === "string" ? responseBody : JSON.stringify(responseBody);
          const truncated = serialized.length > 12000;
          if (truncated) {
            responseBody = serialized.slice(0, 12000);
          }

          resolve({
            status: statusCode,
            headers: normalizedHeaders,
            body: responseBody,
            truncated,
          });
        });
      },
    );

    request.setTimeout(20000, () => {
      request.destroy(new Error("HTTP request timed out."));
    });

    request.on("error", reject);

    if (body) {
      request.write(body);
    }

    request.end();
  });
}

function normalizeClientMessage(message) {
  const normalized = {
    role: message.role,
    content: normalizeTextContent(message.content),
  };

  if (message.role === "assistant" && Array.isArray(message.tool_calls)) {
    normalized.tool_calls = message.tool_calls;
  }

  if (message.role === "tool" && message.tool_call_id) {
    normalized.tool_call_id = message.tool_call_id;
  }

  return normalized;
}

function normalizeTextContent(content) {
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === "string") {
          return item;
        }
        if (item?.type === "text") {
          return item.text || "";
        }
        return "";
      })
      .join("\n")
      .trim();
  }

  return "";
}

function resolveInsideWorkspace(relativePath) {
  const targetPath = path.resolve(workspaceRoot, relativePath);
  if (!targetPath.startsWith(workspaceRoot)) {
    throw new Error("File path must stay inside the workspace.");
  }
  return targetPath;
}

async function writeWorkspaceFile({ filePath, content, overwrite }) {
  const safePath = resolveInsideWorkspace(sanitizeWorkspaceRelativePath(filePath));
  const normalizedContent = sanitizeWorkspaceTextContent(content, "content");
  const alreadyExists = fs.existsSync(safePath);

  if (alreadyExists) {
    const stat = await fsp.stat(safePath);
    if (stat.isDirectory()) {
      throw new Error("write_workspace_file cannot overwrite a directory.");
    }
    if (overwrite === false) {
      throw new Error("The target file already exists and overwrite was false.");
    }
  }

  await fsp.mkdir(path.dirname(safePath), { recursive: true });
  await fsp.writeFile(safePath, normalizedContent, "utf8");

  return {
    file_path: path.relative(workspaceRoot, safePath).replace(/\\/g, "/"),
    created: !alreadyExists,
    overwritten: alreadyExists,
    bytes: Buffer.byteLength(normalizedContent, "utf8"),
    lines: countTextLines(normalizedContent),
  };
}

async function replaceWorkspaceText({ filePath, findText, replaceText, replaceAll, expectedMatches }) {
  const safePath = resolveInsideWorkspace(sanitizeWorkspaceRelativePath(filePath));
  const searchText = ensureNonEmptyString(findText, "find_text");
  const replacementText = sanitizeWorkspaceTextContent(replaceText, "replace_text");
  const content = await readWorkspaceTextFile(safePath, "replace_workspace_text");
  const matchCount = countSubstringOccurrences(content, searchText);

  if (matchCount === 0) {
    throw new Error("replace_workspace_text did not find the requested text.");
  }

  const normalizedExpectedMatches = normalizeExpectedMatches(expectedMatches);
  if (normalizedExpectedMatches !== null && matchCount !== normalizedExpectedMatches) {
    throw new Error(`replace_workspace_text expected ${normalizedExpectedMatches} matches but found ${matchCount}.`);
  }

  const nextContent = replaceAll ? content.split(searchText).join(replacementText) : content.replace(searchText, replacementText);
  const replacedCount = replaceAll ? matchCount : 1;
  await fsp.writeFile(safePath, nextContent, "utf8");

  return {
    file_path: path.relative(workspaceRoot, safePath).replace(/\\/g, "/"),
    original_matches: matchCount,
    replaced_count: replacedCount,
    bytes: Buffer.byteLength(nextContent, "utf8"),
    lines: countTextLines(nextContent),
  };
}

async function deleteWorkspaceFile({ filePath, missingOk }) {
  const safePath = resolveInsideWorkspace(sanitizeWorkspaceRelativePath(filePath));

  if (!fs.existsSync(safePath)) {
    if (missingOk) {
      return {
        file_path: path.relative(workspaceRoot, safePath).replace(/\\/g, "/"),
        deleted: false,
        missing: true,
      };
    }
    throw new Error("delete_workspace_file could not find the target file.");
  }

  const stat = await fsp.stat(safePath);
  if (!stat.isFile()) {
    throw new Error("delete_workspace_file only supports regular files.");
  }

  await fsp.unlink(safePath);
  return {
    file_path: path.relative(workspaceRoot, safePath).replace(/\\/g, "/"),
    deleted: true,
    missing: false,
  };
}

async function readWorkspaceTextFile(safePath, toolName) {
  const stat = await fsp.stat(safePath);
  if (!stat.isFile()) {
    throw new Error(`${toolName} only supports regular files.`);
  }
  return fsp.readFile(safePath, "utf8");
}

function sanitizeWorkspaceRelativePath(value) {
  const normalized = sanitizeNonEmpty(value).replace(/\\/g, "/");
  if (!normalized || normalized.startsWith("/") || normalized.includes("..")) {
    throw new Error("A valid relative workspace file path is required.");
  }
  return normalized;
}

function sanitizeWorkspaceTextContent(value, fieldName) {
  if (typeof value !== "string") {
    throw new Error(`${fieldName} must be a string.`);
  }
  if (value.length > 200000) {
    throw new Error(`${fieldName} is too large.`);
  }
  return value;
}

function ensureNonEmptyString(value, fieldName) {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${fieldName} must be a non-empty string.`);
  }
  if (value.length > 100000) {
    throw new Error(`${fieldName} is too large.`);
  }
  return value;
}

function normalizeExpectedMatches(value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error("expected_matches must be a non-negative integer.");
  }
  return parsed;
}

function countTextLines(value) {
  if (!value) {
    return 0;
  }
  return value.split(/\r?\n/).length;
}

function countSubstringOccurrences(content, searchText) {
  if (!searchText) {
    return 0;
  }

  let count = 0;
  let index = 0;
  while (true) {
    const nextIndex = content.indexOf(searchText, index);
    if (nextIndex < 0) {
      return count;
    }
    count += 1;
    index = nextIndex + searchText.length;
  }
}

function commandExists(command) {
  return new Promise((resolve) => {
    const versionArgs =
      command === "powershell"
        ? ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"]
        : command === "pwsh"
          ? ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"]
          : ["--version"];
    const child = spawn(command, versionArgs, { cwd: workspaceRoot, stdio: "ignore" });
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
  });
}

function runCommand(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve(stdout);
      } else {
        reject(new Error(stderr || `Command failed with code ${code}`));
      }
    });
  });
}

function runCommandAllowingNoMatches(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0 || code === 1) {
        resolve(stdout);
      } else {
        reject(new Error(stderr || `Command failed with code ${code}`));
      }
    });
  });
}

function safeParseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

function stripCdata(value) {
  return String(value || "").replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, "$1");
}

function stripHtmlTags(value) {
  return String(value || "").replace(/<[^>]+>/g, " ");
}

function cleanHtmlText(value) {
  return stripHtmlTags(decodeHtmlEntities(String(value || ""))).replace(/\s+/g, " ").trim();
}

function decodeHtmlEntities(value) {
  return String(value || "")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function parseCompactNumber(value) {
  const normalized = String(value || "").replace(/[^\d]/g, "");
  return normalized ? Number(normalized) : 0;
}

function clampInteger(value, fallback, min, max) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

function normalizeTrendingSince(value) {
  const normalized = sanitizeNonEmpty(value).toLowerCase();
  if (["daily", "weekly", "monthly"].includes(normalized)) {
    return normalized;
  }
  return "daily";
}

function escapeRegex(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getAgentConfig() {
  const settings = getEffectiveSettings();
  const activeModel = settings.models.find((model) => model.enabled) || null;
  return {
    name: settings.name,
    label: activeModel?.label || "",
    baseUrl: activeModel?.baseUrl || "",
    apiKey: activeModel?.apiKey || "",
    model: activeModel?.model || "",
  };
}

function getPublicSettings() {
  const settings = getEffectiveSettings();
  const activeModel = settings.models.find((model) => model.enabled) || null;
  return {
    name: settings.name,
    systemPrompt: settings.systemPrompt,
    activeModelId: settings.activeModelId,
    activeModelDisplay: activeModel ? `${activeModel.label} / ${activeModel.model}` : "",
    models: settings.models.map((model) => ({
      id: model.id,
      label: model.label,
      baseUrl: model.baseUrl,
      model: model.model,
      enabled: model.enabled,
      hasApiKey: Boolean(model.apiKey),
    })),
  };
}

function saveAgentSettings(input) {
  const currentSettings = getEffectiveSettings();
  const existingById = new Map(currentSettings.models.map((model) => [model.id, model]));

  const draftModels = Array.isArray(input?.models) ? input.models : [];
  const sanitizedModels = draftModels
    .map((modelInput) => sanitizeModelInput(modelInput, existingById))
    .filter((model) => model.baseUrl || model.model || model.apiKey);

  const normalized = applyActiveModel(sanitizedModels, input?.activeModelId);

  const nextSettings = {
    name: sanitizeNonEmpty(input?.name) || currentSettings.name || defaultAgentSettings.name,
    systemPrompt: sanitizeNonEmpty(input?.systemPrompt) || "",
    models: normalized.models,
    activeModelId: normalized.activeModelId,
  };

  persistSettingsFile(nextSettings);
  return getPublicSettings();
}

function loadSavedAgentSettings() {
  if (!fs.existsSync(settingsFilePath)) {
    return {
      name: "",
      systemPrompt: "",
      models: [],
      activeModelId: "",
    };
  }

  try {
    const raw = fs.readFileSync(settingsFilePath, "utf8");
    const parsed = JSON.parse(raw);

    if (Array.isArray(parsed?.models)) {
      const normalized = applyActiveModel(
        parsed.models.map((model) => sanitizeModelInput(model, new Map())),
        parsed?.activeModelId,
      );
      return {
        name: sanitizeNonEmpty(parsed?.name) || "",
        systemPrompt: sanitizeNonEmpty(parsed?.systemPrompt) || "",
        models: normalized.models,
        activeModelId: normalized.activeModelId,
      };
    }

    // Backward compatibility with the old single-model schema.
    const legacyBaseUrl = sanitizeBaseUrl(parsed?.baseUrl);
    const legacyModel = sanitizeNonEmpty(parsed?.model);
    const legacyApiKey = sanitizeApiKey(parsed?.apiKey);
    const hasLegacyModel = legacyBaseUrl || legacyModel || legacyApiKey;

    if (!hasLegacyModel) {
      return {
        name: sanitizeNonEmpty(parsed?.name) || "",
        systemPrompt: sanitizeNonEmpty(parsed?.systemPrompt) || "",
        models: [],
        activeModelId: "",
      };
    }

    const legacyModelEntry = sanitizeModelInput(
      {
        id: generateModelId(),
        label: "Primary Model",
        baseUrl: legacyBaseUrl,
        model: legacyModel,
        apiKey: legacyApiKey,
        enabled: true,
      },
      new Map(),
    );

    return {
      name: sanitizeNonEmpty(parsed?.name) || "",
      systemPrompt: sanitizeNonEmpty(parsed?.systemPrompt) || "",
      models: [legacyModelEntry],
      activeModelId: legacyModelEntry.id,
    };
  } catch {
    return {
      name: "",
      systemPrompt: "",
      models: [],
      activeModelId: "",
    };
  }
}

function sanitizeBaseUrl(value) {
  const normalized = sanitizeNonEmpty(value);
  return normalized ? normalized.replace(/\/+$/, "") : "";
}

function sanitizeApiKey(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim();
}

function sanitizeNonEmpty(value) {
  if (typeof value !== "string") {
    return "";
  }
  const trimmed = value.trim();
  return trimmed || "";
}

function sanitizeModelInput(input, existingById) {
  const fallbackId = sanitizeNonEmpty(input?.id) || generateModelId();
  const id = fallbackId.replace(/\s+/g, "-");
  const existing = existingById.get(id);
  const nextApiKey = sanitizeApiKey(input?.apiKey);

  return {
    id,
    label: sanitizeNonEmpty(input?.label) || sanitizeNonEmpty(input?.name) || "Model",
    baseUrl: sanitizeBaseUrl(input?.baseUrl),
    apiKey: nextApiKey || existing?.apiKey || "",
    model: sanitizeNonEmpty(input?.model),
    enabled: Boolean(input?.enabled),
  };
}

function sanitizeHttpsUrl(value) {
  const normalized = sanitizeNonEmpty(value);
  if (!normalized) {
    return "";
  }

  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== "https:") {
      return "";
    }
    return parsed.toString();
  } catch {
    return "";
  }
}

function normalizeHttpMethod(value) {
  const normalized = sanitizeNonEmpty(value).toUpperCase();
  if (["GET", "POST", "PUT", "PATCH", "DELETE"].includes(normalized)) {
    return normalized;
  }
  return "GET";
}

function sanitizeRequestHeaders(headers) {
  const source = headers && typeof headers === "object" && !Array.isArray(headers) ? headers : {};
  const allowedHeaders = {};

  for (const [rawKey, rawValue] of Object.entries(source)) {
    const key = String(rawKey || "").trim().toLowerCase();
    const value = sanitizeNonEmpty(String(rawValue || ""));
    if (!key || !value) {
      continue;
    }
    if (!/^[a-z0-9-]+$/.test(key)) {
      continue;
    }
    if (!["authorization", "content-type", "accept", "user-agent"].includes(key)) {
      continue;
    }
    allowedHeaders[key] = value.slice(0, 500);
  }

  if (!allowedHeaders.accept) {
    allowedHeaders.accept = "application/json, text/plain;q=0.9, */*;q=0.8";
  }
  if (!allowedHeaders["user-agent"]) {
    allowedHeaders["user-agent"] = "ZPagent/1.0";
  }

  return allowedHeaders;
}

function isBlockedNetworkTarget(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (!host) {
    return true;
  }

  if (["localhost", "127.0.0.1", "::1"].includes(host) || host.endsWith(".local")) {
    return true;
  }

  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const parts = host.split(".").map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) {
      return true;
    }
    if (parts[0] === 192 && parts[1] === 168) {
      return true;
    }
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) {
      return true;
    }
  }

  return false;
}

function applyActiveModel(models, preferredId) {
  if (!models.length) {
    return {
      models: [],
      activeModelId: "",
    };
  }

  const byPreferredId = sanitizeNonEmpty(preferredId);
  let activeIndex = models.findIndex((model) => model.id === byPreferredId);
  if (activeIndex < 0) {
    activeIndex = models.findIndex((model) => model.enabled);
  }
  if (activeIndex < 0) {
    activeIndex = 0;
  }

  const nextModels = models.map((model, index) => ({
    ...model,
    enabled: index === activeIndex,
  }));

  return {
    models: nextModels,
    activeModelId: nextModels[activeIndex].id,
  };
}

function getEffectiveSettings() {
  const persistedName = sanitizeNonEmpty(persistedAgentSettings.name);
  const draftModels = Array.isArray(persistedAgentSettings.models) ? persistedAgentSettings.models : [];
  const normalized = applyActiveModel(draftModels, persistedAgentSettings.activeModelId);

  return {
    name: persistedName || defaultAgentSettings.name,
    systemPrompt: sanitizeNonEmpty(persistedAgentSettings.systemPrompt) || defaultAgentSettings.systemPrompt,
    models: normalized.models,
    activeModelId: normalized.activeModelId,
  };
}

function persistSettingsFile(nextSettings) {
  persistedAgentSettings = {
    name: sanitizeNonEmpty(nextSettings.name) || defaultAgentSettings.name,
    systemPrompt: sanitizeNonEmpty(nextSettings.systemPrompt),
    models: Array.isArray(nextSettings.models) ? nextSettings.models : [],
    activeModelId: sanitizeNonEmpty(nextSettings.activeModelId),
  };

  fs.writeFileSync(settingsFilePath, `${JSON.stringify(persistedAgentSettings, null, 2)}\n`, "utf8");
}

function generateModelId() {
  return `model_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString();
      if (body.length > 1_000_000) {
        reject(new Error("Request body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body) {
        return resolve({});
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

async function serveStaticFile(requestPath, res) {
  const safePath = requestPath === "/" ? "/index.html" : requestPath;
  const filePath = path.join(publicDir, safePath);
  const normalized = path.normalize(filePath);

  if (!normalized.startsWith(publicDir)) {
    return sendJson(res, 403, { error: "Forbidden" });
  }

  try {
    const stat = await fsp.stat(normalized);
    if (stat.isDirectory()) {
      return serveStaticFile(path.join(safePath, "index.html"), res);
    }
    const extension = path.extname(normalized).toLowerCase();
    const content = await fsp.readFile(normalized);
    res.writeHead(200, {
      "Content-Type": mimeTypes[extension] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(content);
  } catch {
    sendJson(res, 404, { error: "Not found" });
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function startEventStream(res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
}

function sendEvent(res, eventName, payload) {
  if (res.writableEnded) {
    return;
  }
  res.write(`event: ${eventName}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function endEventStream(res) {
  if (!res.writableEnded) {
    res.end();
  }
}

function isAbortError(error) {
  return error?.name === "AbortError";
}

function loadEnvFile() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) {
    return;
  }

  const file = fs.readFileSync(envPath, "utf8");
  for (const line of file.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }
    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim();
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}
