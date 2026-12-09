/**
 * Who is logged in, and what they may do.
 *   admin:    manages reviewer accounts, sees every batch (read-only)
 *   provider: a reviewer: adds documents, reviews and approves the de-identified text, and sees only their own batches
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { readSessionToken, SESSION_COOKIE } from "./session";
import { getUser, getBatch } from "./store";
import type { Batch, Role, User } from "./types";

export async function getCurrentUser(): Promise<User | null> {
  const id = readSessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  return id ? ((await getUser(id)) ?? null) : null;
}

/** For pages: redirect to /login (or home) unless the user has the role. */
export async function requirePageUser(role?: Role): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (role && user.role !== role) redirect("/");
  return user;
}

/** For API routes: returns the user, or a 401/403 response to send back. */
export async function requireApiUser(role?: Role): Promise<User | NextResponse> {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: { title: "Please log in", message: "Your session has ended. Log in again." } }, { status: 401 });
  }
  if (role && user.role !== role) {
    return NextResponse.json(
      { error: { title: "Not allowed", message: role === "admin" ? "Only the admin can do this." : "Only reviewers can add documents." } },
      { status: 403 },
    );
  }
  return user;
}

export function canView(user: User, batch: Batch): boolean {
  return user.role === "admin" || batch.provider.id === user.id;
}

/**
 * Loads a batch for an API route. Someone else's batch is reported as not found.
 * With `write`, only the reviewer who owns it may continue (the admin is read-only).
 */
export async function requireBatchAccess(id: string, write = false): Promise<{ user: User; batch: Batch } | NextResponse> {
  const user = await requireApiUser();
  if (user instanceof NextResponse) return user;
  const batch = await getBatch(id);
  if (!batch || !canView(user, batch)) {
    return NextResponse.json({ error: { title: "Not found", message: "That batch does not exist." } }, { status: 404 });
  }
  if (write && batch.provider.id !== user.id) {
    return NextResponse.json({ error: { title: "Read only", message: "Only the reviewer who added this batch can change it." } }, { status: 403 });
  }
  return { user, batch };
}
