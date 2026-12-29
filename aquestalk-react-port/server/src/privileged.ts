// Host-side privileged functions: the only place in this Space allowed to
// touch subprocesses and the filesystem. Action code imports the contract
// descriptors from `@space/privileged` (generated from the block below) and
// calls them through `ctx.executePrivileged(...)`.
//
// The work itself is the verified pipeline from the Flask version:
//   AquesTalk Pi (ARM64) under qemu-aarch64-static -> per-segment 8kHz WAV
//   -> join with 8000Hz silence -> optional rubberband pitch shift
//   (-10..+10 semitones) -> Butterworth-style filters -> 16kHz MP3.
// The emulator is the qemu-aarch64-static bundled with this Space
// (server/assets/qemu, from the Ubuntu qemu-user-static 8.2.2 package),
// so synthesis does not depend on the host having qemu installed — a
// host that lost the package made every generation fail while the
// engine files alone still reported "ready". The aarch64 sysroot qemu
// loads the engine's libraries from (its -L argument) is bundled the
// same way (server/assets/qemu/sysroot, from the Ubuntu *-arm64-cross
// packages): it used to point at the host's /usr/aarch64-linux-gnu,
// which lives in the same replaceable system area the lost qemu did.
// AquesTalk Pi looks up its dictionary `aq_dic` in the folder that contains
// the executable, so `bin64/aq_dic` must exist (a symlink to ../aq_dic);
// without it synthesis fails with exit 200 and a 0-byte WAV.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { arch, homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
definePrivilegedContracts,
definePrivilegedHandlers,
z,
} from "@hatch/space-sdk";

// NOTE: the argument of definePrivilegedContracts must be self-contained —
// the build copies it verbatim into the generated contract module, which
// only imports `definePrivilegedContracts` and `z`.
export const privileged = definePrivilegedContracts({
  engineStatus: {
    request: z.object({ spaceDir: z.string() }),
    response: z.object({ ready: z.boolean(), detail: z.string() }),
    timeoutMs: 30000,
  },
  synthesizeSpeech: {
    request: z.object({
      segments: z.array(z.string().min(1).max(1000)).min(1).max(100),
      voice: z.enum(["f1", "f2"]),
      // AquesTalk Pi -s value (100 = unity); the UI's -50..+50% is already
      // converted by the action.
      speed: z.number().int().min(50).max(300),
      // Pitch shift in semitones, -10..+10, applied after synthesis with
      // ffmpeg's rubberband filter (factor = 2^(semitones/12)).
      pitchSemitones: z.number().int().min(-10).max(10),
      volume: z.number().int().min(0).max(100),
      flat: z.boolean(),
      leadSilence: z.boolean(),
      filters: z.object({
        highpass: z
          .object({ freq: z.number(), order: z.number() })
          .nullable(),
        lowpass: z
          .object({ freq: z.number(), order: z.number() })
          .nullable(),
        bandstop: z
          .object({
            minFreq: z.number(),
            maxFreq: z.number(),
            order: z.number(),
          })
          .nullable(),
      }),
      spaceDir: z.string(),
    }),
    response: z.object({
      success: z.boolean(),
      error: z.string(),
      mp3Base64: z.string(),
      durationSec: z.number(),
      segmentCount: z.number(),
    }),
    timeoutMs: 300000,
  },
});

type SynthesizeArgs = z.infer<typeof privileged.synthesizeSpeech.request>;
type Filters = SynthesizeArgs["filters"];

const AQUESTALK_URL =
  "https://www.a-quest.com/archive/package/aquestalkpi-20220207.tgz";
const SAMPLE_RATE = 8000;
const NYQUIST_LIMIT = SAMPLE_RATE / 2 - 1; // 3999

function runBuffer(
  cmd: string,
  args: string[],
  timeoutMs: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { encoding: "buffer", maxBuffer: 128 * 1024 * 1024, timeout: timeoutMs },
      (err, stdout) => {
        if (err) reject(err);
        else resolve(stdout as Buffer);
      },
    );
  });
}

async function runOk(cmd: string, args: string[], timeoutMs: number) {
  await runBuffer(cmd, args, timeoutMs);
}

function engineCandidates(spaceDir: string): string[] {
  const fromEnv = process.env.AQUESTALK_HOME;
  return [
    ...(fromEnv ? [fromEnv] : []),
    join(spaceDir, "server", "assets", "aquestalkpi"),
    join(homedir(), "workspace", "aquestalk-space", "aquestalkpi"),
    join(homedir(), "workspace", "aquestalk-check", "aquestalkpi"),
  ];
}

function findEngineHome(spaceDir: string): string | null {
  for (const home of engineCandidates(spaceDir)) {
    if (existsSync(join(home, "bin64", "AquesTalkPi"))) return home;
  }
  return null;
}

async function ensureDicLink(home: string) {
  const link = join(home, "bin64", "aq_dic");
  const target = join(home, "aq_dic");
  if (!existsSync(link) && existsSync(target)) {
    try {
      await symlink(target, link);
    } catch {
      // A read-only engine tree that already lacks the link cannot be
      // repaired here; synthesis will surface the dictionary error.
    }
  }
}

async function downloadEngine(spaceDir: string): Promise<string | null> {
  const bases = [
    join(spaceDir, "server", "assets"),
    join(tmpdir(), "aquestalkpi-cache"),
  ];
  for (const base of bases) {
    try {
      await mkdir(base, { recursive: true });
      const tgz = join(base, "aquestalkpi.tgz");
      await runOk("curl", ["-fsSL", AQUESTALK_URL, "-o", tgz], 120000);
      await runOk("tar", ["--no-same-owner", "-xzf", tgz, "-C", base], 60000);
      await rm(tgz, { force: true });
      const home = join(base, "aquestalkpi");
      const bin = join(home, "bin64", "AquesTalkPi");
      if (!existsSync(bin)) continue;
      await chmod(bin, 0o755).catch(() => undefined);
      await ensureDicLink(home);
      return home;
    } catch {
      continue;
    }
  }
  return null;
}

async function ensureEngine(spaceDir: string): Promise<string | null> {
  const found = findEngineHome(spaceDir);
  if (found) {
    await ensureDicLink(found);
    return found;
  }
  return downloadEngine(spaceDir);
}

// Resolves how to run the ARM64 engine on this host: "" means native
// (arm64 host, run the binary directly); otherwise the path or name of
// a qemu-aarch64-static executable — the copy bundled with this Space
// first, then a system one on PATH. null means no way to run it.
async function findEmulator(spaceDir: string): Promise<string | null> {
  if (arch() === "arm64") return "";
  const bundled = join(
    spaceDir,
    "server",
    "assets",
    "qemu",
    "qemu-aarch64-static",
  );
  if (existsSync(bundled)) return bundled;
  try {
    await runOk("qemu-aarch64-static", ["--version"], 5000);
    return "qemu-aarch64-static";
  } catch {
    return null;
  }
}

// Resolves the aarch64 sysroot passed to qemu as -L (the prefix the
// guest's dynamic loader searches for the engine's interpreter and
// libraries): an explicit $QEMU_LD_PREFIX wins, then the sysroot
// bundled with this Space (server/assets/qemu/sysroot), then the
// host's cross sysroot. null means emulation has no libraries to load.
function findSysroot(spaceDir: string): string | null {
  const fromEnv = process.env.QEMU_LD_PREFIX;
  if (fromEnv) return fromEnv;
  const bundled = join(spaceDir, "server", "assets", "qemu", "sysroot");
  if (existsSync(join(bundled, "lib", "ld-linux-aarch64.so.1"))) {
    return bundled;
  }
  const host = "/usr/aarch64-linux-gnu";
  if (existsSync(join(host, "lib", "ld-linux-aarch64.so.1"))) return host;
  return null;
}

function aquestalkInvocation(home: string, emulator: string, sysroot: string) {
  const bin = join(home, "bin64", "AquesTalkPi");
  if (emulator === "") return { cmd: bin, prefix: [] as string[] };
  return {
    cmd: emulator,
    prefix: ["-L", sysroot, bin],
  };
}

async function synthesizeSegment(
  home: string,
  emulator: string,
  sysroot: string,
  args: SynthesizeArgs,
  segment: string,
): Promise<Buffer | null> {
  const { cmd, prefix } = aquestalkInvocation(home, emulator, sysroot);
  const cli = [
    ...prefix,
    "-v",
    args.voice,
    "-s",
    String(args.speed),
    "-g",
    String(args.volume),
    ...(args.flat ? ["-b"] : []),
    ...(args.leadSilence ? ["-p"] : []),
    segment,
  ];
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const wav = await runBuffer(cmd, cli, 60000);
      if (
        wav.length > 44 &&
        wav.subarray(0, 4).toString("ascii") === "RIFF"
      ) {
        return wav;
      }
    } catch {
      // fall through to retry
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

/** Extract the PCM payload of a RIFF/WAVE buffer (16-bit mono expected). */
function wavPcm(wav: Buffer): Buffer | null {
  if (wav.length < 44 || wav.subarray(0, 4).toString("ascii") !== "RIFF") {
    return null;
  }
  let offset = 12;
  while (offset + 8 <= wav.length) {
    const id = wav.subarray(offset, offset + 4).toString("ascii");
    const size = wav.readUInt32LE(offset + 4);
    if (id === "data") {
      return wav.subarray(offset + 8, offset + 8 + size);
    }
    offset += 8 + size + (size % 2);
  }
  return null;
}

function wavHeader(pcmBytes: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcmBytes, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcmBytes, 40);
  return header;
}

function biquadSections(order: number): Array<1 | 2> {
  const sections: Array<1 | 2> = [];
  let remaining = Math.max(1, Math.min(10, Math.round(order)));
  while (remaining >= 2) {
    sections.push(2);
    remaining -= 2;
  }
  if (remaining === 1) sections.push(1);
  return sections;
}

function buildFilterChain(
  filters: Filters,
  pitchSemitones: number,
): string[] {
  const chain: string[] = [];
  // Pitch first: shifting moves the voice's band, so the Hz-based filters
  // below should operate on the already-shifted audio.
  if (pitchSemitones !== 0) {
    const factor = Math.pow(2, pitchSemitones / 12);
    chain.push(`rubberband=pitch=${factor.toFixed(6)}`);
  }
  if (filters.highpass) {
    const freq = Math.min(Math.max(filters.highpass.freq, 10), NYQUIST_LIMIT);
    for (const poles of biquadSections(filters.highpass.order)) {
      chain.push(`highpass=f=${freq}:poles=${poles}`);
    }
  }
  if (filters.lowpass) {
    const freq = Math.min(Math.max(filters.lowpass.freq, 10), NYQUIST_LIMIT);
    for (const poles of biquadSections(filters.lowpass.order)) {
      chain.push(`lowpass=f=${freq}:poles=${poles}`);
    }
  }
  if (filters.bandstop) {
    let hi = Math.min(filters.bandstop.maxFreq, NYQUIST_LIMIT);
    let lo = filters.bandstop.minFreq;
    if (lo >= hi) lo = Math.max(20, hi - 10);
    if (hi > lo) {
      const center = Math.round((lo + hi) / 2);
      const width = hi - lo;
      const repeats = Math.max(
        1,
        Math.ceil(Math.min(10, Math.max(1, filters.bandstop.order)) / 2),
      );
      for (let i = 0; i < repeats; i++) {
        chain.push(`bandreject=f=${center}:width_type=h:width=${width}`);
      }
    }
  }
  return chain;
}

async function synthesize(args: SynthesizeArgs) {
  const failure = (error: string) => ({
    success: false,
    error,
    mp3Base64: "",
    durationSec: 0,
    segmentCount: 0,
  });

  const home = await ensureEngine(args.spaceDir);
  if (!home) {
    return failure(
      "AquesTalk Pi エンジンが見つからず、ダウンロードもできませんでした。",
    );
  }

  const emulator = await findEmulator(args.spaceDir);
  if (emulator === null) {
    return failure(
      "ARM64エミュレータ (qemu-aarch64-static) が見つかりません。",
    );
  }

  // Under emulation the engine also needs its aarch64 libraries; a
  // missing sysroot must fail here with its own message, not as a
  // generic synthesis failure after qemu gives up on the loader.
  let sysroot = "";
  if (emulator !== "") {
    const found = findSysroot(args.spaceDir);
    if (found === null) {
      return failure(
        "ARM64用ライブラリ (sysroot) が見つかりません。",
      );
    }
    sysroot = found;
  }

  const workdir = await mkdtemp(join(tmpdir(), "aquestalk-tts-"));
  try {
    const pcms: Buffer[] = [];
    for (const segment of args.segments) {
      const wav = await synthesizeSegment(home, emulator, sysroot, args, segment);
      if (!wav) continue;
      const pcm = wavPcm(wav);
      if (pcm && pcm.length > 0) pcms.push(pcm);
    }
    if (pcms.length === 0) {
      return failure("音声の生成に失敗しました。");
    }

    // Join at the engine's own 8000Hz: 100ms of silence between segments
    // and a 2s tail, exactly as the verified Flask version did (silence
    // generated at any other rate shifts pitch and speed).
    const gap = Buffer.alloc(800 * 2);
    const tail = Buffer.alloc(16000 * 2);
    const parts: Buffer[] = [];
    pcms.forEach((pcm, i) => {
      if (i > 0) parts.push(gap);
      parts.push(pcm);
    });
    parts.push(tail);
    const combinedPcm = Buffer.concat(parts);
    const durationSec = combinedPcm.length / 2 / SAMPLE_RATE;

    const wavPath = join(workdir, "combined.wav");
    await writeFile(
      wavPath,
      Buffer.concat([wavHeader(combinedPcm.length), combinedPcm]),
    );

    const mp3Path = join(workdir, "all.mp3");
    const chain = buildFilterChain(args.filters, args.pitchSemitones);
    const ffmpegArgs = ["-y", "-v", "error", "-i", wavPath];
    if (chain.length > 0) ffmpegArgs.push("-af", chain.join(","));
    ffmpegArgs.push(
      "-ar",
      "16000",
      "-codec:a",
      "libmp3lame",
      "-b:a",
      "64k",
      mp3Path,
    );
    try {
      await runOk("ffmpeg", ffmpegArgs, 120000);
    } catch {
      return failure("フィルター処理と MP3 への変換に失敗しました。");
    }

    const mp3 = await readFile(mp3Path);
    return {
      success: true,
      error: "",
      mp3Base64: mp3.toString("base64"),
      durationSec,
      segmentCount: pcms.length,
    };
  } finally {
    await rm(workdir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export const privilegedHandlers = definePrivilegedHandlers(privileged, {
  async engineStatus(args) {
    const home = findEngineHome(args.spaceDir);
    if (!home) {
      return {
        ready: false,
        detail: "未検出（初回の生成時に自動で取得します）",
      };
    }
    await ensureDicLink(home);
    // "Ready" must mean synthesis can actually run: on an x86_64 host
    // the ARM64 engine also needs an emulator, and the emulator needs
    // the aarch64 sysroot, so check for both too.
    const emulator = await findEmulator(args.spaceDir);
    if (emulator === null) {
      return {
        ready: false,
        detail: `${home}（qemu-aarch64-static がありません）`,
      };
    }
    if (emulator !== "" && findSysroot(args.spaceDir) === null) {
      return {
        ready: false,
        detail: `${home}（ARM64用ライブラリがありません）`,
      };
    }
    return { ready: true, detail: home };
  },
  async synthesizeSpeech(args) {
    return synthesize(args);
  },
});
