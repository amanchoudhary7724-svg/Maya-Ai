import { X } from "lucide-react";
import type { MemoryItem } from "../services/memoryService";
import { LABEL_CLASS, HINT_CLASS } from "./formClasses";

export interface DelayTask {
  id: string;
  text: string;
  time: string;
}

/**
 * Memory Bank modal: stored memories + Delay Task scheduling.
 * Delay Task state lives in App so timers keep firing while the modal is
 * closed; this component is presentational.
 */
export function MemoryModal({
  memories,
  onClose,
  onDeleteMemory,
  delay,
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
}) {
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
