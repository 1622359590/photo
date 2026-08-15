import { z } from "zod";

const environmentSchema = z.object({
  DATABASE_URL: z.string().url(),
  OSS_MASTER_KEY_B64: z.string().min(1),
  APP_ORIGIN: z.string().url(),
});

export type AppEnvironment = z.infer<typeof environmentSchema>;

export function parseEnvironment(input: NodeJS.ProcessEnv = process.env): AppEnvironment {
  return environmentSchema.parse({
    DATABASE_URL: input.DATABASE_URL,
    OSS_MASTER_KEY_B64: input.OSS_MASTER_KEY_B64,
    APP_ORIGIN: input.APP_ORIGIN,
  });
}

export function databaseUrl(): string {
  return z.string().url().parse(process.env.DATABASE_URL);
}
