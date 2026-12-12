import type {
  GenericDataModel,
  GenericMutationCtx,
  GenericQueryCtx,
  UserIdentity,
} from "convex/server";
import type { GenericId, Value } from "convex/values";

type QueryCtx = GenericQueryCtx<GenericDataModel>;
type MutationCtx = GenericMutationCtx<GenericDataModel>;

export async function requireAuthorIdentity(ctx: QueryCtx | MutationCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new Error("AUTH_REQUIRED: author sign-in is required.");
  }
  if (!isAllowedAuthor(identity.subject, identity.email)) {
    throw new Error("AUTHOR_REQUIRED: signed-in user is not the configured author.");
  }
  return identity;
}

export async function requireAuthorUser(ctx: MutationCtx) {
  const identity = await requireAuthorIdentity(ctx);
  const now = Date.now();
  const existing = await ctx.db
    .query("users")
    .withIndex("by_clerk_user_id", (query) => query.eq("clerkUserId", identity.subject))
    .first();
  const patch = {
    clerkUserId: identity.subject,
    email: cleanOptional(identity.email),
    name: cleanOptional(identity.name),
    imageUrl: cleanOptional(identity.pictureUrl),
    role: "author",
    updatedAt: now,
  };

  if (existing) {
    const userId = existing._id as GenericId<"users">;
    await ctx.db.patch(userId, patch);
    return {
      userId,
      identity,
      authorEmail: normalizeAuthorEmail(identity.email),
    };
  }

  const userId = await ctx.db.insert("users", {
    ...stripUndefined({ ...patch, createdAt: now }),
  });
  return { userId, identity, authorEmail: normalizeAuthorEmail(identity.email) };
}

/** Rechecks delegated sessions against current configuration on every command. */
export function isAllowedAuthor(subject: string, email?: string) {
  const subjectAllowlist = envList(
    "ANGST_SLOP_AUTHOR_CLERK_USER_ID",
    "ANGST_SLOP_AUTHOR_CLERK_USER_IDS",
  );
  const emailAllowlist = envList(
    "ANGST_SLOP_AUTHOR_EMAIL",
    "ANGST_SLOP_AUTHOR_EMAILS",
  ).map((value) => value.toLowerCase());
  if (subjectAllowlist.length === 0 && emailAllowlist.length === 0) return false;
  const normalizedEmail = normalizeAuthorEmail(email);
  return subjectAllowlist.includes(subject)
    || Boolean(normalizedEmail && emailAllowlist.includes(normalizedEmail));
}

export function normalizeAuthorEmail(value: string | undefined) {
  const normalized = value?.trim().toLowerCase();
  return normalized || undefined;
}

function envList(...names: string[]) {
  return names.flatMap((name) =>
    (process.env[name] ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(isConfiguredEnvValue),
  );
}

function isConfiguredEnvValue(value: string) {
  const lower = value.toLowerCase();
  return Boolean(
    value
      && !lower.includes("replace_")
      && !lower.includes("your-")
      && !lower.includes("your_"),
  );
}

function cleanOptional(value: string | undefined) {
  const trimmed = value?.trim();
  return trimmed || undefined;
}

function stripUndefined(object: Record<string, unknown>) {
  const output: Record<string, Value> = {};
  for (const [key, value] of Object.entries(object)) {
    if (value !== undefined) output[key] = value as Value;
  }
  return output;
}
