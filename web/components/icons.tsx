import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Bell,
  Blocks,
  Droplets,
  Eye,
  FlaskConical,
  HandCoins,
  PenLine,
  Radar,
  Split,
  Undo2,
  Vault,
  type LucideIcon,
} from "lucide-react";

/**
 * The site's one icon set is Lucide (ISC licence). Icons name an action; logos name a token, protocol or chain.
 * Stroke 1.75 everywhere so icons sit with Geist at text sizes.
 */
export const STROKE = 1.75;

export const ACTION_ICON: Record<string, LucideIcon> = {
  swap: ArrowLeftRight,
  deposit: Vault,
  withdraw: ArrowUpFromLine,
  supply: HandCoins,
  borrow: ArrowDownToLine,
  repay: Undo2,
  addLiquidity: Droplets,
  condition: Split,
  monitor: Eye,
  notify: Bell,
};

export const STEP_ICON: Record<string, LucideIcon> = {
  Discover: Radar,
  Compose: Blocks,
  Simulate: FlaskConical,
  Sign: PenLine,
};

/** Square tile with an action's icon, for step blocks and nodes. */
export function ActionIcon({ action, size = 28, tone = "card" }: { action: string; size?: number; tone?: "card" | "accent" | "ink" }) {
  const I = ACTION_ICON[action] ?? Blocks;
  const cls = tone === "accent" ? "bg-accent-tint text-accent-ink" : tone === "ink" ? "bg-ink text-ink-text" : "bg-raised text-text-2";
  return (
    <span className={`inline-grid shrink-0 place-items-center rounded-md ${cls}`} style={{ width: size, height: size }} aria-hidden>
      <I size={Math.round(size * 0.55)} strokeWidth={STROKE} />
    </span>
  );
}
