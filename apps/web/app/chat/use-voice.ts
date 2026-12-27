"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { UIMessage } from "ai";
import { messageText } from "@/lib/stage";

export type Lang = "en-IN" | "hi-IN";
export const LANGS: Record<Lang, string> = { "en-IN": "English (India)", "hi-IN": "हिन्दी" };

/** The DOM typings ship the event types but not the (still prefixed in Chrome) recognizer itself. */
interface Recognizer {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: SpeechRecognitionErrorEvent) => void) | null;
  start(): void;
  stop(): void;
}
type RecognizerCtor = new () => Recognizer;

function recognizerCtor(): RecognizerCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognizerCtor; webkitSpeechRecognition?: RecognizerCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

/**
 * Speech in (browser recognition, transcript only fills the box), speech out (speechSynthesis)
 * and a mic level for the orb. `pulse` is bumped on every spoken word so the orb can follow it.
 */
export function useVoice(onTranscript: (text: string) => void) {
  const [lang, setLangState] = useState<Lang>("en-IN");
  const [readReplies, setReadRepliesState] = useState(false);
  const [canListen, setCanListen] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState("");
  // Bumped when recognition stops on its own, so the caller can reset its recording UI.
  const [interrupted, setInterrupted] = useState(0);
  const recognizer = useRef<Recognizer | null>(null);
  const stopping = useRef(false);
  const audio = useRef<{ ctx: AudioContext; stream: MediaStream; analyser: AnalyserNode } | null>(null);
  const pulse = useRef(0);
  const transcript = useRef(onTranscript);
  transcript.current = onTranscript;

  // Browser-only settings are read after mount so the server render matches the first client render.
  useEffect(() => {
    setCanListen(Boolean(recognizerCtor()));
    const saved = load("genie.lang");
    if (saved === "en-IN" || saved === "hi-IN") setLangState(saved);
    setReadRepliesState(load("genie.readReplies") === "1");
    return () => {
      recognizer.current?.stop();
      closeAudio();
      if ("speechSynthesis" in window) speechSynthesis.cancel();
    };
  }, []);

  function closeAudio() {
    audio.current?.stream.getTracks().forEach((t) => t.stop());
    void audio.current?.ctx.close();
    audio.current = null;
  }

  const setLang = (next: Lang) => {
    setLangState(next);
    save("genie.lang", next);
  };
  const setReadReplies = (next: boolean) => {
    setReadRepliesState(next);
    save("genie.readReplies", next ? "1" : "0");
    if (!next && "speechSynthesis" in window) speechSynthesis.cancel();
  };

  const start = useCallback(() => {
    const Ctor = recognizerCtor();
    if (!Ctor) return;
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    const r = new Ctor();
    r.lang = lang;
    r.interimResults = true;
    // Keeps listening until the user presses send or discard on the voice bar.
    r.continuous = true;
    r.onresult = (e) => transcript.current(Array.from(e.results, (res) => res[0]?.transcript ?? "").join(""));
    r.onerror = (e) =>
      setError(e.error === "not-allowed" ? "Microphone access was blocked." : e.error === "no-speech" ? "Didn't catch that. Try again." : "Voice input failed.");
    r.onend = () => {
      setListening(false);
      closeAudio();
      if (!stopping.current) setInterrupted((n) => n + 1);
      stopping.current = false;
    };
    recognizer.current = r;
    stopping.current = false;
    setError("");
    setListening(true);
    r.start();
    // A second handle on the mic, only to measure loudness for the orb; recognition works without it.
    navigator.mediaDevices
      ?.getUserMedia({ audio: true })
      .then((stream) => {
        if (recognizer.current !== r || stopping.current) return stream.getTracks().forEach((t) => t.stop());
        const ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(analyser);
        audio.current = { ctx, stream, analyser };
      })
      .catch(() => {});
  }, [lang]);

  const stop = useCallback(() => {
    stopping.current = true;
    recognizer.current?.stop();
    closeAudio();
  }, []);

  /** Mic loudness from 0 to 1, or null when no analyser is running. */
  const micLevel = useCallback((buf: { data?: Uint8Array<ArrayBuffer> }) => {
    const a = audio.current?.analyser;
    if (!a) return null;
    if (buf.data?.length !== a.fftSize) buf.data = new Uint8Array(new ArrayBuffer(a.fftSize));
    a.getByteTimeDomainData(buf.data);
    let sum = 0;
    for (const b of buf.data) sum += ((b - 128) / 128) ** 2;
    return Math.min(1, Math.sqrt(sum / buf.data.length) * 3);
  }, []);

  const speak = useCallback(
    (message: UIMessage) => {
      const text = messageText(message)
        .replace(/₹\s?([\d,]+)/g, "$1 rupees")
        .replace(/[*_#`]/g, "");
      if (!text || !("speechSynthesis" in window)) return;
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      const voices = speechSynthesis.getVoices();
      const voice = voices.find((v) => v.lang === lang) ?? voices.find((v) => v.lang.startsWith(lang.slice(0, 2)));
      if (voice) u.voice = voice;
      u.onstart = () => setSpeaking(true);
      u.onend = u.onerror = () => setSpeaking(false);
      u.onboundary = () => {
        pulse.current = performance.now();
      };
      speechSynthesis.speak(u);
    },
    [lang],
  );

  return { lang, setLang, readReplies, setReadReplies, canListen, listening, speaking, error, interrupted, start, stop, micLevel, speak, pulse };
}
