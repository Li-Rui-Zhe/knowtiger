import { isFeedStory, type FeedStory } from "./feed-story";
import seriesData from "./series-edition.json";

const entries: unknown[] = seriesData;
if (!entries.every((story): story is FeedStory => isFeedStory(story) && Boolean(story.creator))) {
  throw new Error("前端连载清单无效");
}

export const seriesEdition = entries;
