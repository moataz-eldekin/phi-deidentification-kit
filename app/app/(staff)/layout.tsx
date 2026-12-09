import { TopBar } from "@/components/TopBar";
import { getCurrentUser } from "@/lib/auth";
import { isDemoMode } from "@/lib/config";

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  return (
    <>
      <TopBar demo={isDemoMode()} user={user} />
      <main className="flex flex-1 flex-col">{children}</main>
      <footer className="mx-auto w-full max-w-[1200px] px-6 py-10 text-[14px] text-graphite">
        Built on Sully Text to JSON and Sully M1. Text to JSON reads the original text; M1 reads only the de-identified output. Every replacement, merge and leak check is plain code, and a reviewer approves each batch before it is released. De-identification lowers risk but is not a guarantee: follow your privacy office&apos;s rules for each release.
      </footer>
    </>
  );
}
