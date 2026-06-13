# CC RAG

<p align="center">
  <img src="docs/images/app-icon.png" alt="CC RAG" width="240">
</p>

<div align="center">
CC RAG 基于 2026-03-31 从 Anthropic npm registry 泄露的 Claude Code 源码修复而来，现在主要是一个**桌面端 Claude Code 工作台**：把会话、代码知识库、多项目、分支 / Worktree、右侧代码改动、代码 Diff、权限审批、模型提供商、Computer Use、H5 远程访问、IM 接入和定时任务集中到一个 macOS / Windows / Linux APP 里。

# 环境

python:3.10+
本地需要装向量数据库

# 启动流程

## 目标

本项目的代码知识库 RAG 依赖本地 Python embedding 模型。

启动时需要满足这两个条件：

1. `CODE_KB_PYTHON` 指向 `conda` 环境 `tuling-study` 里的 `python.exe`
2. `CODE_KB_EMBED_MODEL` 由用户自己配置为本地 embedding 模型目录

不要使用 `conda run -n tuling-study bun run ...` 直接启动 Bun 服务。
在当前 Windows 环境下，这种方式可能触发 `conda` 控制台编码异常，导致服务启动失败。

## 当前机器已验证的 Python

```text
D:\Users\75471\anaconda3\envs\tuling-study\python.exe
```

## 启动后端

先进入项目根目录：

```powershell
cd \cc-rag
```

然后启动后端服务：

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

## 启动前端

另开一个 PowerShell 窗口：

```powershell
cd \cc-rag\desktop
bun run dev
```

启动后访问：

```text
http://localhost:1420/
```

## 验证 Python 是否正确

执行：

```powershell
& 'D:\Users\75471\anaconda3\envs\tuling-study\python.exe' -c "import sys; print(sys.executable)"
```

期望输出：

```text
D:\Users\75471\anaconda3\envs\tuling-study\python.exe
```

## 验证模型目录是否正确

把下面命令里的路径替换成你自己的模型目录：

```powershell
$env:CODE_KB_EMBED_MODEL='你的本地 embedding 模型目录'
& 'D:\Users\75471\anaconda3\envs\tuling-study\python.exe' runtime/code_kb_service.py --db-dir "$env:USERPROFILE\.claude\code-knowledge\chroma" list-collections
```

如果配置正常，会返回类似：

```json
{"ok": true, "data": {"collections": []}}
```

## 最小启动命令

如果你只关心代码知识库能跑起来，最小必需命令就是：

```powershell
cd \cc-rag
$env:CODE_KB_PYTHON='D:\Users\75471\anaconda3\envs\tuling-study\python.exe'
$env:CODE_KB_EMBED_MODEL='你的本地 embedding 模型目录'
bun run src/server/index.ts
```

---

## Disclaimer

本仓库基于 2026-03-31 从 Anthropic npm registry 泄露的 Claude Code 源码。所有原始源码版权归 [Anthropic](https://www.anthropic.com) 所有。仅供学习和研究用途。
