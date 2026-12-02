import { Check, Lock, Rocket, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import orb from "@/assets/orb.png";

export type SecurityStage = 1 | 2 | 3;

interface OSxRocketTrackProps {
  stage: SecurityStage;
  progress: 0 | 50 | 100;
  checkingSession?: boolean;
}

const STAGES: ReadonlyArray<{
  stage: SecurityStage;
  title: string;
  subtitle: string;
  pct: string;
}> = [
  {
    stage: 1,
    title: "Email & Password",
    subtitle: "Verify owner credentials",
    pct: "0%",
  },
  {
    stage: 2,
    title: "Authenticator TOTP",
    subtitle: "Confirm 6-digit AAL2 code",
    pct: "50%",
  },
  {
    stage: 3,
    title: "Launch Yash OS",
    subtitle: "AAL2 session verified",
    pct: "100%",
  },
];

function RocketGlyph({
  activeFlame,
  launched,
  className,
}: {
  activeFlame: boolean;
  launched: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative flex items-center justify-center",
        launched && "motion-safe:scale-105",
        className,
      )}
    >
      <svg
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
        className="h-10 w-10 drop-shadow-[0_6px_18px_rgba(56,189,248,0.35)]"
      >
        {/* Exhaust glow when mid-flight or launching */}
        {activeFlame && (
          <path
            d="M24 44C20.8 40.5 20.5 36.8 22 34.5H26C27.5 36.8 27.2 40.5 24 44Z"
            className="fill-cyan/80"
          />
        )}
        {/* Fins */}
        <path
          d="M17 28L11.5 34.5L17.5 33.5L19 28H17Z"
          className="fill-primary/80"
        />
        <path
          d="M31 28L36.5 34.5L30.5 33.5L29 28H31Z"
          className="fill-primary/80"
        />
        {/* Body */}
        <path
          d="M24 5C18.5 11.5 16.5 19.5 17.5 32.5H30.5C31.5 19.5 29.5 11.5 24 5Z"
          className="fill-foreground stroke-primary"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        {/* Window */}
        <circle
          cx="24"
          cy="19"
          r="3.5"
          className="fill-cyan/90 stroke-background"
          strokeWidth="1.5"
        />
      </svg>
    </div>
  );
}

export function OSxRocketTrack({
  stage,
  progress,
  checkingSession = false,
}: OSxRocketTrackProps) {
  const desktopRocketBottom = stage === 1 ? "6%" : stage === 2 ? "46%" : "82%";
  const mobileRocketLeft = stage === 1 ? "4%" : stage === 2 ? "46%" : "86%";

  return (
    <div data-testid="osx-progress-track" className="w-full">
      {/* Mobile / Tablet Compact Trajectory Header */}
      <div className="glass rounded-2xl p-4 lg:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <img
              src={orb}
              alt=""
              width={28}
              height={28}
              className="h-7 w-7 shrink-0"
            />
            <div>
              <div className="font-display text-sm font-semibold text-foreground">
                OSx Security
              </div>
              <div className="text-[11px] text-muted-foreground">
                {checkingSession
                  ? "Checking session…"
                  : STAGES[stage - 1]?.title}
              </div>
            </div>
          </div>
          <span
            data-testid="osx-progress-pct-mobile"
            className="rounded-full border border-glass-border bg-secondary/60 px-2.5 py-0.5 font-mono text-xs font-semibold text-foreground"
          >
            {progress}%
          </span>
        </div>

        {/* Horizontal mini launch bar */}
        <div className="relative mt-4 h-9 px-2">
          <div className="absolute inset-x-4 top-1/2 h-1 -translate-y-1/2 rounded-full bg-secondary" />
          <div
            className="bg-gradient-primary absolute left-4 top-1/2 h-1 -translate-y-1/2 rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none"
            style={{ width: `calc(${progress}% - 16px)` }}
          />
          <div
            data-testid="osx-rocket-mobile"
            className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rotate-90 transition-[left] duration-700 ease-out motion-reduce:transition-none"
            style={{ left: mobileRocketLeft }}
          >
            <RocketGlyph
              activeFlame={stage >= 2}
              launched={stage === 3}
              className="scale-75"
            />
          </div>
        </div>

        <div className="mt-1 flex items-center justify-between text-[10px] font-medium text-muted-foreground">
          <span className={cn(stage >= 1 && "text-foreground")}>
            1. Password
          </span>
          <span className={cn(stage >= 2 && "text-foreground")}>2. TOTP</span>
          <span className={cn(stage === 3 && "text-cyan")}>3. Launch</span>
        </div>
      </div>

      {/* Desktop Left Trajectory Panel */}
      <div className="glass relative hidden h-full flex-col justify-between overflow-hidden rounded-3xl p-7 lg:flex">
        <img
          src={orb}
          alt=""
          width={180}
          height={180}
          className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 opacity-25 float-slow"
        />

        <div className="relative z-10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img src={orb} alt="" width={36} height={36} className="h-9 w-9" />
            <div>
              <div className="font-display text-lg font-semibold tracking-tight text-foreground">
                Yash OS
              </div>
              <div className="text-[11px] font-medium uppercase tracking-widest text-muted-foreground">
                OSx Security
              </div>
            </div>
          </div>
          <span
            data-testid="osx-progress-pct"
            className="rounded-full border border-glass-border bg-secondary/60 px-3 py-1 font-mono text-xs font-semibold text-foreground"
          >
            {progress}%
          </span>
        </div>

        {/* Vertical Launch Rail + Milestones */}
        <div className="relative z-10 my-6 flex flex-1 items-stretch gap-6 py-2">
          {/* Vertical track with animated rocket */}
          <div className="relative flex w-14 shrink-0 justify-center">
            <div className="absolute inset-y-3 w-1.5 rounded-full bg-secondary/80" />
            <div
              className="bg-gradient-primary absolute bottom-3 w-1.5 rounded-full transition-[height] duration-700 ease-out motion-reduce:transition-none"
              style={{
                height:
                  progress === 0
                    ? "8%"
                    : progress === 50
                      ? "48%"
                      : "calc(100% - 24px)",
              }}
            />

            {/* Orbit / Midpoint / Pad dots */}
            <span
              className={cn(
                "absolute top-3 h-3 w-3 rounded-full border-2 transition-colors",
                stage === 3
                  ? "border-cyan bg-cyan"
                  : "border-glass-border bg-background",
              )}
            />
            <span
              className={cn(
                "absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 transition-colors",
                stage >= 2
                  ? "border-primary bg-primary"
                  : "border-glass-border bg-background",
              )}
            />
            <span
              className={cn(
                "absolute bottom-3 h-3 w-3 rounded-full border-2 transition-colors",
                stage >= 1
                  ? "border-primary bg-primary"
                  : "border-glass-border bg-background",
              )}
            />

            {/* Moving Rocket */}
            <div
              data-testid="osx-rocket-desktop"
              className="absolute left-1/2 -translate-x-1/2 transition-[bottom] duration-700 ease-out motion-reduce:transition-none"
              style={{ bottom: desktopRocketBottom }}
            >
              <RocketGlyph activeFlame={stage >= 2} launched={stage === 3} />
            </div>
          </div>

          {/* Stage Readout */}
          <div className="flex flex-1 flex-col justify-between py-1">
            {[...STAGES].reverse().map((item) => {
              const isDone = stage > item.stage;
              const isActive = stage === item.stage;
              return (
                <div
                  key={item.stage}
                  className={cn(
                    "rounded-2xl border px-3.5 py-3 transition-colors",
                    isActive
                      ? "border-primary/40 bg-primary/10"
                      : isDone
                        ? "border-success/30 bg-success/5"
                        : "border-glass-border/50 bg-secondary/20 opacity-70",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                      {isDone ? (
                        <Check className="h-3.5 w-3.5 text-success" />
                      ) : item.stage === 3 ? (
                        <Rocket
                          className={cn(
                            "h-3.5 w-3.5",
                            isActive ? "text-cyan" : "text-muted-foreground",
                          )}
                        />
                      ) : item.stage === 2 ? (
                        <ShieldCheck
                          className={cn(
                            "h-3.5 w-3.5",
                            isActive ? "text-primary" : "text-muted-foreground",
                          )}
                        />
                      ) : (
                        <Lock
                          className={cn(
                            "h-3.5 w-3.5",
                            isActive ? "text-primary" : "text-muted-foreground",
                          )}
                        />
                      )}
                      <span>{item.title}</span>
                    </div>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {item.pct}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {item.subtitle}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between border-t border-glass-border/60 pt-4 text-[11px] text-muted-foreground">
          <span>Verified AAL2 protection</span>
          <span>Single-owner vault</span>
        </div>
      </div>
    </div>
  );
}
