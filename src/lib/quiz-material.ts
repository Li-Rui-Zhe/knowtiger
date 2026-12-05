import type { FeedStory } from "../data/feed-story";

const excludedFormats = [
  /领券下单|券后价|限时抢购|点击(?:链接|下方卡片|下方链接)(?:购买|领取|报名)|(?:加|添加)(?:我|老师|客服)(?:微[信x]|vx)|扫码(?:下单|领取优惠|报名)|评论区扣[0-9一二三]|(?:辅导|代写).{0,24}最快\d+天.{0,8}帮你搞定/i,
  /盐选(?:故事|短篇|小说)|完结文合集|小说(?:推荐|推文|连载)|穿进.{0,12}(?:小说|书里|文里)|正文完结|全文已完结|无弹窗阅读全文|甜到.{0,10}(?:睡前文|短文)/,
  /(?:手游|端游|网游|电竞|主机游戏).{0,10}(?:推荐|攻略|上分|开服|兑换码|阵容|搬砖)|(?:新手|副本|抽卡|通关|游戏)(?:攻略|指南)|(?:卡池|抽卡|手游|开服)(?:保底|礼包码|兑换码)|(?:游戏|手游)(?:测评|评测|推荐)/,
  /(?:官网|官方网站|下载地址).{0,30}(?:下载|安装).{0,90}(?:单击|点击|选择文件|上传文档|打开软件)/s,
];

type StoryMaterial = Pick<FeedStory, "headline" | "question" | "excerpt" | "caption">;

export function quizSource(story: Pick<StoryMaterial, "excerpt" | "caption">) {
  return (story.excerpt.trim() || story.caption.trim()).slice(0, 600).trimEnd();
}

export function excludedQuizMaterial(story: StoryMaterial) {
  const text = [story.headline, story.question, quizSource(story)].join("\n");
  return excludedFormats.some(pattern => pattern.test(text));
}

const scene = /那天|那次|那年|有一次|有一天|当时我|记得当时|我(?:小时候|上学时|上班时|刚到|刚进|同事|朋友|家里|妈妈|爸爸)/;
const turn = /没想到|谁知|不料|居然|竟然|结果却|出乎意料/;
const action = /走进|跑去|拿出|转身|回头|犹豫|看见|发现|赶紧|当场|拒绝|决定/;
const dialogue = /(?:对|跟)(?:我|他|她|我们|他们)说|[说道问喊][：:]\s*[「“『"‘]|(?:说|问|答|喊)(?:了句|了一句|道)/;

export function quizNarrativeScore(story: StoryMaterial) {
  const source = quizSource(story);
  if (source.length < 80 || excludedQuizMaterial(story)) return 0;
  return Number(scene.test(source)) * 2 + Number(turn.test(source)) * 2
    + Number(action.test(source)) + Number(dialogue.test(source));
}

export function incompleteQuizQuote(quote: string) {
  return !quote.trim() || /(?:…|\.{3}|[、，：；])[”」』"']?$/.test(quote.trim());
}

export function missingStopEvidence(question: string, quote: string) {
  return /(?:为什么|为何|怎么会).{0,12}停下|(?:让|使).{0,8}停下/.test(question) && !/停[了下住]/.test(quote);
}

export function publishableQuizMaterial(story: FeedStory, item: { question: string; quote: string }) {
  return !excludedQuizMaterial(story) && !incompleteQuizQuote(item.quote) &&
    !missingStopEvidence(item.question, item.quote);
}
