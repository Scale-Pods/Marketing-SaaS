import type { Metadata } from "next";
import { cookies } from "next/headers";
import { ViewAsBanner } from "./ViewAsBanner";
import "./globals.css";

export const metadata: Metadata = {
  title: "ScalePods Growth OS SaaS",
  description: "Multi-tenant marketing operating system for high-growth brands.",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = await cookies();
  const theme = cookieStore.get("sp-theme")?.value === "light" ? "light" : "dark";

  return (
    <html lang="en" data-theme={theme} className={theme}>
      <body className="antialiased min-h-screen bg-background text-foreground transition-colors selection:bg-primary/20 selection:text-primary">
        <ViewAsBanner />
        {children}
      </body>
    </html>
  );
}
