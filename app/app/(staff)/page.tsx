import Link from "next/link";
import { connection } from "next/server";
import { ArrowRight, FileStack } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeading } from "@/components/ui/Card";
import { requirePageUser } from "@/lib/auth";
import { batchStatus, formatDate, STATUS_LABELS } from "@/lib/format";
import { listBatches, listProviders } from "@/lib/store";
import type { Batch } from "@/lib/types";

export default async function HomePage() {
  await connection();
  const user = await requirePageUser();
  const isAdmin = user.role === "admin";
  const all = await listBatches();
  // Reviewers see only their own batches; the admin sees everyone's (read only).
  const batches = isAdmin ? all : all.filter((b) => b.provider.id === user.id);
  const activeIds = new Set((await listProviders()).map((p) => p.id));

  return (
    <div className="flex flex-col">
      <section className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-6 pt-10 pb-12 md:flex-row md:items-end md:justify-between">
        <PageHeading before={isAdmin ? "All" : "De-identify"} highlight={isAdmin ? "batches" : "clinical text"}>
          Add notes, letters, reports or transcripts. Plain-code patterns and Sully Text to JSON find the 18 HIPAA identifiers, plain code removes every copy and checks the output for leaks, and M1 reads only the de-identified text for anything left. You approve it before it leaves.
        </PageHeading>
        {isAdmin ? null : <ButtonLink href="/batches/new">New batch</ButtonLink>}
      </section>

      <section className="bg-cream">
        <div className="mx-auto w-full max-w-[1200px] px-6 py-12">
          {batches.length === 0 ? <EmptyState isAdmin={isAdmin} /> : <BatchList batches={batches} activeIds={activeIds} />}
        </div>
      </section>
    </div>
  );
}

function BatchList({ batches, activeIds }: { batches: Batch[]; activeIds: Set<string> }) {
  return (
    <ul className="flex flex-col gap-3" aria-label="Batches">
      {batches.map((b) => {
        const status = batchStatus(b);
        const r = b.run.result;
        const removed = r ? r.spans.filter((s) => !s.kept).length : 0;
        const open = r ? r.checks.filter((c) => !c.pass).length : 0;
        return (
          <li key={b.id}>
            <Link href={`/batches/${b.id}`} className="group grid grid-cols-1 gap-3 rounded-[16px] border border-fog bg-paper p-5 hover:border-silver md:grid-cols-[1.4fr_1fr_1.6fr_auto] md:items-center md:gap-6 md:px-6">
              <div className="flex flex-col gap-1">
                <span className="text-[16px] font-medium">{b.title}</span>
                <span className="text-[14px] text-graphite">
                  {b.docs.length} document{b.docs.length === 1 ? "" : "s"} · added <time suppressHydrationWarning>{formatDate(b.createdAt)}</time>
                </span>
              </div>
              <div className="flex flex-col gap-1 text-[14px]">
                <span>{b.provider.name}</span>
                <span className="text-graphite">{activeIds.has(b.provider.id) ? b.provider.specialty : "Former reviewer"}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={status === "approved" ? "sky" : "outline"}>{STATUS_LABELS[status]}</Badge>
                {r ? <Badge tone="outline">{removed} removed</Badge> : null}
                {r && open ? <Badge tone="sky">{open} check{open === 1 ? "" : "s"} open</Badge> : null}
                {b.mode === "surrogates" ? <Badge tone="outline">Realistic</Badge> : null}
                {b.demo ? <Badge>Demo</Badge> : null}
              </div>
              <ArrowRight aria-hidden className="hidden h-5 w-5 text-graphite transition group-hover:translate-x-0.5 md:block" strokeWidth={1.5} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function EmptyState({ isAdmin }: { isAdmin: boolean }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-[16px] bg-paper px-6 py-16 text-center">
      <FileStack aria-hidden className="h-8 w-8 text-graphite" strokeWidth={1.5} />
      <h2 className="text-[24px] font-medium tracking-[-0.02em]">No batches yet</h2>
      {isAdmin ? null : (
        <>
          <p className="max-w-md text-graphite">Start with one of the sample notes, or bring text of your own.</p>
          <ButtonLink href="/batches/new">De-identify your first note</ButtonLink>
        </>
      )}
    </div>
  );
}
