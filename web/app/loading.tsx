export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="fixed inset-x-0 top-14 z-50 h-0.5 overflow-hidden">
        <div className="loadbar h-full w-1/3 bg-accent" />
      </div>
      <div className="mx-auto max-w-[1280px] space-y-4 px-4 py-12 sm:px-6">
        <div className="skeleton h-4 w-40" />
        <div className="skeleton h-12 w-2/3" />
        <div className="grid gap-4 pt-6 md:grid-cols-3">
          <div className="skeleton h-40" />
          <div className="skeleton h-40" />
          <div className="skeleton h-40" />
        </div>
      </div>
    </div>
  );
}
