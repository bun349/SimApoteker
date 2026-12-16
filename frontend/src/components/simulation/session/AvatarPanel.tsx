import { Component, Suspense, useCallback, useState, type ReactNode } from "react";
import { Canvas } from "@react-three/fiber";
import { Environment, Lightformer, OrbitControls } from "@react-three/drei";
import { Loader2, User } from "lucide-react";
import { cn } from "@/lib/utils";
import { BrunetteAvatarModel } from "@/components/simulation/session/BrunetteAvatarModel";
import type { LipSyncAudioLike } from "@/hooks/usePatientAudio";
import type {
  ElevenLabsAlignment,
  EmotionSegment,
  PatientEmotion,
} from "@/lib/avatarVisemes";

export type { ElevenLabsAlignment, EmotionSegment, PatientEmotion };

export interface AvatarPanelProps {
  /** Path GLB avatar di folder public */
  modelUrl?: string;
  /** Audio element aktif (HTMLAudioElement atau jam lip-sync sintetis) untuk sinkronisasi lip-sync */
  audioElement?: LipSyncAudioLike | null;
  /** Character-level alignment dari ElevenLabs TTS (`with-timestamps`) */
  alignment?: ElevenLabsAlignment | null;
  /** Status emosi pasien untuk blending ekspresi wajah (fallback global) */
  emotion?: PatientEmotion;
  /** Daftar emosi per kalimat untuk transisi ekspresi wajah dinamis mengikuti alignment audio */
  emotionSegments?: EmotionSegment[] | null;
  /** Menandakan pasien sedang berpikir menyiapkan respons sebelum audio diputar */
  thinking?: boolean;
  /** Fallback gambar 2D jika WebGL / GLB gagal dimuat */
  avatarUrl?: string;
  name: string;
  subtitle: string;
  initials?: string;
  patientStatus?: string;
  virtualStatus?: string;
  speaking?: boolean;
  /** Mode panggung penuh tanpa bar header/footer kartu (avatar tetap berpijak di bawah) */
  frameless?: boolean;
  className?: string;
}

interface ErrorBoundaryProps {
  fallback: ReactNode;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class AvatarCanvasErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

export function AvatarPanel({
  modelUrl,
  audioElement = null,
  alignment = null,
  emotion = "neutral",
  emotionSegments = null,
  thinking = false,
  avatarUrl,
  name,
  subtitle,
  initials,
  patientStatus = "Pasien Mendengarkan",
  virtualStatus = "Siap berdialog",
  speaking = false,
  frameless = false,
  className = "",
}: AvatarPanelProps) {
  const [loadedModelUrl, setLoadedModelUrl] = useState<string | null>(null);
  const isModelReady = Boolean(modelUrl && loadedModelUrl === modelUrl);

  const handleModelLoaded = useCallback(() => {
    if (modelUrl) {
      setLoadedModelUrl(modelUrl);
    }
  }, [modelUrl]);

  const computedInitials =
    initials ??
    name
      .split(" ")
      .map((w) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();

  const fallbackView = (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center">
      {avatarUrl ? (
        <img
          src={avatarUrl}
          alt={name}
          className="max-h-full w-full max-w-xs rounded-2xl object-cover"
        />
      ) : (
        <div className="grid aspect-square w-44 place-items-center rounded-full bg-white text-slate-400 ring-1 ring-line sm:w-52">
          <User size={72} strokeWidth={1.25} />
        </div>
      )}
      <p className="text-xs text-muted">
        Pratinjau avatar 3D tidak tersedia pada perangkat ini.
      </p>
    </div>
  );

  const canvasBlock = (
    <div
      className={cn(
        "relative flex-1 overflow-hidden",
        frameless
          ? "h-full w-full"
          : "min-h-[300px] bg-gradient-to-b from-slate-50 to-slate-100/80",
      )}
    >
      {!isModelReady && (
        <div
          className={cn(
            "pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 backdrop-blur-[1px]",
            frameless ? "bg-cream/80 dark:bg-[#0b1220]/80" : "bg-slate-50/80",
          )}
        >
          <Loader2 size={24} className="animate-spin text-navy-900 dark:text-gold-400" />
          <span className="text-xs font-medium text-muted">Memuat avatar pasien 3D...</span>
        </div>
      )}

      <AvatarCanvasErrorBoundary fallback={fallbackView}>
        <Canvas
          dpr={[1, 2]}
          camera={{
            position: frameless ? [0, 1.43, 1.32] : [0, 1.47, 1.32],
            fov: 32,
            near: 0.1,
            far: 50,
          }}
          gl={{ antialias: true, alpha: frameless, powerPreference: "high-performance" }}
        >
          {!frameless && <color attach="background" args={["#f4f7fb"]} />}

          {/* Pencahayaan potret 3-titik agar kontur alis, mata, pipi, dan senyum terbaca jelas */}
          <ambientLight intensity={0.45} />
          <directionalLight position={[1.6, 2.3, 1.8]} intensity={1.55} color="#fff7ed" />
          <directionalLight position={[-1.8, 1.7, 1.2]} intensity={0.55} color="#e0f2fe" />
          <directionalLight position={[-0.8, 2.2, -1.5]} intensity={0.65} color="#ffffff" />

          <Environment resolution={256} frames={1}>
            <Lightformer
              form="rect"
              intensity={1.35}
              position={[0.8, 2.2, 2]}
              scale={[3.5, 2, 1]}
              target={[0, 1.5, 0]}
            />
            <Lightformer
              form="ring"
              intensity={0.75}
              position={[-2, 1.8, 1.5]}
              scale={2}
              target={[0, 1.5, 0]}
            />
          </Environment>

          <Suspense fallback={null}>
            {modelUrl && (
              <BrunetteAvatarModel
                key={modelUrl}
                modelUrl={modelUrl}
                audioElement={audioElement}
                alignment={alignment}
                emotion={emotion}
                emotionSegments={emotionSegments}
                thinking={thinking}
                onLoaded={handleModelLoaded}
              />
            )}
          </Suspense>

          <OrbitControls
            target={frameless ? [0, 1.4, 0] : [0, 1.44, 0]}
            enablePan={false}
            enableDamping
            dampingFactor={0.08}
            minDistance={0.78}
            maxDistance={2.0}
            minPolarAngle={Math.PI * 0.36}
            maxPolarAngle={Math.PI * 0.6}
            minAzimuthAngle={-Math.PI * 0.25}
            maxAzimuthAngle={Math.PI * 0.25}
          />
        </Canvas>
      </AvatarCanvasErrorBoundary>
    </div>
  );

  if (frameless) {
    return (
      <div className={cn("relative h-full w-full overflow-hidden", className)}>{canvasBlock}</div>
    );
  }

  return (
    <section
      className={cn(
        "flex min-h-[420px] flex-col justify-between overflow-hidden rounded-xl border border-line bg-white lg:h-full lg:min-h-0",
        className,
      )}
    >
      {/* Bar status atas */}
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3 text-xs">
        <span className="inline-flex items-center gap-2 font-medium text-ink">
          <span
            className={cn(
              "h-2 w-2 rounded-full transition-colors",
              speaking ? "bg-amber-500" : "bg-emerald-500",
            )}
          />
          {patientStatus}
        </span>
      </div>

      {/* Area Canvas 3D Avatar */}
      {canvasBlock}

      {/* Bar identitas pasien di bawah */}
      <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-navy-900">
            {computedInitials}
          </span>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-semibold text-ink">{name}</p>
            <p className="truncate text-xs text-muted">{subtitle}</p>
          </div>
        </div>
        <span className="shrink-0 rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-muted">
          {virtualStatus}
        </span>
      </div>
    </section>
  );
}

export default AvatarPanel;
