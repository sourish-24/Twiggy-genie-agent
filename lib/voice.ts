import { z } from "zod";

const transcript = z.string().trim().max(2000);
const schema = z
  .strictObject({
    en: transcript,
    hi: transcript,
    durationSec: z.number().int().min(1).max(60),
  })
  .refine(({ en, hi }) => /[\p{L}\p{N}]/u.test(en + hi));

export type Voice = z.infer<typeof schema>;

export function parseVoice(input: unknown) {
  if (input === undefined) return undefined;
  const result = schema.safeParse(input);
  if (!result.success) throw Error("INVALID_VOICE");
  return result.data;
}
