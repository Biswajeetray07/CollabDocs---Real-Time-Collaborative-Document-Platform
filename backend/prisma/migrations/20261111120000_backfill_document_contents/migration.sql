-- API-09 data backfill (no schema change): give every existing document that has no content
-- row an empty one (`{}`, revision 1). Content used to be created lazily on the first GET;
-- documents are now created together with their content, and GET is read-only.
--
-- Safety:
-- - The anti-join selects only documents WITHOUT a content row, so existing content rows are
--   never read into, overwritten or modified, and no document row is touched.
-- - ON CONFLICT ("documentId") DO NOTHING (backed by the existing unique index
--   "document_contents_documentId_key") additionally skips any row inserted concurrently.
-- - Idempotent: re-running inserts nothing once every document has content.
-- - gen_random_uuid() is built into PostgreSQL 13+ (Neon included); "id" is TEXT, hence the cast.
INSERT INTO "document_contents" ("id", "documentId", "content", "revision", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, d."id", '{}'::jsonb, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "documents" d
LEFT JOIN "document_contents" c ON c."documentId" = d."id"
WHERE c."id" IS NULL
ON CONFLICT ("documentId") DO NOTHING;
