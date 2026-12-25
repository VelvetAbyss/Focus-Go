import { useState, useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Play,
  Hourglass,
  Pause,
  RotateCcw,
  Clock,
  Bell,
  BellOff,
  CheckCircle2,
  Timer,
  ChevronUp,
  ChevronDown,
  Zap,
  Brain,
  Rocket,
  Infinity as InfinityIcon,
  Target,
  Keyboard,
  X,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "../../../../components/ui/popover";
import { useI18n } from "../../../../shared/i18n/useI18n";
import { useSharedFocusTimer } from "../../useSharedFocusTimer";
import { useVisibleInterval } from "../../../../shared/hooks/usePageActivity";
import { useAuthGate } from "../../../auth/AuthGateContext";
import { usePreferences } from "../../../../shared/prefs/usePreferences";
import { useMotionPreference } from "../../../../shared/prefs/useMotionPreference";
import { setFocusTaskId, useFocusTask } from "../../focusTask";
import ActiveIndicator from '../../../../shared/motion/ActiveIndicator'
import { PRESSED_BUTTON } from '../../../../shared/motion/indicatorSelectors'
import { AppNumber } from '../../../../shared/ui/AppNumber'
import FocusDial from './FocusDial'
import { FocusInk } from './FocusInk'
import { FocusJourney } from './FocusJourney'
import { DURATION, EASE } from '../../../../shared/motion/tokens'

type TimerStatus = "idle" | "running" | "paused" | "completed";

interface FocusMode {
  id: string;
  name: string;
  nameKey: import('../../../../shared/i18n/types').TranslationKey;
  description: string;
  descriptionKey: string;
  duration: number;
  icon: React.ReactNode;
}

const focusModes: FocusMode[] = [
  {
    id: "pomodoro",
    name: "Pomodoro",
    nameKey: "focus.pomodoro",
    duration: 25,
    icon: <Timer size={14} />,
    description: "Classic 25-minute sprint",
    descriptionKey: "focus.pomodoroDesc",
  },
  {
    id: "deep",
    name: "Deep Work",
    nameKey: "focus.deepWork",
    duration: 50,
    icon: <Brain size={14} />,
    description: "Extended deep focus",
    descriptionKey: "focus.deepWorkDesc",
  },
  {
    id: "sprint",
    name: "Sprint",
    nameKey: "focus.sprint",
    duration: 15,
    icon: <Rocket size={14} />,
    description: "Quick 15-minute burst",
    descriptionKey: "focus.sprintDesc",
  },
  {
    id: "flow",
    name: "Flow",
    nameKey: "focus.flow",
    duration: 90,
    icon: <InfinityIcon size={14} />,
    description: "Long flow state",
    descriptionKey: "focus.flowDesc",
  },
];

const quotes = [
  { text: "The secret of getting ahead is getting started.", author: "Mark Twain" },
  { text: "Focus on being productive instead of busy.", author: "Tim Ferriss" },
  { text: "Where focus goes, energy flows.", author: "Tony Robbins" },
  { text: "Do what you can, with what you have, where you are.", author: "Theodore Roosevelt" },
  { text: "Simplicity is the ultimate sophistication.", author: "Leonardo da Vinci" },
  { text: "The only way to do great work is to love what you do.", author: "Steve Jobs" },
];

// Same count as `quotes` so the rotating index works for either language.
const quotesZh = [
  { text: "不积跬步，无以至千里。", author: "《荀子》" },
  { text: "锲而不舍，金石可镂。", author: "《荀子》" },
  { text: "业精于勤，荒于嬉。", author: "韩愈" },
  { text: "非宁静无以致远。", author: "诸葛亮" },
  { text: "博观而约取，厚积而薄发。", author: "苏轼" },
  { text: "知之者不如好之者，好之者不如乐之者。", author: "《论语》" },
];

const formatTime = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`

function TimerDisplay({ time }: { time: number }) {
  const { reduceMotion } = useMotionPreference()
  const { numberAnimationsEnabled } = usePreferences()
  const timeStr = formatTime(time)
  const [clock, setClock] = useState({ time, previous: time })
  if (clock.time !== time) setClock({ time, previous: clock.time })

  // Align from the seconds end. Every carry rolls in the same direction, even 10:00 → 09:59.
  const previous = formatTime(clock.previous).padStart(timeStr.length).slice(-timeStr.length)
  const direction = time > clock.previous ? 'up' : 'down'

  return (
    <div className="flex items-center justify-center select-none">
      <div
        role="timer"
        aria-label={timeStr}
        className="focus-zip-timer__digits flex items-center tracking-[-0.01em]"
        style={{
          fontFamily: 'var(--font-numeral)',
          fontVariantNumeric: 'var(--num-features)',
          fontWeight: 300,
          fontSize: "clamp(3.8rem, 6.5vw, 6rem)",
          color: "var(--text-primary)",
          lineHeight: 1,
        }}
      >
        {reduceMotion || !numberAnimationsEnabled ? timeStr : Array.from(timeStr, (char, i) => {
          if (char === ':') return <span key="colon" aria-hidden="true" className="focus-zip-timer__colon mx-1">:</span>
          const changed = previous[i] !== char
          return (
            <span key={timeStr.length - i} aria-hidden="true" className="focus-digit">
              <span key={char} data-roll={changed ? direction : undefined} data-previous={changed ? previous[i] : undefined}>
                <span>{char}</span>
              </span>
            </span>
          )
        })}
      </div>
    </div>
  );
}

function DurationPicker({
  value,
  onChange,
  onClose,
  taskTitle,
  customDurationLabel,
  minLabel,
}: {
  value: number;
  onChange: (v: number) => void;
  onClose: () => void;
  taskTitle?: string;
  customDurationLabel: string;
  minLabel: string;
}) {
  const presets = [15, 25, 30, 45, 60, 90];
  const { language } = useI18n()

  return (
    <PopoverContent
      aria-label={customDurationLabel}
      style={{ border: "1px solid var(--rule-strong)", boxShadow: "var(--elev-3)", background: "var(--paper-raised)" }}
      sideOffset={10}
      collisionPadding={12}
      className="max-w-[calc(100vw-24px)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto"
    >
      <p className="flex flex-wrap justify-between gap-x-2 text-meta text-[var(--text-secondary)] uppercase tracking-[var(--tracking-caps)] mb-3">
        {customDurationLabel}
        <span className="normal-case tracking-normal">{language === 'zh' ? '拨外圈 · 点表心返回' : 'Drag rim · tap center to exit'}</span>
      </p>
      <FocusDial title={taskTitle} value={value} onChange={onChange} onClose={onClose} />
      <div className="flex items-center justify-center gap-3 mb-4">
        <motion.button
          whileTap={{ scale: 0.9 }}
          aria-label={`−5 ${minLabel}`}
          disabled={value <= 15}
          onClick={() => onChange(value - 5)}
          className="w-11 h-11 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-35 disabled:cursor-default"
          style={{ background: "color-mix(in srgb, var(--text-primary) 4%, transparent)" }}
        >
          <ChevronDown size={15} className="text-[var(--text-secondary)]" />
        </motion.button>
        <span
          className="focus-duration-value text-[1.8rem]"
          style={{ fontFamily: 'var(--font-numeral)', fontVariantNumeric: 'var(--num-features)', color: "var(--text-primary)" }}
        >
          <AppNumber value={value} />
        </span>
        <span className="text-label text-[var(--text-secondary)] -ml-1">{minLabel}</span>
        <motion.button
          whileTap={{ scale: 0.9 }}
          aria-label={`+5 ${minLabel}`}
          disabled={value >= 120}
          onClick={() => onChange(value + 5)}
          className="w-11 h-11 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-35 disabled:cursor-default"
          style={{ background: "color-mix(in srgb, var(--text-primary) 4%, transparent)" }}
        >
          <ChevronUp size={15} className="text-[var(--text-secondary)]" />
        </motion.button>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {presets.map((p) => (
          <motion.button
            key={p}
            whileTap={{ scale: 0.95 }}
            onClick={() => {
              onChange(p);
              onClose();
            }}
            aria-pressed={p === value}
            className="min-h-11 px-1 py-1.5 rounded-lg text-label transition-colors cursor-pointer"
            style={{
              background: p === value ? "var(--accent-wash)" : "color-mix(in srgb, var(--text-primary) 3%, transparent)",
              color: p === value ? "var(--accent)" : "var(--text-secondary)",
            }}
          >
            {p === value && "✓ "}{p}{minLabel}
          </motion.button>
        ))}
      </div>
    </PopoverContent>
  );
}

function BreathingGuide({ onComplete, onCancel }: { onComplete: () => void; onCancel: () => void }) {
  const { t } = useI18n();
  const { reduceMotion } = useMotionPreference();
  const phaseLabels = { inhale: t("focus.breatheIn"), hold: t("focus.hold"), exhale: t("focus.breatheOut") };
  const complete = useRef(onComplete);
  useEffect(() => { complete.current = onComplete; }, [onComplete]);
  const [phase, setPhase] = useState<"inhale" | "hold" | "exhale">("inhale");
  const [count, setCount] = useState(0);
  const totalCycles = 3;
  const [seconds, setSeconds] = useState(4);
  useEffect(() => {
    const tick = window.setInterval(() => setSeconds(left => Math.max(1, left - 1)), 1000);
    return () => window.clearInterval(tick);
  }, [phase]);

  useEffect(() => {
    const sequence = [
      { phase: "inhale" as const, duration: 4000 },
      { phase: "hold" as const, duration: 2000 },
      { phase: "exhale" as const, duration: 4000 },
    ];
    let cycleCount = 0;
    let stepIndex = 0;
    let timer: number;

    const runStep = () => {
      if (cycleCount >= totalCycles) {
        complete.current();
        return;
      }
      const step = sequence[stepIndex];
      setPhase(step.phase);
      setSeconds(step.duration / 1000);

      timer = window.setTimeout(() => {
        stepIndex++;
        if (stepIndex >= sequence.length) {
          stepIndex = 0;
          cycleCount++;
          if (cycleCount < totalCycles) setCount(cycleCount);
        }
        runStep();
      }, step.duration);
    };

    runStep();
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <motion.div
      role="group"
      aria-label={t("focus.breathe")}
      initial={reduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: DURATION.fast }}
      className="absolute inset-0 z-30 flex flex-col items-center justify-center"
      style={{
        background: "color-mix(in srgb, var(--paper-sheet) 92%, transparent)",
        backdropFilter: "blur(16px)",
      }}
    >
      <motion.div
        className="rounded-full mb-8"
        style={{
          width: 120,
          height: 120,
          background: "radial-gradient(circle, color-mix(in srgb, var(--accent) 15%, transparent) 0%, color-mix(in srgb, var(--accent) 3%, transparent) 70%)",
          border: "1px solid color-mix(in srgb, var(--accent) 55%, transparent)",
        }}
        animate={{
          scale: reduceMotion ? 1 : phase === "inhale" ? [1, 1.4] : phase === "hold" ? 1.4 : [1.4, 1],
        }}
        transition={{
          duration: phase === "hold" ? 0.3 : 4,
          ease: EASE.inOut,
        }}
      />
      <motion.p
        key={phase}
        initial={reduceMotion ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        className="text-xl font-semibold text-foreground"
        style={{ fontFamily: 'var(--font-body)' }}
      >
        {phaseLabels[phase]} · {seconds}
      </motion.p>
      <p className="text-meta text-[var(--text-secondary)] mt-3">
        {count + 1} / {totalCycles} · {t("focus.afterBreathing")}
      </p>
      <button type="button" autoFocus onClick={onCancel}
        className="mt-6 min-h-11 rounded-full px-4 text-ui text-muted-foreground hover:bg-muted">
        {t("focus.cancelBreathing")}
      </button>
    </motion.div>
  );
}

function DailyGoalRing({
  completedMinutes,
  goalMinutes,
}: {
  completedMinutes: number;
  goalMinutes: number;
}) {
  const { reduceMotion } = useMotionPreference();
  const progress = Math.min(1, completedMinutes / goalMinutes);
  const radius = 28;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - progress);

  return (
    <div className="relative flex items-center justify-center" style={{ width: 68, height: 68 }}>
      <svg width={68} height={68} className="absolute -rotate-90">
        {/* The goal is a dashed pencil track; today's minutes are the pen. */}
        <circle
          cx={34}
          cy={34}
          r={radius}
          fill="none"
          stroke="var(--pencil-line)"
          strokeWidth={1.5}
          strokeDasharray="3 4"
        />
        <motion.circle
          cx={34}
          cy={34}
          r={radius}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={3}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={reduceMotion ? false : { strokeDashoffset: circumference }}
          animate={{ strokeDashoffset }}
          transition={{ duration: reduceMotion ? 0 : 1.2, ease: EASE.emphasized }}
        />
      </svg>
      <div className="flex flex-col items-center z-10">
        <span className="text-ui text-[var(--text-primary)]" style={{ fontFamily: 'var(--font-numeral)', fontVariantNumeric: 'var(--num-features)' }}>
          {Math.round(progress * 100)}%
        </span>

      </div>
    </div>
  );
}

export function FocusTimer({
  todayMinutes = 70,
  dailyGoal = 120,
  todaySessions = 2,
}: {
  todayMinutes?: number;
  dailyGoal?: number;
  todaySessions?: number;
}) {
  const { t, language } = useI18n()
  const { requireAuth } = useAuthGate()
  const { reduceMotion } = useMotionPreference()
  const { state: timerState, start, startForTask, pause, resume, reset, setDuration } = useSharedFocusTimer({ defaultDurationMinutes: 25 })
  // One setting with Settings › 体验 › 专注完成提示音.
  const { focusCompletionSoundEnabled: completionSound, setFocusCompletionSoundEnabled: setCompletionSound } = usePreferences();
  const focusTask = useFocusTask();
  const [inkTask, setInkTask] = useState<string>()
  const [showDuration, setShowDuration] = useState(false);
  const [showBreathing, setShowBreathing] = useState(false);
  const breatheButton = useRef<HTMLButtonElement>(null);
  const cancelBreathing = () => {
    setShowBreathing(false);
    window.requestAnimationFrame(() => breatheButton.current?.focus({ preventScroll: true }));
  };
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [quoteIndex, setQuoteIndex] = useState(() => Math.floor(Math.random() * quotes.length));
  const duration = timerState.durationMinutes;
  const timeLeft = timerState.remainingSeconds;
  const status = timerState.status;
  const starting = timerState.starting;
  const modeLocked = starting || status === "running" || status === "paused";

  const totalTime = duration * 60;
  const progress = status === "idle" ? 0 : 1 - timeLeft / totalTime;

  const selectedMode = focusModes.reduce((best, current) =>
    Math.abs(current.duration - duration) < Math.abs(best.duration - duration) ? current : best
  , focusModes[0]);

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (showBreathing && e.key === "Escape") {
        e.preventDefault();
        cancelBreathing();
      }
      if (starting || showBreathing || showDuration || showShortcuts) return;
      if (e.target instanceof HTMLElement && (e.target.isContentEditable ||
        e.target.closest('input, textarea, select, [role="dialog"], [role="textbox"]') ||
        (e.code === "Space" && e.target.closest('button, a, [role="button"], [role="switch"], [role="slider"]')))) return;
      if (e.code === "Space") {
        e.preventDefault();
        if (status === "idle" || status === "completed") void handleStart();
        else if (status === "running") requireAuth(() => { void handlePause(); });
        else if (status === "paused") requireAuth(() => { void handleResume(); });
      }
      if (e.code === "KeyR" && (status === "running" || status === "paused")) {
        requireAuth(() => { void handleReset(); });
      }
      if (e.code === "KeyB" && status === "idle") {
        requireAuth(() => setShowBreathing(true));
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, duration, starting, showBreathing, showDuration, showShortcuts, requireAuth, focusTask, reduceMotion]);

  useVisibleInterval(() => {
    setQuoteIndex((prev) => (prev + 1) % quotes.length);
  }, 12000);

  const handleStart = async () => {
    if (starting) return;
    if (status === "idle" || status === "completed") {
      requireAuth(() => {
        if (!focusTask || reduceMotion) { void start(duration); return }
        void startForTask(duration).then(started => { if (started) setInkTask(focusTask.id) })
      });
      return;
    }
    if (status === "running") {
      await pause();
      return;
    }
    await resume();
  };

  const handlePause = async () => { setInkTask(undefined); await pause() };
  const handleResume = async () => resume();

  const handleReset = async () => {
    setInkTask(undefined);
    await reset();
  };

  const chooseMode = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (modeLocked || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
    const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
    const index = buttons.indexOf(event.target as HTMLButtonElement)
    if (index < 0) return
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      step ? (index + step + buttons.length) % buttons.length : -1
    if (next < 0) return
    event.preventDefault()
    buttons[next].focus()
    if (next !== index || buttons[next].getAttribute('aria-pressed') !== 'true') buttons[next].click()
  }

  const handleDurationChange = async (mins: number) => {
    await setDuration(mins);
  };

  useEffect(() => {
    if (modeLocked) {
      setShowBreathing(false);
      setShowDuration(false);
    }
  }, [modeLocked]);

  const handleBreathingComplete = () => {
    setShowBreathing(false);
    if (status === "idle" || status === "completed") void handleStart();
  };

  const statusLabels: Record<TimerStatus, string> = {
    idle: t("focus.readyToFocus"),
    running: t("focus.focusing"),
    paused: t("focus.paused"),
    completed: t("focus.sessionComplete"),
  };

  const quote = (language === "zh" ? quotesZh : quotes)[quoteIndex];

  return (
    <div className="focus-zip-timer h-full flex flex-col items-center justify-center relative overflow-hidden">
      {/* Breathing guide overlay */}
      {showBreathing && <BreathingGuide onComplete={handleBreathingComplete} onCancel={cancelBreathing} />}

      {/* Breathing ambient ring */}
      <div
        className={`focus-zip-timer__breathe-ring absolute rounded-full pointer-events-none${status === "running" ? " is-running" : ""}`}
        style={{
          width: 380,
          height: 380,
          background: "radial-gradient(circle, rgba(168,162,150,0.04) 0%, transparent 70%)",
        }}
      />

      {/* Daily goal ring - top left */}
      <div className="focus-zip-timer__goal absolute top-5 left-6 z-10">
        <div className="flex items-center gap-3">
          <DailyGoalRing completedMinutes={todayMinutes} goalMinutes={dailyGoal} />
          <div>
            <p className="text-meta text-[var(--text-secondary)] uppercase tracking-[var(--tracking-caps)]">
              {t("focus.dailyGoal")} · {todayMinutes} / {dailyGoal} {t("focus.minUnit")}
            </p>
            <p className="text-label text-[var(--text-secondary)] mt-0.5">
              {t("focus.sessionsToday", { count: todaySessions })}
            </p>
          </div>
        </div>
      </div>

      {/* Shortcut hint - top right */}
      <div inert={showBreathing} className="focus-zip-timer__shortcuts absolute top-6 right-6 z-10">
        <motion.button
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          onClick={() => setShowShortcuts(!showShortcuts)}
          aria-label={t("focus.shortcuts")} title={t("focus.shortcuts")} aria-expanded={showShortcuts}
          className="w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer"
          style={{ background: "color-mix(in srgb, var(--text-primary) 2.5%, transparent)" }}
        >
          <Keyboard size={14} className="text-[var(--text-secondary)]" />
        </motion.button>
        <AnimatePresence>
          {showShortcuts && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setShowShortcuts(false)} />
              <motion.div
                initial={reduceMotion ? false : { opacity: 0, y: 4, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reduceMotion ? undefined : { opacity: 0, y: 4, scale: 0.97 }}
                className="absolute top-full right-0 mt-2 z-50 rounded-xl p-4 w-[min(258px,75vw)]"
                style={{
                  background: "var(--paper-raised)",
                  boxShadow: "0 6px 24px color-mix(in srgb, var(--text-primary) 6%, transparent), 0 1px 3px color-mix(in srgb, var(--text-primary) 4%, transparent)",
                }}
              >
                <p className="text-meta text-[var(--text-secondary)] uppercase tracking-[var(--tracking-caps)] mb-2.5">
                  {t("focus.shortcuts")}
                </p>
                {[
                  { key: "Space", action: t("focus.shortcutStartPause") },
                  { key: "R", action: t("focus.shortcutReset") },
                  { key: "B", action: t("focus.shortcutBreathe") },
                ].map((s) => (
                  <div key={s.key} className="flex items-center justify-between py-1">
                    <span className="text-meta text-[var(--text-secondary)]">{s.action}</span>
                    <span
                      className="text-meta px-1.5 py-0.5 rounded"
                      style={{
                        background: "color-mix(in srgb, var(--text-primary) 4%, transparent)",
                        color: "var(--text-secondary)",
                      }}
                    >
                      {s.key}
                    </span>
                  </div>
                ))}
              </motion.div>
            </>
          )}
        </AnimatePresence>
      </div>

      {/* Timer Area */}
      <div inert={showBreathing} className="focus-zip-timer__body relative z-10 flex flex-col items-center">
        {/* Focus Mode Selector */}
        <div className="focus-zip-timer__modes flex items-center gap-1.5 mb-4" onKeyDown={chooseMode}>
          <ActiveIndicator selector={PRESSED_BUTTON} />
          {focusModes.map((mode) => (
            <motion.button
              key={mode.id}
              whileTap={{ scale: 0.96 }}
              onClick={() => void handleDurationChange(mode.duration)}
              disabled={modeLocked}
              aria-pressed={selectedMode.id === mode.id}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl cursor-pointer disabled:cursor-default"
            >
              {mode.icon}
              <span className="text-meta">{t(mode.nameKey)}</span>
            </motion.button>
          ))}
        </div>

        {/* Status label */}
        <motion.div
          key={starting ? "starting" : status}
          initial={reduceMotion ? false : { opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          className="focus-status flex items-center gap-2 mb-6"
        >
          {starting ? (
            <Hourglass size={13} className="text-[color:var(--accent)]" />
          ) : status === "completed" ? (
            <CheckCircle2 size={16} className="focus-arrival text-tone-done" />
          ) : status === "running" ? (
            <Zap size={13} className="text-[color:var(--accent)]" />
          ) : (
            <Target size={13} className="text-[var(--text-secondary)]" />
          )}
          <span
            role="status"
            className="text-label tracking-[var(--tracking-caps)] uppercase"
            style={{
              color:
                starting ? "var(--accent)" : status === "completed"
                  ? "var(--tone-done)"
                  : status === "running"
                  ? "var(--accent)"
                  : "var(--text-secondary)",
            }}
          >
            {starting ? t("focus.starting") : statusLabels[status]}
          </span>
        </motion.div>

        {focusTask ? (
          <div className="mb-1 mt-2 flex max-w-[min(360px,90%)] items-center gap-1.5 rounded-full bg-[var(--paper-sunken)] py-1 pl-3 pr-1 text-label text-ink-2">
            <span className="shrink-0 text-ink-3">{t("focus.task.label")}</span>
            <button type="button" className="fg-linked-clock" disabled={modeLocked}
              title={t("focus.customDuration")} aria-haspopup="dialog" aria-expanded={showDuration}
              onClick={() => setShowDuration(true)}>
              <span className="truncate font-medium">{focusTask.title}</span>
              {!modeLocked && <small>{duration} {t("focus.minUnit")}</small>}
            </button>
            <button
              type="button"
              className="ml-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-[var(--surface-hover)] hover:text-ink-1"
              aria-label={t("focus.task.clear")}
              title={t("focus.task.clear")}
              onClick={() => setFocusTaskId(null)}
            >
              <X size={12} />
            </button>
          </div>
        ) : null}

        {/* Timer digits */}
        <div className="fg-timer-morph">
          <TimerDisplay time={timeLeft} />
          {inkTask && focusTask?.id === inkTask && status === 'running' && (
            <FocusInk title={focusTask.title} clock={formatTime(duration * 60)} onFinish={() => setInkTask(undefined)} />
          )}
        </div>

        <FocusJourney phase={status} progress={progress} />

        {/* Actions */}
        <div className="focus-zip-timer__actions flex items-center gap-2.5">
          {status === "idle" || status === "completed" ? (
            <>
              {/* Breathe first button */}
              <motion.button
                key="breathe"
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.97 }}
                ref={breatheButton}
                disabled={starting}
                onClick={() => setShowBreathing(true)}
                className="px-5 py-2.5 rounded-full flex items-center gap-2 cursor-pointer"
                style={{
                  background: "var(--cta2-bg)",
                  border: "1px solid var(--cta2-border)",
                  color: "var(--cta2-fg)",
                }}
              >
                <span className="focus-zip-timer__breathe-icon">
                  <span className="text-ui">○</span>
                </span>
                <span className="text-label">{t("focus.breathe")}</span>
              </motion.button>

              {/* Start button */}
              <motion.button
                key="primary"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => void handleStart()}
                aria-disabled={starting}
                aria-busy={starting}
                className="px-7 py-2.5 rounded-full flex items-center gap-2.5 cursor-pointer"
                style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
              >
                <span key={starting ? 'starting' : 'ready'} className="focus-command text-ui tracking-[0.02em]">
                  {starting ? <Hourglass size={15} /> : <Play size={15} />}
                  {t(starting ? "focus.starting" : "focus.startFocus")}
                </span>
              </motion.button>
            </>
          ) : (
            <>
              <motion.button
                key="primary"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => void (status === "running" ? handlePause() : handleResume())}
                className="px-6 py-2.5 rounded-full flex items-center gap-2 cursor-pointer"
                style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
              >
                <span key={status} className="focus-command text-ui">
                  {status === 'running' ? <Pause size={15} /> : <Play size={15} />}
                  {t(status === 'running' ? 'focus.pause' : 'focus.resume')}
                </span>
              </motion.button>
              <motion.button
                key="reset"
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={() => void handleReset()}
                aria-label={t("focus.reset")}
                title={t("focus.reset")}
                className="w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer"
                style={{ background: "color-mix(in srgb, var(--text-primary) 4%, transparent)" }}
              >
                <RotateCcw size={15} className="text-[var(--text-secondary)]" />
              </motion.button>
            </>
          )}

          {/* Duration picker */}
          <Popover open={showDuration} onOpenChange={setShowDuration}>
            <PopoverTrigger asChild>
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                aria-label={t("focus.customDuration")}
                disabled={modeLocked}
                className="w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer"
                style={{
                  background: "color-mix(in srgb, var(--text-primary) 4%, transparent)",
                  opacity: modeLocked ? 0.4 : 1,
                }}
              >
                <Clock size={15} className="text-[var(--text-secondary)]" />
              </motion.button>
            </PopoverTrigger>
            <DurationPicker
              value={duration}
              onChange={(value) => void handleDurationChange(value)}
              onClose={() => setShowDuration(false)}
              taskTitle={focusTask?.title}
              customDurationLabel={t("focus.customDuration")}
              minLabel={t("focus.minUnit")}
            />
          </Popover>

          {/* Sound toggle */}
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => setCompletionSound(!completionSound)}
            aria-label={completionSound ? t("focus.soundOn") : t("focus.soundOff")}
            aria-pressed={completionSound}
            className="w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer"
            style={{ background: "color-mix(in srgb, var(--text-primary) 4%, transparent)" }}
          >
            {completionSound ? (
              <Bell size={15} className="text-[var(--text-secondary)]" />
            ) : (
              <BellOff size={15} className="text-[var(--text-secondary)]" />
            )}
          </motion.button>
        </div>

        {/* Session meta */}
        <div className="flex items-center gap-5 mt-6">
          <div className="flex items-center gap-1.5">
            {completionSound ? (
              <Bell size={10} className="text-[var(--text-secondary)]" />
            ) : (
              <BellOff size={10} className="text-[var(--text-secondary)]" />
            )}
            <span className="text-meta text-[var(--text-secondary)]">
              {completionSound ? t("focus.soundOn") : t("focus.soundOff")}
            </span>
          </div>
        </div>

        {/* Motivational quote */}
        <div className="mt-4 max-w-[340px] text-center">
          <AnimatePresence mode="wait">
            <motion.div
              key={quoteIndex}
              initial={reduceMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: reduceMotion ? 0 : 0.5 }}
            >
              <p
                className="text-label text-[var(--text-secondary)]"
                style={{ fontFamily: 'var(--font-reading)' }}
              >
                {language === "zh" ? `“${quote.text}”` : `"${quote.text}"`}
              </p>
              <p className="text-meta text-[var(--text-secondary)] mt-1.5">— {quote.author}</p>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
