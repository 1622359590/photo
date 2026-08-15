import { mkdir } from "node:fs/promises";
import { extname, join } from "node:path";

import sharp from "sharp";

const heicDecodeError = "当前服务器不支持 HEIC 解码，可保留原片并稍后重试";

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
  const image = sharp(inputPath).rotate();
  let dimensions: Awaited<ReturnType<typeof image.toBuffer>>;
  try {
    dimensions = await image.clone().toBuffer({ resolveWithObject: true });
  } catch (error) {
    if (isHeicPath(inputPath)) throw new Error(heicDecodeError);
    throw error;
  }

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

  return {
    thumbnailPath,
    displayPath,
    width: dimensions.info.width,
    height: dimensions.info.height,
  };
}

function isHeicPath(inputPath: string): boolean {
  const extension = extname(inputPath).toLowerCase();
  return extension === ".heic" || extension === ".heif";
}
