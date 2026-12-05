import type { FeedStory } from "./feed-story";
import additions from "./daily-edition.json";
import sources from "./pick-sources.json";
export const edition: (FeedStory & { answerPath: string })[] = additions.map(story => {
  const source = sources[String(story.id) as keyof typeof sources];
  return {
    id: story.id, author: story.author, answerPath: story.answerPath, question: story.question,
    headline: story.headline, caption: story.caption, opening: story.opening, reveal: story.reveal,
    image: `/picks/${story.photo}.webp`, avatar: `/picks/authors/${story.id}.webp`,
    topic: source.topic, excerpt: source.excerpt, photoCredit: source.photoCredit,
    photoUrl: source.photoUrl, dailyPopularity: source.dailyPopularity,
  };
});
