// Drizzle schema for this space: one row per generated utterance, with the
// MP3 bytes held in blob storage under `blobKey`.

import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const generations = sqliteTable("generations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  text: text("text").notNull(),
  voice: text("voice").notNull(),
  speedPercent: integer("speed_percent").notNull(),
  pitchSemitones: integer("pitch_semitones").notNull().default(0),
  volume: integer("volume").notNull(),
  flat: integer("flat", { mode: "boolean" }).notNull(),
  leadSilence: integer("lead_silence", { mode: "boolean" }).notNull(),
  splitByLine: integer("split_by_line", { mode: "boolean" }).notNull(),
  filtersJson: text("filters_json").notNull(),
  blobKey: text("blob_key").notNull(),
  durationSec: real("duration_sec").notNull(),
  segmentCount: integer("segment_count").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
