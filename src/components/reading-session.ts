"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { availableStory, isFeedStory, workKey, type FeedStory } from "../data/feed-story";

import { libraryStorageKey, readLibrary } from "./reel-library";
import { catalogItem, dailyOrder, eligibleForRecommendation, localDay, orderRecommendationStories, PAGE_SIZE, readingInterests, recentDailyIssue, type CatalogItem } from "../lib/reading-order";
import { placeRecommendationQuizzes } from "../lib/recommendation-quizzes";
import { fetchCards } from "./reading-pages";
import { hasSeenWork, markSeenWork, migrateSeenIds, restoreSeenWorks, seenWorkPrefix } from "./seen-works";

const key = "ouran.reading-position.v1";
const POSITION_VERSION = 2;
const TOUCH_DAYS = 3;
type Position = { current?: string; seen?: string[]; daily?: FeedStory[];
  firstWork?: string; previousHead?: string[]; day?: string; order?: string[]; head?: string[]; history?: Record<string, string>; touches?: Record<string, string>; version?: number; seed?: string };
function position(stored?: string): Position {
  try {
    const data = JSON.parse(stored ?? (localStorage.getItem(key) || "{}"));
    if (!data || typeof data !== "object" || [data.seen,data.daily,data.head,data.previousHead,data.order].some(v => v !== undefined && !Array.isArray(v))) return {};
    return data;
  } catch { return {}; }
}
function storePosition(value: Position) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Reading works without storage. */ }
}
const opensKey = "ouran.reading-open.v1";
function opened(): Record<string,string> {
  try { return JSON.parse(localStorage.getItem(opensKey) || "{}") || {}; } catch { return {}; }
}
export function useReadingSession(initial: FeedStory[], withdrawn: string[], interestEnabled: boolean,
  catalog: CatalogItem[] | undefined, recommendationQuizWorks: readonly string[] = []) {
  const [state, setState] = useState({ edition: [] as FeedStory[], ready: false, hasMore: false, exhausted: false });
  const hidden = useMemo(() => new Set(withdrawn), [withdrawn]);
  const [failed, setFailed] = useState(false);
  const [historyReady, setHistoryReady] = useState(false);
  useEffect(() => {
    let active = true;
    void restoreSeenWorks().then(() => { if (active) setHistoryReady(true); });
    return () => { active = false; };
  }, []);
  const recentImpressions = useRef(new Set<string>());
  const kept = useRef(new Set<string>());
  const [seenElsewhere, setSeenElsewhere] = useState<ReadonlySet<string>>(() => new Set());
  const excludeUpcoming = useCallback((work: string) => {
    if (!kept.current.has(work)) setSeenElsewhere(previous => previous.has(work) ? previous : new Set([...previous, work]));
  }, []);
  const noteImpression = useCallback((story: FeedStory, inFeed: boolean) => {
    const work = workKey(story);
    const repeated = recentImpressions.current.has(work);
    recentImpressions.current.add(work);
    if (inFeed) kept.current.add(work);
    else excludeUpcoming(work);
    markSeenWork(work);
    const today = localDay();
    if (memory.current.touches?.[work] !== today) {
      memory.current = { ...memory.current, touches: { ...memory.current.touches, [work]: today } };
      storePosition(memory.current);
    }
    return repeated;
  }, [excludeUpcoming]);
  const noteSeen = useCallback((story: FeedStory, inFeed: boolean) => {
    const work = workKey(story);
    if (inFeed) kept.current.add(work);
    else excludeUpcoming(work);
    markSeenWork(work);
    const today = localDay();
    memory.current = { ...memory.current,
      history: { ...memory.current.history, [work]: today },
      touches: { ...memory.current.touches, [work]: today } };
    storePosition(memory.current);
  }, [excludeUpcoming]);
  const queue = useRef<CatalogItem[]>([]);
  const displayed = useRef<FeedStory[]>([]);
  const fixedCount = useRef(0);
  const ranks = useRef(new Map<string, number>());
  const preferences = useRef<{ topics: Set<string>; focus?: string; position?: number }>({ topics: new Set() });
  const marks = useRef<FeedStory[]>([]);
  const opens = useRef<Record<string, string>>({});
  const known = useRef(new Map<string, FeedStory>());
  const pending = useRef<{ abort: AbortController; paging: boolean } | null>(null);
  const retryCount = useRef<number>(undefined);
  const memory = useRef<Position>({});
  const visit = useRef({ id: "", count: 0 });
  const index = useMemo(() => {
    const rows = new Map((catalog ?? []).map(item => [item.id, item]));
    for (const s of initial) rows.set(String(s.id), { ...rows.get(String(s.id)), ...catalogItem(s) });
    return [...rows.values()].filter(item => !hidden.has(item.id) && !hidden.has(item.work));
  }, [catalog, initial, hidden]);

  const anchor = useCallback((story: FeedStory) => {
    const at = displayed.current.indexOf(story);
    fixedCount.current = Math.max(fixedCount.current, at + 1);
  }, []);

  const showCards = useCallback((additional: FeedStory[] = []) => {
    const fixed = displayed.current.slice(0, fixedCount.current);
    const works = new Set(fixed.map(workKey));
    const today = localDay();
    const upcoming = displayed.current.slice(fixed.length).concat(additional).filter(story => {
      const work = workKey(story);
      if (works.has(work) || story.hot || story.creator || !availableStory(story, hidden)) return false;
      if (!kept.current.has(work) && (hasSeenWork(work) || !eligibleForRecommendation(catalogItem(story), today))) return false;
      works.add(work);
      return true;
    });
    const ordered = orderRecommendationStories(upcoming);
    const placed = placeRecommendationQuizzes(
      ordered.map(story => ({ story, work: workKey(story) })), recommendationQuizWorks, fixed.length);
    const edition = [...fixed, ...placed.map(item => item.story)];
    displayed.current = edition;
    const hasMore = queue.current.length > 0;
    setState(prev => ({ ...prev, ready: true, hasMore, edition, exhausted: !hasMore && edition.length > 0 }));
  }, [hidden, recommendationQuizWorks]);

  const loadPage = useCallback(async (count = PAGE_SIZE, paging = true) => {
    if (pending.current) {
      if (paging) pending.current.paging = true;
      return;
    }
    if (!queue.current.length || !count) return;
    const abort = new AbortController();
    pending.current = { abort, paging };
    setFailed(false);
    const batch = queue.current.slice(0, retryCount.current ?? count);
    const missing = batch.filter(i => !known.current.has(i.id));
    try {
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]);
      const received = await fetchCards(missing, signal);
      if (abort.signal.aborted) return;
      for (const s of received) {
        const id = String(s.id);
        known.current.set(id, s);
        if (kept.current.has(id)) kept.current.add(workKey(s));
      }
      queue.current.splice(0, batch.length);
      retryCount.current = undefined;
      showCards(batch.flatMap(i => known.current.get(i.id) ?? []));
    } catch {
      if (abort.signal.aborted) return;
      const ready = batch.flatMap(item => known.current.get(item.id) ?? []);
      if (!ready.length && !displayed.current.length) {
        ready.push(...queue.current.flatMap(item => known.current.get(item.id) ?? []).slice(0, PAGE_SIZE));
      }
      if (ready.length) {
        const readyIds = new Set(ready.map(story => String(story.id)));
        queue.current = queue.current.filter(item => !readyIds.has(item.id));
        retryCount.current = missing.length;
        showCards(ready);
      }
      if (pending.current?.paging) setFailed(true);
    } finally { if (!abort.signal.aborted) pending.current = null; }
  }, [showCards]);

  const rankUpcoming = useCallback((additions: FeedStory[] = []) => {
    const { seed, previousHead } = memory.current;
    const day = localDay();
    const { topics, focus } = preferences.current;
    // Keep the actual navigation history, including cards passed by a jump in the selection panel.
    const fixed = displayed.current.slice(0, fixedCount.current).map(catalogItem);
    const direct = queue.current.filter(item => kept.current.has(item.work));
    const loaded = [...displayed.current.slice(fixed.length), ...additions].map(catalogItem);
    const pool = [...loaded, ...queue.current].filter(item => !hasSeenWork(item.work));
    const ranked = pool.sort((a, b) => b.date.slice(-10).localeCompare(a.date.slice(-10)));
    const ordered = [...direct, ...placeRecommendationQuizzes(ranked, recommendationQuizWorks, fixed.length + direct.length)];
    const loadedWorks = new Set(loaded.map(item => item.work));
    // A reaction can arrive while a page (or an earlier reaction's candidates) is loading.
    const paging = pending.current?.paging;
    pending.current?.abort.abort();
    pending.current = null;
    ranks.current = new Map(ordered.map((item, i) => [item.work, i]));
    retryCount.current = undefined;
    queue.current = ordered.filter(item => !loadedWorks.has(item.work));
    showCards(additions);
    const missing = ordered.slice(0, 5).filter(item => !loadedWorks.has(item.work)).length;
    if (paging) void loadPage();
    else if (missing) void loadPage(missing, false);
  }, [loadPage, showCards, recommendationQuizWorks]);

  useEffect(() => {
    if (!seenElsewhere.size) return;
    if (displayed.current.slice(fixedCount.current).some(story => seenElsewhere.has(workKey(story))) ||
        queue.current.some(item => seenElsewhere.has(item.work))) rankUpcoming();
  }, [seenElsewhere, rankUpcoming]);

  const addPublished = useCallback((items: FeedStory[], catalog: CatalogItem[] = []) => {
    const today = localDay();
    const fresh: FeedStory[] = [];
    const works = new Set([...displayed.current.map(workKey), ...queue.current.map(item => item.work)]);
    const cached = new Map((memory.current.daily ?? []).map(story => [String(story.id), story]));
    function accept(item: CatalogItem) {
      if (hidden.has(item.id) || hidden.has(item.work) || !eligibleForRecommendation(item, today)) return false;
      if (hasSeenWork(item.id)) markSeenWork(item.work);
      if (hasSeenWork(item.work) || works.has(item.work)) return false;
      works.add(item.work);
      return true;
    }
    for (const story of items) {
      if (story.hot || story.creator || !availableStory(story, hidden)) continue;
      const item = catalogItem(story);
      if (!accept(item)) continue;
      known.current.set(item.id, story);
      if (story.dailyDate) cached.set(item.id, story);
      fresh.push(story);
    }
    if (fresh.some(story => story.dailyDate)) {
      memory.current.daily = [...cached.values()].slice(-50);
      storePosition(memory.current);
    }
    const queued = catalog.filter(accept);
    queue.current.push(...queued);
    if (queued.length || fresh.length) rankUpcoming(fresh);
  }, [hidden, rankUpcoming]);

  const updateInterests = useCallback((topic?: string) => {
    if (!interestEnabled || !memory.current.seed) return;
    const topics = readingInterests(marks.current, opens.current);
    const previous = preferences.current;
    const latest = topic && topics.has(topic) ? topic : previous.focus;
    const focus = latest && topics.has(latest) ? latest : undefined;
    const renewed = topic === focus && !!focus && previous.position !== fixedCount.current;
    if (!renewed && focus === previous.focus && topics.size === previous.topics.size && [...topics].every(t => previous.topics.has(t))) return;
    preferences.current = { topics, focus, position: fixedCount.current };

    rankUpcoming();
  }, [interestEnabled, rankUpcoming]);

  const updateMarks = useCallback((stories: FeedStory[], topic?: string) => {
    marks.current = stories;
    updateInterests(topic);
  }, [updateInterests]);

  const rememberOpen = useCallback((story: FeedStory) => {
    const work = workKey(story);
    markSeenWork(work);
    const prior = { ...opens.current, ...opened() };
    const entries = Object.entries(prior).filter(([key]) => key !== work).slice(-49);
    opens.current = Object.fromEntries([...entries, [work, story.topic]]);
    try { localStorage.setItem(opensKey, JSON.stringify(opens.current)); } catch { /* Keep session feedback in memory. */ }
    updateInterests(prior[work] === story.topic ? undefined : story.topic);
  }, [updateInterests]);

  useEffect(() => {
    if (!historyReady) return;
    pending.current = null;
    retryCount.current = undefined;
    displayed.current = [];
    fixedCount.current = 0;
    ranks.current = new Map();
    const stored = position();
    const prior = stored.version === POSITION_VERSION ? stored : {};
    const today = localDay();
    const cutoff = localDay(Date.now() - 8 * 86400000);
    const history = Object.fromEntries(Object.entries(prior.history ?? {}).filter(([,d]) => typeof d === "string" && d >= cutoff && d <= today));
    for (const work of Object.keys(prior.history ?? {})) markSeenWork(work);
    opens.current = opened();
    for (const work of Object.keys(opens.current)) markSeenWork(work);
    try {
      marks.current = readLibrary().map(entry => entry.story);
      for (const story of marks.current) markSeenWork(workKey(story));
    }
    catch { /* Storage can be disabled. */ }
    const daily: FeedStory[] = [];
    known.current = new Map([...daily, ...initial].map(s => [String(s.id), s]));
    const byId = new Map([...daily.map(catalogItem), ...index].map(i => [i.id,i]));
    const migrated = migrateSeenIds(prior.seen ?? [], byId);
    migrateSeenIds(Object.keys(prior.touches ?? {}), byId);
    // 旧版本只存了「看过」没有日期，统一按今天记，避免升级后立刻重复推荐。
    for (const work of migrated) if (!history[work]) history[work] = today;
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const returnToCard = nav?.type === "back_forward" && prior.day === today;
    let linkedId = new URLSearchParams(location.search).get("mode") === "quiz" ? undefined :
      location.hash.match(/^#p([aznv]?\d+)$/)?.[1];
    const linked = linkedId && byId.get(linkedId);
    if (linked && hasSeenWork(linked.work)) {
      window.history.replaceState(window.history.state, "", location.pathname + location.search);
      linkedId = undefined;
    }
    const priorId = returnToCard && typeof prior.current === "string" && /^[aznv]?\d{1,30}$/.test(prior.current)
      ? prior.current : undefined;
    const currentId = linkedId ?? priorId;
    // Shared links can point outside the opening catalog. Fetch that story along with the first batch.
    const candidate = currentId ? byId.get(currentId) : undefined;
    const current = candidate && hasSeenWork(candidate.work) ? undefined : candidate;
    const seed = prior.seed || crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
    const interests = interestEnabled ? readingInterests(marks.current, opens.current) : new Set<string>();
    preferences.current = { topics: interests };
    const touches = Object.fromEntries(Object.entries(prior.touches ?? {})
      .filter(([, d]) => typeof d === "string" && d >= localDay(Date.now() - (TOUCH_DAYS - 1) * 86400000)));
    recentImpressions.current = new Set([...Object.keys(history), ...Object.keys(touches)]);
    kept.current = new Set(current ? [current.work] : []);
    setSeenElsewhere(new Set());
    const pool = [...byId.values()].filter(item => item.work !== current?.work &&
      eligibleForRecommendation(item, today) && !hasSeenWork(item.work));
    const sameDay = prior.day === today;
    // Only yesterday's opening competes with today's ordering. Re-rank on entry so newly
    // published cards can join immediately, even when this device already visited today.
    const previousHead = sameDay ? prior.previousHead : prior.head;
    const fresh = pool.sort((a, b) => b.date.slice(-10).localeCompare(a.date.slice(-10)));
    const ordered = [...(current ? [current] : []), ...placeRecommendationQuizzes(fresh, recommendationQuizWorks, Number(!!current))];
    ranks.current = new Map(ordered.map((item, i) => [item.work, i]));
    const head = fresh.slice(0,10).map(i => i.work);
    memory.current = { daily, version: POSITION_VERSION, firstWork: prior.firstWork, current: current ? current.id : undefined, history, touches, seen: undefined, day: today, seed,
      order: undefined, head: sameDay && prior.head ? prior.head : head, previousHead };
    storePosition(memory.current);
    queue.current = ordered;
    setState({ edition: [], ready: !queue.current.length, hasMore: !!queue.current.length, exhausted: false });
    setFailed(false);
    function syncSeen(event: StorageEvent) {
      if (event.newValue && event.key?.startsWith(seenWorkPrefix)) excludeUpcoming(event.key.slice(seenWorkPrefix.length));
      if (event.key === key && event.newValue) {
        // Tabs opened on older builds only write the shared reading-position record.
        const other = position(event.newValue);
        const works = [...Object.keys(other.history ?? {}), ...(other.seen ?? []).map(id => byId.get(String(id))?.work ?? String(id))];
        for (const work of works) {
          if (hasSeenWork(work)) continue;
          markSeenWork(work);
          excludeUpcoming(work);
        }
      }
      if (event.key === opensKey) {
        opens.current = opened();
        updateInterests();
      }
      if (event.key === libraryStorageKey) {
        try { updateMarks(readLibrary().map(entry => entry.story)); } catch { /* Optional storage. */ }
      }
    }
    window.addEventListener("storage", syncSeen);
    void loadPage();
    return () => { pending.current?.abort.abort(); window.removeEventListener("storage", syncSeen); };
  }, [historyReady, index, initial, hidden, interestEnabled, loadPage, excludeUpcoming, updateInterests, updateMarks, recommendationQuizWorks]);

  const remember = useCallback((story: FeedStory) => {
    const pos = memory.current;
    const work = workKey(story);
    const readingVisit = visit.current;
    if (!readingVisit.id) readingVisit.id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,"0")).join("");
    readingVisit.count++;
    const first = readingVisit.count === 1;
    memory.current = { ...pos, current: String(story.id), firstWork: first ? work : pos.firstWork };
    storePosition(memory.current);
  }, []);
  return { ...state, failed, addPublished, loadPage, remember, noteSeen, noteImpression, anchor, updateMarks, rememberOpen };
}
