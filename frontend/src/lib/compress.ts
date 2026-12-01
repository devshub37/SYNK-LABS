import { zip } from 'fflate';

export type CompressionMode = 'auto' | 'zip';

export interface CompressionProfile {
  strength: number;
  imageQuality: number;
  imageQualityPercent: number;
  maxImageDimension: number;
  zipLevel: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  tierLabel: 'Light' | 'Balanced' | 'Maximum';
}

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
export const MIN_COMPRESSION_STRENGTH = 10;
export const MAX_COMPRESSION_STRENGTH = 100;
export const DEFAULT_COMPRESSION_STRENGTH = 65;

const RASTER_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/bmp',
  'image/avif',
]);

/**
 * Maps a 10–100 compression strength percentage into deterministic
 * image quality/dimension and DEFLATE ZIP level settings.
 */
export function getCompressionProfile(rawStrength: number): CompressionProfile {
  const strength = Math.max(
    MIN_COMPRESSION_STRENGTH,
    Math.min(MAX_COMPRESSION_STRENGTH, Math.round(rawStrength))
  );

  // Higher compression strength => lower quality (0.95 down to 0.35)
  const ratio = (strength - MIN_COMPRESSION_STRENGTH) / (MAX_COMPRESSION_STRENGTH - MIN_COMPRESSION_STRENGTH);
  const imageQuality = Number((0.95 - ratio * 0.6).toFixed(2));
  const imageQualityPercent = Math.round(imageQuality * 100);

  // Higher compression strength => smaller max dimension cap (3840px down to 960px)
  let maxImageDimension = 3840;
  if (strength > 35 && strength <= 70) {
    maxImageDimension = Math.round(3200 - ((strength - 35) / 35) * 1600);
  } else if (strength > 70) {
    maxImageDimension = Math.round(1600 - ((strength - 70) / 30) * 640);
  }

  const zipLevel = Math.max(
    1,
    Math.min(9, Math.round((strength / 100) * 9))
  ) as CompressionProfile['zipLevel'];

  const tierLabel: CompressionProfile['tierLabel'] =
    strength < 40 ? 'Light' : strength <= 75 ? 'Balanced' : 'Maximum';

  return {
    strength,
    imageQuality,
    imageQualityPercent,
    maxImageDimension,
    zipLevel,
    tierLabel,
  };
}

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
  profile: CompressionProfile
): Promise<File | null> {
  const { maxImageDimension: maxDim, imageQuality: quality } = profile;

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

async function compressToZip(
  file: File,
  level: CompressionProfile['zipLevel']
): Promise<File> {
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
 * Compresses an uploaded file directly in the browser using the selected
 * compression strength (10–100) and mode ('auto' | 'zip').
 */
export async function compressFileForSession(
  file: File,
  options: { mode?: CompressionMode; strength?: number } = {}
): Promise<CompressionResult> {
  const mode = options.mode ?? 'auto';
  const profile = getCompressionProfile(
    options.strength ?? DEFAULT_COMPRESSION_STRENGTH
  );

  if (file.size > MAX_COMPRESS_INPUT_BYTES) {
    throw new Error(
      `File "${file.name}" exceeds the 200 MB in-browser compression limit.`
    );
  }

  const originalSize = file.size;

  if (mode !== 'zip' && isRasterImage(file)) {
    try {
      const compressedImg = await compressImageFile(file, profile);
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

    return {
      file,
      originalSize,
      compressedSize: originalSize,
      savedBytes: 0,
      savedPercent: 0,
      method: 'original',
      note: 'Already optimized — using original image.',
    };
  }

  if (mode !== 'zip' && /\.(zip|gz|bz2|xz|7z|rar)$/i.test(file.name)) {
    return {
      file,
      originalSize,
      compressedSize: originalSize,
      savedBytes: 0,
      savedPercent: 0,
      method: 'original',
      note: 'Archive already compressed — using original.',
    };
  }

  const zippedFile = await compressToZip(file, profile.zipLevel);

  if (mode !== 'zip' && zippedFile.size >= originalSize) {
    return {
      file,
      originalSize,
      compressedSize: originalSize,
      savedBytes: 0,
      savedPercent: 0,
      method: 'original',
      note: 'Already compact — using original without ZIP overhead.',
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
