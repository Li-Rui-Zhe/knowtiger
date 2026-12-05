import { edition } from "./pick-edition";
import { workKey, type FeedStory } from "./feed-story";

export type RankedPick = {
  id: string;
  title: string;
  sourceCreatedAt?: string;
  url: string;
  query: string;
  topic: string;
  photoId: string;
  votes: number;
  answerPath?: string;
  excerpt: string;
  author: string;
  avatar: string;
};

const explicitTopics: [RegExp, string][] = [
  [/知乎.{0,20}(?:赚盐粒|盐粒收益|创作收益|创作者等级)|如何在知乎(?:写作|创作|赚钱)/, "知乎创作"],
  [/四合院|木构建筑|石窟建筑|古建筑修复|桥梁结构/, "人文建筑"],
  [/应试教育|家庭教育|课堂教学|高中(?:数学|物理|化学)|学前教育/, "教育"],
  [/急诊室|急诊科|门诊病例|临床病例|重症监护病房/, "行医手记"],
  [/量子力学|行星探测|太空望远镜|载人航天|古生物化石/, "科学与想象"],
];

export function rankedTopic(title: string, fallback: string) {
  return explicitTopics.find(([pattern]) => pattern.test(title))?.[1] ?? fallback;
}

const earthrise = "/encounter/earthrise.jpg";
const spaceTitle = /宇宙|星际|太空|航天|星球|行星|星系|银河|月球|黑洞|望远镜/;
const generalCovers = edition.filter(story => [104, 103, 101, 105, 106].includes(Number(story.id)));
const topicCovers: Record<string, readonly number[]> = {
  人文建筑: [105, 106],
  教育: [106, 106],
  行医手记: [107],
  文学: [106, 104],
  竞技体育: [102, 101],
  科学与想象: [103, 106],
};

function themeCover(story: FeedStory, cover: FeedStory): FeedStory {
  return {
    ...story, image: cover.image, photoUrl: cover.photoUrl,
    photoCredit: "主题配图 · " + cover.photoCredit.replace(" · 主题摄影", ""),
  };
}

function hasThemeCover(story: FeedStory) {
  return !story.image || story.photoCredit.startsWith("主题配图 · ");
}

function rotate(covers: FeedStory[], offset: number) {
  const start = offset % (covers.length || 1);
  return [...covers.slice(start), ...covers.slice(0, start)];
}

function chooseThemeCover(story: FeedStory, previous?: string, next?: string) {
  const ids = topicCovers[story.topic] ?? [];
  const themed = edition.filter(cover => ids.includes(Number(cover.id)));
  const offset = Number(workKey(story).match(/\d{1,6}$/)?.[0] ?? 0);
  const cover = [...rotate(themed, offset), ...rotate(generalCovers, offset)]
    .find(candidate => candidate.image !== previous && candidate.image !== next);
  return cover ? themeCover(story, cover) : story;
}

export function rankedPresentation(story: FeedStory): FeedStory {
  if (!story.ranked) return story;
  const topic = rankedTopic(story.headline, story.topic);
  if (story.image === earthrise && !spaceTitle.test(story.headline)) {
    return chooseThemeCover({ ...story, topic });
  }
  return topic === story.topic ? story : { ...story, topic };
}

export function readingCovers(stories: FeedStory[]): FeedStory[] {
  let previous: string | undefined;
  return stories.map((story, index) => {
    const following = stories[index + 1];
    const next = following && !hasThemeCover(following) ? following.image : undefined;
    const generic = story.topic === "综合选读" && generalCovers.some(cover => cover.image === story.image);
    const cover = hasThemeCover(story) && (generic || !story.image || story.image === previous || story.image === next)
      ? chooseThemeCover(story, previous, next)
      : story;
    previous = cover.image;
    return cover;
  });
}

export function rankedStories(picks: RankedPick[], asOf: string): FeedStory[] {
  return picks.map((item) => {
    const theme = edition.find((story) => String(story.id) === item.photoId);
    if (!theme && item.photoId !== "earthrise") throw new Error("缺少专题配图");
    return rankedPresentation({
      id: item.id,
      sourceCreatedAt: item.sourceCreatedAt,
      answerPath: item.answerPath,
      question: item.title,
      headline: item.title,
      topic: item.topic,
      author: item.author,
      avatar: item.avatar,
      image: theme?.image ?? earthrise,
      photoUrl: theme?.photoUrl ?? "https://example.org/",
      photoCredit: theme
        ? "主题配图 · " + theme.photoCredit.replace(" · 主题摄影", "")
        : "主题配图 · 刷知虎演示插画",
      excerpt: item.excerpt,
      caption: item.excerpt.length > 94 ? item.excerpt.slice(0, 93) + "…" : item.excerpt,
      opening: "",
      reveal: "",
      ranked: { query: item.query, votes: item.votes, asOf, url: item.url },
    });
  });
}

export function composeReading(ranked: FeedStory[], hot: FeedStory[], selected: FeedStory[]) {
  const seen = new Set(hot.map(workKey));
  return [...ranked, ...selected].filter(story => {
    const key = workKey(story);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
