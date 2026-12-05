"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Bookmark, BookOpen,
  Check, ChevronDown, ChevronRight, ChevronUp, Copy, Heart, Images, Flame, LibraryBig, Link2,
  Share2, Shuffle, X } from "lucide-react";
import { useReadingSession } from "./reading-session";
import { availableStory, demoContentUrl, sourceUrl, workKey, type FeedStory } from "@/data/feed-story";
import { readingCovers } from "@/data/recommended-edition";
import { dateText, localDay, type CatalogItem } from "@/lib/reading-order";
import { staticRecommendationPage, staticRecommendations } from "./reading-pages";
import type { StaticEdition } from "@/lib/static-edition";
import { CreatorReader } from "./creator-reader";
import { creatorLabels } from "@/data/creator-content";
import { FeedPanel } from "./feed-panel";
import { quizShareDestination, shareDestination, type FeedMode } from "@/lib/feed-presentation";
import { recommendationQuizSlots } from "@/lib/recommendation-quizzes";
import QuizInline, { type QuizCard, type QuizEdition, type QuizEntry } from "./quiz-inline";
import { useReelLibrary } from "./reel-library";
import { useQuizProgress } from "./quiz-progress";

const emptySeries: FeedStory[] = [];
const emptyQuizzes: QuizEntry[] = [];
const emptyExclusions: string[] = [];
const emptyWorks: string[] = [];
type Panel = { type: "reader"; libraryStory?: FeedStory } |
  { type: "share"; story: FeedStory; title: string; url: string; quiz: boolean } |
  { type: "quiz"; item: QuizCard } |
  { type: "library" };

function Avatar({ story }: { story: FeedStory }) {
  return <span className="or-avatar" aria-hidden="true">{story.author.slice(0, 1)}
    {story.avatar && <img src={story.avatar} loading="lazy" alt="" referrerPolicy="no-referrer" onError={e => { e.currentTarget.hidden = true; }} />}
  </span>;
}

function Cover({ story, eager = false }: { story: FeedStory; eager?: boolean }) {
  if (!story.image) return null;
  return <img key={story.image} alt="" src={story.image} className="or-photo" referrerPolicy="no-referrer"
    loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : "auto"}
    onError={e => { e.currentTarget.hidden = true; }} />;
}

function StoryRow({ story, onClick }: { story: FeedStory; onClick: () => void }) {
  const content = <>
    <span className="or-thumbnail"><BookOpen size={20} aria-hidden="true" /><Cover story={story} /></span>
    <span><strong>{story.headline.replace(/\n/g, "")}</strong><small>
      <span>{story.hot ? `热榜第 ${story.hot.rank} 名` : story.topic}{story.author && ` · ${story.author}`}</span>
      <span>{dateText(story)}</span>
    </small></span>
  </>;
  return story.creator
    ? <button className="or-story-row" onClick={onClick}>{content}<ChevronRight size={15} aria-hidden="true" /></button>
    : <a className="or-story-row" href={demoContentUrl(story) ?? sourceUrl(story)} target="_blank" rel="noreferrer" onClick={onClick}>{content}<ArrowUpRight size={15} aria-hidden="true" /></a>;
}

function cardVisible(card: Element | undefined, stream: HTMLElement | null) {
  if (!card || !stream || document.hidden) return false;
  const bounds = card.getBoundingClientRect();
  const frame = stream.getBoundingClientRect();
  const height = Math.min(bounds.bottom, frame.bottom, window.innerHeight) - Math.max(bounds.top, frame.top, 0);
  const width = Math.min(bounds.right, frame.right, window.innerWidth) - Math.max(bounds.left, frame.left, 0);
  return bounds.height > 0 && bounds.width > 0 && height > 0 && width > 0 &&
    height * width >= bounds.height * bounds.width / 2;
}

function readLinkLabel(story: FeedStory) {
  if (demoContentUrl(story)) return "读示例原文";
  return story.hot && !story.hot.answerUrl ? "去知乎看问题" : "去知乎读全文";
}

function canScrollQuiz(target: EventTarget | null, direction: number) {
  const caption = target instanceof Element && target.closest<HTMLElement>(".or-caption[data-quiz-scroll]");
  if (!caption) return false;
  return direction < 0 ? caption.scrollTop > 1 : caption.scrollTop + caption.clientHeight < caption.scrollHeight - 1;
}

function visibleCardIndex(stream: HTMLElement, size: number) {
  return Math.max(0, Math.min(size - 1, Math.round(stream.scrollTop / (stream.clientHeight || 1))));
}

export default function PickFeed({ recommended, hotEdition, withdrawn, catalog, series = emptySeries,
  quizzes: currentQuizzes = emptyQuizzes, quizDay: currentQuizDay, archivedQuiz, archivedQuizStatus, retryArchivedQuiz, initialMode,
  recommendationQuizWorks = emptyWorks, onChannelChange, onRefresh, staticEdition }: {
  recommended: FeedStory[]; hotEdition: FeedStory[]; withdrawn: string[];
  catalog?: CatalogItem[]; series?: FeedStory[]; quizzes?: QuizEntry[]; quizDay?: string; initialMode?: FeedMode;
  recommendationQuizWorks?: string[];
  archivedQuiz?: QuizEdition; archivedQuizStatus?: "loading" | "failed"; retryArchivedQuiz?: () => void;
  onChannelChange?: (mode: FeedMode) => void;
  onRefresh?: () => void; staticEdition?: StaticEdition;
}) {
  const fixedRecommendation = staticEdition?.recommendationFixed === true;
  const excluded = useMemo(() => fixedRecommendation ? withdrawn : [...withdrawn, ...series.map(workKey), ...hotEdition.map(workKey)],
    [fixedRecommendation, withdrawn, series, hotEdition]);
  // Static snapshots can change while the reader is in the middle of the local recommendation queue.
  const [opening] = useState(() => {
    // The static first page only carries the newest recommendations. Seed the quiz
    // stories from today's quizzes too, so the session can pull them into the
    // 2nd/4th/6th slots before the first page is fetched.
    const works = new Set(recommendationQuizWorks);
    const seen = new Set(recommended.map(workKey));
    const featured = currentQuizzes
      .filter(entry => works.has(entry.item.work) && !seen.has(workKey(entry.story)))
      .map(entry => entry.story);
    return { recommended, catalog, recommendationQuizWorks, currentQuizzes, currentQuizDay,
      initial: [...recommended, ...featured] };
  });
  const session = useReadingSession(opening.initial, emptyExclusions, false, opening.catalog, opening.recommendationQuizWorks);
  const edition = session.edition;
  const defaultMode = "recommended";
  const [selectedMode, setMode] = useState<FeedMode>(initialMode ?? defaultMode);
  const [currentQuizOnly, setCurrentQuizOnly] = useState(false);
  const archiveSelected = selectedMode === "quiz" && !currentQuizOnly;
  const pendingQuizArchive = archiveSelected ? archivedQuizStatus : undefined;
  const viewingArchive = archiveSelected && Boolean(archivedQuiz);
  const quizzes = pendingQuizArchive === "loading" ? emptyQuizzes : viewingArchive ? archivedQuiz!.quizzes : currentQuizzes;
  const hasQuiz = currentQuizzes.length > 0 || Boolean(archivedQuiz || archivedQuizStatus);
  const mode = (selectedMode === "quiz" && !quizzes.length && !pendingQuizArchive) || (selectedMode === "popular" && !hotEdition.length)
    ? defaultMode : selectedMode;
  const quizDay = viewingArchive ? archivedQuiz!.day : mode === "recommended" ? opening.currentQuizDay : currentQuizDay;
  const [retry, setRetry] = useState(0);
  const [archiveReady, setArchiveReady] = useState(false);
  const [updatesFailed, setUpdatesFailed] = useState(false);
  const appliedRecommendation = useRef<string>(undefined);
  const [recommendationCursor, setRecommendationCursor] = useState<{ first: string; next: string | null }>();
  const [index, setIndex] = useState(0);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [quizLinkMissing, setQuizLinkMissing] = useState(false);
  const quizProgress = useQuizProgress(quizDay);
  const [libraryTab, setLibraryTab] = useState<"saved" | "liked">("saved");
  const [libraryPick, setLibraryPick] = useState<FeedStory["id"]>();
  const libraryPickRef = useRef<HTMLLIElement>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle");
  const { entries: libraryEntries, toggle, sessionOnly } = useReelLibrary();
  const entries = useMemo(() => {
    const hidden = new Set(withdrawn);
    const articles = new Map(series.map(story => [story.id, story]));
    return libraryEntries.flatMap(entry => {
      if (!availableStory(entry.story, hidden)) return [];
      if (!entry.story.creator) return [entry];
      const story = articles.get(entry.story.id);
      return story ? [{ ...entry, story }] : [];
    });
  }, [libraryEntries, withdrawn, series]);
  const libraryItems = entries.filter(entry => entry[libraryTab]);
  useEffect(() => {
    libraryPickRef.current?.querySelector<HTMLElement>(".or-story-row")?.focus();
  }, [libraryPick]);
  const stream = useRef<HTMLDivElement>(null);
  const channelPositions = useRef<Partial<Record<FeedMode, FeedStory["id"]>>>({});
  const restoreCard = useRef<FeedStory["id"] | undefined>(undefined);
  const lastView = useRef<{ mode: FeedMode; feed: FeedStory[]; id: FeedStory["id"] | undefined }>(undefined);
  const [navigationTarget, setNavigationTarget] = useState<number | null>(null);
  const pendingCard = useRef<number | null>(null);
  const setNavigation = useCallback((target: number | null) => {
    pendingCard.current = target;
    setNavigationTarget(target);
  }, []);
  const shareInput = useRef<HTMLInputElement>(null);
  const quizStories = useMemo(() => quizzes.map(quiz => quiz.story), [quizzes]);
  const feed = useMemo(() => {
    if (mode === "quiz") return quizStories;
    if (mode === "popular") return hotEdition;
    if (mode === "series") return series;
    const hidden = new Set(excluded);
    return edition.filter(story => availableStory(story, hidden));
  }, [mode, edition, hotEdition, series, quizStories, excluded]);
  const covers = useMemo(() => readingCovers(feed), [feed]);
  const quizByWork = useMemo(() => new Map(quizzes.map(entry => [entry.item.work, entry])), [quizzes]);
  // Freeze the featured quizzes with the opening recommendation list so a midday refresh
  // cannot move a quiz card out from under the reader.
  const featuredQuizzes = useMemo(() => {
    const works = new Set(opening.recommendationQuizWorks);
    return new Map(opening.currentQuizzes.filter(entry => works.has(entry.item.work)).map(entry => [entry.item.work, entry]));
  }, [opening]);
  function quizFor(story: FeedStory, position: number) {
    const entry = mode === "quiz" ? quizByWork.get(workKey(story))
      : mode === "recommended" && recommendationQuizSlots.includes(position) ? featuredQuizzes.get(workKey(story))
      : undefined;
    return entry && entry.story.id === story.id && entry.story.answerPath === story.answerPath ? entry.item : undefined;
  }
  const activeIndex = Math.max(0, Math.min(index, feed.length - 1));
  const current = feed[activeIndex];
  useLayoutEffect(() => {
    if (session.ready && mode === "recommended" && current) session.anchor(current);
  }, [session.ready, session.anchor, mode, current]);

  function toggleMark(story: FeedStory, mark: "liked" | "saved") {
    const result = toggle(story, mark);
    session.updateMarks(result.entries.map(entry => entry.story), result.added ? story.topic : undefined);
  }
  const { rememberOpen } = session;
  function recordOpen(story: FeedStory) {
    session.noteSeen(story, mode === "recommended" && story === current);
    rememberOpen(story);
  }
  const exposure = useRef<{ key: string; recorded: boolean; read: boolean }>({ key: "", recorded: false, read: false });
  useLayoutEffect(() => {
    const previous = lastView.current;
    const preserved = previous?.mode === mode && previous.feed !== feed ? previous.id : undefined;
    const id = restoreCard.current ?? preserved;
    restoreCard.current = undefined;
    lastView.current = { mode, feed, id: current?.id };
    if (id === undefined) return;
    const root = stream.current;
    const n = feed.findIndex(story => story.id === id);
    if (root && n >= 0) {
      const top = (root.children[n] as HTMLElement).offsetTop;
      if (Math.abs(root.scrollTop - top) > 1) root.scrollTo({ top, behavior: "instant" });
      lastView.current.id = id;
      setIndex(n);
    }
  }, [mode, feed, current?.id]);
  const mark = entries.find(item => item.story.id === current?.id);
  const savedReader = panel?.type === "reader" ? panel.libraryStory : undefined;
  const reader = savedReader ? series.find(story => story.id === savedReader.id) ?? savedReader
    : panel?.type === "reader" ? current : null;
  const readerInFeed = mode === "recommended" && reader === current;
  useEffect(() => {
    if (reader) session.noteSeen(reader, readerInFeed);
  }, [reader, readerInFeed, session.noteSeen]);
  useEffect(() => {
    if (!reader?.creator) return;
    rememberOpen(reader);
  }, [reader, activeIndex, rememberOpen]);
  const fullText = Boolean(reader?.creator);
  const cardExposed = !panel;
  useLayoutEffect(() => {
    const el = stream.current?.children[activeIndex];
    const key = mode + "/" + current?.id;
    if (exposure.current.key !== key) exposure.current = { key, recorded: false, read: false };
    if (!current || !el || !session.ready || !cardExposed) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let readTimer: ReturnType<typeof setTimeout> | undefined;
    function track() {
      clearTimeout(timer);
      clearTimeout(readTimer);
      if (!cardVisible(el, stream.current)) return;
      session.noteImpression(current, mode === "recommended");
      // 可见时记录已看。停留 1 秒统计有效曝光，停留 5 秒记录读过。
      if (!exposure.current.recorded) timer = setTimeout(() => {
        if (exposure.current.recorded || exposure.current.key !== key) return;
        exposure.current.recorded = true;
        if (mode === "recommended") session.remember(current);
        if (/^#p[aznv]?\d+$/.test(location.hash) && location.hash !== "#p" + current.id) {
          history.replaceState(history.state, "", location.pathname + location.search);
        }
      }, 1000);
      if (!exposure.current.read) readTimer = setTimeout(() => {
        if (exposure.current.read || exposure.current.key !== key) return;
        exposure.current.read = true;
        session.noteSeen(current, mode === "recommended");
      }, 5000);
    }
    track();
    const watcher = new IntersectionObserver(track, { root: stream.current, threshold: [.5] });
    watcher.observe(el);
    document.addEventListener("visibilitychange", track);
    return () => { watcher.disconnect(); clearTimeout(timer); clearTimeout(readTimer); document.removeEventListener("visibilitychange", track); };
  }, [activeIndex, current, mode, cardExposed, session.ready, session.noteSeen, session.noteImpression, session.remember]);
  const atEnd = !feed.length || activeIndex === feed.length - 1;
  const nearEnd = mode === "recommended" && index >= feed.length - 3;

  useEffect(() => {
    if (nearEnd && session.ready && session.hasMore && !session.failed) void session.loadPage();
  }, [nearEnd, edition, session.ready, session.hasMore, session.failed, session.loadPage]);

  const watchUpdates = nearEnd && session.ready && !session.hasMore && !archiveReady;
  const pagedRecommendations = staticEdition?.recommendationNext !== undefined;
  const firstRecommendationPage = staticEdition?.recommendationNext;
  const nextRecommendationPage = recommendationCursor && recommendationCursor.first === firstRecommendationPage
    ? recommendationCursor.next : firstRecommendationPage;

  useEffect(() => {
    if (!pagedRecommendations || !session.ready) return;
    session.addPublished(staticEdition.recommended);
  }, [pagedRecommendations, staticEdition, session.ready, session.addPublished]);

  useEffect(() => {
    if (!watchUpdates || !pagedRecommendations) return;
    if (!firstRecommendationPage || !nextRecommendationPage) {
      setArchiveReady(true);
      setUpdatesFailed(false);
      return;
    }
    setArchiveReady(false);
    setUpdatesFailed(false);
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
    staticRecommendationPage(nextRecommendationPage, signal).then(page => {
      if (signal.aborted) return;
      session.addPublished(page.items);
      setRecommendationCursor({ first: firstRecommendationPage, next: page.next });
      setArchiveReady(page.next === null);
    }).catch(() => { if (!controller.signal.aborted) setUpdatesFailed(true); });
    return () => controller.abort();
  }, [watchUpdates, pagedRecommendations, firstRecommendationPage, nextRecommendationPage, session.addPublished, retry]);

  useEffect(() => {
    if (!watchUpdates || !staticEdition || pagedRecommendations) return;
    const version = staticEdition.recommendationArchive ?? staticEdition.publishedAt;
    if (appliedRecommendation.current === version) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    staticRecommendations(staticEdition, signal).then(catalog => {
      if (signal.aborted) return;
      appliedRecommendation.current = version;
      session.addPublished(staticEdition.recommended, catalog);
      setArchiveReady(true);
      setUpdatesFailed(false);
    }).catch(() => { if (!controller.signal.aborted) setUpdatesFailed(true); });
    return () => controller.abort();
  }, [watchUpdates, staticEdition, pagedRecommendations, session.addPublished, retry]);

  const go = useCallback((i: number, smooth = true) => {
    const root = stream.current;
    const card = root?.children[i];
    if (!root || !(card instanceof HTMLElement) || !card.matches(".or-story")) return;
    const motion = smooth && Math.abs(root.scrollTop - card.offsetTop) > 1 &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setNavigation(motion ? i : null);
    root.scrollTo({ top: card.offsetTop, behavior: motion ? "smooth" : "instant" });
    if (!motion && Math.abs(root.scrollTop - card.offsetTop) <= 1) setIndex(i);
  }, [setNavigation]);

  useEffect(() => {
    const root = stream.current;
    if (!root || !feed.length) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function settle() {
      if (!root?.clientHeight) return;
      const target = pendingCard.current;
      go(target !== null && target < feed.length ? target : visibleCardIndex(root, feed.length), false);
    }
    function afterScroll() {
      clearTimeout(timer);
      timer = setTimeout(settle, 160);
    }
    const nativeScrollEnd = "onscrollend" in root;
    root.addEventListener(nativeScrollEnd ? "scrollend" : "scroll", nativeScrollEnd ? settle : afterScroll);
    return () => {
      root.removeEventListener(nativeScrollEnd ? "scrollend" : "scroll", nativeScrollEnd ? settle : afterScroll);
      clearTimeout(timer);
    };
  }, [feed.length, go, mode, quizDay]);

  useEffect(() => {
    const root = stream.current;
    if (!root || !cardExposed) return;
    let lastWheel = 0;
    let distance = 0;
    let paged = false;
    function wheel(event: WheelEvent) {
      if (!root?.clientHeight || !event.cancelable || event.ctrlKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      if (canScrollQuiz(event.target, event.deltaY)) return;
      event.preventDefault();
      const now = performance.now();
      if (now - lastWheel > 180) { distance = 0; paged = false; }
      lastWheel = now;
      // The momentum tail belongs to the same gesture, even if its direction briefly reverses.
      if (paged) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? root.clientHeight : 1;
      distance += event.deltaY * unit;
      if (Math.abs(distance) < 18) return;
      paged = true;
      go(visibleCardIndex(root, feed.length) + Math.sign(distance));
    }
    root.addEventListener("wheel", wheel, { passive: false });
    return () => root.removeEventListener("wheel", wheel);
  }, [feed.length, go, mode, quizDay, cardExposed]);

  const step = useCallback((direction: number) => {
    const root = stream.current;
    if (!root?.clientHeight) return;
    const from = pendingCard.current ?? visibleCardIndex(root, feed.length);
    go(from + direction);
  }, [feed.length, go]);

  function interruptNavigation() {
    const root = stream.current;
    if (pendingCard.current === null || !root) return;
    setNavigation(null);
    root.scrollTo({ top: root.scrollTop, behavior: "instant" });
  }

  const followedHash = useRef("");
  useEffect(() => {
    function followHash() {
      const params = new URLSearchParams(location.search);
      const quizLink = params.get("mode") === "quiz";
      if (quizLink && pendingQuizArchive) return;
      const work = quizLink ? location.hash.match(/^#q([aqznv]?\d+)$/)?.[1] : undefined;
      const id = location.hash.match(/^#p([aznv]?\d+)$/)?.[1];
      if (!work && !id) { setQuizLinkMissing(false); return; }
      const requestedDay = params.get("day");
      if (followedHash.current === location.search + location.hash) return;
      const seriesIndex = series.findIndex(story => String(story.id) === id);
      const hotIndex = hotEdition.findIndex(story => String(story.id) === id);
      const channel = quizLink ? "quiz" : seriesIndex >= 0 ? "series" : hotIndex >= 0 ? "popular" : "recommended";
      const stories = channel === "quiz" ? quizStories : channel === "series" ? series : channel === "popular" ? hotEdition : edition;
      const target = (quizLink && requestedDay && requestedDay !== quizDay) || (channel === "recommended" && !session.ready)
        ? -1 : stories.findIndex(story => work ? workKey(story) === work : String(story.id) === id);
      setQuizLinkMissing(quizLink && target < 0);
      if (target !== -1) {
        followedHash.current = location.search + location.hash;
        if (stream.current?.dataset.mode === channel) {
          go(target, false);
        } else {
          restoreCard.current = stories[target].id;
          setNavigation(null);
          setMode(channel);
        }
        setPanel(null);
        setIndex(target);
      }
    }
    function onHashChange() {
      followedHash.current = "";
      followHash();
    }
    followHash();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [go, session.ready, edition, series, hotEdition, quizStories, quizDay, pendingQuizArchive, setNavigation]);

  const resumedQuiz = useRef<string>(null);
  useLayoutEffect(() => {
    const key = quizDay ?? "current";
    if (mode !== "quiz" || pendingQuizArchive || !quizProgress.ready || resumedQuiz.current === key) return;
    resumedQuiz.current = key;
    if (location.hash || !quizStories.length) return;
    const next = quizStories.findIndex(story => !quizProgress.revealed[workKey(story)]);
    if (next > 0) go(next, false);
  }, [go, mode, pendingQuizArchive, quizDay, quizProgress.ready, quizProgress.revealed, quizStories]);

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches("input, textarea, select"))) return;
      if (panel) return;
      const next = ["ArrowDown", "PageDown"].includes(event.key);
      const prev = ["ArrowUp", "PageUp"].includes(event.key);
      if ((next || prev) && stream.current) {
        if (canScrollQuiz(event.target, next ? 1 : -1)) return;
        event.preventDefault();
        step(next ? 1 : -1);
      }
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [panel, step]);

  function switchMode(next: FeedMode) {
    onChannelChange?.(next);
    const showCurrent = next === "quiz" && (quizLinkMissing || (!currentQuizOnly && Boolean(archivedQuiz || archivedQuizStatus)));
    if (mode === next && !showCurrent) return;
    if (mode !== next || showCurrent) {
      channelPositions.current[mode] = current?.id;
      restoreCard.current = showCurrent ? undefined : channelPositions.current[next];
      setPanel(null);
      setNavigation(null);
      setMode(next);
      setIndex(0);
      if (showCurrent) {
        setCurrentQuizOnly(true);
        stream.current?.scrollTo({ top: 0, behavior: "instant" });
        resumedQuiz.current = null;
      }
    }
    setQuizLinkMissing(false);
    const url = new URL(location.href);
    url.hash = "";
    if (next === "recommended") url.searchParams.delete("mode");
    else url.searchParams.set("mode", next);
    url.searchParams.delete("day");
    history.replaceState(history.state, "", url);
  }

  function openLibrary() {
    setLibraryTab("saved");
    setLibraryPick(undefined);
    setPanel({ type: "library" });
  }

  function pickLibraryStory() {
    const choices = libraryItems.filter(({ story }) => story.id !== libraryPick);
    const choice = choices[Math.floor(Math.random() * choices.length)];
    if (choice) setLibraryPick(choice.story.id);
  }

  async function share(story: FeedStory) {
    const quizItem = quizFor(story, activeIndex);
    const quiz = Boolean(quizItem);
    const title = (quizItem?.headline ?? story.headline).replace(/\n/g, "");
    const page = new URL(window.location.href);
    const url = quiz ? quizShareDestination(story, page, quizDay) : shareDestination(story, page);
    if (typeof navigator.share === "function") {
      try { await navigator.share({ title, url }); return; }
      catch (error) { if (error instanceof Error && error.name === "AbortError") return; }
    }
    setCopyState("idle");
    setPanel({ type: "share", story, title, url, quiz });
  }

  async function copyLink() {
    const field = shareInput.current;
    if (!field) return;
    try { await navigator.clipboard.writeText(field.value); setCopyState("copied"); }
    catch {
      field.focus(); field.select();
      try { setCopyState(document.execCommand("copy") ? "copied" : "manual"); } catch { setCopyState("manual"); }
    }
  }

  const navigationIndex = navigationTarget ?? activeIndex;
  const nextStory = feed[navigationIndex + 1];
  const feedFailed = session.failed || (watchUpdates && updatesFailed);
  const restOpen = mode === "recommended" && current && atEnd && session.exhausted && archiveReady &&
    !feedFailed;
  const discover = mode === "recommended" && !current && (watchUpdates || feedFailed);
  function retryFeed() {
    if (session.failed) void session.loadPage();
    else {
      onRefresh?.();
      setRetry(n => n + 1);
    }
  }
  const votes = current?.ranked?.votes ?? current?.hot?.votes;
  const activeQuiz = current && quizFor(current, activeIndex);
  const showReadLink = current && (!activeQuiz || quizProgress.revealed[activeQuiz.work] === true);
  const quizNotice = Boolean(pendingQuizArchive || viewingArchive || quizLinkMissing || (mode === "quiz" && !current));
  const channels = <>
    <button aria-current={mode === "recommended" ? "page" : undefined} onClick={() => switchMode("recommended")}>推荐</button>
    <button disabled={!hotEdition.length} aria-current={mode === "popular" ? "page" : undefined} onClick={() => switchMode("popular")}>热榜</button>
    <button aria-current={mode === "series" ? "page" : undefined} onClick={() => switchMode("series")}>作者连载</button>
    {hasQuiz && <button aria-current={mode === "quiz" ? "page" : undefined} onClick={() => switchMode("quiz")}>猜后续</button>}
  </>;
  const readerLink = reader && <a className="or-original" href={demoContentUrl(reader) ?? sourceUrl(reader)} target="_blank" rel="noreferrer"
    onClick={() => { session.noteSeen(reader, readerInFeed); rememberOpen(reader); }}>
    {readLinkLabel(reader)}<ArrowUpRight size={17} />
  </a>;
  const panelView = panel && <FeedPanel fullText={fullText} contentKey={reader?.id ?? panel.type} kind={panel.type}
    icon={{ reader: <BookOpen size={18} />, share: <Share2 size={18} />, quiz: undefined, library: <LibraryBig size={18} /> }[panel.type]}
    title={{ reader: "作者连载", share: panel.type === "share" && panel.quiz ? "分享这个故事" : "分享这篇", quiz: "猜后续", library: "我的书架" }[panel.type]}
    onClose={() => setPanel(null)}
    onBack={panel.type === "reader" && panel.libraryStory ? () => setPanel({ type: "library" }) : undefined}>
    {panel.type === "quiz" && <>
      <p className="or-quiz-panel-setup">{panel.item.setup}</p>
      <QuizInline item={panel.item} showLabel={false} revealed={quizProgress.revealed[panel.item.work] === true}
        onReveal={() => quizProgress.reveal(panel.item.work)} />
    </>}
    {panel.type === "reader" && reader && <article className="or-reading" key={reader.id}>
      <header className="or-article-heading">
        <h1>{reader.question}</h1>
        <small>{dateText(reader)}</small>
      </header>
      {reader.author && <div className="or-reader-author"><Avatar story={reader} />{reader.author}</div>}
      {reader.opening && <p>{reader.opening}</p>}
      {reader.reveal && <p>{reader.reveal}</p>}
      {reader.afterword && <p>{reader.afterword}</p>}
      {reader.creator && <CreatorReader key={reader.id} story={reader} />}
      {fullText && <div className="or-read-actions">
        {fullText && readerLink}
      </div>}
      {panel.libraryStory && <button className="or-reader-mark" onClick={() => toggleMark(reader, libraryTab)}>
        {libraryTab === "saved" ? <Bookmark size={15} /> : <Heart size={15} />}
        {entries.find(entry => entry.story.id === reader.id)?.[libraryTab] ? "取消" : ""}{libraryTab === "saved" ? "收藏" : "喜欢"}</button>}
      {(reader.photoCredit || reader.answerPath || reader.ranked) && <footer className="or-credit">
        {reader.photoCredit === "知乎日报 · 原刊封面"
          ? <span>{reader.photoCredit}</span>
          : reader.photoCredit && <a href={demoContentUrl(reader) ?? reader.photoUrl} target="_blank" rel="noreferrer">{reader.photoCredit}<ArrowUpRight size={11} /></a>}
        {reader.answerPath && (reader.ranked || reader.hot || reader.creator
          ? <a href={reader.hot?.questionUrl ?? "https://www.zhihu.com/question/" + reader.answerPath.split("/")[0]} target="_blank" rel="noreferrer">知乎原问题<ArrowUpRight size={11} /></a>
          : <a href={`https://daily.zhihu.com/story/${reader.id}`} target="_blank" rel="noreferrer">日报归档<ArrowUpRight size={11} /></a>)}
      </footer>}
    </article>}
    {panel.type === "library" && <div className="or-library">
      <div className="or-library-toolbar">
        <div className="or-library-tabs">{(["saved", "liked"] as const).map(key =>
          <button key={key} aria-pressed={libraryTab === key} onClick={() => { setLibraryTab(key); setLibraryPick(undefined); }}>
            {key === "saved" ? "收藏" : "喜欢"} <small>{entries.filter(entry => entry[key]).length}</small></button>)}</div>
        {libraryItems.length > 1 && <button type="button" className="or-library-shuffle" onClick={pickLibraryStory}>
          <Shuffle size={16} aria-hidden="true" />随手翻一篇</button>}
      </div>
      <div key={libraryTab} className="or-library-content" data-empty={!libraryItems.length || undefined}>
        {libraryItems.length ? <ul className="or-library-list">
          {libraryItems.map(({ story }) => <li key={story.id} className="or-library-entry" data-picked={story.id === libraryPick || undefined}
            ref={story.id === libraryPick ? libraryPickRef : undefined}>
            <StoryRow story={story} onClick={() => story.creator ? setPanel({ type: "reader", libraryStory: story }) : recordOpen(story)} />
            {!story.creator && <button className="or-library-remove" type="button"
              aria-label={`取消${libraryTab === "saved" ? "收藏" : "喜欢"} ${story.headline}`}
              onClick={() => toggleMark(story, libraryTab)}><X size={16} aria-hidden="true" /></button>}
          </li>)}
        </ul> : <div className="or-empty">
          {libraryTab === "saved" ? <Bookmark aria-hidden="true" /> : <Heart aria-hidden="true" />}
          <strong>{libraryTab === "saved" ? "还没有收藏的图文" : "还没有喜欢的图文"}</strong>
          <button type="button" className="or-library-explore" onClick={() => { setPanel(null); switchMode("recommended"); }}>
            去逛推荐 <ChevronRight size={15} aria-hidden="true" /></button>
        </div>}
      </div>
      <small className="or-local">{sessionOnly ? "浏览器未能保存书架，本次打开期间有效" : "书架保存在当前浏览器"}</small>
    </div>}
    {panel.type === "share" && <div className="or-share"><h2>{panel.title}</h2>
      <small>{panel.quiz ? "故事链接" : panel.url === sourceUrl(panel.story) ? "知乎原文链接" : "本站图文链接"}</small>
      <div className="or-share-controls">
        <label><Link2 size={16} /><input aria-label="分享链接" ref={shareInput} readOnly value={panel.url} onFocus={e => e.target.select()} /></label>
        <button className="or-original" onClick={copyLink}>{copyState === "copied" ? <Check size={16} /> : <Copy size={16} />}{copyState === "copied" ? "已复制链接" : "复制链接"}</button>
      </div>
      {copyState === "manual" && <p role="status">链接已选中，请手动复制。</p>}
    </div>}
  </FeedPanel>;

  return <main className="or-app" data-mode={mode} aria-label="刷知虎 · 知乎图文选读">
    <header className="or-topbar"><div className="or-masthead">
      <div className="or-brand">
        <img src="/shuazhihu.svg" width="36" height="36" alt="" />
        <span>刷知虎</span>
      </div>
      <nav aria-label="选读频道" className="or-channels or-top-channels">{channels}</nav>
      <div className="or-top-tools">
        <button className="or-library-button" aria-label="我的书架" aria-haspopup="dialog" aria-expanded={panel?.type === "library"} onClick={openLibrary}>
          <LibraryBig size={18} aria-hidden="true" /><span>我的书架</span>
        </button>
      </div>
    </div></header>

    <div className="or-workspace">
      {mode === "series" && !series.length ? <section className="or-series-empty"><BookOpen size={28}/><h2>作者连载</h2><p>暂无已发布的连载作品。</p></section> : <div className="or-layout">
        <div className="or-player">
          <div className="or-stage" data-pending={mode === "recommended" && !session.ready && !session.failed || undefined} data-quiz-notice={quizNotice || undefined}>
            {mode === "recommended" && !session.ready && !session.failed && <span className="or-order-status" role="status">正在加载推荐…</span>}
            <div key={mode === "quiz" ? mode + "/" + quizDay : mode} data-mode={mode} className="or-stream" ref={stream} aria-label="纵向图文流" tabIndex={0}
              onTouchMoveCapture={interruptNavigation}
              onScroll={event => {
                const el = event.currentTarget;
                if (!el.clientHeight) return;
                const next = visibleCardIndex(el, feed.length);
                const target = el.children[next];
                if (!(target instanceof HTMLElement) || !target.matches(".or-story") ||
                    Math.abs(el.scrollTop - target.offsetTop) > 1) return;
                if (pendingCard.current !== null && next !== pendingCard.current) return;
                if (pendingCard.current !== null) setNavigation(null);
                if (next !== index) setIndex(next);
              }}>
              {feed.map((story, i) => {
                const quiz = quizFor(story, i);
                const revealed = !!quiz && quizProgress.revealed[quiz.work] === true;
                return (
                <article inert={i !== activeIndex} aria-hidden={i !== activeIndex || undefined} key={story.id} id={"p" + story.id} className="or-story" data-quiz={quiz ? true : undefined} data-creator={story.creator ? "true" : undefined} data-daily={story.dailyDate || story.hot || story.ranked ? true : undefined} aria-labelledby={"title-" + story.id}>
                  <Cover story={covers[i]} eager={i === 0} />
                  <div className="or-caption" data-quiz-scroll={quiz ? true : undefined} tabIndex={quiz && i === activeIndex ? 0 : undefined}>
                    <div className="or-frame-meta">
                      <span className="or-source">{quiz ? story.topic : story.hot ? <><Flame />热榜第 {story.hot.rank} 名</> :
                        story.creator ? <><BookOpen />{creatorLabels[story.creator.type]}</> :
                        story.ranked ? <><Bookmark />高赞选读</> : <><Images />图文选读</>}</span>
                      {!quiz && !story.hot && !story.creator && <span>{story.topic}</span>}
                      {quiz ? quizDay && !quizNotice && <time className="or-date" dateTime={quizDay}>{quizDay}</time>
                        : <span className="or-date">{dateText(story)}</span>}
                    </div>
                    <h1 id={"title-" + story.id}>{quiz?.headline ?? story.headline}</h1>
                    {quiz ? <p>{quiz.setup}</p> : story.caption ? <p>{story.dailyDate ? "“" + story.caption + "”" : story.caption}</p> : null}
                    {quiz && <QuizInline key={quiz.question + quiz.quote} item={quiz} revealed={revealed}
                      onReveal={() => quizProgress.reveal(quiz.work)} />}
                  </div>
                </article>
                );
              })}
              {current && <aside className="or-controls" aria-label="当前图文操作">
                <div className="or-control-row">
                  <div className="or-story-links">
                    {showReadLink && (current.creator
                      ? <button className="or-fulltext" aria-label="站内阅读全文" aria-haspopup="dialog" onClick={() => setPanel({ type: "reader" })}><span>站内阅读全文</span><BookOpen size={16} aria-hidden="true" /></button>
                      : <a className="or-fulltext" aria-label={readLinkLabel(current)} onClick={() => { rememberOpen(current); }} href={demoContentUrl(current) ?? sourceUrl(current)} target="_blank" rel="noreferrer"><span>{readLinkLabel(current)}</span><ArrowUpRight size={16} aria-hidden="true" /></a>)}
                    {current.author && <div className="or-byline"><Avatar story={current} /><span><strong>{current.author}</strong><small>{demoContentUrl(current) ? (votes === undefined ? "演示作者" : votes.toLocaleString("zh-CN") + " 模拟赞同") : votes === undefined ? (current.answerPath ? "知乎答主" : "知乎作者") : votes.toLocaleString("zh-CN") + " 赞同 · 采集时"}</small></span></div>}
                  </div>
                  <div className="or-actions">
                    <button className="or-like" aria-label={mark?.liked ? "取消喜欢" : "喜欢"} aria-pressed={!!mark?.liked} onClick={() => toggleMark(current, "liked")}>
                      <span className="or-action-icon"><Heart /></span><span>{mark?.liked ? "已喜欢" : "喜欢"}</span></button>
                    <button className="or-save" aria-label={mark?.saved ? "取消收藏" : "收藏"} aria-pressed={!!mark?.saved} onClick={() => { toggleMark(current, "saved"); }}>
                      <span className="or-action-icon"><Bookmark /></span><span>{mark?.saved ? "已收藏" : "收藏"}</span></button>
                    <button aria-label={mode === "quiz" ? "分享这个故事" : "分享这篇"} onClick={() => share(current)}><span className="or-action-icon"><Share2 /></span><span>分享</span></button>
                  </div>
                </div>
                <div className="or-feed-footer" role="group" aria-label="图文浏览">
                  <div className="or-reading-tools">
                    <span className="or-feed-position">{restOpen
                      ? staticEdition?.recommendationDay === localDay() ? "今天的推荐已读完" : "本期推荐已读完"
                      : `第 ${activeIndex + 1} ${mode === "quiz" ? "则" : "篇"}`}</span>
                  </div>
                  <div className="or-stepper">
                    <button aria-label={mode === "quiz" ? "上一则故事" : "上一篇"} title={mode === "quiz" ? "上一则故事（↑）" : "上一篇（↑）"} disabled={navigationIndex === 0} onClick={() => step(-1)}><ChevronUp /></button>
                    <button aria-label={mode === "quiz" ? "下一则故事" : "下一篇"} title={mode === "quiz" ? "下一则故事（↓）" : "下一篇（↓）"} aria-describedby={nextStory && mode !== "quiz" ? "or-next-story" : undefined} disabled={!nextStory} onClick={() => step(1)}>
                      {nextStory && mode !== "quiz" && <span className="or-next-title"><small>接着读</small><span id="or-next-story">{nextStory.headline.replace(/\n/g, "")}</span></span>}
                      <ChevronDown /></button>
                  </div>
                </div>
              </aside>}
            </div>
            {quizNotice && <div className="or-load-state or-quiz-edition">
              <span role="status">{pendingQuizArchive === "loading" ? "正在加载往期故事…" :
                pendingQuizArchive === "failed" ? "往期故事加载失败" : quizLinkMissing ? "这则故事暂不可用" :
                quizDay ? (viewingArchive ? "往期 " : "本期 ") + quizDay : "猜后续"}</span>
              {pendingQuizArchive === "failed" && <button onClick={retryArchivedQuiz}>重新加载</button>}
              {(pendingQuizArchive || viewingArchive || quizLinkMissing) && currentQuizzes.length > 0 &&
                <button onClick={() => switchMode("quiz")}>回到本期</button>}
            </div>}
            {mode === "recommended" && !discover && (session.failed || (atEnd && session.ready && (feedFailed || session.hasMore || (pagedRecommendations && nextRecommendationPage)))) &&
              <div className={current ? "or-load-state" : "or-order-status"} role="status">
                {feedFailed
                  ? <button onClick={retryFeed}>续读加载失败 · 重试加载</button>
                  : "正在加载下一批推荐…"}
              </div>}
            {discover && <section className="or-discover">
              <div>
                <h1>想读点什么？</h1>
                <p role="status">{feedFailed ? "推荐暂时加载失败。" : !archiveReady ? "正在查找未读推荐…" : "本期暂时没有未读推荐。"}</p>
                {(feedFailed || archiveReady) && <button onClick={retryFeed}>{feedFailed ? "重试加载" : "刷新推荐"}</button>}
                <button onClick={openLibrary}><LibraryBig size={17} />我的书架</button>
              </div>
            </section>}
          </div>
        </div>
      </div>}
    </div>
    {panelView}
  </main>;
}
