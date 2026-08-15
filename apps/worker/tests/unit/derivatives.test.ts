import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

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
  it("processes a high-resolution input under explicit Sharp resource bounds without a full-resolution output buffer", async () => {
    const inputDirectory = await temporaryDirectory();
    const outputDirectory = await temporaryDirectory();
    const inputPath = join(inputDirectory, "large-source.jpg");
    await sharp({
      create: { width: 10_500, height: 10_000, channels: 3, background: "#334455" },
    }).jpeg({ quality: 70 }).toFile(inputPath);

    const result = await deriveImage(inputPath, outputDirectory);
    const display = await sharp(result.displayPath).metadata();

    expect(result).toMatchObject({ width: 10_500, height: 10_000 });
    expect(display.width).toBeLessThanOrEqual(2_560);
    expect(display.height).toBeLessThanOrEqual(2_560);
    expect(sharp.concurrency()).toBe(1);
    expect(sharp.cache().memory.max).toBe(64);
  }, 30_000);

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

  it("uses a true HEIC/HEVC fixture and processes it when this Sharp build supports HEIF input", async () => {
    const inputPath = fileURLToPath(new URL("../fixtures/source-hevc.heic", import.meta.url));
    const fixture = await readFile(inputPath);
    expect(fixture.subarray(4, 12).toString("ascii")).toBe("ftypheic");
    expect(fixture.includes(Buffer.from("hvc1"))).toBe(true);
    expect(fixture.includes(Buffer.from("av01"))).toBe(false);
    const outputDirectory = await temporaryDirectory();
    const canDecodeHevc = await sharp(inputPath).rotate().toBuffer().then(
      () => true,
      () => false,
    );
    if (canDecodeHevc) {
      const result = await deriveImage(inputPath, outputDirectory);
      const display = await sharp(result.displayPath).metadata();
      expect(result).toMatchObject({ width: 64, height: 48 });
      expect(display).toMatchObject({ format: "jpeg", space: "srgb", width: 64, height: 48 });
    } else {
      await expect(deriveImage(inputPath, outputDirectory)).rejects.toThrow(
        "当前服务器不支持 HEIC 解码，可保留原片并稍后重试",
      );
    }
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
