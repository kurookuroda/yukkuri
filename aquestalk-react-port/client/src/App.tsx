import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
SafeAreaTopScrim,
setFailureNoticeText,
} from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import { api, type ApiResponse } from "./api";
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();

setFailureNoticeText(() => "処理に失敗しました。もう一度お試しください。");

type Generation = ApiResponse<typeof api, "synthesize">["generation"];

interface BandFilter {
  enabled: boolean;
  freq: number;
  order: number;
}
interface BandstopFilter {
  enabled: boolean;
  minFreq: number;
  maxFreq: number;
  order: number;
}

const ORDER_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "—";
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return m > 0 ? `${m}分${s.toFixed(1)}秒` : `${s.toFixed(1)}秒`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("ja-JP");
}

function formatPitch(semitones: number): string {
  return `${semitones > 0 ? "+" : ""}${semitones} 半音`;
}

function SliderRow(props: {
  label: string;
  value: string;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-sm font-medium text-[var(--text)]">
          {props.label}
        </span>
        <span className="font-mono text-sm text-[var(--dim)]">
          {props.value}
        </span>
      </div>
      <div className="mt-1">{props.children}</div>
    </div>
  );
}

const sliderClass =
  "w-full accent-[var(--accent)] h-8 cursor-pointer";

export function App() {
  const queryClient = useQueryClient();

  const [text, setText] = useState("");
  const [textError, setTextError] = useState("");
  const [voice, setVoice] = useState<"f1" | "f2">("f1");
  const [speedPercent, setSpeedPercent] = useState(0);
  const [pitchSemitones, setPitchSemitones] = useState(0);
  const [volume, setVolume] = useState(100);
  const [flat, setFlat] = useState(false);
  const [leadSilence, setLeadSilence] = useState(false);
  const [splitByLine, setSplitByLine] = useState(false);

  const [highpass, setHighpass] = useState<BandFilter>({
    enabled: false,
    freq: 220,
    order: 8,
  });
  const [lowpass, setLowpass] = useState<BandFilter>({
    enabled: false,
    freq: 3000,
    order: 8,
  });
  const [bandstop, setBandstop] = useState<BandstopFilter>({
    enabled: false,
    minFreq: 1000,
    maxFreq: 2000,
    order: 8,
  });

  const [current, setCurrent] = useState<Generation | null>(null);
  const [failure, setFailure] = useState("");
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const engine = useQuery({
    queryKey: ["engine-status"],
    queryFn: () => api.getEngineStatus({}),
  });

  const history = useQuery({
    queryKey: ["generations"],
    queryFn: () => api.listGenerations({ limit: 30 }),
  });

  const synthesize = useMutation({
    mutationFn: async () =>
      await api.synthesize({
        text,
        voice,
        speedPercent,
        pitchSemitones,
        volume,
        flat,
        leadSilence,
        splitByLine,
        filters: {
          highpass: highpass.enabled
            ? { freq: highpass.freq, order: highpass.order }
            : null,
          lowpass: lowpass.enabled
            ? { freq: lowpass.freq, order: lowpass.order }
            : null,
          bandstop: bandstop.enabled
            ? {
                minFreq: bandstop.minFreq,
                maxFreq: bandstop.maxFreq,
                order: bandstop.order,
              }
            : null,
        },
      }),
    onSuccess: (data) => {
      setFailure("");
      setCurrent(data.generation);
      void queryClient.invalidateQueries({ queryKey: ["generations"] });
      void queryClient.invalidateQueries({ queryKey: ["engine-status"] });
    },
    onError: (error) => {
      setFailure(
        error instanceof Error ? error.message : "音声の生成に失敗しました。",
      );
    },
  });

  const remove = useMutation({
    mutationFn: async (id: number) => await api.deleteGeneration({ id }),
    onSuccess: (_data, id) => {
      if (current?.id === id) setCurrent(null);
      void queryClient.invalidateQueries({ queryKey: ["generations"] });
    },
    onError: (error) => {
      setFailure(
        error instanceof Error ? error.message : "削除に失敗しました。",
      );
    },
  });

  useEffect(() => {
    if (current && audioRef.current) {
      audioRef.current.load();
    }
  }, [current]);

  const handleGenerate = () => {
    if (!text.trim()) {
      setTextError("テキストを入力してください。");
      return;
    }
    setTextError("");
    setFailure("");
    synthesize.mutate();
  };

  const handleClear = () => {
    setCurrent(null);
    setFailure("");
  };

  const orderSelect = (
    label: string,
    value: number,
    onChange: (v: number) => void,
  ) => (
    <label className="flex items-center gap-2 text-sm text-[var(--dim)]">
      <span>{label}</span>
      <select
        aria-label={label}
        className="min-h-9 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 font-mono text-sm text-[var(--text)]"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {ORDER_OPTIONS.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-2xl px-4 pb-10">
        {/* Engine status */}
        <div className="flex items-center gap-2 pt-4 text-xs text-[var(--dim)]">
          <span
            aria-hidden
            className="inline-block h-2 w-2 rounded-full"
            style={{
              backgroundColor: engine.data?.ready
                ? "var(--teal)"
                : "var(--accent)",
            }}
          />
          {engine.isPending
            ? "エンジンを確認中…"
            : engine.data?.ready
              ? "AquesTalk Pi エンジン準備完了"
              : "エンジン未検出（初回の生成時に自動で取得します）"}
        </div>

        {/* Text input */}
        <section className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
          <label
            htmlFor="tts-text"
            className="text-sm font-semibold text-[var(--text)]"
          >
            読み上げるテキスト
          </label>
          <textarea
            id="tts-text"
            {...FIELDS.synthesize.text}
            className="mt-2 min-h-32 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] p-3 text-base text-[var(--text)]"
            placeholder="ここに読み上げたいテキストを入力してください。句点「。」で文を区切ると、より自然な音声になります。"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="mt-1 flex items-center justify-between">
            {textError ? (
              <p className="text-sm text-[var(--accent)]">{textError}</p>
            ) : (
              <span />
            )}
            <span className="font-mono text-xs text-[var(--dim)]">
              {text.length} 文字
            </span>
          </div>

          {/* Voice */}
          <div className="mt-3">
            <span className="text-sm font-medium text-[var(--text)]">音声</span>
            <div
              role="radiogroup"
              aria-label="音声"
              className="mt-1 grid grid-cols-2 gap-2"
            >
              {(
                [
                  { value: "f1", label: "女声1 (f1)" },
                  { value: "f2", label: "女声2 (f2)" },
                ] as const
              ).map((v) => (
                <button
                  key={v.value}
                  type="button"
                  role="radio"
                  aria-checked={voice === v.value}
                  onClick={() => setVoice(v.value)}
                  className="min-h-11 rounded-md border px-3 py-2 text-sm font-medium"
                  style={{
                    borderColor:
                      voice === v.value
                        ? "var(--accent)"
                        : "var(--border)",
                    backgroundColor:
                      voice === v.value
                        ? "var(--accent-soft)"
                        : "var(--surface)",
                    color: "var(--text)",
                  }}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </div>

          {/* Speed / pitch / volume */}
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <SliderRow
              label="速度"
              value={`${speedPercent > 0 ? "+" : ""}${speedPercent}%`}
            >
              <input
                {...FIELDS.synthesize.speedPercent}
                type="range"
                aria-label="速度"
                className={sliderClass}
                value={speedPercent}
                onChange={(e) => setSpeedPercent(Number(e.target.value))}
              />
            </SliderRow>
            <SliderRow label="ピッチ" value={formatPitch(pitchSemitones)}>
              <input
                {...FIELDS.synthesize.pitchSemitones}
                type="range"
                aria-label="ピッチ"
                className={sliderClass}
                value={pitchSemitones}
                onChange={(e) => setPitchSemitones(Number(e.target.value))}
              />
            </SliderRow>
            <SliderRow label="音量" value={`${volume}`}>
              <input
                {...FIELDS.synthesize.volume}
                type="range"
                aria-label="音量"
                className={sliderClass}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
              />
            </SliderRow>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
            ピッチは半音単位で -10〜+10
            です。生成後に音の高さだけを変える処理（長さは変わりません）で、大きく動かすと声の感じが変わります。実用範囲は ±4 半音くらいまでです。
          </p>

          {/* Options */}
          <div className="mt-4 space-y-2">
            {(
              [
                {
                  label: "棒読み（アクセントを平板にする）",
                  checked: flat,
                  set: setFlat,
                },
                {
                  label: "先頭に0.5秒の無音を付ける",
                  checked: leadSilence,
                  set: setLeadSilence,
                },
                {
                  label: "行で分割する",
                  checked: splitByLine,
                  set: setSplitByLine,
                },
              ] as const
            ).map((opt) => (
              <label
                key={opt.label}
                className="flex min-h-9 cursor-pointer items-center gap-2 text-sm text-[var(--text)]"
              >
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-[var(--accent)]"
                  checked={opt.checked}
                  onChange={(e) => opt.set(e.target.checked)}
                />
                {opt.label}
              </label>
            ))}
            <p className="text-xs leading-relaxed text-[var(--dim)]">
              「行で分割する」をチェックすると、テキストを改行ごとに別々のセグメントとして処理します。句点が少ない箇条書きのテキストで有用です。
            </p>
          </div>
        </section>

        {/* Filters */}
        <section className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
          <h2 className="text-sm font-semibold text-[var(--text)]">
            オーディオフィルター
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
            AquesTalk Pi
            の出力は8kHzのため、フィルターの上限は4,000Hz（ナイキスト）未満です。範囲を超える指定は上限に丸めます。
          </p>

          {/* Highpass */}
          <div className="mt-4 border-t border-[var(--border)] pt-3">
            <label className="flex min-h-9 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="h-5 w-5 accent-[var(--accent)]"
                checked={highpass.enabled}
                onChange={(e) =>
                  setHighpass({ ...highpass, enabled: e.target.checked })
                }
              />
              <span className="text-sm font-medium text-[var(--text)]">
                ハイパスフィルター
              </span>
            </label>
            {highpass.enabled && (
              <div className="mt-2 grid gap-3 pl-7 sm:grid-cols-[1fr_auto] sm:items-end">
                <SliderRow
                  label="カットオフ周波数"
                  value={`${highpass.freq}Hz`}
                >
                  <input
                    {...FIELDS.synthesize.filters.highpass.freq}
                    type="range"
                    aria-label="ハイパス カットオフ周波数"
                    className={sliderClass}
                    value={highpass.freq}
                    onChange={(e) =>
                      setHighpass({ ...highpass, freq: Number(e.target.value) })
                    }
                  />
                </SliderRow>
                {orderSelect("ハイパス 次数", highpass.order, (v) =>
                  setHighpass({ ...highpass, order: v }),
                )}
              </div>
            )}
          </div>

          {/* Lowpass */}
          <div className="mt-4 border-t border-[var(--border)] pt-3">
            <label className="flex min-h-9 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="h-5 w-5 accent-[var(--accent)]"
                checked={lowpass.enabled}
                onChange={(e) =>
                  setLowpass({ ...lowpass, enabled: e.target.checked })
                }
              />
              <span className="text-sm font-medium text-[var(--text)]">
                ローパスフィルター
              </span>
            </label>
            {lowpass.enabled && (
              <div className="mt-2 grid gap-3 pl-7 sm:grid-cols-[1fr_auto] sm:items-end">
                <SliderRow
                  label="カットオフ周波数"
                  value={`${lowpass.freq}Hz`}
                >
                  <input
                    {...FIELDS.synthesize.filters.lowpass.freq}
                    type="range"
                    aria-label="ローパス カットオフ周波数"
                    step={10}
                    className={sliderClass}
                    value={lowpass.freq}
                    onChange={(e) =>
                      setLowpass({ ...lowpass, freq: Number(e.target.value) })
                    }
                  />
                </SliderRow>
                {orderSelect("ローパス 次数", lowpass.order, (v) =>
                  setLowpass({ ...lowpass, order: v }),
                )}
              </div>
            )}
          </div>

          {/* Bandstop */}
          <div className="mt-4 border-t border-[var(--border)] pt-3">
            <label className="flex min-h-9 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="h-5 w-5 accent-[var(--accent)]"
                checked={bandstop.enabled}
                onChange={(e) =>
                  setBandstop({ ...bandstop, enabled: e.target.checked })
                }
              />
              <span className="text-sm font-medium text-[var(--text)]">
                バンドストップフィルター
              </span>
            </label>
            {bandstop.enabled && (
              <div className="mt-2 grid gap-3 pl-7">
                <SliderRow
                  label="最小周波数"
                  value={`${bandstop.minFreq}Hz`}
                >
                  <input
                    {...FIELDS.synthesize.filters.bandstop.minFreq}
                    type="range"
                    aria-label="バンドストップ 最小周波数"
                    step={10}
                    className={sliderClass}
                    value={bandstop.minFreq}
                    onChange={(e) => {
                      const minFreq = Number(e.target.value);
                      setBandstop({
                        ...bandstop,
                        minFreq,
                        maxFreq: Math.max(bandstop.maxFreq, minFreq + 10),
                      });
                    }}
                  />
                </SliderRow>
                <SliderRow
                  label="最大周波数"
                  value={`${bandstop.maxFreq}Hz`}
                >
                  <input
                    {...FIELDS.synthesize.filters.bandstop.maxFreq}
                    type="range"
                    aria-label="バンドストップ 最大周波数"
                    step={10}
                    className={sliderClass}
                    value={bandstop.maxFreq}
                    onChange={(e) => {
                      const maxFreq = Number(e.target.value);
                      setBandstop({
                        ...bandstop,
                        maxFreq,
                        minFreq: Math.min(bandstop.minFreq, maxFreq - 10),
                      });
                    }}
                  />
                </SliderRow>
                {orderSelect("バンドストップ 次数", bandstop.order, (v) =>
                  setBandstop({ ...bandstop, order: v }),
                )}
              </div>
            )}
          </div>
        </section>

        {/* Generate */}
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={synthesize.isPending}
            className="min-h-12 flex-1 rounded-md px-4 py-3 text-base font-bold text-white disabled:opacity-50"
            style={{ backgroundColor: "var(--accent)" }}
          >
            {synthesize.isPending ? "生成中…" : "音声生成"}
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={synthesize.isPending}
            className="min-h-12 rounded-md border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-base font-medium text-[var(--text)] disabled:opacity-50"
          >
            クリア
          </button>
        </div>
        {synthesize.isPending && (
          <p className="mt-2 text-sm text-[var(--dim)]">音声を生成中…</p>
        )}
        {failure && (
          <p className="mt-2 rounded-md border border-[var(--accent)] bg-[var(--accent-soft)] px-3 py-2 text-sm text-[var(--text)]">
            エラー: {failure}
          </p>
        )}

        {/* Player */}
        {current && (
          <section className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <h2 className="text-sm font-semibold text-[var(--text)]">
              生成された音声
            </h2>
            <audio
              ref={audioRef}
              controls
              className="mt-2 w-full"
              src={current.audioUrl}
            >
              お使いのブラウザはオーディオ要素をサポートしていません。
            </audio>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--dim)]">
              <span className="font-mono">
                長さ {formatDuration(current.durationSec)}
              </span>
              <span className="font-mono">
                速度 {current.speedPercent > 0 ? "+" : ""}
                {current.speedPercent}%
              </span>
              <span className="font-mono">
                ピッチ {formatPitch(current.pitchSemitones)}
              </span>
              <span className="font-mono">
                {current.segmentCount} セグメント
              </span>
              <a
                href={current.audioUrl}
                download="aquestalk.mp3"
                className="inline-flex min-h-8 items-center font-medium text-[var(--teal)] underline"
              >
                音声をダウンロード
              </a>
            </div>
          </section>
        )}

        {/* History */}
        <section className="mt-6">
          <h2 className="text-sm font-semibold text-[var(--text)]">履歴</h2>
          {history.isPending ? (
            <p className="mt-2 text-sm text-[var(--dim)]">読み込み中…</p>
          ) : history.data && history.data.generations.length > 0 ? (
            <ul className="mt-2 space-y-2">
              {history.data.generations.map((g) => (
                <li
                  key={g.id}
                  className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3"
                >
                  <p className="line-clamp-2 text-sm text-[var(--text)]">
                    {g.text}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-x-3 font-mono text-xs text-[var(--dim)]">
                    <span>{g.voice === "f1" ? "女声1" : "女声2"}</span>
                    <span>
                      速度 {g.speedPercent > 0 ? "+" : ""}
                      {g.speedPercent}%
                    </span>
                    <span>ピッチ {formatPitch(g.pitchSemitones)}</span>
                    <span>{formatDuration(g.durationSec)}</span>
                    <span>{formatDate(g.createdAt)}</span>
                  </div>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => setCurrent(g)}
                      className="min-h-9 rounded-md border border-[var(--border)] px-3 py-1 text-sm font-medium text-[var(--text)]"
                    >
                      再生
                    </button>
                    <a
                      href={g.audioUrl}
                      download="aquestalk.mp3"
                      className="inline-flex min-h-9 items-center rounded-md border border-[var(--border)] px-3 py-1 text-sm font-medium text-[var(--text)]"
                    >
                      ダウンロード
                    </a>
                    <button
                      type="button"
                      aria-label={`履歴を削除: ${g.text.slice(0, 20)}`}
                      onClick={() => remove.mutate(g.id)}
                      disabled={remove.isPending}
                      className="min-h-9 rounded-md px-3 py-1 text-sm font-medium text-[var(--accent)] disabled:opacity-50"
                    >
                      削除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-[var(--dim)]">
              まだ生成した音声はありません。
            </p>
          )}
        </section>

        <p className="mt-8 text-xs leading-relaxed text-[var(--dim)]">
          AquesTalk Pi
          は個人の非営利利用に限り無償で利用できます。ライセンス:{" "}
          <a
            href="https://www.a-quest.com/products/aquestalkpi.html"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            a-quest.com/products/aquestalkpi.html
          </a>
        </p>
      </main>
    </div>
  );
}
