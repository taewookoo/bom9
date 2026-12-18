// Inside the Pivot Android app the page records through the app, which keeps going with the
// screen off and can be started and stopped with the volume keys. The app exposes
// window.PivotNative and announces changes with a "pivot-native" window event.

import type { ChunkText } from "./mobile-transcribe";

type Bridge = {
  start(prompt: string): string;
  stop(): void;
  pause(): void;
  resume(): void;
  state(): string;
  results(): string;
  ack(id: string): void;
  setPrompt(prompt: string): void;
  standby(): boolean;
  setStandby(on: boolean): boolean;
};

export type NativeState = { id: string; recording: boolean; paused: boolean; elapsed: number; startedAt: number };
export type NativeResult = { id: string; startedAt: number; duration: number; done: boolean; chunks: ChunkText[] };

export function nativeRecorder(): Bridge | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as Window & { PivotNative?: Bridge }).PivotNative;
  return bridge && typeof bridge.start === "function" ? bridge : null;
}

function parse<T>(read: () => string, fallback: T): T {
  try {
    return JSON.parse(read()) as T;
  } catch {
    return fallback;
  }
}

export function nativeState(): NativeState | null {
  const bridge = nativeRecorder();
  return bridge ? parse<NativeState | null>(() => bridge.state(), null) : null;
}

export function nativeResults(): NativeResult[] {
  const bridge = nativeRecorder();
  return bridge ? parse<NativeResult[]>(() => bridge.results(), []) : [];
}

export const NATIVE_EVENT = "pivot-native";
