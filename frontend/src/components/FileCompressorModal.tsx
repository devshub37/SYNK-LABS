'use client';

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  X,
  FileArchive,
  Upload,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Minimize2,
  SlidersHorizontal,
} from 'lucide-react';
import {
  compressFileForSession,
  getCompressionProfile,
  MIN_COMPRESSION_STRENGTH,
  MAX_COMPRESSION_STRENGTH,
  DEFAULT_COMPRESSION_STRENGTH,
  type CompressionMode,
  type CompressionResult,
} from '@/lib/compress';
import { formatBytes } from '@/lib/format';

interface CompressionJob {
  id: string;
  originalName: string;
  compressedName?: string;
  originalSize: number;
  compressedSize?: number;
  savedPercent?: number;
  method?: CompressionResult['method'];
  note?: string;
  status: 'compressing' | 'uploading' | 'done' | 'error';
  error?: string;
}

interface StagedPreview {
  id: string;
  rawFile: File;
  result?: CompressionResult;
  error?: string;
}

interface FileCompressorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUploadCompressedFile: (file: File) => Promise<boolean>;
}

const MODE_OPTIONS: {
  id: CompressionMode;
  label: string;
  hint: string;
}[] = [
  {
    id: 'auto',
    label: 'Smart Auto',
    hint: 'Images → WebP · Documents & others → .zip',
  },
  {
    id: 'zip',
    label: 'ZIP Archive',
    hint: 'Packages any file into a .zip archive',
  },
];

const QUICK_STRENGTH_STOPS = [
  { label: 'Light', value: 25 },
  { label: 'Balanced', value: 65 },
  { label: 'Maximum', value: 95 },
];

export default function FileCompressorModal({
  isOpen,
  onClose,
  onUploadCompressedFile,
}: FileCompressorModalProps) {
  const [mode, setMode] = useState<CompressionMode>('auto');
  const [strength, setStrength] = useState<number>(DEFAULT_COMPRESSION_STRENGTH);
  const [autoUpload, setAutoUpload] = useState<boolean>(true);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isRecompressing, setIsRecompressing] = useState(false);
  const [stagedFiles, setStagedFiles] = useState<StagedPreview[]>([]);
  const stagedFilesRef = useRef<StagedPreview[]>([]);
  stagedFilesRef.current = stagedFiles;
  const [jobs, setJobs] = useState<CompressionJob[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const previewSeqRef = useRef(0);

  const profile = useMemo(() => getCompressionProfile(strength), [strength]);

  const sliderProgressPct =
    ((profile.strength - MIN_COMPRESSION_STRENGTH) /
      (MAX_COMPRESSION_STRENGTH - MIN_COMPRESSION_STRENGTH)) *
    100;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isProcessing) {
        onClose();
      }
    };
    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isProcessing, onClose]);

  const runPreviewCompression = useCallback(
    async (targets: StagedPreview[], nextMode: CompressionMode, nextStrength: number) => {
      if (targets.length === 0) return;
      const seq = ++previewSeqRef.current;
      setIsRecompressing(true);

      const updated: StagedPreview[] = [];
      for (const item of targets) {
        try {
          const result = await compressFileForSession(item.rawFile, {
            mode: nextMode,
            strength: nextStrength,
          });
          updated.push({ id: item.id, rawFile: item.rawFile, result });
        } catch (err: any) {
          updated.push({
            id: item.id,
            rawFile: item.rawFile,
            error: err?.message || 'Failed to compress file.',
          });
        }
      }

      // Discard stale async results if the user dragged the slider again
      if (previewSeqRef.current === seq) {
        setStagedFiles(updated);
        setIsRecompressing(false);
      }
    },
    []
  );

  // Re-compress staged files live whenever the slider or mode changes
  useEffect(() => {
    if (stagedFilesRef.current.length === 0) return;
    const timer = setTimeout(() => {
      void runPreviewCompression(stagedFilesRef.current, mode, strength);
    }, 140);
    return () => clearTimeout(timer);
  }, [mode, strength, runPreviewCompression]);

  if (!isOpen) return null;

  const updateJob = (id: string, patch: Partial<CompressionJob>) => {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
  };

  const handleCompressAndUpload = async (files: File[]) => {
    if (files.length === 0 || isProcessing) return;

    setIsProcessing(true);

    for (const rawFile of files) {
      const jobId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const initialJob: CompressionJob = {
        id: jobId,
        originalName: rawFile.name || 'file',
        originalSize: rawFile.size,
        status: 'compressing',
      };

      setJobs((prev) => [initialJob, ...prev]);

      try {
        const result = await compressFileForSession(rawFile, {
          mode,
          strength,
        });

        updateJob(jobId, {
          compressedName: result.file.name,
          compressedSize: result.compressedSize,
          savedPercent: result.savedPercent,
          method: result.method,
          note: result.note,
          status: 'uploading',
        });

        const uploaded = await onUploadCompressedFile(result.file);

        if (uploaded) {
          updateJob(jobId, { status: 'done' });
        } else {
          updateJob(jobId, {
            status: 'error',
            error: 'Upload to session was rejected or failed.',
          });
        }
      } catch (err: any) {
        updateJob(jobId, {
          status: 'error',
          error: err?.message || 'Failed to compress file.',
        });
      }
    }

    setIsProcessing(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleUploadStaged = async () => {
    if (stagedFiles.length === 0 || isProcessing || isRecompressing) return;

    setIsProcessing(true);

    for (const item of stagedFiles) {
      const jobId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      if (item.error || !item.result) {
        setJobs((prev) => [
          {
            id: jobId,
            originalName: item.rawFile.name || 'file',
            originalSize: item.rawFile.size,
            status: 'error',
            error: item.error || 'Could not compress file.',
          },
          ...prev,
        ]);
        continue;
      }

      const res = item.result;
      setJobs((prev) => [
        {
          id: jobId,
          originalName: item.rawFile.name || 'file',
          compressedName: res.file.name,
          originalSize: res.originalSize,
          compressedSize: res.compressedSize,
          savedPercent: res.savedPercent,
          method: res.method,
          note: res.note,
          status: 'uploading',
        },
        ...prev,
      ]);

      const uploaded = await onUploadCompressedFile(res.file);
      updateJob(
        jobId,
        uploaded
          ? { status: 'done' }
          : { status: 'error', error: 'Upload to session was rejected or failed.' }
      );
    }

    setStagedFiles([]);
    setIsProcessing(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0 || isProcessing) return;

    if (autoUpload) {
      await handleCompressAndUpload(files);
      return;
    }

    const nextStaged: StagedPreview[] = files.map((rawFile) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      rawFile,
    }));
    setStagedFiles(nextStaged);
    if (inputRef.current) inputRef.current.value = '';
    await runPreviewCompression(nextStaged, mode, strength);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleFiles(e.target.files);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  const activeMode = MODE_OPTIONS.find((m) => m.id === mode) || MODE_OPTIONS[0];

  const totalStagedOriginal = stagedFiles.reduce((acc, s) => acc + s.rawFile.size, 0);
  const totalStagedCompressed = stagedFiles.reduce(
    (acc, s) => acc + (s.result?.compressedSize ?? s.rawFile.size),
    0
  );
  const totalStagedSavedPct =
    totalStagedOriginal > 0
      ? Math.max(
          0,
          Math.round(((totalStagedOriginal - totalStagedCompressed) / totalStagedOriginal) * 100)
        )
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-[var(--modal-backdrop)] backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => {
        if (!isProcessing) onClose();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="compressor-modal-title"
    >
      <div
        className="glass-panel p-5 sm:p-6 max-w-lg w-full rounded-3xl bg-surface border border-glass-border shadow-2xl relative z-10 max-h-[92vh] flex flex-col overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <button
          onClick={onClose}
          disabled={isProcessing}
          className="absolute top-4 right-4 text-muted hover:text-foreground p-1.5 rounded-full hover:bg-accent-light transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          aria-label="Close File Compressor"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3 mb-4 pr-8">
          <div className="inline-flex p-2.5 rounded-2xl bg-accent-light border border-accent-border/60 text-accent shadow-xs shrink-0">
            <Minimize2 className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <h3
              id="compressor-modal-title"
              className="text-lg sm:text-xl font-bold text-foreground"
            >
              File Compressor
            </h3>
            <p className="text-muted text-xs sm:text-sm">
              Adjust compression level, compress locally, and share to session
            </p>
          </div>
        </div>

        {/* Compression Mode Selector */}
        <div className="mb-3.5">
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--subtle-box)] border border-glass-border">
            {MODE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                disabled={isProcessing}
                onClick={() => setMode(option.id)}
                className={`py-1.5 px-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer disabled:opacity-60 ${
                  mode === option.id
                    ? 'bg-accent text-accent-text shadow-xs'
                    : 'text-muted hover:text-foreground hover:bg-surface/60'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] sm:text-xs text-muted mt-1.5 px-1">
            {activeMode.hint}
          </p>
        </div>

        {/* Compression Level Control Bar */}
        <div className="mb-4 rounded-2xl bg-[var(--subtle-box)] border border-glass-border p-3.5">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-foreground">
              <SlidersHorizontal className="w-3.5 h-3.5 text-accent" />
              <span>Compression Level</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-surface border border-glass-border text-muted">
                {profile.tierLabel}
              </span>
              <span className="font-mono text-xs sm:text-sm font-bold text-foreground tabular-nums">
                {profile.strength}%
              </span>
            </div>
          </div>

          {/* Interactive Progress/Slider Bar */}
          <div className="relative h-7 flex items-center select-none group">
            <div className="w-full h-2.5 rounded-full bg-accent-light border border-glass-border overflow-hidden">
              <div
                className="h-full bg-accent rounded-full transition-all duration-100"
                style={{ width: `${sliderProgressPct}%` }}
              />
            </div>

            {/* Thumb Indicator */}
            <div
              className="w-5 h-5 rounded-full bg-surface border-2 border-accent shadow-md absolute top-1/2 -translate-y-1/2 -translate-x-1/2 pointer-events-none transition-transform group-hover:scale-110"
              style={{ left: `${sliderProgressPct}%` }}
            />

            <input
              type="range"
              min={MIN_COMPRESSION_STRENGTH}
              max={MAX_COMPRESSION_STRENGTH}
              step={5}
              value={strength}
              disabled={isProcessing}
              onChange={(e) => setStrength(Number(e.target.value))}
              aria-label="Compression level percentage"
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
            />
          </div>

          {/* Quick Stops & Live Parameters */}
          <div className="flex items-center justify-between mt-1.5 gap-2">
            <div className="flex items-center gap-1.5">
              {QUICK_STRENGTH_STOPS.map((stop) => (
                <button
                  key={stop.label}
                  type="button"
                  disabled={isProcessing}
                  onClick={() => setStrength(stop.value)}
                  className={`text-[10px] sm:text-[11px] px-2 py-0.5 rounded-md border transition-colors cursor-pointer disabled:opacity-50 ${
                    strength === stop.value
                      ? 'bg-accent text-accent-text border-accent font-semibold'
                      : 'bg-surface border-glass-border text-muted hover:text-foreground'
                  }`}
                >
                  {stop.label}
                </button>
              ))}
            </div>
            <span className="text-[10px] sm:text-[11px] font-mono text-muted text-right truncate">
              {mode === 'auto'
                ? `Img ${profile.imageQualityPercent}% · ${profile.maxImageDimension}px · ZIP L${profile.zipLevel}`
                : `DEFLATE level ${profile.zipLevel}/9`}
            </span>
          </div>

          {/* Auto-upload toggle */}
          <div className="mt-2.5 pt-2.5 border-t border-glass-border/70 flex items-center justify-between gap-2">
            <label
              htmlFor="compressor-auto-upload"
              className="text-[11px] sm:text-xs text-muted cursor-pointer select-none"
            >
              Auto-upload immediately after compression
            </label>
            <button
              id="compressor-auto-upload"
              type="button"
              role="switch"
              aria-checked={autoUpload}
              disabled={isProcessing}
              onClick={() => {
                setAutoUpload((prev) => !prev);
                setStagedFiles([]);
              }}
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                autoUpload
                  ? 'bg-accent border-accent'
                  : 'bg-surface border-accent-border'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                  autoUpload
                    ? 'translate-x-4 bg-accent-text'
                    : 'translate-x-0.5 bg-muted'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!isProcessing) setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(false);
          }}
          onDrop={handleDrop}
          onClick={() => {
            if (!isProcessing) inputRef.current?.click();
          }}
          className={`rounded-2xl border-2 border-dashed p-5 sm:p-6 text-center transition-all cursor-pointer flex flex-col items-center justify-center ${
            isProcessing
              ? 'border-accent-border/60 bg-[var(--subtle-box)] opacity-75 cursor-wait'
              : isDragging
              ? 'border-accent bg-accent-light/80 scale-[0.99]'
              : 'border-accent-border hover:border-accent hover:bg-accent-light/40 bg-[var(--subtle-box)]'
          }`}
        >
          {isProcessing ? (
            <>
              <Loader2 className="w-8 h-8 text-accent animate-spin mb-2" />
              <p className="text-sm font-semibold text-foreground">
                Compressing &amp; uploading to session...
              </p>
              <p className="text-xs text-muted mt-0.5">
                Running at {profile.strength}% compression strength
              </p>
            </>
          ) : (
            <>
              <div className="w-10 h-10 rounded-2xl bg-surface border border-glass-border flex items-center justify-center text-accent mb-2 shadow-xs">
                <Upload className="w-5 h-5" />
              </div>
              <p className="text-sm sm:text-base font-semibold text-foreground">
                Drop file(s) here or click to browse
              </p>
              <p className="text-xs text-muted mt-0.5">
                {autoUpload
                  ? `Compresses at ${profile.strength}% and uploads automatically`
                  : 'Stages file so you can tune the bar and inspect size before uploading'}
              </p>
            </>
          )}
          <input
            ref={inputRef}
            type="file"
            multiple
            accept="*/*"
            onChange={handleFileChange}
            className="hidden"
          />
        </div>

        {/* Live Tunable Staged Preview (when Auto-upload is Off) */}
        {stagedFiles.length > 0 && (
          <div className="mt-4 rounded-2xl bg-[var(--subtle-box)] border border-accent-border/80 p-3.5 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                {isRecompressing && <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />}
                Preview ({stagedFiles.length}{' '}
                {stagedFiles.length === 1 ? 'file' : 'files'})
              </span>
              <span className="text-xs font-mono text-muted">
                {formatBytes(totalStagedOriginal)} →{' '}
                <strong className="text-foreground">
                  {formatBytes(totalStagedCompressed)}
                </strong>
                {totalStagedSavedPct > 0 && (
                  <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 font-sans font-semibold text-[10px]">
                    -{totalStagedSavedPct}%
                  </span>
                )}
              </span>
            </div>

            <div className="flex flex-col gap-1.5 max-h-32 overflow-y-auto">
              {stagedFiles.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl bg-surface border border-glass-border px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-foreground truncate">
                      {item.result?.file.name || item.rawFile.name}
                    </p>
                    {item.error ? (
                      <p className="text-[11px] text-red-500">{item.error}</p>
                    ) : item.result?.note ? (
                      <p className="text-[11px] text-muted">{item.result.note}</p>
                    ) : null}
                  </div>
                  {item.result && (
                    <span className="font-mono text-[11px] text-muted shrink-0">
                      {formatBytes(item.result.compressedSize)}
                      {item.result.savedPercent > 0 && (
                        <span className="ml-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                          (-{item.result.savedPercent}%)
                        </span>
                      )}
                    </span>
                  )}
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => setStagedFiles([])}
                className="px-3 py-1.5 rounded-xl text-xs font-medium text-muted hover:text-foreground hover:bg-surface cursor-pointer"
              >
                Discard
              </button>
              <button
                type="button"
                disabled={isProcessing || isRecompressing}
                onClick={() => void handleUploadStaged()}
                className="px-4 py-1.5 rounded-xl text-xs sm:text-sm font-semibold bg-accent text-accent-text hover:bg-accent-hover transition-all cursor-pointer disabled:opacity-50"
              >
                Upload to Session
              </button>
            </div>
          </div>
        )}

        {/* Recent Compression Queue */}
        {jobs.length > 0 && (
          <div className="mt-4 flex flex-col gap-2 overflow-y-auto max-h-44 pr-0.5">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[11px] uppercase tracking-wider text-muted font-semibold">
                Session Uploads ({jobs.length})
              </span>
              {!isProcessing && (
                <button
                  type="button"
                  onClick={() => setJobs([])}
                  className="text-xs text-muted hover:text-foreground cursor-pointer"
                >
                  Clear list
                </button>
              )}
            </div>

            {jobs.map((job) => (
              <div
                key={job.id}
                className="rounded-xl bg-[var(--subtle-box)] border border-glass-border px-3.5 py-2.5 text-left"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileArchive className="w-4 h-4 text-accent shrink-0" />
                    <span className="text-xs sm:text-sm font-semibold text-foreground truncate">
                      {job.compressedName || job.originalName}
                    </span>
                  </div>

                  {job.status === 'compressing' || job.status === 'uploading' ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-accent shrink-0">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      {job.status === 'compressing' ? 'Compressing' : 'Uploading'}
                    </span>
                  ) : job.status === 'done' ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-green-600 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Uploaded
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-500 shrink-0">
                      <AlertCircle className="w-3.5 h-3.5" />
                      Failed
                    </span>
                  )}
                </div>

                {typeof job.compressedSize === 'number' && (
                  <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-muted font-mono">
                    <span>{formatBytes(job.originalSize)}</span>
                    <ArrowRight className="w-3 h-3" />
                    <span className="text-foreground font-semibold">
                      {formatBytes(job.compressedSize)}
                    </span>
                    {typeof job.savedPercent === 'number' && job.savedPercent > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 font-sans font-semibold text-[10px]">
                        -{job.savedPercent}%
                      </span>
                    )}
                    {job.method && job.method !== 'original' && (
                      <span className="px-1.5 py-0.5 rounded-full bg-surface border border-glass-border uppercase text-[10px]">
                        {job.method}
                      </span>
                    )}
                  </div>
                )}

                {job.note && (
                  <p className="text-[11px] text-muted mt-1">{job.note}</p>
                )}
                {job.error && (
                  <p className="text-[11px] text-red-500 mt-1">{job.error}</p>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Footer */}
        <div className="mt-4 pt-3 border-t border-glass-border flex items-center justify-between gap-3">
          <span className="text-[11px] text-muted">
            Max output: 50 MB/file · 1 GB/session
          </span>
          <button
            type="button"
            disabled={isProcessing}
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-accent text-accent-text hover:bg-accent-hover transition-all cursor-pointer disabled:opacity-50"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
