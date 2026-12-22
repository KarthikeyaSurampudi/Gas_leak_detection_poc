import type { Metadata } from "next";
import "@fontsource-variable/inter";
import { AnalysisProvider } from "@/components/AnalysisProvider";
import { WorkspaceHeader } from "@/components/WorkspaceHeader";
import "./globals.css";

export const metadata: Metadata = {
  title: "Methane Monitor",
  description: "Sentinel-2 methane plume detection with MARS-S2L, in the browser.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="antialiased">
      <body>
        <WorkspaceHeader />
        <main className="workspace-main">
          <AnalysisProvider>{children}</AnalysisProvider>
        </main>
        <footer className="workspace-footer">
          MARS-S2L by UNEP-IMEO · CC BY-NC-SA 4.0 · Non-commercial use only
        </footer>
      </body>
    </html>
  );
}
