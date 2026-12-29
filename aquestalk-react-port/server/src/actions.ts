// Actions for the AquesTalk TTS Space.
//
// Synthesis itself runs on the host through the privileged functions in
// `server/src/privileged.ts` (AquesTalk Pi under QEMU + ffmpeg filters);
// these actions split the text, call the engine, persist the MP3 as a blob
// plus a history row, and hand back playable URLs.

import { defineAction, z, type ActionsModule } from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import { privileged } from "@space/privileged";
import * as schema from "./schema";

const filterInput = z.object({
  highpass: z
    .object({
      freq: z.number().min(20).max(2000),
      order: z.number().int().min(1).max(10),
    })
    .nullable(),
  lowpass: z
    .object({
      freq: z.number().min(500).max(15000),
      order: z.number().int().min(1).max(10),
    })
    .nullable(),
  bandstop: z
    .object({
      minFreq: z.number().min(20).max(20000),
      maxFreq: z.number().min(21).max(20000),
      order: z.number().int().min(1).max(10),
    })
    .nullable(),
});

const generationShape = z.object({
  id: z.number(),
  text: z.string(),
  voice: z.string(),
  speedPercent: z.number(),
  pitchSemitones: z.number(),
  volume: z.number(),
  flat: z.boolean(),
  leadSilence: z.boolean(),
  splitByLine: z.boolean(),
  filtersJson: z.string(),
  durationSec: z.number(),
  segmentCount: z.number(),
  createdAt: z.string(),
  audioUrl: z.string(),
});

type GenerationRow = typeof schema.generations.$inferSelect;

async function toShape(
  ctx: { blobs: { getUrl(key: string): Promise<string> } },
  row: GenerationRow,
): Promise<z.infer<typeof generationShape>> {
  return {
    id: row.id,
    text: row.text,
    voice: row.voice,
    speedPercent: row.speedPercent,
    pitchSemitones: row.pitchSemitones,
    volume: row.volume,
    flat: row.flat,
    leadSilence: row.leadSilence,
    splitByLine: row.splitByLine,
    filtersJson: row.filtersJson,
    durationSec: row.durationSec,
    segmentCount: row.segmentCount,
    createdAt: row.createdAt.toISOString(),
    audioUrl: await ctx.blobs.getUrl(row.blobKey),
  };
}

function splitSegments(text: string, splitByLine: boolean): string[] {
  // Punctuation mode splits *after* each sentence-ending mark, keeping it
  // on its segment — the same segmentation the verified Flask version used.
  const raw = splitByLine ? text.split(/\r?\n/) : text.split(/(?<=\u3002)/);
  return raw
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .slice(0, 100);
}

export const Actions = {
  getEngineStatus: defineAction({
    description:
      "Reports whether the AquesTalk Pi engine binary is available on the host.",
    request: z.object({}),
    response: z.object({ ready: z.boolean(), detail: z.string() }),
    privileged: [privileged.engineStatus],
    async handler(ctx) {
      return ctx.executePrivileged(privileged.engineStatus, {
        spaceDir: ctx.spaceDir,
      });
    },
  }),

  synthesize: defineAction({
    description:
      "Synthesizes Japanese text with AquesTalk Pi, applies the pitch shift (-10..+10 semitones) and chosen audio filters, stores the MP3, and returns the new history entry with a playable URL.",
    request: z.object({
      text: z.string().trim().min(1).max(20000),
      voice: z.enum(["f1", "f2"]),
      speedPercent: z.number().int().min(-50).max(50),
      pitchSemitones: z.number().int().min(-10).max(10),
      volume: z.number().int().min(0).max(100),
      flat: z.boolean(),
      leadSilence: z.boolean(),
      splitByLine: z.boolean(),
      filters: filterInput,
    }),
    response: z.object({ generation: generationShape }),
    privileged: [privileged.synthesizeSpeech],
    async handler(ctx, args) {
      const segments = splitSegments(args.text, args.splitByLine);
      if (segments.length === 0) {
        throw new Error("読み上げるテキストがありません。");
      }
      const result = await ctx.executePrivileged(
        privileged.synthesizeSpeech,
        {
          segments,
          voice: args.voice,
          speed: 100 + args.speedPercent,
          pitchSemitones: args.pitchSemitones,
          volume: args.volume,
          flat: args.flat,
          leadSilence: args.leadSilence,
          filters: args.filters,
          spaceDir: ctx.spaceDir,
        },
      );
      if (!result.success) {
        throw new Error(result.error || "音声の生成に失敗しました。");
      }

      const db = ctx.db<typeof schema>();
      const blobKey = `generations/${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}.mp3`;
      const bytes = Buffer.from(result.mp3Base64, "base64");
      await ctx.blobs.put(blobKey, bytes, { contentType: "audio/mpeg" });

      const inserted = await db
        .insert(schema.generations)
        .values({
          text: args.text,
          voice: args.voice,
          speedPercent: args.speedPercent,
          pitchSemitones: args.pitchSemitones,
          volume: args.volume,
          flat: args.flat,
          leadSilence: args.leadSilence,
          splitByLine: args.splitByLine,
          filtersJson: JSON.stringify(args.filters),
          blobKey,
          durationSec: result.durationSec,
          segmentCount: result.segmentCount,
        })
        .returning();
      const row = inserted[0];
      if (!row) throw new Error("履歴への保存に失敗しました。");
      ctx.invalidateQueries();
      return { generation: await toShape(ctx, row) };
    },
  }),

  listGenerations: defineAction({
    description: "Lists past generations, newest first, with playable URLs.",
    request: z.object({
      limit: z.number().int().positive().max(100).default(30),
    }),
    response: z.object({ generations: z.array(generationShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.generations)
        .orderBy(desc(schema.generations.id))
        .limit(args.limit);
      const generations = await Promise.all(
        rows.map((row) => toShape(ctx, row)),
      );
      return { generations };
    },
  }),

  deleteGeneration: defineAction({
    description: "Deletes one generation's history row and its stored MP3.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.generations)
        .where(eq(schema.generations.id, args.id))
        .limit(1);
      const row = rows[0];
      if (row) {
        await ctx.blobs.delete(row.blobKey).catch(() => undefined);
        await db
          .delete(schema.generations)
          .where(eq(schema.generations.id, args.id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
