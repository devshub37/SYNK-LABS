'use client';

import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  FileArchive,
  Upload,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Minimize2,
} from 'lucide-react';
import {
  compressFileForSession,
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
    label: 'Auto',
    hint: 'Images → WebP (80%) · Other files → .zip',
  },
  {
    id: 'max',
    label: 'Max',
    hint: 'Images → smaller WebP (65%) · Other files → max .zip',
  },
  {
    id: 'zip',
    label: 'ZIP Only',
    hint: 'Packages any file into a .zip archive losslessly',
  },
];

export default function FileCompressorModal({
  isOpen,
  onClose,
  onUploadCompressedFile,
}: FileCompressorModalProps) {
  const [mode, setMode] = useState<CompressionMode>('auto');
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [jobs, setJobs] = useState<CompressionJob[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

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

  if (!isOpen) return null;

  const updateJob = (id: string, patch: Partial<CompressionJob>) => {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
  };

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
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
        const result = await compressFileForSession(rawFile, mode);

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
        className="glass-panel p-5 sm:p-7 max-w-lg w-full rounded-3xl bg-surface border border-glass-border shadow-2xl relative z-10 max-h-[90vh] flex flex-col"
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
            <Minimize2 className="w-6 h-6" />
          </div>
          <div>
            <h3
              id="compressor-modal-title"
              className="text-lg sm:text-xl font-bold text-foreground"
            >
              File Compressor
            </h3>
            <p className="text-muted text-xs sm:text-sm">
              Compresses files locally and uploads straight to your session
            </p>
          </div>
        </div>

        {/* Compression Mode Selector */}
        <div className="mb-4">
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[var(--subtle-box)] border border-glass-border">
            {MODE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                disabled={isProcessing}
                onClick={() => setMode(option.id)}
                className={`py-1.5 px-2 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer disabled:opacity-60 ${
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
          className={`rounded-2xl border-2 border-dashed p-6 sm:p-7 text-center transition-all cursor-pointer flex flex-col items-center justify-center ${
            isProcessing
              ? 'border-accent-border/60 bg-[var(--subtle-box)] opacity-75 cursor-wait'
              : isDragging
              ? 'border-accent bg-accent-light/80 scale-[0.99]'
              : 'border-accent-border hover:border-accent hover:bg-accent-light/40 bg-[var(--subtle-box)]'
          }`}
        >
          {isProcessing ? (
            <>
              <Loader2 className="w-9 h-9 text-accent animate-spin mb-2.5" />
              <p className="text-sm font-semibold text-foreground">
                Compressing &amp; uploading to session...
              </p>
              <p className="text-xs text-muted mt-1">
                Everything runs locally in your browser
              </p>
            </>
          ) : (
            <>
              <div className="w-11 h-11 rounded-2xl bg-surface border border-glass-border flex items-center justify-center text-accent mb-2.5 shadow-xs">
                <Upload className="w-5 h-5" />
              </div>
              <p className="text-sm sm:text-base font-semibold text-foreground">
                Drop file(s) here or click to browse
              </p>
              <p className="text-xs text-muted mt-1">
                Images, PDFs, docs, code, or binaries · Auto-uploads after compression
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

        {/* Recent Compression Queue */}
        {jobs.length > 0 && (
          <div className="mt-4 flex flex-col gap-2 overflow-y-auto max-h-52 pr-0.5">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[11px] uppercase tracking-wider text-muted font-semibold">
                Compressed Files ({jobs.length})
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
