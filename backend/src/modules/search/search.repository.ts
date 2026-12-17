import { prisma } from "../../lib/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";

/** Characters of context kept before the first content match in a snippet. */
export const SNIPPET_CONTEXT_BEFORE = 60;
/** Characters of context kept after the first content match in a snippet. */
export const SNIPPET_CONTEXT_AFTER = 60;

export interface SearchScope {
  /** The searching user: only workspaces they currently belong to are searched. */
  userId: string;
  /** Narrows the search to one workspace; omitted searches all the user's workspaces. */
  workspaceId?: string;
}

export interface DocumentSearchRow {
  id: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
  folderId: string | null;
  updatedAt: Date;
  nameMatch: boolean;
  contentMatch: boolean;
  /** 1-based start of `snippetText` within the document's text; null without a content match. */
  snippetStart: number | null;
  snippetText: string | null;
  textLength: number;
}

export interface FolderSearchRow {
  id: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
  parentFolderId: string | null;
  updatedAt: Date;
}

/** ILIKE pattern matching `term` literally anywhere (`\`, `%` and `_` are escaped). */
export function containsPattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/**
 * The text a person typed, from ProseMirror JSON: the `text` of every text node, in document
 * order, joined without a separator so words split by formatting ("Hello **world**") still
 * match. JSON keys and node types ("paragraph", "heading") are never part of it.
 */
const DOCUMENT_TEXT_SQL = Prisma.sql`
  array_to_string(
    ARRAY(
      SELECT node #>> '{}'
      FROM jsonb_path_query(
        COALESCE(c."content", '{}'::jsonb),
        'strict $.** ? (@.type == "text" && exists(@.text)).text'
      ) AS node
    ),
    ''
  )
`;

function workspaceFilter(column: Prisma.Sql, workspaceId: string | undefined): Prisma.Sql {
  return workspaceId === undefined ? Prisma.empty : Prisma.sql`AND ${column} = ${workspaceId}`;
}

export class SearchRepository {
  /**
   * Documents whose name or text contains `term` (case-insensitive), in workspaces the user
   * belongs to. Name matches first, then most recently edited. Text is extracted at query time;
   * fine at this scale (add a stored plain-text column with an index if it ever is not).
   */
  async searchDocuments(scope: SearchScope, term: string, limit: number): Promise<DocumentSearchRow[]> {
    const pattern = containsPattern(term);

    return prisma.$queryRaw<DocumentSearchRow[]>`
      WITH candidates AS (
        SELECT
          d."id",
          d."name",
          d."workspaceId",
          w."name" AS "workspaceName",
          d."folderId",
          d."updatedAt",
          ${DOCUMENT_TEXT_SQL} AS "text"
        FROM "documents" d
        JOIN "workspaces" w ON w."id" = d."workspaceId"
        JOIN "workspace_memberships" m
          ON m."workspaceId" = d."workspaceId" AND m."userId" = ${scope.userId}
        LEFT JOIN "document_contents" c ON c."documentId" = d."id"
        WHERE TRUE ${workspaceFilter(Prisma.sql`d."workspaceId"`, scope.workspaceId)}
      ),
      matched AS (
        SELECT
          candidates.*,
          ("name" ILIKE ${pattern}::text ESCAPE '\\') AS "nameMatch",
          ("text" ILIKE ${pattern}::text ESCAPE '\\') AS "contentMatch",
          strpos(lower("text"), lower(${term}::text)) AS "position"
        FROM candidates
      )
      SELECT
        "id",
        "name",
        "workspaceId",
        "workspaceName",
        "folderId",
        "updatedAt",
        "nameMatch",
        "contentMatch",
        CASE WHEN "position" > 0
          THEN greatest("position" - ${SNIPPET_CONTEXT_BEFORE}::int, 1)
        END AS "snippetStart",
        CASE WHEN "position" > 0
          THEN substr(
            "text",
            greatest("position" - ${SNIPPET_CONTEXT_BEFORE}::int, 1),
            least("position" - 1, ${SNIPPET_CONTEXT_BEFORE}::int)
              + char_length(${term}::text) + ${SNIPPET_CONTEXT_AFTER}::int
          )
        END AS "snippetText",
        char_length("text") AS "textLength"
      FROM matched
      WHERE "nameMatch" OR "contentMatch"
      ORDER BY "nameMatch" DESC, "updatedAt" DESC, "id" ASC
      LIMIT ${limit}
    `;
  }

  /** Folders whose name contains `term` (case-insensitive), most recently changed first. */
  async searchFolders(scope: SearchScope, term: string, limit: number): Promise<FolderSearchRow[]> {
    const pattern = containsPattern(term);

    return prisma.$queryRaw<FolderSearchRow[]>`
      SELECT
        f."id",
        f."name",
        f."workspaceId",
        w."name" AS "workspaceName",
        f."parentFolderId",
        f."updatedAt"
      FROM "folders" f
      JOIN "workspaces" w ON w."id" = f."workspaceId"
      JOIN "workspace_memberships" m
        ON m."workspaceId" = f."workspaceId" AND m."userId" = ${scope.userId}
      WHERE f."name" ILIKE ${pattern}::text ESCAPE '\\'
        ${workspaceFilter(Prisma.sql`f."workspaceId"`, scope.workspaceId)}
      ORDER BY f."updatedAt" DESC, f."id" ASC
      LIMIT ${limit}
    `;
  }
}

export const searchRepository = new SearchRepository();
