import { mkdir } from "node:fs/promises";
import { extname, join } from "node:path";

import sharp from "sharp";

const heicDecodeError = "当前服务器不支持 HEIC 解码，可保留原片并稍后重试";
const maximumInputPixels = 150_000_000;

sharp.cache({ memory: 64, files: 8, items: 32 });
sharp.concurrency(1);

export type DerivedImage = {
  thumbnailPath: string;
  displayPath: string;
  width: number;
  height: number;
};

export async function deriveImage(inputPath: string, outputDir: string): Promise<DerivedImage> {
  if (isHeicPath(inputPath) && !sharp.format.heif.input.file) {
    throw new Error(heicDecodeError);
  }

  await mkdir(outputDir, { recursive: true });
  const thumbnailPath = join(outputDir, "thumb.jpg");
  const displayPath = join(outputDir, "display.jpg");
  const source = sharp(inputPath, {
    limitInputPixels: maximumInputPixels,
    sequentialRead: true,
  });
  let metadata: Awaited<ReturnType<typeof source.metadata>>;
  try {
    metadata = await source.metadata();
  } catch (error) {
    if (isHeicPath(inputPath)) throw new Error(heicDecodeError);
    throw error;
  }
  if (!metadata.width || !metadata.height) throw new Error("图片尺寸无效");
  const swapsAxes = metadata.orientation !== undefined && metadata.orientation >= 5 && metadata.orientation <= 8;
  const width = swapsAxes ? metadata.height : metadata.width;
  const height = swapsAxes ? metadata.width : metadata.height;
  const image = sharp(inputPath, {
    limitInputPixels: maximumInputPixels,
    sequentialRead: true,
  }).rotate();

  try {
    await Promise.all([
      image
        .clone()
        .resize(640, 640, { fit: "inside", withoutEnlargement: true })
        .toColorspace("srgb")
        .jpeg({ quality: 82, mozjpeg: true })
        .toFile(thumbnailPath),
      image
        .clone()
        .resize(2560, 2560, { fit: "inside", withoutEnlargement: true })
        .toColorspace("srgb")
        .jpeg({ quality: 88, mozjpeg: true })
        .toFile(displayPath),
    ]);
  } catch (error) {
    if (isHeicPath(inputPath)) throw new Error(heicDecodeError);
    throw error;
  }

  return {
    thumbnailPath,
    displayPath,
    width,
    height,
  };
}

function isHeicPath(inputPath: string): boolean {
  const extension = extname(inputPath).toLowerCase();
  return extension === ".heic" || extension === ".heif";
}
