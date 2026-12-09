import { connection } from "next/server";
import { NewBatchForm } from "@/components/batch/NewBatchForm";
import { PageHeading } from "@/components/ui/Card";
import { requirePageUser } from "@/lib/auth";

export default async function NewBatchPage() {
  await connection();
  await requirePageUser("provider");
  return (
    <div className="flex flex-col">
      <section className="mx-auto w-full max-w-[1200px] px-6 pt-10 pb-12">
        <PageHeading before="New" highlight="batch">
          Pick a sample or bring your own text. Nothing is sent to Sully until you click De-identify.
        </PageHeading>
      </section>
      <section className="bg-cream">
        <div className="mx-auto w-full max-w-[1200px] px-6 py-12">
          <NewBatchForm />
        </div>
      </section>
    </div>
  );
}
