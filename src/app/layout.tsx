import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "OwnCycle",
  description: "Privacy-first period tracker with optional partner sharing.",
  applicationName: "OwnCycle",
  robots: {
    index: false,
    follow: false,
  },
  referrer: "no-referrer",
  appleWebApp: {
    capable: true,
    title: "OwnCycle",
    statusBarStyle: "default",
  },
  icons: {
    apple: "/icons/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#A63D38",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-canvas text-ink antialiased">
        {children}
      </body>
    </html>
  );
}
