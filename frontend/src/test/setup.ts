import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import React from "react";
import { afterEach, vi } from "vitest";

afterEach(() => {
  cleanup();
});

// matchMedia mock for jsdom
if (typeof window !== "undefined" && !window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

// ResizeObserver mock for jsdom
if (typeof globalThis.ResizeObserver === "undefined") {
  class MockResizeObserver {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }
  globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
}

// IntersectionObserver mock for jsdom
if (typeof globalThis.IntersectionObserver === "undefined") {
  class MockIntersectionObserver {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
    takeRecords = vi.fn(() => []);
  }
  globalThis.IntersectionObserver =
    MockIntersectionObserver as unknown as typeof IntersectionObserver;
}

// URL.createObjectURL / revokeObjectURL mock
if (typeof URL.createObjectURL === "undefined") {
  URL.createObjectURL = vi.fn(() => "blob:mock-object-url");
}
if (typeof URL.revokeObjectURL === "undefined") {
  URL.revokeObjectURL = vi.fn();
}

// ScrollTo mock
if (typeof window !== "undefined") {
  window.scrollTo = vi.fn();
}
if (typeof HTMLElement !== "undefined" && !HTMLElement.prototype.scrollIntoView) {
  HTMLElement.prototype.scrollIntoView = vi.fn();
}

// AudioContext mock
class MockAudioContext {
  state = "running";
  currentTime = 0;
  sampleRate = 16000;
  createAnalyser = vi.fn(() => ({
    fftSize: 256,
    frequencyBinCount: 128,
    getByteTimeDomainData: vi.fn(),
    getFloatTimeDomainData: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));
  createMediaStreamSource = vi.fn(() => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));
  createGain = vi.fn(() => ({
    gain: { value: 1 },
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));
  close = vi.fn(async () => undefined);
  resume = vi.fn(async () => undefined);
}

if (typeof window !== "undefined" && !("AudioContext" in window)) {
  (window as unknown as Record<string, unknown>).AudioContext = MockAudioContext;
}
if (typeof window !== "undefined" && !("webkitAudioContext" in window)) {
  (window as unknown as Record<string, unknown>).webkitAudioContext = MockAudioContext;
}

// MediaRecorder mock
class MockMediaRecorder {
  state: "inactive" | "recording" | "paused" = "inactive";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  static isTypeSupported = vi.fn(() => true);
  start = vi.fn(() => {
    this.state = "recording";
  });
  stop = vi.fn(() => {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["mock-audio"], { type: "audio/webm" }) });
    this.onstop?.();
  });
}

if (typeof globalThis.MediaRecorder === "undefined") {
  globalThis.MediaRecorder = MockMediaRecorder as unknown as typeof MediaRecorder;
}

// navigator.mediaDevices mock
if (typeof navigator !== "undefined") {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => ({
        getTracks: () => [{ stop: vi.fn(), enabled: true, kind: "audio" }],
      })),
      enumerateDevices: vi.fn(async () => []),
    },
  });
}

// React Three Fiber & Drei mocks (avoid WebGL errors in jsdom)
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children?: React.ReactNode }) =>
    React.createElement("div", { "data-testid": "r3f-canvas" }, children),
  useFrame: vi.fn(),
  useThree: vi.fn(() => ({
    camera: {},
    gl: { domElement: document.createElement("canvas") },
    scene: {},
  })),
}));

vi.mock("@react-three/drei", () => ({
  Environment: () => null,
  OrbitControls: () => null,
  Html: ({ children }: { children?: React.ReactNode }) =>
    React.createElement("div", null, children),
  useGLTF: vi.fn(() => ({ scene: {}, nodes: {}, materials: {}, animations: [] })),
  useAnimations: vi.fn(() => ({ actions: {}, names: [] })),
}));
