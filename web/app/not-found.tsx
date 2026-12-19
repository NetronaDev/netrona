import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-[1280px] px-4 py-28 text-center sm:px-6">
      <p className="eyebrow mb-3">404</p>
      <h1 className="display text-[44px]">No block here.</h1>
      <p className="mt-3 text-[15px] text-text-2">Nothing lives at this address. Try one of these instead.</p>
      <div className="mt-8 flex justify-center gap-3">
        <Link href="/" className="inline-flex h-10 items-center rounded-lg bg-ink px-4 text-[14px] font-medium text-ink-text">
          Home
        </Link>
        <Link href="/explorer" className="inline-flex h-10 items-center rounded-lg border border-line-strong bg-card px-4 text-[14px] font-medium">
          Protocols
        </Link>
      </div>
    </div>
  );
}
