import WebSocket from "ws";
import type { SttProvider, SttStream, SttEvents } from "./types";

const SAMPLE_RATE = 16_000;
const FRAME_MS = 200;
const MAX_QUEUED_FRAMES = 150;
const MAX_SILENCE_FILL = 150;
const SILENCE_FRAME = Buffer.alloc((SAMPLE_RATE * FRAME_MS) / 1000 * 2);
const MODEL = process.env.ELEVENLABS_STT_MODEL || "scribe_v3_live";
const PROVIDER_ERROR_TYPES = new Set([
  "error",
  "auth_error",
  "quota_exceeded",
  "commit_throttled",
  "unaccepted_terms",
  "rate_limited",
  "queue_overflow",
  "resource_exhausted",
  "session_time_limit_exceeded",
  "input_error",
  "invalid_request",
  "chunk_size_exceeded",
  "insufficient_audio_activity",
  "transcriber_error",
]);

type AudioFrame = { pcm: Buffer; seq: number };
type Message = Record<string, unknown>;

function isProviderError(type: string): boolean {
  return PROVIDER_ERROR_TYPES.has(type);
}

export class ElevenLabsStt implements SttProvider {
  open(
    o: { channel: 0 | 1; lang: string; offsetMs: number; diarize: boolean },
    ev: SttEvents
  ): SttStream {
    const apiKey = process.env.ELEVENLABS_API_KEY || process.env.STT_API_KEY;
    if (!apiKey) {
      ev.onError(
        `stt ch${o.channel}: ElevenLabs API key is missing (set ELEVENLABS_API_KEY or STT_API_KEY)`
      );
      return { send() {}, finish: async () => {} };
    }

    const query = new URLSearchParams({
      model_id: MODEL,
      audio_format: "pcm_16000",
      language_code: o.lang,
      commit_strategy: "vad",
      vad_silence_threshold_secs: "0.8",
    });
    if (o.diarize) query.set("diarize", "true");

    const ws = new WebSocket(
      `wss://api.elevenlabs.io/v1/speech-to-text/realtime?${query}`,
      { headers: { "xi-api-key": apiKey } }
    );
    const queue: AudioFrame[] = [];
    const segmentTimes = new Map<number, number>();
    let ready = false;
    let failed = false;
    let finishing = false;
    let finalCommitSent = false;
    let audioMs = 0;
    let partial = "";
    let partialStartMs: number | null = null;
    let lastCommittedMs = 0;
    let segmentIndex = 0;
    let finishPromise: Promise<void> | null = null;
    let resolveFinish: (() => void) | null = null;
    let finishTimer: NodeJS.Timeout | undefined;
    let closeTimer: NodeJS.Timeout | undefined;
    const reportedErrors = new Set<string>();

    const report = (message: string) => {
      if (reportedErrors.has(message)) return;
      reportedErrors.add(message);
      ev.onError(message);
    };

    const estimatedStartMs = () =>
      Math.max(lastCommittedMs, Math.max(0, audioMs - 2_000));

    const emitPartial = (text: string) => {
      if (!text) return;
      if (partialStartMs === null) partialStartMs = estimatedStartMs();
      partial = text;
      ev.onSeg({
        id: `c${o.channel}-${segmentIndex}`,
        speaker: o.channel === 0 ? "You" : "Remote",
        t: Math.round(o.offsetMs + partialStartMs),
        text,
        final: false,
      });
    };

    const emitFinal = (text: string) => {
      const finalText = text.trim() || partial;
      if (!finalText) {
        partial = "";
        partialStartMs = null;
        return;
      }

      const startMs = partialStartMs ?? estimatedStartMs();
      const id = segmentIndex;
      const t = Math.round(o.offsetMs + startMs);
      ev.onSeg({
        id: `c${o.channel}-${id}`,
        speaker: o.channel === 0 ? "You" : "Remote",
        t,
        text: finalText,
        final: true,
      });
      segmentTimes.set(id, startMs);
      if (segmentTimes.size > 100) {
        const oldest = segmentTimes.keys().next().value;
        if (oldest !== undefined) segmentTimes.delete(oldest);
      }
      segmentIndex++;
      lastCommittedMs = Math.max(startMs, Math.max(0, audioMs - 2_000));
      partial = "";
      partialStartMs = null;
    };

    const sendFrame = (frame: AudioFrame) => {
      audioMs = Math.max(audioMs, (frame.seq + 1) * FRAME_MS);
      ws.send(
        JSON.stringify({
          message_type: "input_audio_chunk",
          audio_base_64: frame.pcm.toString("base64"),
          commit: false,
          sample_rate: SAMPLE_RATE,
        }),
        (error) => {
          if (error) report(`stt ch${o.channel}: ElevenLabs send failed: ${error.message}`);
        }
      );
    };

    const drainQueue = () => {
      if (!ready || ws.readyState !== WebSocket.OPEN) return;
      while (queue.length) sendFrame(queue.shift()!);
    };

    const finishProvider = () => {
      if (!ready || finalCommitSent || ws.readyState !== WebSocket.OPEN) return;
      drainQueue();
      finalCommitSent = true;
      ws.send(
        JSON.stringify({
          message_type: "input_audio_chunk",
          audio_base_64: "",
          commit: true,
          sample_rate: SAMPLE_RATE,
        }),
        (error) => {
          if (error) report(`stt ch${o.channel}: ElevenLabs final commit failed: ${error.message}`);
        }
      );
      closeTimer = setTimeout(() => ws.close(), 2_000);
    };

    const completeFinish = () => {
      if (!resolveFinish) return;
      clearTimeout(finishTimer);
      clearTimeout(closeTimer);
      resolveFinish();
      resolveFinish = null;
    };

    ws.on("message", (raw) => {
      let message: Message;
      try {
        message = JSON.parse(raw.toString()) as Message;
      } catch {
        report(`stt ch${o.channel}: ElevenLabs sent an unreadable response`);
        return;
      }

      const type = typeof message.message_type === "string" ? message.message_type : "";
      if (type === "session_started") {
        ready = true;
        drainQueue();
        if (finishing) finishProvider();
        return;
      }
      if (type === "partial_transcript") {
        emitPartial(typeof message.text === "string" ? message.text.trim() : "");
        return;
      }
      if (type === "committed_transcript" || type === "committed_transcript_with_timestamps") {
        emitFinal(typeof message.text === "string" ? message.text : "");
        return;
      }
      if (type === "diarized_transcript" && o.diarize) {
        const index = message.segment_index;
        const words = Array.isArray(message.words) ? message.words as Message[] : [];
        const speakerId = words.find((word) => typeof word.speaker_id === "string")?.speaker_id;
        if (!Number.isInteger(index) || typeof message.text !== "string" || typeof speakerId !== "string") {
          return;
        }
        const speakerNumber = Number(speakerId.match(/\d+$/)?.[0] ?? 0);
        const speaker = speakerNumber === 0 ? "Remote" : `Speaker ${speakerNumber + 1}`;
        const startMs = segmentTimes.get(index as number) ?? estimatedStartMs();
        ev.onSeg({
          id: `c${o.channel}-${index}`,
          speaker,
          t: Math.round(o.offsetMs + startMs),
          text: message.text,
          final: true,
        });
        return;
      }
      if (isProviderError(type)) {
        const detail = typeof message.error === "string" ? `: ${message.error}` : "";
        failed = true;
        report(`stt ch${o.channel}: ElevenLabs ${type}${detail}`);
        ws.close();
      }
    });

    ws.on("unexpected-response", (_request, response) => {
      failed = true;
      report(
        `stt ch${o.channel}: ElevenLabs server answered HTTP ${response.statusCode} (check the API key and realtime STT access)`
      );
    });
    ws.on("error", (error) => {
      report(`stt ch${o.channel}: ElevenLabs connection failed: ${error.message}`);
    });
    ws.on("close", (code, reason) => {
      ready = false;
      emitFinal(partial);
      if (!finishing && !failed) {
        report(`stt ch${o.channel}: ElevenLabs connection closed (${code}${reason.length ? `: ${reason.toString()}` : ""})`);
      }
      completeFinish();
    });

    return {
      send(pcm, seq) {
        if (finishing || failed) return;
        audioMs = Math.max(audioMs, (seq + 1) * FRAME_MS);
        const frame = { pcm, seq };
        if (ready && ws.readyState === WebSocket.OPEN) {
          sendFrame(frame);
          return;
        }
        if (queue.length >= MAX_QUEUED_FRAMES) {
          queue.shift();
          report(`stt ch${o.channel}: ElevenLabs connection was slow; oldest audio frames were dropped`);
        }
        queue.push(frame);
      },
      finish() {
        if (finishPromise) return finishPromise;
        finishing = true;
        finishPromise = new Promise<void>((resolve) => {
          resolveFinish = resolve;
          if (ws.readyState === WebSocket.CLOSED) {
            emitFinal(partial);
            completeFinish();
            return;
          }
          finishTimer = setTimeout(() => {
            if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
            emitFinal(partial);
            completeFinish();
          }, 5_000);
          if (ready) finishProvider();
          else if (ws.readyState !== WebSocket.CONNECTING) ws.close();
        });
        return finishPromise;
      },
    };
  }
}
