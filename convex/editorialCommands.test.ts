import { describe, expect, it } from "vitest";
import type { GenericId } from "convex/values";
import {
  revisionOf,
  taxonomySlugConflict,
  upsertSeriesCommand,
  upsertTaxonomyCommand,
} from "./editorialCommands";

type TestDoc = Record<string, unknown> & {
  _id: GenericId<string>;
  _creationTime: number;
};

function createContext() {
  const tables = new Map<string, TestDoc[]>();
  let nextId = 1;

  const docs = (table: string) => tables.get(table) ?? [];
  const ctx = {
    db: {
      get: async (id: GenericId<string>) =>
        [...tables.values()]
          .flat()
          .find((doc) => String(doc._id) === String(id)) ?? null,
      insert: async (table: string, value: Record<string, unknown>) => {
        const id = `${table}-${nextId++}` as GenericId<string>;
        const doc = { ...value, _id: id, _creationTime: nextId } as TestDoc;
        tables.set(table, [...docs(table), doc]);
        return id;
      },
      patch: async (id: GenericId<string>, value: Record<string, unknown>) => {
        const doc = [...tables.values()]
          .flat()
          .find((item) => String(item._id) === String(id));
        if (!doc) throw new Error(`missing test document ${id}`);
        Object.assign(doc, value);
      },
    },
    query: (table: string) => ({ collect: async () => docs(table) }),
  };

  return { ctx, docs };
}

const actor = { authorId: "server-author" as GenericId<"users"> };

describe("taxonomy slug conflict classification", () => {
  it("distinguishes a same-kind reuse from a cross-kind conflict", () => {
    expect(taxonomySlugConflict(undefined, "genre")).toBeNull();
    expect(taxonomySlugConflict("genre", "genre")).toBe("same-kind");
    expect(taxonomySlugConflict("genre", "warning")).toBe("cross-kind");
  });

  it("keeps cross-kind CMS collisions under the SLUG_CONFLICT contract", async () => {
    const { ctx } = createContext();
    await upsertTaxonomyCommand(ctx as never, actor, {
      kind: "genre",
      name: "Drama",
      slug: "drama",
    });

    await expect(
      upsertTaxonomyCommand(ctx as never, actor, {
        kind: "warning",
        name: "Drama",
        slug: "drama",
      }),
    ).rejects.toThrow("SLUG_CONFLICT: tags slug already exists.");
  });
});

describe("editorial revisions", () => {
  it("defaults a missing revision to zero", () => {
    expect(revisionOf(null)).toBe(0);
    expect(
      revisionOf({ _id: "legacy" as GenericId<string>, _creationTime: 1 }),
    ).toBe(0);
  });

  it("creates and increments series revisions using the server-derived actor", async () => {
    const { ctx, docs } = createContext();
    const created = await upsertSeriesCommand(ctx as never, actor, {
      title: "First series",
      slug: "first-series",
      status: "draft",
      authorId: "untrusted-client" as GenericId<"users">,
    } as never);
    expect(docs("series")[0]).toMatchObject({
      authorId: actor.authorId,
      revision: 1,
    });

    await upsertSeriesCommand(ctx as never, actor, {
      id: created.id,
      title: "Updated series",
      slug: "first-series",
      status: "published",
    });
    expect(docs("series")[0]).toMatchObject({
      title: "Updated series",
      revision: 2,
    });
  });

  it("creates and increments tag revisions", async () => {
    const { ctx, docs } = createContext();
    const created = await upsertTaxonomyCommand(ctx as never, actor, {
      kind: "trope",
      name: "Slow burn",
      slug: "slow-burn",
    });
    expect(docs("tags")[0]).toMatchObject({
      authorId: actor.authorId,
      revision: 1,
    });

    await upsertTaxonomyCommand(ctx as never, actor, {
      id: created.id,
      kind: "trope",
      name: "Slow-burn",
      slug: "slow-burn",
    });
    expect(docs("tags")[0]).toMatchObject({ name: "Slow-burn", revision: 2 });
  });
});
