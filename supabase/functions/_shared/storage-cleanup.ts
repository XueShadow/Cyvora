export const USER_OWNED_STORAGE_BUCKETS = [
  "profile-avatars",
  "profile-images",
  "scan-evidence",
  "incident-evidence",
  "security-reports",
  "user-uploads",
] as const;

const STORAGE_PAGE_SIZE = 100;

type StorageEntry = {
  id?: string | null;
  name: string;
};

type StorageBucket = {
  list(
    path: string,
    options: { limit: number; offset: number },
  ): Promise<{ data: StorageEntry[] | null; error: unknown | null }>;
  remove(paths: string[]): Promise<{ error: unknown | null }>;
};

type StorageClient = {
  from(bucketId: string): StorageBucket;
};

export type StorageCleanupResult =
  | { ok: true }
  | { bucketId: string; ok: false; operation: "list" | "remove" };

export async function cleanupUserStorage(
  storage: StorageClient,
  userId: string,
): Promise<StorageCleanupResult> {
  for (const bucketId of USER_OWNED_STORAGE_BUCKETS) {
    const pendingFolders = [userId];
    while (pendingFolders.length > 0) {
      const folderPath = pendingFolders.pop();
      if (!folderPath) {
        continue;
      }
      const objectPaths: string[] = [];
      for (let offset = 0; ; offset += STORAGE_PAGE_SIZE) {
        const { data: entries, error } = await storage
          .from(bucketId)
          .list(folderPath, { limit: STORAGE_PAGE_SIZE, offset });
        if (error || !entries) {
          return { bucketId, ok: false, operation: "list" };
        }
        for (const entry of entries) {
          const entryPath = `${folderPath}/${entry.name}`;
          if (entry.id === null) {
            pendingFolders.push(entryPath);
          } else {
            objectPaths.push(entryPath);
          }
        }
        if (entries.length < STORAGE_PAGE_SIZE) {
          break;
        }
      }
      for (
        let index = 0;
        index < objectPaths.length;
        index += STORAGE_PAGE_SIZE
      ) {
        const { error } = await storage
          .from(bucketId)
          .remove(objectPaths.slice(index, index + STORAGE_PAGE_SIZE));
        if (error) {
          return { bucketId, ok: false, operation: "remove" };
        }
      }
    }
  }
  return { ok: true };
}
