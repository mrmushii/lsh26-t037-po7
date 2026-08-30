export default function Loading() {
  return (
    <div className="mx-auto max-w-[1600px] px-5 py-10">
      <p className="eyebrow text-ink-3">Reading the day&rsquo;s two reports</p>
      <p className="mt-1 text-[14px] text-ink-2">
        Parsing references, measuring the fee and the settlement shift from the pairs that link
        unambiguously.
      </p>
      <div className="mt-5 grid gap-2 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-[86px] animate-pulse border border-rule bg-surface" />
        ))}
      </div>
    </div>
  );
}
