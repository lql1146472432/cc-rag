import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, CheckCircle, Copy, Database, Search, Trash2 } from 'lucide-react'
import { codeKnowledgeApi, type CodeKnowledgeQueryItem } from '../api/codeKnowledge'
import { useTranslation } from '../i18n'
import { Button } from '../components/shared/Button'
import { getDesktopHost } from '../lib/desktopHost'
import { readLastCodeKnowledgeIndexResult, writeLastCodeKnowledgeIndexResult, type CodeKnowledgeLastIndexResult } from '../lib/codeKnowledgeUiState'
import { copyTextToClipboard } from '../components/chat/clipboard'
import { useChatStore } from '../stores/chatStore'
import { useTabStore } from '../stores/tabStore'

const desktopHost = getDesktopHost()
const canUseNativeDialogs = desktopHost.capabilities.dialogs

type CollectionSummary = {
  name: string
  chunkCount: number
  sourceCount: number
}

function isTimeoutError(error: unknown): error is Error {
  return error instanceof Error && /timed out/i.test(error.message)
}

export function CodeKnowledge() {
  const t = useTranslation()
  const queueComposerPrefill = useChatStore((s) => s.queueComposerPrefill)
  const tabs = useTabStore((s) => s.tabs)
  const activeTabId = useTabStore((s) => s.activeTabId)
  const [collections, setCollections] = useState<CollectionSummary[]>([])
  const [selectedCollection, setSelectedCollection] = useState('')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<CodeKnowledgeQueryItem[]>([])
  const [isLoadingCollections, setIsLoadingCollections] = useState(true)
  const [isSearching, setIsSearching] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadPhaseLabel, setUploadPhaseLabel] = useState<string | null>(null)
  const [copiedResultId, setCopiedResultId] = useState<string | null>(null)
  const [insertedResultId, setInsertedResultId] = useState<string | null>(null)
  const [deletingCollection, setDeletingCollection] = useState<string | null>(null)
  const [uploadSuccessResult, setUploadSuccessResult] = useState<{ collection: string; chunkCount: number; sourceCount: number } | null>(null)
  const [indexProgress, setIndexProgress] = useState<{ collection: string; phase: string; current: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lastIndexResult, setLastIndexResult] = useState<CodeKnowledgeLastIndexResult | null>(() => readLastCodeKnowledgeIndexResult())
  const uploadInputRef = useRef<HTMLInputElement | null>(null)
  const progressPollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const loadCollections = useCallback(async () => {
    setIsLoadingCollections(true)
    setError(null)
    try {
      const response = await codeKnowledgeApi.listCollections()
      setCollections(response.collections)
      setSelectedCollection((current) => {
        if (current && response.collections.some((collection) => collection.name === current)) {
          return current
        }
        return response.collections[0]?.name ?? ''
      })
    } catch (loadError) {
      setError(
        isTimeoutError(loadError)
          ? t('codeKnowledge.loadTimedOut')
          : loadError instanceof Error
            ? loadError.message
            : t('codeKnowledge.loadFailed'),
      )
    } finally {
      setIsLoadingCollections(false)
    }
  }, [t])

  useEffect(() => {
    void loadCollections()
  }, [loadCollections])

  const selectedSummary = useMemo(
    () => collections.find((collection) => collection.name === selectedCollection) ?? null,
    [collections, selectedCollection],
  )

  const targetChatSessionId = useMemo(() => {
    if (activeTabId && tabs.some((tab) => tab.sessionId === activeTabId && tab.type === 'session')) {
      return activeTabId
    }
    return tabs.find((tab) => tab.type === 'session')?.sessionId ?? null
  }, [activeTabId, tabs])

  const resetUploadProgress = useCallback(() => {
    window.setTimeout(() => {
      setUploadProgress(0)
      setUploadPhaseLabel(null)
    }, 600)
  }, [])

  const startProgressPolling = useCallback(() => {
    if (progressPollRef.current) return
    progressPollRef.current = setInterval(async () => {
      try {
        const response = await codeKnowledgeApi.getIndexProgress()
        setIndexProgress(response.progress)
      } catch {
        // 忽略轮询错误
      }
    }, 2000)
  }, [])

  const stopProgressPolling = useCallback(() => {
    if (progressPollRef.current) {
      clearInterval(progressPollRef.current)
      progressPollRef.current = null
    }
    setIndexProgress(null)
  }, [])

  const runQuery = useCallback(async () => {
    if (!selectedCollection || !query.trim()) return
    setIsSearching(true)
    setError(null)
    try {
      const response = await codeKnowledgeApi.query({
        collectionName: selectedCollection,
        query: query.trim(),
        topK: 6,
      })
      setResults(response.results)
    } catch (searchError) {
      setError(
        isTimeoutError(searchError)
          ? t('codeKnowledge.searchTimedOut')
          : searchError instanceof Error
            ? searchError.message
            : t('codeKnowledge.searchFailed'),
      )
      setResults([])
    } finally {
      setIsSearching(false)
    }
  }, [query, selectedCollection, t])

  const persistUploadResult = useCallback(async (result: { collection: string; chunkCount: number; sourceCount: number }) => {
    writeLastCodeKnowledgeIndexResult(result)
    setLastIndexResult({
      ...result,
      timestamp: Date.now(),
    })
    setUploadSuccessResult(result)
    await loadCollections()
    setSelectedCollection(result.collection)
    window.setTimeout(() => {
      setUploadSuccessResult(null)
    }, 8000)
  }, [loadCollections])

  const handleUploadFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return
    setIsUploading(true)
    setUploadProgress(0)
    setUploadPhaseLabel(t('codeKnowledge.uploadPreparing'))
    setError(null)
    startProgressPolling()
    try {
      const result = await codeKnowledgeApi.uploadFiles(files, {
        onProgress: ({ percent }) => {
          setUploadProgress(percent)
          setUploadPhaseLabel(t('codeKnowledge.uploadingProgress', { percent }))
        },
      })
      setUploadProgress(100)
      setUploadPhaseLabel(t('codeKnowledge.uploadProcessing'))
      await persistUploadResult(result)
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : t('codeKnowledge.uploadFailed'))
    } finally {
      stopProgressPolling()
      setIsUploading(false)
      resetUploadProgress()
    }
  }, [persistUploadResult, resetUploadProgress, startProgressPolling, stopProgressPolling, t])

  const chooseDirectory = useCallback(async () => {
    if (canUseNativeDialogs) {
      try {
        const selected = await desktopHost.dialogs.open({
          directory: true,
          multiple: false,
          title: t('sidebar.codeKnowledgeUpload'),
        })
        if (typeof selected === 'string' && selected.trim()) {
          setIsUploading(true)
          setUploadProgress(15)
          setUploadPhaseLabel(t('codeKnowledge.uploadPreparing'))
          setError(null)
          const normalized = selected.replace(/\\/g, '/').replace(/\/+$/, '')
          const collectionName = normalized.split('/').filter(Boolean).pop() || 'code-knowledge'
          setUploadProgress(60)
          setUploadPhaseLabel(t('codeKnowledge.uploadProcessing'))
          startProgressPolling()
          const result = await codeKnowledgeApi.indexPath({ collectionName, sourcePath: selected })
          setUploadProgress(100)
          stopProgressPolling()
          await persistUploadResult(result)
          return
        }
      } catch (uploadError) {
        setError(uploadError instanceof Error ? uploadError.message : t('codeKnowledge.uploadFailed'))
      } finally {
        stopProgressPolling()
        setIsUploading(false)
        resetUploadProgress()
      }
      return
    }

    uploadInputRef.current?.click()
  }, [persistUploadResult, resetUploadProgress, startProgressPolling, stopProgressPolling, t])

  const buildSnippetText = useCallback((item: CodeKnowledgeQueryItem) => {
    const path = typeof item.metadata.path === 'string' ? item.metadata.path : t('codeKnowledge.unknownPath')
    const startLine = typeof item.metadata.start_line === 'number' ? item.metadata.start_line : null
    const endLine = typeof item.metadata.end_line === 'number' ? item.metadata.end_line : null
    const suffix = startLine !== null && endLine !== null ? `:${startLine}-${endLine}` : ''
    return `Path: ${path}${suffix}\n\n${item.content}`.trim()
  }, [t])

  const handleCopySnippet = useCallback(async (item: CodeKnowledgeQueryItem) => {
    const copied = await copyTextToClipboard(buildSnippetText(item))
    if (!copied) {
      setError(t('codeKnowledge.copyFailed'))
      return
    }
    setCopiedResultId(item.id)
    window.setTimeout(() => {
      setCopiedResultId((current) => current === item.id ? null : current)
    }, 1800)
  }, [buildSnippetText, t])

  const handleInsertIntoChat = useCallback((item: CodeKnowledgeQueryItem) => {
    if (!targetChatSessionId) {
      setError(t('codeKnowledge.noChatTarget'))
      return
    }
    queueComposerPrefill(targetChatSessionId, {
      text: `${buildSnippetText(item)}\n\n`,
      mode: 'append',
    })
    setInsertedResultId(item.id)
    window.setTimeout(() => {
      setInsertedResultId((current) => current === item.id ? null : current)
    }, 1800)
  }, [buildSnippetText, queueComposerPrefill, targetChatSessionId, t])

  const handleDeleteCollection = useCallback(async (collectionName: string) => {
    if (!window.confirm(t('codeKnowledge.deleteConfirmBody', { name: collectionName }))) return
    setDeletingCollection(collectionName)
    setError(null)
    try {
      await codeKnowledgeApi.deleteCollection(collectionName)
      await loadCollections()
      setSelectedCollection((current) => {
        if (current === collectionName) {
          return collections.find((c) => c.name !== collectionName)?.name ?? ''
        }
        return current
      })
      setResults([])
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : t('codeKnowledge.deleteFailed'))
    } finally {
      setDeletingCollection(null)
    }
  }, [collections, loadCollections, t])

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="px-10 py-8">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">{t('codeKnowledge.title')}</h1>
            <p className="mt-1 text-sm text-[var(--color-text-secondary)]">{t('codeKnowledge.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => void chooseDirectory()} loading={isUploading}>
              {t('sidebar.codeKnowledgeUpload')}
            </Button>
            <Button variant="secondary" onClick={() => void loadCollections()} loading={isLoadingCollections}>
              {t('codeKnowledge.refresh')}
            </Button>
          </div>
        </div>
        <input
          ref={uploadInputRef}
          type="file"
          className="hidden"
          multiple
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            void handleUploadFiles(files)
          }}
          {...({ webkitdirectory: 'true', directory: 'true' } as Record<string, string>)}
        />

        {lastIndexResult && (
          <div className="mb-6 rounded-[var(--radius-md)] border border-[var(--color-success)]/20 bg-[var(--color-success)]/8 px-4 py-4">
            <div className="text-sm font-medium text-[var(--color-text-primary)]">{t('codeKnowledge.lastUploadTitle')}</div>
            <div className="mt-2 flex flex-wrap gap-4 text-sm text-[var(--color-text-secondary)]">
              <span>{t('codeKnowledge.lastUploadCollection', { collection: lastIndexResult.collection })}</span>
              <span>{t('codeKnowledge.chunkCount', { count: lastIndexResult.chunkCount })}</span>
              <span>{t('codeKnowledge.sourceCount', { count: lastIndexResult.sourceCount })}</span>
            </div>
          </div>
        )}

        {isUploading && (
          <div className="mb-6 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-4">
            <div className="flex items-center justify-between gap-3">
              <div className="text-sm font-medium text-[var(--color-text-primary)]">{t('codeKnowledge.uploadProgressTitle')}</div>
              <div className="text-xs text-[var(--color-text-secondary)]">{uploadProgress}%</div>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--color-surface-container)]">
              <div
                className="h-full rounded-full bg-[var(--color-brand)] transition-[width] duration-200"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
            <div className="mt-2 text-xs text-[var(--color-text-secondary)]">
              {uploadPhaseLabel ?? t('codeKnowledge.uploadPreparing')}
            </div>
            {indexProgress && (
              <div className="mt-3 rounded-[var(--radius-sm)] bg-[var(--color-surface-container)] px-3 py-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-[var(--color-text-secondary)]">
                    {t(`codeKnowledge.phase.${indexProgress.phase}`, { defaultValue: indexProgress.phase })}
                  </span>
                  {indexProgress.total > 0 && (
                    <span className="font-medium text-[var(--color-text-primary)]">
                      {indexProgress.current} / {indexProgress.total}
                    </span>
                  )}
                </div>
                {indexProgress.total > 0 && (
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--color-surface-container-low)]">
                    <div
                      className="h-full rounded-full bg-[var(--color-brand)]/60 transition-[width] duration-300"
                      style={{ width: `${Math.min(100, Math.round((indexProgress.current / indexProgress.total) * 100))}%` }}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {uploadSuccessResult && (
          <div className="mb-6 rounded-[var(--radius-md)] border border-[var(--color-success)]/30 bg-[var(--color-success)]/8 px-4 py-4">
            <div className="flex items-center gap-2">
              <CheckCircle className="h-5 w-5 shrink-0 text-[var(--color-success)]" strokeWidth={2} />
              <div className="text-sm font-medium text-[var(--color-success)]">{t('codeKnowledge.uploadSuccessTitle')}</div>
            </div>
            <div className="mt-2 flex flex-wrap gap-4 text-sm text-[var(--color-text-secondary)]">
              <span>{t('codeKnowledge.lastUploadCollection', { collection: uploadSuccessResult.collection })}</span>
              <span>{t('codeKnowledge.chunkCount', { count: uploadSuccessResult.chunkCount })}</span>
              <span>{t('codeKnowledge.sourceCount', { count: uploadSuccessResult.sourceCount })}</span>
            </div>
            <div className="mt-1 text-xs text-[var(--color-text-tertiary)]">
              {t('codeKnowledge.uploadSuccessHint')}
            </div>
          </div>
        )}

        <div className="mb-6 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)_auto]">
            <label className="flex min-w-0 flex-col gap-2">
              <span className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-tertiary)]">
                {t('codeKnowledge.collection')}
              </span>
              <select
                value={selectedCollection}
                onChange={(event) => setSelectedCollection(event.target.value)}
                className="h-10 cursor-pointer rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-container)] px-3 text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-border-focus)]"
                disabled={isLoadingCollections || collections.length === 0}
              >
                {collections.length === 0 ? (
                  <option value="">{t('codeKnowledge.noCollections')}</option>
                ) : (
                  collections.map((collection) => (
                    <option key={collection.name} value={collection.name}>{collection.name}</option>
                  ))
                )}
              </select>
            </label>

            <label className="flex min-w-0 flex-col gap-2">
              <span className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-tertiary)]">
                {t('codeKnowledge.queryLabel')}
              </span>
              <div className="flex h-10 items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-container)] px-3 focus-within:border-[var(--color-border-focus)]">
                <Search className="h-4 w-4 shrink-0 text-[var(--color-text-tertiary)]" strokeWidth={2} />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      void runQuery()
                    }
                  }}
                  placeholder={t('codeKnowledge.queryPlaceholder')}
                  className="min-w-0 flex-1 bg-transparent text-sm text-[var(--color-text-primary)] outline-none placeholder:text-[var(--color-text-tertiary)]"
                />
              </div>
            </label>

            <div className="flex items-end">
              <Button
                onClick={() => void runQuery()}
                loading={isSearching}
                disabled={!selectedCollection || !query.trim()}
                icon={<Search className="h-4 w-4" strokeWidth={2} />}
              >
                {t('codeKnowledge.search')}
              </Button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-4 text-xs text-[var(--color-text-secondary)]">
            <span>{t('codeKnowledge.collectionCount', { count: collections.length })}</span>
            {selectedSummary && (
              <>
                <span>{t('codeKnowledge.chunkCount', { count: selectedSummary.chunkCount })}</span>
                <span>{t('codeKnowledge.sourceCount', { count: selectedSummary.sourceCount })}</span>
              </>
            )}
            <span>{t('codeKnowledge.localOnly')}</span>
          </div>
        </div>

        <div className="mb-6 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium text-[var(--color-text-primary)]">{t('codeKnowledge.collectionListTitle')}</div>
              <div className="mt-1 text-xs text-[var(--color-text-secondary)]">{t('codeKnowledge.collectionListHint')}</div>
            </div>
            <div className="rounded-full bg-[var(--color-surface-container)] px-2.5 py-1 text-xs font-medium text-[var(--color-text-secondary)]">
              {collections.length}
            </div>
          </div>
          {collections.length === 0 ? (
            <div className="mt-4 rounded-[var(--radius-md)] border border-dashed border-[var(--color-border)] px-4 py-5 text-sm text-[var(--color-text-secondary)]">
              {t('codeKnowledge.noCollections')}
            </div>
          ) : (
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {collections.map((collection) => {
                const isSelected = collection.name === selectedCollection
                return (
                  <div
                    key={collection.name}
                    className={`group relative cursor-pointer rounded-[var(--radius-md)] border px-4 py-3 text-left transition-colors ${
                      isSelected
                        ? 'border-[var(--color-brand)] bg-[var(--color-brand)]/8'
                        : 'border-[var(--color-border)] bg-[var(--color-surface-container-low)] hover:bg-[var(--color-surface-hover)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedCollection(collection.name)}
                      className="w-full text-left"
                    >
                      <div className="flex items-start gap-3">
                        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-surface-container)] text-[var(--color-text-secondary)]">
                          <Database className="h-4 w-4" strokeWidth={1.9} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-[var(--color-text-primary)]">{collection.name}</div>
                          <div className="mt-2 flex flex-wrap gap-3 text-xs text-[var(--color-text-secondary)]">
                            <span>{t('codeKnowledge.chunkCount', { count: collection.chunkCount })}</span>
                            <span>{t('codeKnowledge.sourceCount', { count: collection.sourceCount })}</span>
                          </div>
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCollection(collection.name)}
                      disabled={deletingCollection === collection.name}
                      className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] text-[var(--color-text-tertiary)] opacity-0 transition-opacity hover:bg-[var(--color-error)]/10 hover:text-[var(--color-error)] group-hover:opacity-100 disabled:opacity-100"
                      title={t('codeKnowledge.deleteCollection')}
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {error && (
          <div className="mb-4 rounded-[var(--radius-md)] border border-[var(--color-error)]/20 bg-[var(--color-error)]/8 px-4 py-3 text-sm text-[var(--color-error)]">
            {error}
          </div>
        )}

        {collections.length === 0 && !isLoadingCollections ? (
          <div className="rounded-[var(--radius-md)] border border-dashed border-[var(--color-border)] bg-[var(--color-surface)] px-6 py-10 text-center">
            <div className="text-sm font-medium text-[var(--color-text-primary)]">{t('codeKnowledge.emptyTitle')}</div>
            <div className="mt-2 text-sm text-[var(--color-text-secondary)]">{t('codeKnowledge.emptyBody')}</div>
          </div>
        ) : results.length === 0 ? (
          <div className="rounded-[var(--radius-md)] border border-dashed border-[var(--color-border)] bg-[var(--color-surface)] px-6 py-10 text-center">
            <div className="text-sm font-medium text-[var(--color-text-primary)]">
              {isSearching ? t('codeKnowledge.searching') : t('codeKnowledge.noResultsTitle')}
            </div>
            <div className="mt-2 text-sm text-[var(--color-text-secondary)]">
              {isSearching ? t('codeKnowledge.searchingHint') : t('codeKnowledge.noResultsBody')}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {results.map((item) => {
              const path = typeof item.metadata.path === 'string' ? item.metadata.path : t('codeKnowledge.unknownPath')
              const symbol = typeof item.metadata.symbol === 'string' ? item.metadata.symbol : null
              const startLine = typeof item.metadata.start_line === 'number' ? item.metadata.start_line : null
              const endLine = typeof item.metadata.end_line === 'number' ? item.metadata.end_line : null
              const hasCopied = copiedResultId === item.id
              const hasInserted = insertedResultId === item.id
              return (
                <article key={item.id} className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)]">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--color-border)] px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-[var(--color-text-primary)]">{path}</div>
                      <div className="mt-1 flex flex-wrap gap-3 text-xs text-[var(--color-text-secondary)]">
                        {symbol && <span>{symbol}</span>}
                        {startLine !== null && endLine !== null && (
                          <span>{t('codeKnowledge.lineRange', { start: startLine, end: endLine })}</span>
                        )}
                      </div>
                    </div>
                    <div className="rounded-full bg-[var(--color-surface-container)] px-2.5 py-1 text-xs font-medium text-[var(--color-text-secondary)]">
                      {t('codeKnowledge.score', { score: item.score.toFixed(4) })}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] px-4 py-3">
                    <div className="text-xs text-[var(--color-text-secondary)]">
                      {targetChatSessionId ? t('codeKnowledge.insertReady') : t('codeKnowledge.noChatTarget')}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleCopySnippet(item)}
                        icon={hasCopied ? <Check className="h-4 w-4" strokeWidth={2} /> : <Copy className="h-4 w-4" strokeWidth={2} />}
                      >
                        {hasCopied ? t('codeKnowledge.copied') : t('codeKnowledge.copySnippet')}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleInsertIntoChat(item)}
                        disabled={!targetChatSessionId}
                      >
                        {hasInserted ? t('codeKnowledge.insertedToChat') : t('codeKnowledge.insertToChat')}
                      </Button>
                    </div>
                  </div>
                  <pre className="overflow-x-auto bg-[var(--color-surface-container)] px-4 py-4 text-xs leading-6 text-[var(--color-text-primary)]">
                    <code>{item.content}</code>
                  </pre>
                </article>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
