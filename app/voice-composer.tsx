"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Mic, Play, Sparkles, Square, Trash2, X } from "lucide-react";
import type { Voice } from "../lib/voice";

type Phase =
  | "idle"
  | "setup"
  | "loading"
  | "ready"
  | "permission"
  | "recording"
  | "processing"
  | "review"
  | "error";
type Props = {
  revision: string;
  disabled: boolean;
  names: string[];
  onSend: (voice: Voice) => void;
  children: ReactNode;
};

const sampleRate = 16000;
const maxSamples = sampleRate * 60;

export function VoiceComposer({
  revision,
  disabled,
  names,
  onSend,
  children,
}: Props) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(false);
  const [voice, setVoice] = useState<Voice>();
  const worker = useRef<Worker | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<AudioWorkletNode | null>(null);
  const recording = useRef<Float32Array | null>(null);
  const attempt = useRef(0);
  const enabled = useRef(false);

  function closeAudio() {
    attempt.current++;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    recorder.current?.disconnect();
    recorder.current = null;
    void audio.current?.close().catch(() => {});
    audio.current = null;
  }
  function dispose() {
    closeAudio();
    worker.current?.terminate();
    worker.current = null;
    recording.current = null;
  }
  function reset() {
    dispose();
    setPlaying(false);
    setVoice(undefined);
    setPhase("idle");
  }
  function fail(message: string) {
    reset();
    setError(message);
    setPhase("error");
  }
  useEffect(() => {
    // Discard stale recordings if another client changes the order or chat.
    reset();
  }, [revision]);
  useEffect(() => {
    window.addEventListener("pagehide", reset);
    return () => {
      window.removeEventListener("pagehide", reset);
      dispose();
    };
  }, []);
  useEffect(() => {
    if (
      phase !== "ready" &&
      phase !== "processing" &&
      phase !== "permission" &&
      phase !== "recording"
    )
      return;
    const timer = window.setTimeout(
      () => {
        if (phase === "ready") reset();
        else fail("Voice timed out. Try recording again.");
      },
      phase === "recording" ? 65000 : 90000,
    );
    return () => window.clearTimeout(timer);
  }, [phase]);

  function prepare() {
    if (
      !navigator.mediaDevices?.getUserMedia ||
      !window.AudioWorkletNode ||
      !window.DecompressionStream ||
      !window.WebAssembly ||
      !window.AudioContext
    )
      return fail("Voice needs a supported browser and a secure connection.");
    setProgress(0);
    setPhase("loading");
    try {
      const w = new Worker("/voice/worker.js");
      worker.current = w;
      const failed = () => {
        if (worker.current === w)
          fail(
            "Couldn’t load or process voice. Check your connection and retry.",
          );
      };
      w.onerror = failed;
      w.onmessage = ({ data }) => {
        if (worker.current !== w) return;
        if (data.type === "progress") setProgress(data.percent);
        if (data.type === "ready") {
          enabled.current = true;
          setPhase("ready");
        }
        if (data.type === "error") failed();
        if (data.type === "result") {
          w.terminate();
          worker.current = null;
          if (!/[\p{L}\p{N}]/u.test(data.en + data.hi))
            return fail("No speech detected. Try recording again.");
          if (Math.max(data.en.length, data.hi.length) > 2000)
            return fail("Please record a shorter message.");
          setVoice({
            en: data.en,
            hi: data.hi,
            durationSec: Math.ceil(recording.current!.length / sampleRate),
          });
          setPhase("review");
        }
      };
      w.postMessage({
        type: "prepare",
        base: process.env.NEXT_PUBLIC_TINYASR_BASE_URL,
      });
    } catch {
      fail("Voice couldn’t start in this browser.");
    }
  }

  async function record() {
    setPhase("permission");
    setSeconds(0);
    const id = ++attempt.current;
    try {
      const ctx = new AudioContext({ sampleRate });
      audio.current = ctx;
      await ctx.resume();
      if (id !== attempt.current) return;
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1 },
      });
      if (id !== attempt.current) {
        mic.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = mic;
      await ctx.audioWorklet.addModule("/voice/recorder.js");
      if (id !== attempt.current) return;
      const node = new AudioWorkletNode(ctx, "voice-recorder", {
        channelCount: 1,
        channelCountMode: "explicit",
      });
      recorder.current = node;
      const samples = new Float32Array(maxSamples);
      let length = 0;
      node.port.onmessage = ({ data }: MessageEvent<Float32Array | null>) => {
        if (id !== attempt.current) return;
        if (data) {
          const part = data.subarray(0, maxSamples - length);
          samples.set(part, length);
          length += part.length;
          setSeconds(Math.floor(length / sampleRate));
          if (length < maxSamples) return;
        }
        closeAudio();
        if (length < sampleRate / 4)
          return fail("Recording too short. Try again.");
        recording.current = samples.slice(0, length);
        setSeconds(Math.ceil(length / sampleRate));
        setPhase("processing");
        const pcm = recording.current.slice();
        worker.current!.postMessage(
          { type: "transcribe", pcm, names: [...new Set(names)].slice(0, 32) },
          [pcm.buffer],
        );
      };
      mic.getAudioTracks()[0].onended = () => {
        if (id === attempt.current) fail("Microphone disconnected. Try again.");
      };
      node.onprocessorerror = () => {
        if (id === attempt.current) fail("Recording interrupted. Try again.");
      };
      ctx.createMediaStreamSource(mic).connect(node);
      node.connect(ctx.destination); // The worklet emits silence, never mic feedback.
      setPhase("recording");
    } catch {
      if (id === attempt.current)
        fail("Couldn’t start recording. Check microphone access.");
    }
  }

  async function play() {
    if (playing) {
      closeAudio();
      setPlaying(false);
      return;
    }
    const pcm = recording.current!;
    const ctx = new AudioContext();
    audio.current = ctx;
    const source = ctx.createBufferSource();
    source.buffer = ctx.createBuffer(1, pcm.length, sampleRate);
    source.buffer.getChannelData(0).set(pcm);
    source.connect(ctx.destination);
    source.onended = () => {
      if (audio.current === ctx) {
        closeAudio();
        setPlaying(false);
      }
    };
    setPlaying(true);
    await ctx.resume();
    if (audio.current === ctx) source.start();
  }

  const capturing = phase === "recording";
  const preview = phase === "processing" || phase === "review";
  const active = capturing || preview || phase === "permission";
  return (
    <>
      {phase === "idle" ? (
        <>
          {children}
          <button
            type="button"
            className="icon"
            aria-label="Voice order"
            title="Voice order"
            disabled={disabled}
            onClick={() => (enabled.current ? prepare() : setPhase("setup"))}
          >
            <Mic />
          </button>
        </>
      ) : (
        <>
          <div className="voice-row">
            {preview && (
              <button
                type="button"
                className="icon"
                aria-label={playing ? "Stop playback" : "Play recording"}
                onClick={() =>
                  void play().catch(() => {
                    closeAudio();
                    setPlaying(false);
                  })
                }
              >
                {playing ? <Square fill="currentColor" /> : <Play />}
              </button>
            )}
            <div className="voice-info" role="status">
              {phase === "setup" && (
                <>
                  <span className="voice-brand">
                    <Sparkles size={14} aria-hidden="true" />
                    Powered by TinyASR · English + हिन्दी · ~65 MiB on first use
                  </span>
                  <small>
                    Audio stays on this device. When you send, Genie and its AI
                    provider receive the transcripts.
                  </small>
                </>
              )}
              {phase === "loading" && (
                <>
                  Preparing voice · {progress}%
                  <progress max="100" value={progress} />
                </>
              )}
              {phase === "ready" && (
                <span className="voice-placeholder">
                  Ready, speak for up to 60s
                </span>
              )}
              {phase === "error" && error}
              {phase === "permission" && "Waiting for microphone…"}
              {capturing && (
                <strong>
                  <i className="voice-dot" /> Recording · {seconds}s
                </strong>
              )}
              {preview && (
                <>
                  Voice · {seconds}s
                  <small>
                    {phase === "processing"
                      ? "Transcribing…"
                      : "Send transcripts"}
                  </small>
                </>
              )}
            </div>
            <button
              type="button"
              className="icon"
              aria-label={active ? "Delete recording" : "Close voice"}
              onClick={reset}
            >
              {active ? <Trash2 /> : <X />}
            </button>
            {(phase === "setup" || phase === "error") && (
              <button type="button" disabled={disabled} onClick={prepare}>
                {phase === "setup" ? "Enable" : "Retry"}
              </button>
            )}
            {phase === "ready" && (
              <button
                type="button"
                className="primary"
                disabled={disabled}
                onClick={record}
              >
                <Mic /> Record
              </button>
            )}
            {capturing && (
              <button
                type="button"
                className="primary icon"
                aria-label="Stop recording"
                onClick={() => recorder.current?.port.postMessage("stop")}
              >
                <Square fill="currentColor" />
              </button>
            )}
            {preview && (
              <button
                type="button"
                className="primary icon"
                aria-label="Send voice order"
                disabled={disabled || !voice}
                onClick={() => {
                  if (voice) {
                    onSend(voice);
                    reset();
                  }
                }}
              >
                <ArrowUp />
              </button>
            )}
          </div>
          {phase === "ready" && (
            <small className="voice-note">
              Genie AI is powered by TinyASR and may make mistakes.
            </small>
          )}
        </>
      )}
    </>
  );
}
