import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { BatchView } from "@/components/batch/BatchView";
import { canView, requirePageUser } from "@/lib/auth";
import { publicBatch } from "@/lib/public";
import { getBatch } from "@/lib/store";

export default async function BatchPage({ params }: PageProps<"/batches/[id]">) {
  await connection();
  const user = await requirePageUser();
  const { id } = await params;
  const batch = await getBatch(id);
  // Another reviewer's batch looks exactly like a missing one.
  if (!batch || !canView(user, batch)) notFound();
  return (
    <div className="mx-auto w-full max-w-[1200px] px-6 pt-10 pb-16">
      <Suspense>
        <BatchView initialBatch={publicBatch(batch)} readOnly={batch.provider.id !== user.id} />
      </Suspense>
    </div>
  );
}
