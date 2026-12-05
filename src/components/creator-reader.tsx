"use client";
import { useEffect, useState } from "react";
import { isBody, type BodyBlock } from "../data/creator-content";
import type { FeedStory } from "../data/feed-story";

export function CreatorReader({ story }: { story: FeedStory }) {
  const [body,setBody] = useState<BodyBlock[]>();
  const [failed,setFailed] = useState(false);
  const [attempt,setAttempt] = useState(0);
  const digest = story.creator!.digest;
  useEffect(() => {
    const abort = new AbortController();
    const url = "/series/" + digest + ".json";
    setFailed(false); setBody(undefined);
    fetch(url,{credentials:"omit",signal:abort.signal}).then(async response => {
      if (!response.ok) throw new Error();
      const blocks: unknown = await response.json();
      if (!isBody(blocks)) throw new Error();
      if (!abort.signal.aborted) setBody(blocks);
    }).catch(() => { if (!abort.signal.aborted) setFailed(true); });
    return () => abort.abort();
  },[story.id,digest,attempt]);
  if (failed) return <p role="status">正文暂不可读。<button onClick={() => setAttempt(n => n + 1)}>重新加载</button></p>;
  if (!body) return <p role="status">正在读取正文…</p>;
  return <section className="or-creator-body" aria-label="作品全文">{body.map((block,i) => "text" in block ?
    <p key={i}>{block.text}</p> : <img key={i} src={block.image} alt={block.alt} loading="lazy" referrerPolicy="no-referrer" />)}</section>;
}
