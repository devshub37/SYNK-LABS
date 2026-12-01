import { zip } from 'fflate';

export type CompressionMode = 'auto' | 'max' | 'zip';

export interface CompressionResult {
  file: File;
  originalSize: number;
  compressedSize: number;
  savedBytes: number;
  savedPercent: number;
  method: 'webp' | 'jpeg' | 'zip' | 'original';
  note?: string;
}

export const MAX_COMPRESS_INPUT_BYTES = 200 * 1024 * 1024; // 200 MB browser safety cap

const RASTER_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/bmp',
  'image/avif',
]);

function isRasterImage(file: File): boolean {
  if (RASTER_IMAGE_TYPES.has(file.type.toLowerCase())) {
    return true;
  }
  return /\.(jpe?g|png|webp|bmp|avif)$/i.test(file.name);
}

function replaceExtension(fileName: string, newExt: string): string {
  const dotIdx = fileName.lastIndexOf('.');
  const base = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
  return `${base}.${newExt}`;
}

function encodeCanvasBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

function loadImageElement(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image for compression.'));
    img.src = objectUrl;
  });
}

async function compressImageFile(
  file: File,
  mode: 'auto' | 'max'
): Promise<File | null> {
  const maxDim = mode === 'max' ? 1280 : 1920;
  const quality = mode === 'max' ? 0.65 : 0.8;

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;

    if (!naturalW || !naturalH) {
      return null;
    }

    const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
    const targetW = Math.max(1, Math.round(naturalW * scale));
    const targetH = Math.max(1, Math.round(naturalH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Prefer WebP (supports transparency + strong compression), fall back to JPEG
    let blob = await encodeCanvasBlob(canvas, 'image/webp', quality);
    let ext = 'webp';
    let outMime = 'image/webp';

    if (!blob || blob.type !== 'image/webp') {
      blob = await encodeCanvasBlob(canvas, 'image/jpeg', quality);
      ext = 'jpg';
      outMime = 'image/jpeg';
    }

    if (!blob) return null;

    const outName = replaceExtension(file.name || 'image', ext);
    return new File([blob], outName, {
      type: outMime,
      lastModified: Date.now(),
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function compressToZip(file: File, level: 6 | 9): Promise<File> {
  const buffer = await file.arrayBuffer();
  const data = new Uint8Array(buffer);
  const entryName = file.name || 'shared-file';

  const zipped = await new Promise<Uint8Array>((resolve, reject) => {
    zip(
      { [entryName]: data },
      { level },
      (err, out) => {
        if (err) reject(err);
        else resolve(out);
      }
    );
  });

  const zipBytes = new Uint8Array(zipped);
  const zipName = entryName.toLowerCase().endsWith('.zip')
    ? entryName
    : `${entryName}.zip`;

  return new File([zipBytes], zipName, {
    type: 'application/zip',
    lastModified: Date.now(),
  });
}

/**
 * Compresses an uploaded file directly in the browser:
 * - In 'auto' or 'max' mode, raster images are resized & encoded as WebP (or JPEG fallback).
 * - Other files (or any file in 'zip' mode) are compressed into a standard .zip archive via fflate.
 * - Falls back to the original file if compression would increase file size (except in explicit 'zip' mode).
 */
export async function compressFileForSession(
  file: File,
  mode: CompressionMode = 'auto'
): Promise<CompressionResult> {
  if (file.size > MAX_COMPRESS_INPUT_BYTES) {
    throw new Error(
      `File "${file.name}" exceeds the 200 MB in-browser compression limit.`
    );
  }

  const originalSize = file.size;

  if (mode !== 'zip' && isRasterImage(file)) {
    try {
      const compressedImg = await compressImageFile(file, mode);
      if (compressedImg && compressedImg.size < originalSize) {
        const savedBytes = originalSize - compressedImg.size;
        return {
          file: compressedImg,
          originalSize,
          compressedSize: compressedImg.size,
          savedBytes,
          savedPercent: Math.round((savedBytes / originalSize) * 100),
          method: compressedImg.type === 'image/webp' ? 'webp' : 'jpeg',
        };
      }
    } catch (err) {
      console.warn('Image compression skipped, falling back:', err);
    }

    // If image could not be shrunk further, keep original so we never bloat size
    return {
      file,
      originalSize,
      compressedSize: originalSize,
      savedBytes: 0,
      savedPercent: 0,
      method: 'original',
      note: 'Already optimized — uploaded original image.',
    };
  }

  // Already a .zip in auto/max mode: avoid double-zipping unless explicit 'zip' mode
  if (mode !== 'zip' && /\.(zip|gz|bz2|xz|7z|rar)$/i.test(file.name)) {
    return {
      file,
      originalSize,
      compressedSize: originalSize,
      savedBytes: 0,
      savedPercent: 0,
      method: 'original',
      note: 'Archive already compressed — uploaded original.',
    };
  }

  const level: 6 | 9 = mode === 'max' || mode === 'zip' ? 9 : 6;
  const zippedFile = await compressToZip(file, level);

  if (mode !== 'zip' && zippedFile.size >= originalSize) {
    return {
      file,
      originalSize,
      compressedSize: originalSize,
      savedBytes: 0,
      savedPercent: 0,
      method: 'original',
      note: 'Already compact — uploaded original without ZIP overhead.',
    };
  }

  const savedBytes = Math.max(0, originalSize - zippedFile.size);
  const savedPercent =
    originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0;

  return {
    file: zippedFile,
    originalSize,
    compressedSize: zippedFile.size,
    savedBytes,
    savedPercent,
    method: 'zip',
    note:
      zippedFile.size >= originalSize
        ? 'Packaged as .zip (file was already compressed).'
        : undefined,
  };
}
