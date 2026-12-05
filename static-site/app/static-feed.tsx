"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { preload } from "react-dom";
import PickFeed from "@/components/pick-feed";
import { loadStaticEdition } from "@/components/reading-pages";
import { availableStory, workKey, type FeedStory } from "@/data/feed-story";
import { seriesEdition } from "@/data/series-edition";
import { feedMode, quizEditionDay, type FeedMode } from "@/lib/feed-presentation";
import { localDay } from "@/lib/reading-order";
import { readStaticQuizzes, type StaticEdition } from "@/lib/static-edition";
import type { QuizEdition } from "@/components/quiz-inline";

const url = "/demo-data/latest.json";
const emptyStories: FeedStory[] = [];
const emptyWithdrawn: string[] = [];
const refreshIntervalMs = 180_000;

export default function StaticFeed() {
  preload(url, { as: "fetch", crossOrigin: "anonymous" });
  const [edition, setEdition] = useState<StaticEdition>();
  const [failed, setFailed] = useState(false);
  const [check, setCheck] = useState({ refresh: false });
  const [archiveAttempt, setArchiveAttempt] = useState(0);
  const [archive, setArchive] = useState<QuizEdition | "failed">();
  const [initial] = useState(() => {
    if (typeof window === "undefined") return {};
    const params = new URLSearchParams(window.location.search);
    const mode = feedMode(params.get("mode"));
    return { mode, day: mode === "quiz" ? quizEditionDay(params.get("day")) : undefined };
  });
  const [day, setDay] = useState(() => localDay());
  const [channel, setChannel] = useState(initial.mode);
  const refresh = useCallback((force = false) => {
    setDay(localDay());
    if (document.hidden) return;
    setFailed(false);
    setCheck({ refresh: force });
  }, []);
  const refreshNow = useCallback(() => refresh(true), [refresh]);
  const changeChannel = useCallback((mode: FeedMode) => {
    setChannel(mode);
    refresh();
  }, [refresh]);

  useEffect(() => {
    const midnight = Date.parse(day + "T00:00:00+08:00") + 86_400_000;
    const timer = window.setTimeout(refreshNow, Math.max(0, midnight - Date.now()));
    return () => window.clearTimeout(timer);
  }, [day, refreshNow]);

  useEffect(() => {
    const checkForUpdates = () => refresh();
    const timer = window.setInterval(checkForUpdates, refreshIntervalMs);
    document.addEventListener("visibilitychange", checkForUpdates);
    window.addEventListener("online", checkForUpdates);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", checkForUpdates);
      window.removeEventListener("online", checkForUpdates);
    };
  }, [refresh]);

  useEffect(() => {
    let active = true;
    loadStaticEdition(check.refresh).then(snapshot => {
      if (active) setEdition(previous =>
        previous && Date.parse(previous.publishedAt) >= Date.parse(snapshot.publishedAt) ? previous : snapshot);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [check]);

  const archiveDay = edition && initial.day !== edition.quizDay ? initial.day : undefined;
  useEffect(() => {
    if (!edition || !archiveDay) return;
    const request = new AbortController();
    const timeout = window.setTimeout(() => {
      request.abort();
      setArchive("failed");
    }, 5000);
    const path = new URL("quiz/" + archiveDay + ".json", new URL(url, location.href));
    fetch(path, { cache: "no-cache", credentials: "omit", signal: request.signal }).then(async response => {
      if (!response.ok) throw new Error("无法读取旧题");
      const hidden = new Set([...edition.withdrawn, ...edition.hot.map(workKey), ...seriesEdition.map(workKey)]);
      const quizzes = readStaticQuizzes(await response.json(), hidden);
      if (!quizzes.length) throw new Error("旧题已不可用");
      if (!request.signal.aborted) setArchive({ day: archiveDay, quizzes });
    }).catch(() => { if (!request.signal.aborted) setArchive("failed"); })
      .finally(() => window.clearTimeout(timeout));
    return () => { window.clearTimeout(timeout); request.abort(); };
  }, [edition, archiveDay, archiveAttempt]);

  const series = useMemo(() => {
    const withdrawn = new Set(edition?.withdrawn);
    return seriesEdition.filter(story => availableStory(story, withdrawn));
  }, [edition?.withdrawn]);

  if (!edition && channel !== "series") return <main className="or-feed-status">
    <p role="status">{failed ? "图文暂时加载失败。" : "正在加载图文…"}</p>
    {failed && <button onClick={refreshNow}>重新加载</button>}
  </main>;

  const hasToday = edition?.recommendationDay === day;
  return <PickFeed key={edition?.recommendationDay ?? day} series={series} recommended={edition?.recommended ?? emptyStories}
    hotEdition={edition?.hot ?? emptyStories} withdrawn={edition?.withdrawn ?? emptyWithdrawn}
    catalog={edition?.catalog} quizzes={edition?.quizzes} quizDay={edition?.quizDay}
    recommendationQuizWorks={hasToday ? edition?.recommendationQuizWorks : undefined}
    archivedQuiz={archive && archive !== "failed" ? archive : undefined}
    archivedQuizStatus={archiveDay && (!archive || archive === "failed") ? archive ?? "loading" : undefined}
    retryArchivedQuiz={() => { setArchive(undefined); setArchiveAttempt(n => n + 1); }} initialMode={channel}
    onChannelChange={changeChannel} onRefresh={refreshNow} staticEdition={edition}
    />;
}
