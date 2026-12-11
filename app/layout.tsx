import type { Metadata, Viewport } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Weektable · A little less planning, a little more living",
  description: "Your household's meals, recipes and groceries, together in one place.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Weektable", statusBarStyle: "default" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f6f7f2" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
