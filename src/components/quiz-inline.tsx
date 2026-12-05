"use client";

import { useEffect, useRef } from "react";
import type { FeedStory } from "../data/feed-story";

export type QuizCard = {
  work: string;
  headline?: string;
  question: string;
  options: string[];
  answer: number;
  hint: string;
  quote: string;
  setup: string;
  followUp?: string;
};

export type QuizEntry = { story: FeedStory; item: QuizCard };
export type QuizEdition = { day: string; quizzes: QuizEntry[] };

export default function QuizInline({ item, revealed, onReveal, showLabel = true }: {
  item: QuizCard; revealed: boolean; onReveal: () => void; showLabel?: boolean;
}) {
  const passage = useRef<HTMLQuoteElement>(null);
  const focusPassage = useRef(false);
  useEffect(() => {
    if (revealed && focusPassage.current) {
      focusPassage.current = false;
      const quote = passage.current;
      quote?.focus({ preventScroll: true });
      const container = quote?.closest<HTMLElement>("[data-quiz-scroll], .or-panel-body");
      if (quote && container) {
        const bounds = container.getBoundingClientRect();
        const top = quote.getBoundingClientRect().top;
        if (top < bounds.top || top + quote.offsetHeight > bounds.bottom) {
          container.scrollTop += top - bounds.top;
        }
      }
    }
  }, [revealed]);

  function continueReading() {
    focusPassage.current = true;
    onReveal();
  }

  return <div className="or-quiz-inline">
    {showLabel && <div className="or-quiz-inline-label">猜后续</div>}
    <p className="or-quiz-inline-q">{item.question}</p>
    {revealed ? <div className="or-quiz-inline-reveal">
      <blockquote ref={passage} tabIndex={-1}>“{item.quote}”</blockquote>
    </div> : <div className="or-quiz-inline-options">
      {item.options.map(option => <button key={option} onClick={continueReading}>{option}</button>)}
    </div>}
  </div>;
}
