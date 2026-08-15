import { deriveImage } from "./derivatives";

const [, , inputPath, outputDir] = process.argv;

if (!inputPath || !outputDir) {
  console.error("图片处理子进程参数无效");
  process.exitCode = 1;
} else {
  void deriveImage(inputPath, outputDir)
    .then((result) => {
      process.stdout.write(JSON.stringify(result));
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : "图片处理失败");
      process.exitCode = 1;
    });
}
