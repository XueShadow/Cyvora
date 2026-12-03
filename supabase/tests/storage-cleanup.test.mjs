import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanupUserStorage,
  USER_OWNED_STORAGE_BUCKETS,
} from "../functions/_shared/storage-cleanup.ts";

function createStorage({ listErrorAt, removeErrorAt } = {}) {
  const listCalls = [];
  const removeCalls = [];
  return {
    listCalls,
    removeCalls,
    storage: {
      from(bucketId) {
        return {
          async list(path, options) {
            listCalls.push({ bucketId, path, offset: options.offset });
            if (bucketId === listErrorAt) {
              return { data: null, error: new Error("list failed") };
            }
            if (
              bucketId === USER_OWNED_STORAGE_BUCKETS[0] &&
              path === "user-123" &&
              options.offset === 0
            ) {
              return {
                data: [
                  { id: null, name: "nested" },
                  ...Array.from({ length: 99 }, (_, index) => ({
                    id: `root-${index}`,
                    name: `root-${index}.jpg`,
                  })),
                ],
                error: null,
              };
            }
            if (
              bucketId === USER_OWNED_STORAGE_BUCKETS[0] &&
              path === "user-123" &&
              options.offset === 100
            ) {
              return {
                data: [{ id: "root-100", name: "root-100.jpg" }],
                error: null,
              };
            }
            if (
              bucketId === USER_OWNED_STORAGE_BUCKETS[0] &&
              path === "user-123/nested"
            ) {
              return {
                data: [{ id: "nested-1", name: "nested.jpg" }],
                error: null,
              };
            }
            return { data: [], error: null };
          },
          async remove(paths) {
            removeCalls.push({ bucketId, paths });
            return {
              error: bucketId === removeErrorAt
                ? new Error("remove failed")
                : null,
            };
          },
        };
      },
    },
  };
}

test("cleanup visits every owned bucket, paginates, recurses, and batches removals", async () => {
  const { storage, listCalls, removeCalls } = createStorage();
  const result = await cleanupUserStorage(storage, "user-123");

  assert.deepEqual(result, { ok: true });
  assert.deepEqual(
    [...new Set(listCalls.map(({ bucketId }) => bucketId))],
    USER_OWNED_STORAGE_BUCKETS,
  );
  assert.ok(
    listCalls.some(
      ({ bucketId, path, offset }) =>
        bucketId === USER_OWNED_STORAGE_BUCKETS[0] &&
        path === "user-123" &&
        offset === 100,
    ),
  );
  assert.ok(
    listCalls.some(
      ({ bucketId, path }) =>
        bucketId === USER_OWNED_STORAGE_BUCKETS[0] &&
        path === "user-123/nested",
    ),
  );
  assert.deepEqual(
    removeCalls.map(({ paths }) => paths.length),
    [100, 1],
  );
  assert.ok(removeCalls.flatMap(({ paths }) => paths).every((path) =>
    path.startsWith("user-123/")
  ));
});

test("cleanup stops and identifies listing failures", async () => {
  const failedBucket = "scan-evidence";
  const { storage, listCalls } = createStorage({ listErrorAt: failedBucket });

  assert.deepEqual(await cleanupUserStorage(storage, "user-123"), {
    bucketId: failedBucket,
    ok: false,
    operation: "list",
  });
  assert.equal(listCalls.at(-1).bucketId, failedBucket);
});

test("cleanup stops and identifies removal failures", async () => {
  const failedBucket = USER_OWNED_STORAGE_BUCKETS[0];
  const { storage, listCalls, removeCalls } = createStorage({
    removeErrorAt: failedBucket,
  });

  assert.deepEqual(await cleanupUserStorage(storage, "user-123"), {
    bucketId: failedBucket,
    ok: false,
    operation: "remove",
  });
  assert.equal(removeCalls.length, 1);
  assert.equal(listCalls.length, 2);
});
