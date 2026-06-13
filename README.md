# CC RAG

<p align="center">
  <img src="img/app-icon.png" alt="CC RAG" width="240">
</p>

<div align="center">
  <strong>桌面端 Claude Code 工作台 + 本地代码知识库 RAG</strong>
</div>
CC RAG 基于 2026-03-31 从 Anthropic npm registry 泄露的 Claude Code 源码修复而来，现在主要是一个**桌面端 Claude Code 工作台**：把会话、代码知识库、多项目、分支 / Worktree、右侧代码改动、代码 Diff、权限审批、模型提供商、Computer Use、H5 远程访问、IM 接入和定时任务集中到一个 macOS / Windows / Linux APP 里。

## 功能概览

- 桌面端 Claude Code 工作台
- 本地代码知识库 RAG
- 多项目、多分支 / Worktree 管理
- 代码改动与 Diff 查看
- 权限审批与模型提供商配置
- Computer Use、H5 远程访问、IM 接入、定时任务等能力

## 软件截图

| 截图 1 | 截图 2 |
| --- | --- |
| ![软件截图 1](img/1.png) | ![软件截图 2](img/2.png) |

| 截图 3 | 截图 4 |
| --- | --- |
| ![软件截图 3](img/3.png) | ![软件截图 4](img/4.png) |

## 环境要求

启动主项目通常需要准备：

- [Bun](https://bun.sh/)：用于安装依赖和运行前后端脚本
- Node.js：建议安装 LTS 版本，部分构建/工具链会用到 Node
- Python 3.10+
- 本地向量数据库 / Chroma 运行环境
- 本地 embedding 模型目录

代码知识库 RAG 依赖本地 Python embedding 模型，启动后端前需要配置：

1. `CODE_KB_PYTHON`：指向可用 Python，例如当前机器验证过的 conda 环境 `tuling-study` 里的 `python.exe`
2. `CODE_KB_EMBED_MODEL`：指向你自己的本地 embedding 模型目录

当前机器已验证的 Python：

```text
D:\Users\75471\anaconda3\envs\tuling-study\python.exe
```

> 注意：不要使用 `conda run -n tuling-study bun run ...` 直接启动 Bun 服务。在当前 Windows 环境下，这种方式可能触发 `conda` 控制台编码异常，导致服务启动失败。

## 快速启动

以下命令以 Windows PowerShell 为例。

### 1. 克隆并进入项目

```powershell
cd E:\ai_soft\cc\cc-haha-main\2\cc-rag
```

如果你的项目在其他目录，请替换成自己的实际路径。

### 2. 安装后端 / 根目录依赖

后端服务和 Claude Code 本体相关依赖在项目根目录安装：

```powershell
bun install
```

### 3. 安装前端依赖

前端桌面工作台在 `desktop` 目录：

```powershell
cd desktop
bun install
```

安装完成后回到项目根目录，方便启动后端：

```powershell
cd ..
```

## 启动后端

在项目根目录执行：

```powershell
$env:SERVER_PORT='3456'
$env:CODE_KB_PYTHON='D:\Users\75471\anaconda3\envs\tuling-study\python.exe'
$env:CODE_KB_EMBED_MODEL='你的本地 embedding 模型目录'
bun run src/server/index.ts
```

示例：

```powershell
$env:SERVER_PORT='3456'
$env:CODE_KB_PYTHON='D:\Users\75471\anaconda3\envs\tuling-study\python.exe'
$env:CODE_KB_EMBED_MODEL='D:\LLM\Local_model\maidalun\bce-embedding-base_v1'
bun run src/server/index.ts
```

后端默认端口示例为：

```text
http://localhost:3456/
```

## 启动前端

另开一个 PowerShell 窗口，进入前端目录：

```powershell
cd E:\ai_soft\cc\cc-haha-main\2\cc-rag\desktop
bun run dev
```

启动后访问：

```text
http://localhost:1420/
```

## 最小启动命令

如果依赖已经安装过，只想快速启动项目，可以按下面两个窗口分别执行。

### 窗口 1：后端

```powershell
cd E:\ai_soft\cc\cc-haha-main\2\cc-rag
$env:SERVER_PORT='3456'
$env:CODE_KB_PYTHON='D:\Users\75471\anaconda3\envs\tuling-study\python.exe'
$env:CODE_KB_EMBED_MODEL='你的本地 embedding 模型目录'
bun run src/server/index.ts
```

### 窗口 2：前端

```powershell
cd E:\ai_soft\cc\cc-haha-main\2\cc-rag\desktop
bun run dev
```

## 验证环境

### 验证 Python 是否正确

```powershell
& 'D:\Users\75471\anaconda3\envs\tuling-study\python.exe' -c "import sys; print(sys.executable)"
```

期望输出类似：

```text
D:\Users\75471\anaconda3\envs\tuling-study\python.exe
```

### 验证模型目录是否正确

把下面命令里的路径替换成你自己的模型目录：

```powershell
cd E:\ai_soft\cc\cc-haha-main\2\cc-rag
$env:CODE_KB_EMBED_MODEL='你的本地 embedding 模型目录'
& 'D:\Users\75471\anaconda3\envs\tuling-study\python.exe' runtime/code_kb_service.py --db-dir "$env:USERPROFILE\.claude\code-knowledge\chroma" list-collections
```

如果配置正常，会返回类似：

```json
{"ok": true, "data": {"collections": []}}
```

## 常用脚本

### 根目录

```powershell
bun install                    # 安装根目录依赖
bun run src/server/index.ts     # 启动后端服务
bun run start                   # 启动 cc-haha CLI
bun run check:server            # 运行后端相关检查
bun run check:desktop           # 运行桌面端检查
```

### 前端 desktop

```powershell
cd desktop
bun install                    # 安装前端依赖
bun run dev                    # 启动前端开发服务
bun run build                  # 构建前端
bun run electron:dev           # 启动 Electron 开发模式
bun run test                   # 运行前端测试
bun run lint                   # TypeScript 类型检查
```

### IM 适配器 adapters（可选）

主项目前后端启动不依赖该目录。只有需要 Telegram、飞书、企业微信、钉钉、WhatsApp 等 IM 接入时才需要安装和启动：

```powershell
cd adapters
bun install
bun run telegram
bun run feishu
bun run wechat
bun run dingtalk
bun run whatsapp
```

## 常见问题

### 1. 已安装 Node.js，还需要 Bun 吗？

需要。本项目脚本主要使用 `bun run` 和 `bun install`，建议优先使用 Bun 安装依赖和启动服务。

### 2. 后端启动时报 Python 或 embedding 模型错误怎么办？

重点检查：

- `CODE_KB_PYTHON` 是否指向真实存在的 `python.exe`
- `CODE_KB_EMBED_MODEL` 是否指向真实存在的本地模型目录
- 当前 Python 环境是否已安装代码知识库服务需要的 Python 包
- Chroma / 向量数据库目录是否可访问

### 3. 前端页面打不开怎么办？

确认：

- 已在 `desktop` 目录执行 `bun install`
- `bun run dev` 没有报错
- 浏览器访问的是 `http://localhost:1420/`
- 后端服务已在另一个窗口启动

---

## Disclaimer

本仓库基于 2026-03-31 从 Anthropic npm registry 泄露的 Claude Code 源码。所有原始源码版权归 [Anthropic](https://www.anthropic.com) 所有。仅供学习和研究用途。
