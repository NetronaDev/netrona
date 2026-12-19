"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

/** Workspace pages fill the screen, so they have no footer. */
const NO_FOOTER = ["/composer", "/graph"];

export function FooterGate({ children }: { children: ReactNode }) {
  const path = usePathname();
  if (NO_FOOTER.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  return <>{children}</>;
}
