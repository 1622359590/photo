import { z } from "zod";

const environmentSchema = z.object({
  DATABASE_URL: z.string().url(),
  OSS_MASTER_KEY_B64: canonicalBase64Key("OSS_MASTER_KEY_B64"),
  APP_ORIGIN: z.string().url(),
  UPLOAD_SESSION_KEY_B64: canonicalBase64Key("UPLOAD_SESSION_KEY_B64"),
});

export type AppEnvironment = z.infer<typeof environmentSchema>;

export function parseEnvironment(input: NodeJS.ProcessEnv = process.env): AppEnvironment {
  return environmentSchema.parse({
    DATABASE_URL: input.DATABASE_URL,
    OSS_MASTER_KEY_B64: input.OSS_MASTER_KEY_B64,
    APP_ORIGIN: input.APP_ORIGIN,
    UPLOAD_SESSION_KEY_B64: input.UPLOAD_SESSION_KEY_B64,
  });
}

function canonicalBase64Key(name: string) {
  return z.string().transform((value, context) => {
    const decoded = Buffer.from(value, "base64");
    if (decoded.length !== 32 || decoded.toString("base64") !== value) {
      context.addIssue({
        code: "custom",
        message: `${name} 必须是恰好 32 字节的 canonical Base64 密钥`,
      });
      return z.NEVER;
    }
    return value;
  });
}

export function databaseUrl(): string {
  return z.string().url().parse(process.env.DATABASE_URL);
}
