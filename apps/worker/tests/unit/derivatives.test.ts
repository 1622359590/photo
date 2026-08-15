import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";

import { deriveImage } from "../../src/derivatives";

const temporaryDirectories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "team-photo-derivatives-test-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("deriveImage", () => {
  it.each([
    { name: "landscape", width: 1200, height: 800 },
    { name: "portrait", width: 500, height: 1000 },
  ])("creates bounded sRGB JPEG derivatives without enlargement for $name input", async ({ width, height }) => {
    const inputDirectory = await temporaryDirectory();
    const outputDirectory = await temporaryDirectory();
    const inputPath = join(inputDirectory, "source.jpg");
    await sharp({ create: { width, height, channels: 3, background: "#d38b4f" } }).jpeg().toFile(inputPath);

    const result = await deriveImage(inputPath, outputDirectory);
    const thumbnail = await sharp(result.thumbnailPath).metadata();
    const display = await sharp(result.displayPath).metadata();

    expect(thumbnail).toMatchObject({ format: "jpeg", space: "srgb" });
    expect(display).toMatchObject({ format: "jpeg", space: "srgb", width, height });
    expect(thumbnail.width).toBeLessThanOrEqual(Math.min(640, width));
    expect(thumbnail.height).toBeLessThanOrEqual(Math.min(640, height));
    expect(display.width).toBeLessThanOrEqual(2560);
    expect(display.height).toBeLessThanOrEqual(2560);
    expect(result).toMatchObject({ width, height });
  });

  it("rotates EXIF-oriented JPEG input before reporting derivative dimensions", async () => {
    const inputDirectory = await temporaryDirectory();
    const outputDirectory = await temporaryDirectory();
    const inputPath = join(inputDirectory, "rotated.jpg");
    await sharp({ create: { width: 400, height: 800, channels: 3, background: "#d38b4f" } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toFile(inputPath);

    const result = await deriveImage(inputPath, outputDirectory);
    const display = await sharp(result.displayPath).metadata();

    expect(result).toMatchObject({ width: 800, height: 400 });
    expect(display).toMatchObject({ width: 800, height: 400 });
  });

  it("processes a generated HEIC fixture when this Sharp build supports HEIF input", async () => {
    if (!sharp.format.heif.input.file) return;
    const inputDirectory = await temporaryDirectory();
    const outputDirectory = await temporaryDirectory();
    const inputPath = join(inputDirectory, "source.heic");
    await sharp({ create: { width: 600, height: 400, channels: 3, background: "#d38b4f" } })
      .heif({ compression: "av1" })
      .toFile(inputPath);

    const result = await deriveImage(inputPath, outputDirectory);
    const display = await sharp(result.displayPath).metadata();

    expect(result).toMatchObject({ width: 600, height: 400 });
    expect(display).toMatchObject({ format: "jpeg", space: "srgb", width: 600, height: 400 });
  });

  it("reports the safe HEIC decoder failure when this Sharp build has no HEIF input support", async () => {
    if (sharp.format.heif.input.file) return;
    const inputDirectory = await temporaryDirectory();
    const outputDirectory = await temporaryDirectory();
    const inputPath = join(inputDirectory, "source.heic");
    await writeFile(inputPath, "not-a-heic-file");

    await expect(deriveImage(inputPath, outputDirectory)).rejects.toThrow(
      "当前服务器不支持 HEIC 解码，可保留原片并稍后重试",
    );
  });
});
