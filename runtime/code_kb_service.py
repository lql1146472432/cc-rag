#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
本地代码知识库服务。

设计目标：
1. 只在本地运行，不调用任何外部公共 API。
2. 使用 LlamaIndex 负责文档/节点/检索编排。
3. 使用 ChromaDB PersistentClient 做持久化向量存储。
4. 优先按代码结构切分：函数 / 类 / 导出块；兜底为按行窗口切分。

运行要求：
- Python 3.10+
- 已在本地私有环境安装依赖与 embedding 模型
- 通过环境变量 CODE_KB_EMBED_MODEL 指向本地 HuggingFace embedding 模型目录
"""

from __future__ import annotations

import argparse
import ast
import io
import json
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Iterable, List, Sequence, Tuple


def emit_ok(data: Dict) -> None:
    sys.stdout.buffer.write((json.dumps({"ok": True, "data": data}, ensure_ascii=False) + "\n").encode("utf-8"))


def emit_error(message: str, exit_code: int = 1) -> None:
    sys.stdout.buffer.write((json.dumps({"ok": False, "error": message}, ensure_ascii=False) + "\n").encode("utf-8"))
    raise SystemExit(exit_code)


if sys.version_info < (3, 10):
    emit_error("Python 3.10+ is required for the local LlamaIndex code knowledge service.")

try:
    import chromadb
    from chromadb.config import Settings
except Exception as exc:  # pragma: no cover - runtime dependency failure
    emit_error(f"Failed to import local code knowledge dependencies: {exc}")


PROGRESS_FILE_NAME = ".index-progress.json"


def write_progress(db_dir: str, collection_name: str, phase: str, current: int, total: int) -> None:
    progress_path = Path(db_dir) / PROGRESS_FILE_NAME
    payload = {
        "collection": collection_name,
        "phase": phase,
        "current": current,
        "total": total,
        "updatedAt": __import__("time").time(),
    }
    try:
        progress_path.parent.mkdir(parents=True, exist_ok=True)
        progress_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass


def clear_progress(db_dir: str) -> None:
    progress_path = Path(db_dir) / PROGRESS_FILE_NAME
    try:
        progress_path.unlink(missing_ok=True)
    except Exception:
        pass


def read_progress(db_dir: str) -> Dict:
    progress_path = Path(db_dir) / PROGRESS_FILE_NAME
    if not progress_path.exists():
        return {"progress": None}
    try:
        data = json.loads(progress_path.read_text(encoding="utf-8"))
        return {"progress": data}
    except Exception:
        return {"progress": None}


SUPPORTED_EXTENSIONS = {
    ".py",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".java",
    ".go",
    ".rs",
    ".cpp",
    ".cc",
    ".cxx",
    ".c",
    ".h",
    ".hpp",
    ".cs",
    ".php",
    ".rb",
    ".kt",
    ".swift",
    ".sql",
    ".sh",
    ".yaml",
    ".yml",
    ".json",
    ".toml",
    ".md",
}

IGNORED_DIR_NAMES = {
    ".git",
    ".idea",
    ".vscode",
    "node_modules",
    "dist",
    "build",
    "coverage",
    "__pycache__",
    ".next",
    ".nuxt",
    "target",
    "out",
}


@dataclass
class Chunk:
    text: str
    metadata: Dict[str, object]


def require_embed_model() -> str:
    model_path = os.environ.get("CODE_KB_EMBED_MODEL", "").strip()
    if not model_path:
      emit_error("CODE_KB_EMBED_MODEL is required and must point to a local embedding model directory.")
    if not Path(model_path).exists():
      emit_error(f"Local embedding model does not exist: {model_path}")
    return model_path


def import_llama_index_components():
    try:
        from llama_index.core import StorageContext, VectorStoreIndex
        from llama_index.core.schema import TextNode
        from llama_index.embeddings.huggingface import HuggingFaceEmbedding
        from llama_index.vector_stores.chroma import ChromaVectorStore
    except Exception as exc:  # pragma: no cover - runtime dependency failure
        emit_error(f"Failed to import local code knowledge dependencies: {exc}")

    return {
        "StorageContext": StorageContext,
        "VectorStoreIndex": VectorStoreIndex,
        "TextNode": TextNode,
        "HuggingFaceEmbedding": HuggingFaceEmbedding,
        "ChromaVectorStore": ChromaVectorStore,
    }


def build_embedding_model():
    model_path = require_embed_model()
    components = import_llama_index_components()
    HuggingFaceEmbedding = components["HuggingFaceEmbedding"]
    return HuggingFaceEmbedding(
        model_name=model_path,
        trust_remote_code=False,
        embed_batch_size=16,
    )


def create_client(db_dir: str):
    Path(db_dir).mkdir(parents=True, exist_ok=True)
    return chromadb.PersistentClient(path=db_dir, settings=Settings(anonymized_telemetry=False))


def list_code_files(root: Path) -> List[Path]:
    results: List[Path] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [name for name in dirnames if name not in IGNORED_DIR_NAMES]
        for filename in filenames:
            file_path = Path(dirpath) / filename
            if file_path.suffix.lower() not in SUPPORTED_EXTENSIONS:
                continue
            results.append(file_path)
    return results


def strip_comments_python(code: str) -> str:
    lines: List[str] = []
    try:
        import tokenize

        stream = io.StringIO(code)
        for token in tokenize.generate_tokens(stream.readline):
            token_type = token.type
            token_string = token.string
            if token_type == tokenize.COMMENT:
                continue
            lines.append(token_string)
        return "".join(lines)
    except Exception:
        return code


def strip_comments_generic(code: str) -> str:
    code = re.sub(r"/\*.*?\*/", "", code, flags=re.S)
    code = re.sub(r"(?m)^\s*//.*?$", "", code)
    code = re.sub(r"(?m)^\s*#(?!include).*?$", "", code)
    return code


def preprocess_code(file_path: Path, text: str) -> str:
    if file_path.suffix.lower() == ".py":
        return strip_comments_python(text)
    return strip_comments_generic(text)


def chunk_python(file_path: Path, text: str) -> List[Chunk]:
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return chunk_by_lines(file_path, text)

    lines = text.splitlines()
    chunks: List[Chunk] = []

    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            start = getattr(node, "lineno", 1)
            end = getattr(node, "end_lineno", start)
            snippet = "\n".join(lines[start - 1:end]).strip()
            if not snippet:
                continue
            node_type = "class" if isinstance(node, ast.ClassDef) else "function"
            chunks.append(
                Chunk(
                    text=snippet,
                    metadata={
                        "path": str(file_path),
                        "language": "python",
                        "symbol": getattr(node, "name", "anonymous"),
                        "node_type": node_type,
                        "start_line": start,
                        "end_line": end,
                    },
                )
            )

    if chunks:
        return chunks
    return chunk_by_lines(file_path, text)


def chunk_jsts_like(file_path: Path, text: str) -> List[Chunk]:
    pattern = re.compile(
        r"(?m)^(export\s+)?(async\s+)?(function|class|interface|type)\s+([A-Za-z0-9_]+).*?$"
        r"|(?m)^(const|let|var)\s+([A-Za-z0-9_]+)\s*=\s*(async\s*)?\([^)]*\)\s*=>",
    )

    matches = list(pattern.finditer(text))
    if not matches:
        return chunk_by_lines(file_path, text)

    lines = text.splitlines()
    chunks: List[Chunk] = []

    for index, match in enumerate(matches):
        start_offset = match.start()
        end_offset = matches[index + 1].start() if index + 1 < len(matches) else len(text)
        snippet = text[start_offset:end_offset].strip()
        if not snippet:
            continue
        start_line = text[:start_offset].count("\n") + 1
        end_line = start_line + snippet.count("\n")
        symbol = next((group for group in match.groups()[3:] if group), "anonymous")
        chunks.append(
            Chunk(
                text=snippet,
                metadata={
                    "path": str(file_path),
                    "language": detect_language(file_path),
                    "symbol": symbol,
                    "node_type": "symbol",
                    "start_line": start_line,
                    "end_line": end_line,
                },
            )
        )

    if chunks:
        return chunks
    return chunk_by_lines(file_path, "\n".join(lines))


def chunk_by_lines(file_path: Path, text: str, max_lines: int = 120, overlap: int = 20) -> List[Chunk]:
    lines = text.splitlines()
    if not lines:
        return []

    chunks: List[Chunk] = []
    step = max(1, max_lines - overlap)
    for start in range(0, len(lines), step):
        end = min(len(lines), start + max_lines)
        snippet = "\n".join(lines[start:end]).strip()
        if not snippet:
            continue
        chunks.append(
            Chunk(
                text=snippet,
                metadata={
                    "path": str(file_path),
                    "language": detect_language(file_path),
                    "symbol": file_path.stem,
                    "node_type": "window",
                    "start_line": start + 1,
                    "end_line": end,
                },
            )
        )
        if end >= len(lines):
            break
    return chunks


def detect_language(file_path: Path) -> str:
    suffix = file_path.suffix.lower()
    mapping = {
        ".py": "python",
        ".ts": "typescript",
        ".tsx": "tsx",
        ".js": "javascript",
        ".jsx": "jsx",
        ".java": "java",
        ".go": "go",
        ".rs": "rust",
        ".cpp": "cpp",
        ".c": "c",
        ".cs": "csharp",
        ".php": "php",
        ".rb": "ruby",
        ".kt": "kotlin",
        ".swift": "swift",
        ".sql": "sql",
        ".json": "json",
        ".yaml": "yaml",
        ".yml": "yaml",
        ".toml": "toml",
        ".md": "markdown",
        ".sh": "shell",
    }
    return mapping.get(suffix, suffix.lstrip(".") or "text")


def build_chunks(file_path: Path, text: str) -> List[Chunk]:
    language = detect_language(file_path)
    if language == "python":
        return chunk_python(file_path, text)
    if language in {"typescript", "tsx", "javascript", "jsx"}:
        return chunk_jsts_like(file_path, text)
    return chunk_by_lines(file_path, text)


def read_chunks_from_source(root: Path) -> List[Chunk]:
    chunks: List[Chunk] = []
    for file_path in list_code_files(root):
        try:
            raw = file_path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            try:
                raw = file_path.read_text(encoding="utf-8-sig")
            except Exception:
                continue
        except Exception:
            continue

        processed = preprocess_code(file_path, raw)
        file_chunks = build_chunks(file_path, processed)
        for chunk in file_chunks:
            chunk.metadata["source_root"] = str(root)
        chunks.extend(file_chunks)
    return chunks


def rebuild_collection(db_dir: str, collection_name: str, source_dir: str) -> Dict:
    source_root = Path(source_dir).resolve()
    if not source_root.exists() or not source_root.is_dir():
        emit_error(f"Code knowledge source directory does not exist: {source_dir}")

    write_progress(db_dir, collection_name, "reading_files", 0, 0)
    all_chunks = read_chunks_from_source(source_root)
    if not all_chunks:
        clear_progress(db_dir)
        emit_error("No supported code files were found to index.")

    client = create_client(db_dir)
    existing_names = {item.name for item in client.list_collections()}
    if collection_name in existing_names:
        client.delete_collection(collection_name)

    write_progress(db_dir, collection_name, "loading_model", 0, len(all_chunks))
    components = import_llama_index_components()
    ChromaVectorStore = components["ChromaVectorStore"]
    StorageContext = components["StorageContext"]
    TextNode = components["TextNode"]
    VectorStoreIndex = components["VectorStoreIndex"]
    collection = client.get_or_create_collection(name=collection_name)
    vector_store = ChromaVectorStore(chroma_collection=collection)
    storage_context = StorageContext.from_defaults(vector_store=vector_store)

    embedding_model = build_embedding_model()

    write_progress(db_dir, collection_name, "building_nodes", 0, len(all_chunks))
    nodes = []
    for index, chunk in enumerate(all_chunks):
        node = TextNode(
            id_=f"{collection_name}-{index}",
            text=chunk.text,
            metadata=chunk.metadata,
        )
        nodes.append(node)
        if (index + 1) % 50 == 0 or index + 1 == len(all_chunks):
            write_progress(db_dir, collection_name, "building_nodes", index + 1, len(all_chunks))

    write_progress(db_dir, collection_name, "embedding", 0, len(all_chunks))
    VectorStoreIndex(
        nodes=nodes,
        storage_context=storage_context,
        embed_model=embedding_model,
    )

    unique_sources = {str(chunk.metadata.get("path", "")) for chunk in all_chunks}
    clear_progress(db_dir)
    return {
        "collection": collection_name,
        "chunkCount": len(all_chunks),
        "sourceCount": len(unique_sources),
    }


def query_collection(db_dir: str, collection_name: str, query: str, top_k: int) -> Dict:
    client = create_client(db_dir)
    try:
        collection = client.get_collection(collection_name)
    except Exception:
        emit_error(f"Code knowledge collection does not exist: {collection_name}")
    components = import_llama_index_components()
    ChromaVectorStore = components["ChromaVectorStore"]
    StorageContext = components["StorageContext"]
    VectorStoreIndex = components["VectorStoreIndex"]
    vector_store = ChromaVectorStore(chroma_collection=collection)
    storage_context = StorageContext.from_defaults(vector_store=vector_store)
    embedding_model = build_embedding_model()
    index = VectorStoreIndex.from_vector_store(
        vector_store=vector_store,
        storage_context=storage_context,
        embed_model=embedding_model,
    )
    retriever = index.as_retriever(similarity_top_k=top_k)
    nodes = retriever.retrieve(query)

    results = []
    for item in nodes:
        metadata = dict(item.metadata or {})
        score = float(item.score) if item.score is not None else 0.0
        results.append(
            {
                "id": item.node.node_id,
                "score": score,
                "content": item.text,
                "metadata": metadata,
            }
        )

    return {"results": results}


def delete_collection(db_dir: str, collection_name: str) -> Dict:
    client = create_client(db_dir)
    existing_names = {item.name for item in client.list_collections()}
    if collection_name in existing_names:
        client.delete_collection(collection_name)
    return {"deleted": collection_name}


def list_collections(db_dir: str) -> Dict:
    client = create_client(db_dir)
    collections = []
    for collection in client.list_collections():
        chroma_collection = client.get_collection(collection.name)
        count = chroma_collection.count()
        sources = chroma_collection.get(include=["metadatas"])
        metadata_list = sources.get("metadatas", []) if isinstance(sources, dict) else []
        unique_sources = set()
        for metadata in metadata_list:
            if isinstance(metadata, dict) and metadata.get("path"):
                unique_sources.add(str(metadata["path"]))
        collections.append(
            {
                "name": collection.name,
                "chunkCount": int(count),
                "sourceCount": len(unique_sources),
            }
        )
    return {"collections": collections}


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Local code knowledge service")
    parser.add_argument("--db-dir", required=True, help="Persistent ChromaDB directory")
    subparsers = parser.add_subparsers(dest="command", required=True)

    index_parser = subparsers.add_parser("index-path", help="Index a local source directory")
    index_parser.add_argument("--collection", required=True, help="Target collection name")
    index_parser.add_argument("--source", required=True, help="Source directory path")

    query_parser = subparsers.add_parser("query", help="Query a code collection")
    query_parser.add_argument("--collection", required=True, help="Target collection name")
    query_parser.add_argument("--query", required=True, help="Search query")
    query_parser.add_argument("--top-k", type=int, default=6, help="Top K results")

    subparsers.add_parser("list-collections", help="List indexed collections")

    delete_parser = subparsers.add_parser("delete-collection", help="Delete a collection")
    delete_parser.add_argument("--collection", required=True, help="Collection name to delete")

    subparsers.add_parser("index-progress", help="Query current indexing progress")
    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()

    if args.command == "index-path":
        emit_ok(rebuild_collection(args.db_dir, args.collection, args.source))
        return

    if args.command == "query":
        emit_ok(query_collection(args.db_dir, args.collection, args.query, args.top_k))
        return

    if args.command == "list-collections":
        emit_ok(list_collections(args.db_dir))
        return

    if args.command == "delete-collection":
        emit_ok(delete_collection(args.db_dir, args.collection))
        return

    if args.command == "index-progress":
        emit_ok(read_progress(args.db_dir))
        return

    emit_error(f"Unknown command: {args.command}")


if __name__ == "__main__":
    main()
