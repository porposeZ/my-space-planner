import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./whiteboard.css";
import "./studio.css";

export const viewport: Viewport = {width:"device-width",initialScale:1,viewportFit:"cover",themeColor:"#f7f6f2"};
export const metadata: Metadata = {
  title: "Моё пространство — задачи и проекты",
  description: "Личные дела, цепочки задач, документы и расписание в одном пространстве.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Пространство", statusBarStyle: "default" },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
    apple: "/icon-180.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru">
      <body className="antialiased">{children}</body>
    </html>
  );
}
