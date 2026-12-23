"use client";

import { Activity, BookOpen, Compass, FlaskConical, Satellite } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";

const navigation = [
  { href: "/", label: "Monitor", icon: Activity },
  { href: "/explore", label: "Explore", icon: Compass },
  { href: "/lab", label: "Lab", icon: FlaskConical },
  { href: "/learn", label: "Learn", icon: BookOpen },
] as const;

export function WorkspaceHeader() {
  const pathname = usePathname();
  return (
    <header className="workspace-header">
      <Link className="wordmark" href="/">
        <Image
          src="/brand/soothsayer-logo.webp"
          alt="Soothsayer Analytics"
          width={660}
          height={178}
          loading="eager"
          unoptimized
        />
        <span>
          Methane Monitor <small>POC</small>
        </span>
      </Link>
      <nav aria-label="Workspace" className="workspace-nav">
        {navigation.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>
            <Icon size={16} aria-hidden /> {label}
          </Link>
        ))}
      </nav>
      <div
        className="model-credit"
        title="MARS-S2L by UNEP-IMEO · CC BY-NC-SA 4.0 · Non-commercial use only"
      >
        <Satellite size={16} aria-hidden />
        <span>
          MARS-S2L <small>UNEP-IMEO · Non-commercial</small>
        </span>
      </div>
    </header>
  );
}
