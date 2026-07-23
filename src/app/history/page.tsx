import Link from "next/link";
import { ArrowLeft, History as HistoryIcon, Sparkles } from "lucide-react";
import ConversationHistory from "../../components/history";

const sampleSessions = [
  {
    id: "sample-1",
    title: "Stabilize CI pipeline for release branch",
    timestamp: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
    preview: "Reviewed GitHub Actions logs, isolated flaky Playwright step, and proposed retry plus cache key fix.",
    category: "DevOps",
    query: "Why is release/2026.07 failing in CI after test stage?",
    response: "The failures correlate with a stale pnpm cache key and a flaky browser startup in Playwright.",
  },
  {
    id: "sample-2",
    title: "Investigate auth service latency spike",
    timestamp: new Date(Date.now() - 8 * 60 * 60 * 1000).toISOString(),
    preview: "Compared p95 latency before and after deployment and suggested rolling back a token introspection change.",
    category: "Backend",
    query: "Auth API p95 jumped from 180ms to 720ms in production. What changed?",
    response: "Most added latency is in the remote introspection call path introduced in build 2419.",
  },
  {
    id: "sample-3",
    title: "Plan zero-downtime Postgres migration",
    timestamp: new Date(Date.now() - 21 * 60 * 60 * 1000).toISOString(),
    preview: "Outlined expand-and-contract migration steps with backfill job, verification queries, and rollback plan.",
    category: "Database",
    query: "Create a safe migration plan for adding customer_tier to billing_accounts.",
    response: "Use nullable add, dual-write period, backfill in batches, then switch reads and enforce constraints.",
  },
  {
    id: "sample-4",
    title: "Harden audit logs for SOC 2",
    timestamp: new Date(Date.now() - 32 * 60 * 60 * 1000).toISOString(),
    preview: "Mapped missing audit events and generated acceptance criteria for admin actions and key management events.",
    category: "Security",
    query: "Which audit events are missing for SOC 2 evidence collection?",
    response: "Admin role updates, API key revocations, and policy edits are currently not captured consistently.",
  },
];

export default function HistoryPage() {
  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top,rgba(59,130,246,0.16),transparent_40%)] px-4 py-8 text-[color:var(--foreground)] sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <div className="panel rounded-[2rem] p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <HistoryIcon className="h-5 w-5 text-[#76d3ff]" />
                <p className="surface-kicker">History</p>
              </div>
              <h1 className="text-2xl font-semibold tracking-tight">Your recent sessions</h1>
              <p className="max-w-2xl text-sm text-[color:var(--muted-foreground)]">Saved locally in this workspace so the last few conversations stay close at hand.</p>
            </div>
            <Link href="/" className="surface-pill hover:border-[rgba(118,211,255,0.35)] hover:bg-[rgba(118,211,255,0.1)]">
              <ArrowLeft className="h-3.5 w-3.5" />Back to spotlight
            </Link>
          </div>
        </div>

        <div className="panel rounded-[2rem] p-6 sm:p-8">
          <div className="mb-5 flex items-center gap-2 text-sm text-[color:var(--muted-foreground)]">
            <Sparkles className="h-4 w-4 text-[#76d3ff]" />
            <span>Session history is surfaced here with a consistent card layout.</span>
          </div>
          <ConversationHistory sessions={sampleSessions} />
        </div>
      </div>
    </main>
  );
}
