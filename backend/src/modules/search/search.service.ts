import { searchRepository, type SearchScope } from "./search.repository.js";
import {
  toDocumentSearchResultDTO,
  toFolderSearchResultDTO,
  type SearchResultDTO,
} from "./search.dto.js";
import type { SearchQueryInput } from "./search.validator.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { getMembershipOrThrow } from "../memberships/membership.guard.js";

export class SearchService {
  /** Searches every workspace the user currently belongs to. */
  async searchAll(userId: string, query: SearchQueryInput): Promise<SearchResultDTO> {
    return this.search({ userId }, query);
  }

  /** Searches one workspace; a non-member gets 404 "Workspace not found" (anti-enumeration). */
  async searchWorkspace(
    workspaceId: string,
    userId: string,
    query: SearchQueryInput,
  ): Promise<SearchResultDTO> {
    await getMembershipOrThrow(membershipRepository, workspaceId, userId);
    return this.search({ userId, workspaceId }, query);
  }

  private async search(scope: SearchScope, query: SearchQueryInput): Promise<SearchResultDTO> {
    const [documents, folders] = await Promise.all([
      searchRepository.searchDocuments(scope, query.q, query.limit, query.in),
      searchRepository.searchFolders(scope, query.q, query.limit, query.in),
    ]);

    return {
      query: query.q,
      documents: documents.map(toDocumentSearchResultDTO),
      folders: folders.map(toFolderSearchResultDTO),
    };
  }
}

export const searchService = new SearchService();
