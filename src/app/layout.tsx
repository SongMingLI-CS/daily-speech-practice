import type { Metadata, Viewport } from "next";
import "@/practice/app.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f6f8f5",
};
export const metadata: Metadata = {
  title: "每日口才打卡 · 朗读练习",
  description: "每天读一段，回听自己的表达。支持中英文、逐句朗读和本机录音。",
  icons: { icon: "/speech.svg" },
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
