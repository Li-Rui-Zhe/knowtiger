import type { Viewport } from "next";
import { siteMetadata } from "@/lib/site-metadata";
import StaticFeed from "./static-feed";

export const metadata = siteMetadata;

export const viewport: Viewport = { themeColor: "#101724", colorScheme: "light", viewportFit: "cover" };

export default function Page() {
  return <StaticFeed />;
}
