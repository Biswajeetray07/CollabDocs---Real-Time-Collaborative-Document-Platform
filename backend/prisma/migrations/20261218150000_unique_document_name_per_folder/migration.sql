-- Document names are unique per location (a folder, or the workspace root), compared like
-- folder names: case-insensitively and ignoring surrounding spaces.

-- 1. Rename documents that already share a name in the same location, so the indexes below can
--    be created. The oldest keeps its name; later ones become "Name (2)", "Name (3)", ... —
--    kept within the 100-character limit and never colliding with an existing name.
DO $$
DECLARE
  dup RECORD;
  n INTEGER;
  suffix TEXT;
  candidate TEXT;
BEGIN
  FOR dup IN
    SELECT id, "workspaceId", "folderId", TRIM(name) AS name
    FROM (
      SELECT
        d.id,
        d."workspaceId",
        d."folderId",
        d.name,
        d."createdAt",
        ROW_NUMBER() OVER (
          PARTITION BY d."workspaceId", d."folderId", LOWER(TRIM(d.name))
          ORDER BY d."createdAt", d.id
        ) AS rn
      FROM "documents" d
    ) ranked
    WHERE rn > 1
    ORDER BY "createdAt", id
  LOOP
    n := 2;
    LOOP
      suffix := ' (' || n || ')';
      candidate := LEFT(dup.name, 100 - LENGTH(suffix)) || suffix;
      EXIT WHEN NOT EXISTS (
        SELECT 1
        FROM "documents"
        WHERE "workspaceId" = dup."workspaceId"
          AND "folderId" IS NOT DISTINCT FROM dup."folderId"
          AND LOWER(TRIM(name)) = LOWER(TRIM(candidate))
      );
      n := n + 1;
    END LOOP;
    UPDATE "documents" SET name = candidate WHERE id = dup.id;
  END LOOP;
END $$;

-- 2. CreateIndex for root documents (folderId IS NULL)
CREATE UNIQUE INDEX "documents_workspace_root_lower_name_idx" ON "documents"("workspaceId", LOWER(TRIM("name"))) WHERE "folderId" IS NULL;

-- 3. CreateIndex for documents in a folder (folderId IS NOT NULL)
CREATE UNIQUE INDEX "documents_workspace_folder_lower_name_idx" ON "documents"("workspaceId", "folderId", LOWER(TRIM("name"))) WHERE "folderId" IS NOT NULL;
