-- Real-time collaboration: persisted Yjs document state (NULL until first live edit)
ALTER TABLE "document_contents" ADD COLUMN "yjsState" BYTEA;
