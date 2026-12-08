import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "bom9 | 회의록",
  description: "녹음에서 회의록까지, 한 번에 정리합니다.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
