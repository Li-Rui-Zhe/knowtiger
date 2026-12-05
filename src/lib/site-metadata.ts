import type { Metadata } from "next";

export const siteMetadata = {
  title: "刷知虎 · 开源演示",
  description: "逐篇浏览、收藏和打开本地示例故事。",
  icons: {
    icon: [
      { url: "/icon.png", type: "image/png", sizes: "64x64" },
      { url: "/shuazhihu.svg", type: "image/svg+xml", sizes: "any" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180" }],
  },
} satisfies Metadata;
