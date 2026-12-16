import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pivot | Meeting Intelligent Platform",
  description: "녹음에서 회의록까지, 한 번에 정리합니다.",
  applicationName: "Pivot",
  openGraph: {
    title: "Pivot | Meeting Intelligent Platform",
    description: "녹음에서 회의록까지, 한 번에 정리합니다.",
    siteName: "Pivot",
    locale: "ko_KR",
    type: "website",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
