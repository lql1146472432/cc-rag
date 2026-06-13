import { spawn } from 'child_process'
import * as fs from 'fs/promises'
import * as os from 'os'
import * as path from 'path'
import { ApiError } from '../middleware/errorHandler.js'

export type CodeKnowledgeCollection = {
  name: string
  chunkCount: number
  sourceCount: number
}

export type CodeKnowledgeQueryResult = {
  id: string
  score: number
  content: string
  metadata: Record<string, unknown>
}

type UploadManifestEntry = {
  originalName: string
  relativePath: string
  storedPath: string
}

type PythonJsonResponse<T> = {
  ok: boolean
  error?: string
  data?: T
}

type QueryResponsePayload = {
  results: CodeKnowledgeQueryResult[]
}

type IndexResponsePayload = {
  collection: string
  chunkCount: number
  sourceCount: number
}

type ListCollectionsPayload = {
  collections: CodeKnowledgeCollection[]
}

const PYTHON_SCRIPT_PATH = path.resolve(process.cwd(), 'runtime', 'code_kb_service.py')
const CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
const DEFAULT_DB_DIR = path.join(CONFIG_DIR, 'code-knowledge', 'chroma')
const CHROMA_MARKER_FILES = new Set(['chroma.sqlite3'])

export class CodeKnowledgeBaseService {
  async listCollections(): Promise<CodeKnowledgeCollection[]> {
    if (!(await this.hasIndexedCollections())) {
      return []
    }
    const payload = await this.runPython<ListCollectionsPayload>(['list-collections'])
    return payload.collections
  }

  async indexProjectPath(input: {
    collectionName: string
    sourcePath: string
  }): Promise<IndexResponsePayload> {
    const sourcePath = path.resolve(input.sourcePath)
    const stat = await fs.stat(sourcePath).catch(() => null)
    if (!stat?.isDirectory()) {
      throw ApiError.badRequest(`Code knowledge source path is not a directory: ${sourcePath}`)
    }

    return this.runPython<IndexResponsePayload>([
      'index-path',
      '--collection',
      input.collectionName,
      '--source',
      sourcePath,
    ])
  }

  async indexUploadedFiles(input: {
    collectionName: string
    files: File[]
    manifest: UploadManifestEntry[]
  }): Promise<IndexResponsePayload> {
    if (input.files.length === 0) {
      throw ApiError.badRequest('No uploaded files were provided')
    }

    const uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-haha-code-kb-'))
    try {
      for (let i = 0; i < input.files.length; i += 1) {
        const file = input.files[i]
        const manifest = input.manifest[i]
        if (!manifest) {
          throw ApiError.badRequest('Uploaded file manifest does not match the files payload')
        }

        const safeRelativePath = this.normalizeRelativePath(manifest.relativePath || file.name)
        const targetPath = path.join(uploadRoot, safeRelativePath)
        const normalizedTarget = path.resolve(targetPath)
        if (!normalizedTarget.startsWith(path.resolve(uploadRoot))) {
          throw ApiError.badRequest(`Illegal upload path: ${safeRelativePath}`)
        }

        await fs.mkdir(path.dirname(normalizedTarget), { recursive: true })
        const buffer = Buffer.from(await file.arrayBuffer())
        await fs.writeFile(normalizedTarget, buffer)
      }

      return await this.runPython<IndexResponsePayload>([
        'index-path',
        '--collection',
        input.collectionName,
        '--source',
        uploadRoot,
      ])
    } finally {
      await fs.rm(uploadRoot, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  async deleteCollection(collectionName: string): Promise<void> {
    await this.runPython<Record<string, never>>([
      'delete-collection',
      '--collection',
      collectionName,
    ])
  }

  async getIndexProgress(): Promise<{
    collection: string
    phase: string
    current: number
    total: number
  } | null> {
    const progressPath = path.resolve(DEFAULT_DB_DIR, '.index-progress.json')
    const content = await fs.readFile(progressPath, 'utf-8').catch(() => null)
    if (!content) return null
    try {
      const data = JSON.parse(content) as {
        collection: string
        phase: string
        current: number
        total: number
        updatedAt: number
      }
      // 进度文件超过 10 分钟未更新视为过期
      if (Date.now() - data.updatedAt * 1000 > 10 * 60 * 1000) return null
      return data
    } catch {
      return null
    }
  }

  async query(input: {
    collectionName: string
    query: string
    topK?: number
  }): Promise<CodeKnowledgeQueryResult[]> {
    const payload = await this.runPython<QueryResponsePayload>([
      'query',
      '--collection',
      input.collectionName,
      '--query',
      input.query,
      '--top-k',
      String(input.topK ?? 6),
    ])
    return payload.results
  }

  private async hasIndexedCollections(): Promise<boolean> {
    const dbDir = path.resolve(DEFAULT_DB_DIR)
    const stat = await fs.stat(dbDir).catch(() => null)
    if (!stat?.isDirectory()) return false

    const entries = await fs.readdir(dbDir, { withFileTypes: true }).catch(() => [])
    return entries.some((entry) => entry.isDirectory() || (entry.isFile() && CHROMA_MARKER_FILES.has(entry.name)))
  }

  private async runPython<T>(args: string[]): Promise<T> {
    const pythonBin = process.env.CODE_KB_PYTHON || 'python'
    const commandArgs = [PYTHON_SCRIPT_PATH, '--db-dir', DEFAULT_DB_DIR, ...args]

    return new Promise<T>((resolve, reject) => {
      const proc = spawn(pythonBin, commandArgs, {
        cwd: process.cwd(),
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      const stdoutChunks: Buffer[] = []
      const stderrChunks: Buffer[] = []

      proc.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk))
      proc.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk))

      proc.on('error', (error) => {
        reject(ApiError.internal(`Failed to start local code knowledge service: ${error.message}`))
      })

      proc.on('close', (code) => {
        const stdout = Buffer.concat(stdoutChunks).toString('utf8').trim()
        const stderr = Buffer.concat(stderrChunks).toString('utf8').trim()

        if (code !== 0) {
          reject(ApiError.internal(stderr || stdout || `Local code knowledge service exited with code ${code}`))
          return
        }

        try {
          const parsed = JSON.parse(stdout) as PythonJsonResponse<T>
          if (!parsed.ok || !parsed.data) {
            reject(ApiError.internal(parsed.error || 'Local code knowledge service returned an invalid response'))
            return
          }
          resolve(parsed.data)
        } catch (error) {
          reject(
            ApiError.internal(
              `Local code knowledge service returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
            ),
          )
        }
      })
    })
  }

  private normalizeRelativePath(value: string): string {
    const normalized = value.replace(/\\/g, '/').replace(/^\/+/, '')
    const parts = normalized.split('/').filter(Boolean)
    if (parts.length === 0) {
      throw ApiError.badRequest('Uploaded file path is empty')
    }
    if (parts.some((part) => part === '.' || part === '..')) {
      throw ApiError.badRequest(`Uploaded file path escapes the upload root: ${value}`)
    }
    return parts.join(path.sep)
  }
}

export const codeKnowledgeBaseService = new CodeKnowledgeBaseService()
