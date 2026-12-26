"use client";

import {
  AnimatePresence,
  motion,
  useAnimate,
  useAnimationFrame,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
} from "framer-motion";
import { useEffect, useId, useRef, useState } from "react";
import { BrandMark } from "@/components/ui/BrandMark";

interface CityNodeSpec {
  id: number;
  label: string;
  shortCode: string;
  ring: "inner" | "outer";
  radius: number;
  angleDeg: number;
  x: number;
  y: number;
  dotStartX: number;
  dotStartY: number;
  dotEndX: number;
  dotEndY: number;
}

const VIEW_W = 980;
const VIEW_H = 580;
const CENTER_X = VIEW_W / 2;
const CENTER_Y = VIEW_H / 2;

const ELLIPSE_SCALE_Y = 0.62;
const INV_SCALE_Y = 1 / ELLIPSE_SCALE_Y;

const INNER_RADIUS = 214;
const OUTER_RADIUS = 388;
const NODE_RADIUS = 19;
const ORBIT_DURATION_MS = 60_000;
const SWEEP_DURATION_MS = 22_000;

export const TOTAL_CITY_NODES = 20;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function buildCityNodes(): CityNodeSpec[] {
  const nodes: CityNodeSpec[] = [];

  for (let i = 0; i < 8; i++) {
    const angleDeg = -90 + i * 45;
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    nodes.push({
      id: i,
      label: `City ${String(i + 1).padStart(2, "0")}`,
      shortCode: String(i + 1).padStart(2, "0"),
      ring: "inner",
      radius: INNER_RADIUS,
      angleDeg,
      x: round2(cos * INNER_RADIUS),
      y: round2(sin * INNER_RADIUS),
      dotStartX: round2(cos * (INNER_RADIUS - 22)),
      dotStartY: round2(sin * (INNER_RADIUS - 22)),
      dotEndX: round2(cos * 56),
      dotEndY: round2(sin * 56),
    });
  }

  for (let i = 0; i < 12; i++) {
    const angleDeg = -82.5 + i * 30;
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const idx = 8 + i;
    nodes.push({
      id: idx,
      label: `City ${String(idx + 1).padStart(2, "0")}`,
      shortCode: String(idx + 1).padStart(2, "0"),
      ring: "outer",
      radius: OUTER_RADIUS,
      angleDeg,
      x: round2(cos * OUTER_RADIUS),
      y: round2(sin * OUTER_RADIUS),
      dotStartX: round2(cos * (OUTER_RADIUS - 22)),
      dotStartY: round2(sin * (OUTER_RADIUS - 22)),
      dotEndX: round2(cos * 56),
      dotEndY: round2(sin * 56),
    });
  }

  return nodes;
}

const CITY_NODES = buildCityNodes();
const INNER_NODES = CITY_NODES.filter((n) => n.ring === "inner");
const OUTER_NODES = CITY_NODES.filter((n) => n.ring === "outer");

const STORY_TICKS = Array.from({ length: 15 }, (_, i) => {
  const rad = (((i * 360) / 15 - 90) * Math.PI) / 180;
  const r1 = NODE_RADIUS - 1.5;
  const r2 = NODE_RADIUS + 1.5;
  return {
    x1: round2(Math.cos(rad) * r1),
    y1: round2(Math.sin(rad) * r1),
    x2: round2(Math.cos(rad) * r2),
    y2: round2(Math.sin(rad) * r2),
  };
});

export type ActiveStep = "idle" | "filling" | "reel" | "ticked" | "sending";

export interface SceneStatusUpdate {
  completedCount: number;
  totalCount: number;
  activeLabel: string | null;
  activeStep: ActiveStep;
}

interface LoginBrandSceneProps {
  variant?: "full" | "compact";
  parallaxX?: MotionValue<number>;
  parallaxY?: MotionValue<number>;
  onStatusChange?: (status: SceneStatusUpdate) => void;
}

/**
 * Decorative Framer Motion + SVG 20-city orbital brand constellation in dark mode.
 * Uses only CSS custom property tokens from globals.css (zero raw colors).
 */
export function LoginBrandScene({
  variant = "full",
  parallaxX,
  parallaxY,
  onStatusChange,
}: LoginBrandSceneProps) {
  const prefersReducedMotion = useReducedMotion();
  const reduced = Boolean(prefersReducedMotion);

  const [completedIds, setCompletedIds] = useState<number[]>([]);
  const [activeNodeId, setActiveNodeId] = useState<number | null>(null);
  const [activeStep, setActiveStep] = useState<ActiveStep>("idle");
  const [centerPulseKey, setCenterPulseKey] = useState(0);
  const [arrivalPulseKey, setArrivalPulseKey] = useState(0);
  const [isResetting, setIsResetting] = useState(false);
  const [introComplete, setIntroComplete] = useState(false);

  const isHiddenRef = useRef(false);
  const introReadyRef = useRef(false);
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const orbitAngle = useMotionValue(0);
  const negOrbitAngle = useTransform(orbitAngle, (a) => -a);
  const sweepAngle = useMotionValue(0);

  const zeroX = useMotionValue(0);
  const zeroY = useMotionValue(0);
  const fgParallaxX = reduced ? zeroX : parallaxX ?? zeroX;
  const fgParallaxY = reduced ? zeroY : parallaxY ?? zeroY;
  const bgParallaxX = useTransform(fgParallaxX, (v) => v * 0.45);
  const bgParallaxY = useTransform(fgParallaxY, (v) => v * 0.45);

  useAnimationFrame((_, delta) => {
    if (reduced || isHiddenRef.current || !introReadyRef.current) return;
    const clamped = Math.min(delta, 100);
    orbitAngle.set((orbitAngle.get() + (clamped / ORBIT_DURATION_MS) * 360) % 360);
    sweepAngle.set((sweepAngle.get() + (clamped / SWEEP_DURATION_MS) * 360) % 360);
  });

  useEffect(() => {
    const activeNode =
      activeNodeId !== null ? CITY_NODES[activeNodeId] ?? null : null;
    onStatusChangeRef.current?.({
      completedCount: reduced ? TOTAL_CITY_NODES : completedIds.length,
      totalCount: TOTAL_CITY_NODES,
      activeLabel: reduced ? null : activeNode?.label ?? null,
      activeStep: reduced ? "idle" : activeStep,
    });
  }, [activeNodeId, activeStep, completedIds.length, reduced]);

  useEffect(() => {
    if (reduced) {
      introReadyRef.current = true;
      return;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let remainingIds = CITY_NODES.map((n) => n.id);
    let hasStartedLoop = false;

    const clearTimer = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    const schedule = (fn: () => void, ms: number) => {
      clearTimer();
      if (cancelled || isHiddenRef.current) return;
      timerId = setTimeout(() => {
        if (cancelled || isHiddenRef.current) return;
        fn();
      }, ms);
    };

    const runNextNode = () => {
      if (cancelled || isHiddenRef.current) return;

      if (remainingIds.length === 0) {
        setActiveNodeId(null);
        setActiveStep("idle");
        setCenterPulseKey((k) => k + 1);

        schedule(() => {
          setIsResetting(true);
          setCompletedIds([]);
          remainingIds = CITY_NODES.map((n) => n.id);

          schedule(() => {
            setIsResetting(false);
            runNextNode();
          }, 520);
        }, 820);
        return;
      }

      const randomIndex = Math.floor(Math.random() * remainingIds.length);
      const pickedId = remainingIds[randomIndex];
      remainingIds = remainingIds.filter((id) => id !== pickedId);

      setActiveNodeId(pickedId);
      setActiveStep("filling");

      schedule(() => {
        setActiveStep("reel");

        schedule(() => {
          setActiveStep("ticked");
          setCompletedIds((prev) =>
            prev.includes(pickedId) ? prev : [...prev, pickedId]
          );

          schedule(() => {
            setActiveStep("sending");

            schedule(() => {
              setArrivalPulseKey((k) => k + 1);
              setActiveNodeId(null);
              setActiveStep("idle");
              schedule(runNextNode, 110);
            }, 480);
          }, 220);
        }, 340);
      }, 480);
    };

    const handleVisibilityChange = () => {
      isHiddenRef.current = document.hidden;
      if (document.hidden) {
        clearTimer();
      } else if (!cancelled) {
        if (!hasStartedLoop) {
          introReadyRef.current = true;
          hasStartedLoop = true;
          setIntroComplete(true);
          schedule(runNextNode, 180);
        } else {
          setActiveNodeId(null);
          setActiveStep("idle");
          schedule(runNextNode, 200);
        }
      }
    };

    isHiddenRef.current = document.hidden;
    document.addEventListener("visibilitychange", handleVisibilityChange);

    if (!document.hidden) {
      schedule(() => {
        introReadyRef.current = true;
        hasStartedLoop = true;
        setIntroComplete(true);
        runNextNode();
      }, 3050);
    }

    return () => {
      cancelled = true;
      clearTimer();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [reduced]);

  const effectiveCompleted = reduced
    ? CITY_NODES.map((n) => n.id)
    : completedIds;

  const renderOrbitSystem = (showLabels: boolean) => (
    <g transform={`scale(1, ${ELLIPSE_SCALE_Y})`}>
      {/* Subtle sweeping directional radar arc */}
      {!reduced && introComplete && (
        <motion.g
          style={{
            rotate: sweepAngle,
            transformOrigin: "0px 0px",
          }}
        >
          <circle cx={0} cy={0} r={OUTER_RADIUS + 18} fill="none" />
          <path
            d={`M 0 ${-OUTER_RADIUS} A ${OUTER_RADIUS} ${OUTER_RADIUS} 0 0 1 ${round2(
              OUTER_RADIUS * 0.64
            )} ${round2(-OUTER_RADIUS * 0.77)}`}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={2}
            strokeLinecap="round"
            opacity={0.35}
          />
          <path
            d={`M 0 ${-INNER_RADIUS} A ${INNER_RADIUS} ${INNER_RADIUS} 0 0 1 ${round2(
              INNER_RADIUS * 0.7
            )} ${round2(-INNER_RADIUS * 0.71)}`}
            fill="none"
            stroke="var(--primary-light)"
            strokeWidth={1.6}
            strokeLinecap="round"
            opacity={0.22}
          />
        </motion.g>
      )}

      <motion.g
        style={
          reduced
            ? undefined
            : {
                rotate: orbitAngle,
                transformOrigin: "0px 0px",
              }
        }
      >
        <circle cx={0} cy={0} r={OUTER_RADIUS + 42} fill="none" />

        {/* Radial spoke lines */}
        {CITY_NODES.map((node) => {
          const isActive = activeNodeId === node.id;
          const isDone = effectiveCompleted.includes(node.id);
          return (
            <motion.path
              key={`spoke-${node.id}`}
              d={`M 0 0 L ${node.x} ${node.y}`}
              fill="none"
              stroke={
                isActive
                  ? "var(--primary)"
                  : isDone
                    ? "var(--primary-border)"
                    : "var(--border-strong)"
              }
              strokeWidth={isActive ? 1.8 : 1.05}
              strokeLinecap="round"
              initial={
                reduced
                  ? { pathLength: 1, opacity: 0.7 }
                  : { pathLength: 0, opacity: 0 }
              }
              animate={{
                pathLength: 1,
                opacity: isActive ? 1 : isDone ? 0.8 : 0.45,
              }}
              transition={
                reduced
                  ? { duration: 0 }
                  : introComplete
                    ? { duration: 0.24, ease: "easeOut" }
                    : {
                        pathLength: {
                          delay: 2.0 + node.id * 0.028,
                          duration: 0.42,
                          ease: [0.22, 1, 0.36, 1],
                        },
                        opacity: {
                          delay: 2.0 + node.id * 0.028,
                          duration: 0.22,
                        },
                      }
              }
            />
          );
        })}

        {/* Traveling purple signal dot returning to center X */}
        {!reduced &&
          CITY_NODES.map((node) => {
            if (activeNodeId !== node.id || activeStep !== "sending") return null;
            return (
              <g key={`signal-${node.id}-${centerPulseKey}`}>
                <motion.g
                  initial={{
                    x: node.dotStartX,
                    y: node.dotStartY,
                    opacity: 0,
                    scale: 0.6,
                  }}
                  animate={{
                    x: node.dotEndX,
                    y: node.dotEndY,
                    opacity: [0, 1, 1, 0],
                    scale: [0.6, 1.15, 1, 0.5],
                  }}
                  transition={{
                    duration: 0.44,
                    ease: [0.3, 0, 0.2, 1],
                  }}
                >
                  <motion.g
                    style={{
                      rotate: negOrbitAngle,
                      transformOrigin: "0px 0px",
                    }}
                  >
                    <g transform={`scale(1, ${round2(INV_SCALE_Y)})`}>
                      <circle
                        cx={0}
                        cy={0}
                        r={8}
                        fill="var(--primary)"
                        opacity={0.32}
                      />
                      <circle cx={0} cy={0} r={4} fill="var(--primary-light)" />
                    </g>
                  </motion.g>
                </motion.g>

                <motion.g
                  initial={{
                    x: node.dotStartX,
                    y: node.dotStartY,
                    opacity: 0,
                    scale: 0.4,
                  }}
                  animate={{
                    x: node.dotEndX,
                    y: node.dotEndY,
                    opacity: [0, 0.6, 0.45, 0],
                    scale: [0.4, 0.85, 0.65, 0.3],
                  }}
                  transition={{
                    delay: 0.06,
                    duration: 0.42,
                    ease: [0.3, 0, 0.2, 1],
                  }}
                >
                  <motion.g
                    style={{
                      rotate: negOrbitAngle,
                      transformOrigin: "0px 0px",
                    }}
                  >
                    <g transform={`scale(1, ${round2(INV_SCALE_Y)})`}>
                      <circle cx={0} cy={0} r={2.8} fill="var(--primary)" />
                    </g>
                  </motion.g>
                </motion.g>
              </g>
            );
          })}

        {/* 20 City Nodes */}
        {[...INNER_NODES, ...OUTER_NODES].map((node) => {
          const isActive = activeNodeId === node.id;
          const isDone = effectiveCompleted.includes(node.id);
          const isFilling = isActive && activeStep === "filling";
          const isReel = isActive && activeStep === "reel";
          const showTick =
            isDone &&
            !(isActive && (activeStep === "filling" || activeStep === "reel"));
          const showRingFill = !isResetting && (isDone || isFilling || isReel);

          return (
            <g
              key={`node-${node.id}`}
              transform={`translate(${node.x}, ${node.y})`}
            >
              <motion.g
                style={
                  reduced
                    ? undefined
                    : {
                        rotate: negOrbitAngle,
                        transformOrigin: "0px 0px",
                      }
                }
              >
                <g transform={`scale(1, ${round2(INV_SCALE_Y)})`}>
                  <circle cx={0} cy={0} r={34} fill="none" />

                  <motion.g
                    initial={
                      reduced
                        ? { scale: 1, opacity: 1 }
                        : { scale: 0.35, opacity: 0 }
                    }
                    animate={{
                      scale: isFilling ? 1.13 : isReel ? 1.07 : 1,
                      opacity: 1,
                    }}
                    transition={
                      reduced
                        ? { duration: 0 }
                        : introComplete || isActive
                          ? { duration: 0.24, ease: [0.22, 1, 0.36, 1] }
                          : {
                              delay: 0.8 + node.id * 0.052,
                              duration: 0.34,
                              ease: [0.22, 1, 0.36, 1],
                            }
                    }
                  >
                    {!reduced && isFilling && (
                      <>
                        <motion.circle
                          cx={0}
                          cy={0}
                          r={NODE_RADIUS + 2}
                          fill="none"
                          stroke="var(--primary)"
                          strokeWidth={1.8}
                          initial={{ scale: 0.9, opacity: 0.7 }}
                          animate={{ scale: 1.65, opacity: 0 }}
                          transition={{ duration: 0.52, ease: "easeOut" }}
                        />
                        <motion.circle
                          cx={0}
                          cy={0}
                          r={NODE_RADIUS + 2}
                          fill="none"
                          stroke="var(--primary-light)"
                          strokeWidth={1.1}
                          initial={{ scale: 0.9, opacity: 0.4 }}
                          animate={{ scale: 1.95, opacity: 0 }}
                          transition={{
                            delay: 0.08,
                            duration: 0.56,
                            ease: "easeOut",
                          }}
                        />
                      </>
                    )}

                    {/* Node surface disc */}
                    <circle
                      cx={0}
                      cy={0}
                      r={NODE_RADIUS}
                      fill={
                        isActive
                          ? "var(--surface-3)"
                          : showTick
                            ? "var(--surface-2)"
                            : "var(--surface-2)"
                      }
                      stroke={
                        isActive
                          ? "var(--primary)"
                          : showTick
                            ? "var(--primary-border)"
                            : "var(--border-strong)"
                      }
                      strokeWidth={isActive ? 1.5 : 1.2}
                    />

                    {/* 15 story calibration ticks */}
                    <g opacity={isActive || isDone ? 0.5 : 0.28}>
                      {STORY_TICKS.map((t, ti) => (
                        <line
                          key={ti}
                          x1={t.x1}
                          y1={t.y1}
                          x2={t.x2}
                          y2={t.y2}
                          stroke="var(--text-faint)"
                          strokeWidth={0.9}
                        />
                      ))}
                    </g>

                    {/* Story progress ring */}
                    <motion.circle
                      cx={0}
                      cy={0}
                      r={NODE_RADIUS}
                      fill="none"
                      stroke={isActive ? "var(--primary-light)" : "var(--primary)"}
                      strokeWidth={2.4}
                      strokeLinecap="round"
                      transform="rotate(-90)"
                      initial={{
                        pathLength: reduced ? 1 : 0,
                        opacity: reduced ? 0.85 : 0,
                      }}
                      animate={{
                        pathLength: showRingFill ? 1 : 0,
                        opacity: showRingFill ? (isActive ? 1 : 0.88) : 0,
                      }}
                      transition={
                        reduced
                          ? { duration: 0 }
                          : isFilling
                            ? { duration: 0.44, ease: [0.22, 0.85, 0.28, 1] }
                            : { duration: 0.3, ease: "easeOut" }
                      }
                    />

                    {/* Node interior indicator */}
                    <AnimatePresence mode="wait" initial={false}>
                      {isReel ? (
                        <motion.g
                          key="reel-play"
                          initial={{ scale: 0.3, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          exit={{ scale: 0.5, opacity: 0 }}
                          transition={{
                            duration: 0.16,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                        >
                          <polygon
                            points="-3.5,-5.2 5.8,0 -3.5,5.2"
                            fill="var(--primary-light)"
                          />
                        </motion.g>
                      ) : showTick ? (
                        <motion.g
                          key="done-tick"
                          initial={
                            reduced
                              ? { opacity: 1, scale: 1 }
                              : { opacity: 0, scale: 0.7 }
                          }
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.6 }}
                          transition={{ duration: 0.18 }}
                        >
                          <motion.path
                            d="M -5.8 0.3 L -1.8 4.2 L 6.2 -4.2"
                            fill="none"
                            stroke="var(--success)"
                            strokeWidth={2.2}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            initial={{ pathLength: reduced ? 1 : 0 }}
                            animate={{ pathLength: 1 }}
                            transition={{
                              duration: reduced ? 0 : 0.2,
                              ease: "easeOut",
                            }}
                          />
                        </motion.g>
                      ) : isFilling ? (
                        <motion.text
                          key="story-15"
                          x={0}
                          y={3.6}
                          textAnchor="middle"
                          fontSize="10"
                          fontWeight="700"
                          fill="var(--text)"
                          className="select-none tabular-nums"
                          initial={{ opacity: 0, scale: 0.7 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.7 }}
                          transition={{ duration: 0.14 }}
                        >
                          15
                        </motion.text>
                      ) : (
                        <motion.text
                          key="city-num"
                          x={0}
                          y={3.2}
                          textAnchor="middle"
                          fontSize="9"
                          fontWeight="600"
                          fill="var(--text-muted)"
                          className="select-none tabular-nums"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 0.9 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.14 }}
                        >
                          {node.shortCode}
                        </motion.text>
                      )}
                    </AnimatePresence>

                    {/* Upright City Label */}
                    {showLabels && (
                      <g transform="translate(0, 31)">
                        <rect
                          x={-24}
                          y={-8}
                          width={48}
                          height={15}
                          rx={7.5}
                          fill={
                            isActive
                              ? "var(--surface-3)"
                              : "var(--login-scene-bg)"
                          }
                          stroke={isActive ? "var(--primary-border)" : "none"}
                          strokeWidth={isActive ? 1 : 0}
                          opacity={0.96}
                        />
                        <text
                          x={0}
                          y={2.8}
                          textAnchor="middle"
                          fontSize="9.8"
                          fontWeight={isActive ? "700" : isDone ? "600" : "500"}
                          fill={
                            isActive
                              ? "var(--text)"
                              : isDone
                                ? "var(--text)"
                                : "var(--text-muted)"
                          }
                          className="select-none"
                        >
                          {node.label}
                        </text>
                      </g>
                    )}
                  </motion.g>
                </g>
              </motion.g>
            </g>
          );
        })}
      </motion.g>
    </g>
  );

  // Compact animated header (<1024px, exact 200px tall)
  if (variant === "compact") {
    return (
      <div
        className="relative flex h-[200px] w-full flex-col justify-between overflow-hidden border-b border-border bg-login-scene px-5 py-4"
        aria-label="ClubX Tracker"
      >
        <div className="relative z-10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-7 w-7 shrink-0" size={28} />
            <span className="font-display text-sm font-semibold tracking-tight text-fg">
              ClubX Tracker
            </span>
          </div>
          <span className="rounded-full border border-border-strong bg-surface-2 px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-fg-muted">
            {String(effectiveCompleted.length).padStart(2, "0")}/20 cities
          </span>
        </div>

        <div
          className="pointer-events-none absolute right-1 top-1/2 flex -translate-y-1/2 items-center justify-center sm:right-5"
          aria-hidden="true"
        >
          <svg
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            className="h-[118px] w-[198px] opacity-95 sm:h-[154px] sm:w-[260px]"
          >
            <g transform={`translate(${CENTER_X}, ${CENTER_Y})`}>
              <ellipse
                cx={0}
                cy={0}
                rx={INNER_RADIUS}
                ry={round2(INNER_RADIUS * ELLIPSE_SCALE_Y)}
                fill="none"
                stroke="var(--border-strong)"
                strokeWidth={1.6}
                strokeDasharray="4 6"
              />
              <ellipse
                cx={0}
                cy={0}
                rx={OUTER_RADIUS}
                ry={round2(OUTER_RADIUS * ELLIPSE_SCALE_Y)}
                fill="none"
                stroke="var(--border-strong)"
                strokeWidth={1.6}
                strokeDasharray="4 6"
              />
              {renderOrbitSystem(false)}
              <CenterXMark
                reduced={reduced}
                pulseKey={centerPulseKey}
                arrivalKey={arrivalPulseKey}
              />
            </g>
          </svg>
        </div>

        <div className="relative z-10 max-w-[185px] sm:max-w-xs">
          <p className="font-display text-[16px] font-semibold leading-[1.25] tracking-[-0.02em] text-fg sm:text-[18px]">
            20 cities. One daily target.
          </p>
          <p className="mt-1.5 text-[12.5px] font-normal leading-[1.45] text-fg-muted sm:text-[13.5px]">
            Stories and reels, tracked in one place.
          </p>
        </div>
      </div>
    );
  }

  // Full desktop expansive brand scene
  return (
    <div
      aria-hidden="true"
      className="relative flex h-full w-full items-center justify-center"
    >
      <motion.svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        style={{ x: bgParallaxX, y: bgParallaxY }}
        className="pointer-events-none absolute inset-0 h-full w-full"
        preserveAspectRatio="xMidYMid meet"
        role="presentation"
      >
        <g transform={`translate(${CENTER_X}, ${CENTER_Y})`}>
          <motion.ellipse
            cx={0}
            cy={0}
            rx={458}
            ry={round2(458 * ELLIPSE_SCALE_Y)}
            fill="none"
            stroke="var(--border)"
            strokeWidth={1}
            initial={reduced ? { opacity: 0.9 } : { opacity: 0, scale: 0.94 }}
            animate={{ opacity: 0.9, scale: 1 }}
            transition={
              reduced
                ? { duration: 0 }
                : { delay: 0.85, duration: 0.65, ease: "easeOut" }
            }
          />
          <motion.line
            x1={-466}
            y1={0}
            x2={466}
            y2={0}
            stroke="var(--border)"
            strokeWidth={1}
            strokeDasharray="3 7"
            initial={reduced ? { opacity: 0.85 } : { opacity: 0 }}
            animate={{ opacity: 0.85 }}
            transition={{ delay: 0.9, duration: 0.5 }}
          />
          <motion.line
            x1={0}
            y1={-278}
            x2={0}
            y2={278}
            stroke="var(--border)"
            strokeWidth={1}
            strokeDasharray="3 7"
            initial={reduced ? { opacity: 0.85 } : { opacity: 0 }}
            animate={{ opacity: 0.85 }}
            transition={{ delay: 0.9, duration: 0.5 }}
          />
        </g>
      </motion.svg>

      <motion.svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        style={{ x: fgParallaxX, y: fgParallaxY }}
        className="relative h-full w-full overflow-visible"
        preserveAspectRatio="xMidYMid meet"
        role="presentation"
      >
        <g transform={`translate(${CENTER_X}, ${CENTER_Y})`}>
          <motion.ellipse
            cx={0}
            cy={0}
            rx={INNER_RADIUS}
            ry={round2(INNER_RADIUS * ELLIPSE_SCALE_Y)}
            fill="none"
            stroke="var(--border-strong)"
            strokeWidth={1.15}
            strokeDasharray="4 6"
            initial={reduced ? { opacity: 0.9 } : { opacity: 0, scale: 0.92 }}
            animate={{ opacity: 0.9, scale: 1 }}
            transition={
              reduced
                ? { duration: 0 }
                : { delay: 0.62, duration: 0.52, ease: "easeOut" }
            }
          />
          <motion.ellipse
            cx={0}
            cy={0}
            rx={OUTER_RADIUS}
            ry={round2(OUTER_RADIUS * ELLIPSE_SCALE_Y)}
            fill="none"
            stroke="var(--border-strong)"
            strokeWidth={1.15}
            strokeDasharray="4 6"
            initial={reduced ? { opacity: 0.85 } : { opacity: 0, scale: 0.94 }}
            animate={{ opacity: 0.85, scale: 1 }}
            transition={
              reduced
                ? { duration: 0 }
                : { delay: 0.72, duration: 0.56, ease: "easeOut" }
            }
          />

          {renderOrbitSystem(true)}

          <CenterXMark
            reduced={reduced}
            pulseKey={centerPulseKey}
            arrivalKey={arrivalPulseKey}
          />
        </g>
      </motion.svg>
    </div>
  );
}

function CenterXMark({
  reduced,
  pulseKey,
  arrivalKey,
}: {
  reduced: boolean;
  pulseKey: number;
  arrivalKey: number;
}) {
  const [hubScope, animateHub] = useAnimate();
  const uid = useId().replace(/:/g, "");
  const gradMain = `center-x-ig-main-${uid}`;
  const gradAlt = `center-x-ig-alt-${uid}`;

  useEffect(() => {
    if (reduced || pulseKey === 0 || !hubScope.current) return;
    animateHub(
      hubScope.current,
      { scale: [1, 1.1, 1] },
      { duration: 0.72, ease: [0.22, 1, 0.36, 1] }
    );
  }, [animateHub, hubScope, pulseKey, reduced]);

  useEffect(() => {
    if (reduced || arrivalKey === 0 || !hubScope.current) return;
    animateHub(
      hubScope.current,
      { scale: [1, 1.035, 1] },
      { duration: 0.28, ease: "easeOut" }
    );
  }, [animateHub, arrivalKey, hubScope, reduced]);

  return (
    <g ref={hubScope} style={{ transformOrigin: "0px 0px" }}>
      <defs>
        <linearGradient
          id={gradMain}
          x1="-34"
          y1="-34"
          x2="34"
          y2="34"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="var(--ig-grad-start)" />
          <stop offset="55%" stopColor="var(--ig-grad-mid)" />
          <stop offset="100%" stopColor="var(--ig-grad-end)" />
        </linearGradient>
        <linearGradient
          id={gradAlt}
          x1="-34"
          y1="34"
          x2="34"
          y2="-34"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="var(--ig-grad-start)" />
          <stop offset="55%" stopColor="var(--ig-grad-mid)" />
          <stop offset="100%" stopColor="var(--ig-grad-end)" />
        </linearGradient>
      </defs>

      <motion.circle
        cx={0}
        cy={0}
        r={58}
        fill="var(--login-scene-bg)"
        stroke="var(--border)"
        strokeWidth={1}
        initial={reduced ? { scale: 1, opacity: 1 } : { scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={
          reduced
            ? { duration: 0 }
            : { delay: 0.48, duration: 0.38, ease: [0.22, 1, 0.36, 1] }
        }
      />

      <motion.circle
        cx={0}
        cy={0}
        r={48}
        fill="var(--surface-2)"
        stroke="var(--border-strong)"
        strokeWidth={1.4}
        initial={reduced ? { scale: 1, opacity: 1 } : { scale: 0.82, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={
          reduced
            ? { duration: 0 }
            : { delay: 0.52, duration: 0.34, ease: [0.22, 1, 0.36, 1] }
        }
      />

      {!reduced && arrivalKey > 0 && (
        <motion.circle
          key={`arrival-${arrivalKey}`}
          cx={0}
          cy={0}
          r={48}
          fill="none"
          stroke="var(--primary)"
          strokeWidth={1.6}
          initial={{ scale: 1, opacity: 0.55 }}
          animate={{ scale: 1.38, opacity: 0 }}
          transition={{ duration: 0.45, ease: "easeOut" }}
        />
      )}

      {!reduced && pulseKey > 0 && (
        <motion.circle
          key={`cycle-pulse-${pulseKey}`}
          cx={0}
          cy={0}
          r={50}
          fill="none"
          stroke="var(--primary-light)"
          strokeWidth={2.2}
          initial={{ scale: 0.98, opacity: 0.65 }}
          animate={{ scale: 1.7, opacity: 0 }}
          transition={{ duration: 0.78, ease: "easeOut" }}
        />
      )}

      {!reduced && (
        <motion.circle
          cx={0}
          cy={0}
          r={49}
          fill="none"
          stroke="var(--primary)"
          strokeWidth={1.6}
          initial={{ scale: 0.85, opacity: 0 }}
          animate={{ scale: [0.85, 1.35], opacity: [0, 0.5, 0] }}
          transition={{ delay: 0.72, duration: 0.55, ease: "easeOut" }}
        />
      )}

      {/* Instagram-gradient interlocking X mark */}
      <g transform="scale(0.74)">
        <motion.path
          d="M -34 -34 L -15 -34 Q -10.5 -34 -8 -30.5 L 34 34 L 15 34 Q 10.5 34 8 30.5 Z"
          fill={`url(#${gradMain})`}
          initial={
            reduced
              ? { x: 0, y: 0, opacity: 1 }
              : { x: -76, y: -76, opacity: 0 }
          }
          animate={{ x: 0, y: 0, opacity: 1 }}
          transition={
            reduced
              ? { duration: 0 }
              : { duration: 0.72, ease: [0.22, 1, 0.36, 1] }
          }
        />

        <motion.g
          initial={
            reduced
              ? { x: 0, y: 0, opacity: 1 }
              : { x: 76, y: -76, opacity: 0 }
          }
          animate={{ x: 0, y: 0, opacity: 1 }}
          transition={
            reduced
              ? { duration: 0 }
              : { delay: 0.06, duration: 0.72, ease: [0.22, 1, 0.36, 1] }
          }
        >
          <path
            d="M 15 -34 L 34 -34 L 11.25 -2.43 L 1.75 -15.61 L 12.2 -30.1 Q 13.8 -34 15 -34 Z"
            fill={`url(#${gradAlt})`}
            opacity="0.92"
          />
          <path
            d="M -15 34 L -34 34 L -11.25 2.43 L -1.75 15.61 L -12.2 30.1 Q -13.8 34 -15 34 Z"
            fill={`url(#${gradAlt})`}
            opacity="0.92"
          />
        </motion.g>
      </g>
    </g>
  );
}
