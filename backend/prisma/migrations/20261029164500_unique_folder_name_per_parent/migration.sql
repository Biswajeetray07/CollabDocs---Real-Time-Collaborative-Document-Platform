-- CreateIndex for root folders (parentFolderId IS NULL)
CREATE UNIQUE INDEX "folders_workspace_root_lower_name_idx" ON "folders"("workspaceId", LOWER(TRIM("name"))) WHERE "parentFolderId" IS NULL;

-- CreateIndex for nested folders (parentFolderId IS NOT NULL)
CREATE UNIQUE INDEX "folders_workspace_parent_lower_name_idx" ON "folders"("workspaceId", "parentFolderId", LOWER(TRIM("name"))) WHERE "parentFolderId" IS NOT NULL;

