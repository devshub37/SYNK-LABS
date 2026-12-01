'use client';

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  X,
  FileArchive,
  Upload,
  Loader2,
  AlertCircle,
  ArrowRight,
  Minimize2,
  SlidersHorizontal,
  Check,
  Trash2,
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
import { formatBytes, MAX_FILE_BYTES } from '@/lib/format';

interface StagedPreview {
  id: string;
  rawFile: File;
  result?: CompressionResult;
  error?: string;
  uploadError?: string;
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
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [stagedFiles, setStagedFiles] = useState<StagedPreview[]>([]);

  const stagedFilesRef = useRef<StagedPreview[]>([]);
  stagedFilesRef.current = stagedFiles;

  const inputRef = useRef<HTMLInputElement>(null);
  const previewSeqRef = useRef(0);

  const profile = useMemo(() => getCompressionProfile(strength), [strength]);

  const sliderProgressPct =
    ((profile.strength - MIN_COMPRESSION_STRENGTH) /
      (MAX_COMPRESSION_STRENGTH - MIN_COMPRESSION_STRENGTH)) *
    100;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isUploading) {
        onClose();
      }
    };
    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isUploading, onClose]);

  const runPreviewCompression = useCallback(
    async (
      targets: StagedPreview[],
      nextMode: CompressionMode,
      nextStrength: number
    ) => {
      if (targets.length === 0) return;
      const seq = ++previewSeqRef.current;
      setIsCompressing(true);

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

      // Ignore stale compression passes if user kept dragging the bar
      if (previewSeqRef.current === seq) {
        setStagedFiles(updated);
        setIsCompressing(false);
      }
    },
    []
  );

  // Re-compress staged files live whenever the slider bar or mode changes
  useEffect(() => {
    if (stagedFilesRef.current.length === 0) return;
    const timer = setTimeout(() => {
      void runPreviewCompression(stagedFilesRef.current, mode, strength);
    }, 120);
    return () => clearTimeout(timer);
  }, [mode, strength, runPreviewCompression]);

  if (!isOpen) return null;

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0 || isUploading) return;

    const nextStaged: StagedPreview[] = files.map((rawFile) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      rawFile,
    }));

    setStagedFiles(nextStaged);
    if (inputRef.current) inputRef.current.value = '';
    await runPreviewCompression(nextStaged, mode, strength);
  };

  const handleRemoveStaged = (id: string) => {
    if (isUploading) return;
    setStagedFiles((prev) => prev.filter((item) => item.id !== id));
  };

  const handleConfirmUpload = async () => {
    if (stagedFiles.length === 0 || isUploading || isCompressing) return;

    setIsUploading(true);
    const remainingWithErrors: StagedPreview[] = [];

    for (const item of stagedFiles) {
      if (item.error || !item.result) {
        remainingWithErrors.push({
          ...item,
          uploadError: item.error || 'File could not be compressed.',
        });
        continue;
      }

      const uploaded = await onUploadCompressedFile(item.result.file);
      if (!uploaded) {
        remainingWithErrors.push({
          ...item,
          uploadError: 'Upload was rejected or failed. Try increasing compression or check limits.',
        });
      }
    }

    setIsUploading(false);

    if (remainingWithErrors.length === 0) {
      setStagedFiles([]);
      if (inputRef.current) inputRef.current.value = '';
      onClose();
    } else {
      setStagedFiles(remainingWithErrors);
    }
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

  const totalOriginalBytes = stagedFiles.reduce(
    (acc, item) => acc + item.rawFile.size,
    0
  );
  const allCompressedReady =
    stagedFiles.length > 0 &&
    !isCompressing &&
    stagedFiles.every((item) => Boolean(item.result) || Boolean(item.error));
  const totalCompressedBytes = stagedFiles.reduce(
    (acc, item) => acc + (item.result?.compressedSize ?? item.rawFile.size),
    0
  );
  const totalSavedBytes = Math.max(0, totalOriginalBytes - totalCompressedBytes);
  const totalSavedPct =
    totalOriginalBytes > 0
      ? Math.round((totalSavedBytes / totalOriginalBytes) * 100)
      : 0;
  const hasOversizedOutput = stagedFiles.some(
    (item) => item.result && item.result.compressedSize > MAX_FILE_BYTES
  );
  const hasAnyUploadableFile = stagedFiles.some(
    (item) => item.result && !item.error && item.result.compressedSize <= MAX_FILE_BYTES
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-[var(--modal-backdrop)] backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => {
        if (!isUploading) onClose();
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
          disabled={isUploading}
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
              Tune compression, preview exact output size, then click OK to upload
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
                disabled={isUploading}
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

        {/* Compression Level Control Bar + Live Output Size Readout */}
        <div className="mb-4 rounded-2xl bg-[var(--subtle-box)] border border-glass-border p-3.5">
          <div className="flex items-center justify-between gap-2 mb-2">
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

          {/* Interactive Slider Bar */}
          <div className="relative h-7 flex items-center select-none group">
            <div className="w-full h-2.5 rounded-full bg-accent-light border border-glass-border overflow-hidden">
              <div
                className="h-full bg-accent rounded-full transition-all duration-100"
                style={{ width: `${sliderProgressPct}%` }}
              />
            </div>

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
              disabled={isUploading}
              onChange={(e) => setStrength(Number(e.target.value))}
              aria-label="Compression level percentage"
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
            />
          </div>

          {/* Quick Presets & Settings */}
          <div className="flex items-center justify-between mt-1.5 gap-2">
            <div className="flex items-center gap-1.5">
              {QUICK_STRENGTH_STOPS.map((stop) => (
                <button
                  key={stop.label}
                  type="button"
                  disabled={isUploading}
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

          {/* Live Compressed File Size Indicator Inside the Bar */}
          <div className="mt-3 pt-2.5 border-t border-glass-border/80 flex items-center justify-between gap-2 text-xs">
            <span className="text-muted font-medium">
              {stagedFiles.length > 0 ? 'Size after compression' : 'Output preview'}
            </span>

            {stagedFiles.length === 0 ? (
              <span className="text-[11px] text-muted/80 font-mono">
                Select a file to see output size
              </span>
            ) : isCompressing ? (
              <span className="inline-flex items-center gap-1.5 font-mono text-xs text-accent font-semibold">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Calculating size...</span>
              </span>
            ) : allCompressedReady ? (
              <div className="flex items-center gap-1.5 font-mono tabular-nums flex-wrap justify-end">
                <span className="text-muted line-through">
                  {formatBytes(totalOriginalBytes)}
                </span>
                <ArrowRight className="w-3 h-3 text-muted" />
                <span
                  className={`font-bold ${
                    hasOversizedOutput ? 'text-red-500' : 'text-foreground'
                  }`}
                >
                  {formatBytes(totalCompressedBytes)}
                </span>
                {totalSavedPct > 0 ? (
                  <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 font-sans font-semibold text-[10px]">
                    -{totalSavedPct}%
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 rounded-full bg-surface border border-glass-border text-muted font-sans text-[10px]">
                    0% saved
                  </span>
                )}
              </div>
            ) : null}
          </div>
        </div>

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!isUploading) setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(false);
          }}
          onDrop={handleDrop}
          onClick={() => {
            if (!isUploading) inputRef.current?.click();
          }}
          className={`rounded-2xl border-2 border-dashed p-5 text-center transition-all cursor-pointer flex flex-col items-center justify-center ${
            isUploading
              ? 'border-accent-border/60 bg-[var(--subtle-box)] opacity-75 cursor-wait'
              : isDragging
              ? 'border-accent bg-accent-light/80 scale-[0.99]'
              : 'border-accent-border hover:border-accent hover:bg-accent-light/40 bg-[var(--subtle-box)]'
          }`}
        >
          {isUploading ? (
            <>
              <Loader2 className="w-8 h-8 text-accent animate-spin mb-2" />
              <p className="text-sm font-semibold text-foreground">
                Uploading compressed file(s) to session...
              </p>
            </>
          ) : (
            <>
              <div className="w-10 h-10 rounded-2xl bg-surface border border-glass-border flex items-center justify-center text-accent mb-2 shadow-xs">
                <Upload className="w-5 h-5" />
              </div>
              <p className="text-sm sm:text-base font-semibold text-foreground">
                {stagedFiles.length > 0
                  ? 'Drop or click to replace selected file(s)'
                  : 'Drop file(s) here or click to select'}
              </p>
              <p className="text-xs text-muted mt-0.5">
                Compressed locally first — nothing uploads until you click OK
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

        {/* Staged Files List */}
        {stagedFiles.length > 0 && (
          <div className="mt-4 flex flex-col gap-2 overflow-y-auto max-h-44 pr-0.5">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[11px] uppercase tracking-wider text-muted font-semibold">
                Ready to Upload ({stagedFiles.length})
              </span>
              {!isUploading && (
                <button
                  type="button"
                  onClick={() => setStagedFiles([])}
                  className="text-xs text-muted hover:text-foreground cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            {stagedFiles.map((item) => {
              const isOversized =
                item.result && item.result.compressedSize > MAX_FILE_BYTES;
              return (
                <div
                  key={item.id}
                  className="rounded-xl bg-[var(--subtle-box)] border border-glass-border px-3.5 py-2.5 text-left"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileArchive className="w-4 h-4 text-accent shrink-0" />
                      <span className="text-xs sm:text-sm font-semibold text-foreground truncate">
                        {item.result?.file.name || item.rawFile.name}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() => handleRemoveStaged(item.id)}
                      className="text-muted hover:text-foreground p-1 rounded-md hover:bg-surface cursor-pointer disabled:opacity-40 shrink-0"
                      title="Remove file"
                      aria-label={`Remove ${item.rawFile.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {isCompressing && !item.result ? (
                    <div className="flex items-center gap-1.5 mt-1 text-[11px] text-muted">
                      <Loader2 className="w-3 h-3 animate-spin text-accent" />
                      <span>Compressing {formatBytes(item.rawFile.size)}...</span>
                    </div>
                  ) : item.result ? (
                    <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-muted font-mono">
                      <span>{formatBytes(item.result.originalSize)}</span>
                      <ArrowRight className="w-3 h-3" />
                      <span
                        className={`font-semibold ${
                          isOversized ? 'text-red-500' : 'text-foreground'
                        }`}
                      >
                        {formatBytes(item.result.compressedSize)}
                      </span>
                      {item.result.savedPercent > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 font-sans font-semibold text-[10px]">
                          -{item.result.savedPercent}%
                        </span>
                      )}
                      {item.result.method !== 'original' && (
                        <span className="px-1.5 py-0.5 rounded-full bg-surface border border-glass-border uppercase text-[10px]">
                          {item.result.method}
                        </span>
                      )}
                    </div>
                  ) : null}

                  {isOversized && (
                    <p className="text-[11px] text-red-500 mt-1 flex items-center gap-1">
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      Still over 50 MB limit — increase compression level.
                    </p>
                  )}
                  {item.result?.note && !isOversized && (
                    <p className="text-[11px] text-muted mt-1">{item.result.note}</p>
                  )}
                  {(item.error || item.uploadError) && (
                    <p className="text-[11px] text-red-500 mt-1 flex items-center gap-1">
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      {item.uploadError || item.error}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Footer Actions: Cancel & OK */}
        <div className="mt-4 pt-3 border-t border-glass-border flex items-center justify-between gap-3">
          <span className="text-[11px] text-muted">
            Max 50 MB/file · 1 GB/session
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isUploading}
              onClick={() => {
                setStagedFiles([]);
                if (inputRef.current) inputRef.current.value = '';
                onClose();
              }}
              className="px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium bg-surface border border-glass-border text-foreground hover:bg-accent-light transition-all cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!hasAnyUploadableFile || isCompressing || isUploading}
              onClick={() => void handleConfirmUpload()}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-accent text-accent-text hover:bg-accent-hover transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
            >
              {isUploading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Uploading...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>OK</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
