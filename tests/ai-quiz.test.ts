import assert from "node:assert/strict";
import test from "node:test";
import { edition } from "../src/data/pick-edition";
import { generateQuiz } from "../src/lib/ai-quiz";

const evidence = "老周没有开口，他把椅子挪到门外，让孩子先坐下来。";
const aftermath = "孩子坐下才说，校车没等他，他是一路走回来的。";
const scene = "那天晚上雨下得很大，来敲门的孩子一直把湿透的书包抱在怀里。";
const story = {
  ...edition[0],
  headline: "门口来的客人",
  question: "你遇到过哪些难忘的邻居？",
  excerpt: `${scene}${evidence}${aftermath}`,
};
const quiz = {
  guessable: true,
  headline: "雨夜来敲门的孩子",
  setup: "雨夜里，老周听见敲门声，门外站着个抱着湿书包的孩子。",
  question: "看到孩子一直站在门口，老周先做了哪个动作？",
  options: ["搬了把椅子过去", "找了条干毛巾", "给孩子递了杯热水"],
  answer: 0,
  hint: "留意他怎么招呼孩子。",
  quote: evidence,
};

test("故事情境可重述，揭晓必须逐字有据，校验失败只修正一次", async (t) => {
  const key = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "mock-quiz-key";
  t.after(() => {
    if (key === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = key;
  });

  const responses: unknown[] = [];
  const requests: Array<{ 校验反馈?: string }> = [];
  let approve = true;
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const { messages } = JSON.parse(String(init.body));
    const input = JSON.parse(messages[1].content);
    if (input.故事卡) return Response.json({ choices: [{ message: { content: JSON.stringify({
      scene: true, options: approve, quote: true, worthReading: true,
    }) } }] });
    requests.push(input);
    const output = responses.shift();
    return Response.json({ choices: [{ message: { content: JSON.stringify({ setupEvidence: scene, ...output as object }) } }] });
  });
  const result = async (...outputs: unknown[]) => {
    requests.length = 0;
    responses.push(...outputs);
    const generated = await generateQuiz(story);
    assert.equal(responses.length, 0);
    assert.equal(requests.length, outputs.length);
    return generated;
  };

  assert.deepEqual(await result(quiz), quiz);
  assert.equal(await result({ guessable: false }), null);
  approve = false;
  assert.equal(await result(quiz), null);
  approve = true;
  assert.equal(await generateQuiz({ ...story, excerpt: "我们在官网可以下载 ABBYY FineReader，打开软件后，单击【OCR编辑器】。" }), null);
  assert.equal(requests.length, 1);

  const followUp = { question: "孩子怎么会冒着雨走到老周家门口？", evidence: aftermath };
  assert.deepEqual(await result({ ...quiz, followUp }), { ...quiz, followUp: followUp.question });
  for (const invalid of [
    { ...followUp, evidence },
    { ...followUp, evidence: aftermath.replace("走回来", "跑回来") },
    { ...followUp, question: quiz.question },
    { ...followUp, question: "后来发生了什么？" },
  ]) {
    assert.deepEqual(await result({ ...quiz, followUp: invalid }), quiz);
  }

  assert.deepEqual(await result({ ...quiz, quote: evidence.replace("，", "。") }, quiz), quiz);
  assert.match(requests[1].校验反馈 ?? "", /逐字/);

  for (const invalid of [
    { ...quiz, hint: "想想他为什么搬了把椅子过去。" },
    { ...quiz, setupEvidence: aftermath },
    { ...quiz, quote: "！？。 ……" },
    { ...quiz, question: "他接下来做了什么？" },
    { ...quiz, question: "老周等了几年才见到孩子？" },
    { ...quiz, question: "他把这几张票怎么分配的？", options: ["给每人两张", "前排每人三张", "全部留给自己"] },
    { ...quiz, question: "老周这么做说明了什么？" },
    { ...quiz, question: "孩子手里抱的东西是什么？" },
    { ...quiz, options: ["找了条干毛巾！", "找了条干毛巾", "给孩子递了杯热水"] },
  ]) {
    assert.equal(await result(invalid, invalid), null);
  }
});
