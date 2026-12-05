"use client";

import { useEffect, useRef, useState } from "react";

type RevealedStories = Record<string, true>;
const empty: RevealedStories = {};
const storageKey = (day?: string) => "ouran.quiz-progress." + (day ?? "current");

function readProgress(key: string): RevealedStories {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value)
      .filter(([, stored]) => stored === true || stored === 0 || stored === 1 || stored === 2)
      .map(([work]) => [work, true]));
  } catch {
    return {};
  }
}

export function useQuizProgress(day?: string) {
  const key = storageKey(day);
  const stored = useRef<{ key: string; revealed: RevealedStories }>(undefined);
  const [progress, setProgress] = useState<{ key: string; revealed: RevealedStories }>();
  useEffect(() => {
    const next = { key, revealed: readProgress(key) };
    stored.current = next;
    setProgress(next);
  }, [key]);

  function reveal(work: string) {
    const current = stored.current?.key === key ? stored.current.revealed : empty;
    const revealed: RevealedStories = { ...current, ...readProgress(key), [work]: true };
    const next = { key, revealed };
    stored.current = next;
    setProgress(next);
    try { localStorage.setItem(key, JSON.stringify(revealed)); } catch { /* Keep reading progress in memory. */ }
  }

  return { revealed: progress?.key === key ? progress.revealed : empty, ready: progress?.key === key, reveal };
}
