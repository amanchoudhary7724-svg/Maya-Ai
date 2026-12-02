import { X } from "lucide-react";
import type { MemoryItem } from "../services/memoryService";
import type { Mood, MoodLogEntry } from "../services/moodService";
import { LABEL_CLASS, HINT_CLASS } from "./formClasses";

export interface DelayTask {
  id: string;
  text: string;
  time: string;
}

const MOOD_LABEL: Record<Mood, string> = {
  EXCITED: "Excited",
  FLIRTY: "Flirty",
  CARING: "Caring",
  EMOTIONAL: "Emotional",
  HAPPY: "Happy",
  SAD: "Sad",
  ANGRY: "Angry",
  PLAYFUL: "Playful",
  CONFUSED: "Confused",
  STRESSED: "Stressed",
  TIRED: "Tired",
  CALM: "Calm",
  NEUTRAL: "Neutral",
};

const MOOD_CHIP: Record<Mood, string> = {
  EXCITED: "rounded bg-amber-400/15 px-1.5 py-0.5 text-amber-300 border border-amber-400/25",
  FLIRTY: "rounded bg-fuchsia-400/15 px-1.5 py-0.5 text-fuchsia-300 border border-fuchsia-400/25",
  CARING: "rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-300 border border-rose-500/25",
  EMOTIONAL: "rounded bg-violet-500/15 px-1.5 py-0.5 text-violet-300 border border-violet-500/25",
  HAPPY: "rounded bg-emerald-400/15 px-1.5 py-0.5 text-emerald-300 border border-emerald-400/25",
  SAD: "rounded bg-violet-400/15 px-1.5 py-0.5 text-violet-300 border border-violet-400/25",
  ANGRY: "rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-300 border border-rose-500/25",
  PLAYFUL: "rounded bg-fuchsia-400/15 px-1.5 py-0.5 text-fuchsia-300 border border-fuchsia-400/25",
  CONFUSED: "rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300 border border-amber-500/25",
  STRESSED: "rounded bg-rose-400/15 px-1.5 py-0.5 text-rose-300 border border-rose-400/25",
  TIRED: "rounded bg-indigo-400/15 px-1.5 py-0.5 text-indigo-300 border border-indigo-400/25",
  CALM: "rounded bg-emerald-400/15 px-1.5 py-0.5 text-emerald-300 border border-emerald-400/25",
  NEUTRAL: "rounded bg-cyan-400/10 px-1.5 py-0.5 text-cyan-300 border border-cyan-400/25",
};

/**
 * Memory Bank modal: stored memories + today's mood + Delay Task scheduling.
 * Delay Task state lives in App so timers keep firing while the modal is
 * closed; this component is presentational.
 */
export function MemoryModal({
  memories,
  onClose,
  onDeleteMemory,
  delay,
  moodLog,
}: {
  memories: MemoryItem[];
  onClose: () => void;
  onDeleteMemory: (id: string) => void;
  delay: {
    text: string;
    time: string;
    tasks: DelayTask[];
    onTextChange: (value: string) => void;
    onTimeChange: (value: string) => void;
    onAdd: () => void;
    onRemove: (id: string) => void;
  };
  /** Today's mood changes, oldest first. */
  moodLog: MoodLogEntry[];
}) {
  const moodCounts = new Map<Mood, number>();
  for (const entry of moodLog) {
    moodCounts.set(entry.mood, (moodCounts.get(entry.mood) ?? 0) + 1);
  }
  const countsText = [...moodCounts.entries()]
    .map(([mood, count]) => `${MOOD_LABEL[mood]} x${count}`)
    .join(" · ");

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-start sm:justify-end sm:bg-black/40 sm:p-3 sm:pt-16 sm:pr-6"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="max-h-[58dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-3xl border-t border-cyan-300/15 bg-[#080e1c]/95 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 text-zinc-100 shadow-2xl shadow-black/70 backdrop-blur-2xl sm:max-h-[85dvh] sm:max-w-sm sm:rounded-3xl sm:border sm:p-5"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="maya-memory-title"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15 sm:hidden" />
        <div className="mb-4 flex items-center justify-between">
          <h2 id="maya-memory-title" className="text-base font-semibold">
            Memory Bank
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-white"
            aria-label="Close memory"
          >
            <X size={18} />
          </button>
        </div>
        <div className="space-y-2 text-xs">
          {memories.map((m) => (
            <div
              key={m.id}
              className="flex items-center justify-between p-2 rounded-lg bg-zinc-900/50 border border-zinc-800"
            >
              <div className="flex items-center gap-2">
                <span className="text-[9px] font-mono text-zinc-600 uppercase">
                  {m.category}
                </span>
                <span className="flex-1 truncate">{m.fact}</span>
              </div>
              <button
                type="button"
                onClick={() => onDeleteMemory(m.id)}
                className="text-zinc-500 hover:text-red-400 text-[10px]"
                aria-label="Delete memory"
              >
                ✕
              </button>
            </div>
          ))}
          {memories.length === 0 && (
            <p className="text-[11px] text-zinc-600 text-center py-4">
              No memories stored yet.
            </p>
          )}
          <p className={HINT_CLASS}>
            {memories.length} memories stored. Auto-extracted from
            conversation.
          </p>

          {/* Mood History */}
          <div className="mt-4 pt-4 border-t border-zinc-800">
            <span className={LABEL_CLASS}>Mood History</span>
            {moodLog.length === 0 ? (
              <p className={HINT_CLASS}>Aaj ka mood abhi record nahi hua.</p>
            ) : (
              <>
                <div className="mt-2 flex flex-wrap gap-1">
                  {moodLog.slice(-12).map((entry) => (
                    <span
                      key={entry.at}
                      className={`${MOOD_CHIP[entry.mood]} text-[10px] font-medium`}
                    >
                      {MOOD_LABEL[entry.mood]} ·{" "}
                      {new Date(entry.at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  ))}
                </div>
                <p className={HINT_CLASS}>
                  {countsText} — {moodLog.length} mood change
                  {moodLog.length === 1 ? "" : "s"} today.
                </p>
              </>
            )}
          </div>

          {/* Delay Task */}
          <div className="mt-4 pt-4 border-t border-zinc-800">
            <span className={LABEL_CLASS}>Delay Task</span>
            <div className="flex gap-2 mt-2">
              <input
                type="text"
                value={delay.text}
                onChange={(e) => delay.onTextChange(e.target.value)}
                placeholder="Task text"
                className="flex-1 px-2 py-1.5 rounded bg-zinc-900/50 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-cyan-400"
              />
              <input
                type="time"
                value={delay.time}
                onChange={(e) => delay.onTimeChange(e.target.value)}
                className="px-2 py-1.5 rounded bg-zinc-900/50 border border-zinc-800 text-xs text-white focus:outline-none focus:border-cyan-400"
              />
              <button
                type="button"
                onClick={delay.onAdd}
                className="px-3 py-1.5 rounded bg-cyan-400 text-xs text-black font-medium hover:bg-cyan-300 focus:outline-none"
              >
                Add
              </button>
            </div>
            {delay.tasks.length > 0 && (
              <div className="mt-2 space-y-1">
                {delay.tasks.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between p-1.5 rounded bg-zinc-900/50 border border-zinc-800 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-zinc-400">{t.time}</span>
                      <span className="text-white truncate">{t.text}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => delay.onRemove(t.id)}
                      className="text-zinc-500 hover:text-red-400"
                      aria-label="Delete delay task"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
