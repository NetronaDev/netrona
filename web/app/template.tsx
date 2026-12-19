/** Remounts on every navigation, so each page enters with one short fade (off with reduced motion). */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-enter">{children}</div>;
}
