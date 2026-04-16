# ZPagent

一个从零搭建的本地智能体项目，界面风格接近 ChatGPT / Claude，但视觉更偏高冲击产品化风格，后端带最小可用的 agent 循环和工具调用能力。

## 已实现

- 类似聊天助手的 Web UI
- 自定义系统提示词
- OpenAI 兼容接口接入
- 基础 agent 工具调用
- 读取当前工作区文件
- 简单数学计算
- 时间查询

## 启动

1. 直接启动

```powershell
npm run dev
```

2. 打开浏览器

```text
http://localhost:3000
```

3. 进入页面后，在左侧“模型配置”里填写接口信息并保存

- 接口地址，例如 `https://api.openai.com/v1`
- 模型名称，例如 `gpt-4.1-mini`
- API Key

4. 如果你更喜欢文件配置，也可以继续使用 `.env`

```powershell
Copy-Item .env.example .env
```

5. 编辑 `.env`

```env
PORT=3000
LLM_BASE_URL=https://api.openai.com/v1
LLM_API_KEY=your_api_key_here
LLM_MODEL=gpt-4.1-mini
AGENT_NAME=ZPagent
```

## 可扩展方向

- 加入流式输出
- 增加长期记忆和会话存储
- 支持联网搜索工具
- 增加多 agent 协作
- 接入代码执行沙箱
