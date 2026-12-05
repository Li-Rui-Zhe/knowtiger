"use client";

import { useEffect, useRef, useState } from "react";
import { isFeedStory, type FeedStory } from "@/data/feed-story";

type Mark = "liked" | "saved";
type Entry = { story: FeedStory; liked: boolean; saved: boolean };
export const libraryStorageKey = "ouran.reading-library.v1";

export function readLibrary(): Entry[] {
  const raw = localStorage.getItem(libraryStorageKey);
  let value: unknown;
  try { value = JSON.parse(raw ?? "[]"); } catch { return []; }
  if (!Array.isArray(value)) return [];
  return value.filter(entry => entry && isFeedStory(entry.story) &&
    typeof entry.saved === "boolean" && typeof entry.liked === "boolean" && (entry.saved || entry.liked));
}

export function useReelLibrary() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const last = useRef<Entry[]>([]);
  const memoryOnly = useRef(false);
  const [sessionOnly, setSessionOnly] = useState(false);
  useEffect(() => {
    function restore(event?: StorageEvent) {
      if (memoryOnly.current) return;
      if (event && event.key !== libraryStorageKey && event.key !== null) return;
      try { last.current = readLibrary(); setEntries(last.current); } catch { memoryOnly.current = true; setSessionOnly(true); }
    }
    restore();
    window.addEventListener("storage", restore);
    return () => window.removeEventListener("storage", restore);
  }, []);

  function toggle(story: FeedStory, mark: Mark) {
    let current = last.current;
    try { if (!memoryOnly.current) current = readLibrary(); } catch { /* Keep the in-memory list. */ }
    const entry = current.find(item => item.story.id === story.id) ?? { story, liked: false, saved: false };
    const updated = { ...entry, [mark]: !entry[mark] };
    const next = current.filter(item => item.story.id !== story.id);
    if (updated.liked || updated.saved) next.unshift(updated);
    last.current = next;
    setEntries(next);
    try { localStorage.setItem(libraryStorageKey, JSON.stringify(next)); } catch { memoryOnly.current = true; setSessionOnly(true); }
    return { entries: next, added: updated[mark] };
  }
  return { entries, toggle, sessionOnly };
}
