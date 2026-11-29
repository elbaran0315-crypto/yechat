import type { Metadata, Viewport } from "next";
import "./globals.css";
import ServiceWorkerRegistration from "@/components/ServiceWorkerRegistration";

export const metadata: Metadata = {
  title: "영은 챗",
  description: "가족용 Claude 질문 앱",
};

export const viewport: Viewport = {
  themeColor: "#6366f1",
  // The keyboard shrinks the layout instead of covering the message box.
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="h-full">
        <ServiceWorkerRegistration />
        {children}
      </body>
    </html>
  );
}
