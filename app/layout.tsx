import type { Metadata } from "next";
import localFont from "next/font/local";
import Image from "next/image";
import "@fontsource-variable/inter-tight";
import { AnalysisProvider } from "@/components/AnalysisProvider";
import { WorkspaceHeader } from "@/components/WorkspaceHeader";
import "./globals.css";

const generalSans = localFont({
  src: [
    { path: "./fonts/general-sans-500.woff2", weight: "500" },
    { path: "./fonts/general-sans-600.woff2", weight: "600" },
    { path: "./fonts/general-sans-700.woff2", weight: "700" },
  ],
  variable: "--font-general-sans",
});

export const metadata: Metadata = {
  title: "Methane Monitor | Soothsayer Analytics",
  description: "Sentinel-2 methane plume detection with MARS-S2L, in the browser.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`antialiased ${generalSans.variable}`}>
      <body>
        <WorkspaceHeader />
        <main className="workspace-main">
          <AnalysisProvider>{children}</AnalysisProvider>
        </main>
        <footer className="workspace-footer">
          <Image
            src="/brand/soothsayer-logo.webp"
            alt="Soothsayer Analytics"
            width={660}
            height={178}
            unoptimized
          />
          <span>
            Plume model: MARS-S2L by UNEP-IMEO · CC BY-NC-SA 4.0 · Non-commercial use only
          </span>
        </footer>
      </body>
    </html>
  );
}
