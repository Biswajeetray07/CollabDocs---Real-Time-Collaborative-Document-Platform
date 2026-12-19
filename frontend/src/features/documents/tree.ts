import type { DocumentItem, Folder, TreeItem } from './types'

/*
 * The backend returns folders and documents as flat lists; these helpers give them structure.
 * Everything is keyed by parent id, with the workspace root as ROOT.
 */

export const ROOT = 'root'
type ParentKey = string

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const byName = (a: { name: string }, b: { name: string }) => collator.compare(a.name, b.name)

export interface Tree {
  foldersById: Map<string, Folder>
  /** Subfolders of each folder (or ROOT), sorted by name. */
  childFolders: Map<ParentKey, Folder[]>
  /** Documents in each folder (or ROOT), sorted by name. */
  childDocuments: Map<ParentKey, DocumentItem[]>
}

export function buildTree(folders: Folder[], documents: DocumentItem[]): Tree {
  const foldersById = new Map(folders.map((folder) => [folder.id, folder]))
  const childFolders = new Map<ParentKey, Folder[]>()
  const childDocuments = new Map<ParentKey, DocumentItem[]>()

  for (const folder of folders) {
    const key = folder.parentFolderId ?? ROOT
    childFolders.set(key, [...(childFolders.get(key) ?? []), folder])
  }
  for (const document of documents) {
    const key = document.folderId ?? ROOT
    childDocuments.set(key, [...(childDocuments.get(key) ?? []), document])
  }
  for (const list of childFolders.values()) list.sort(byName)
  for (const list of childDocuments.values()) list.sort(byName)

  return { foldersById, childFolders, childDocuments }
}

export const parentKey = (folderId: string | null): ParentKey => folderId ?? ROOT

/** The folders from the root down to (and including) `folderId`, for breadcrumbs. */
export function folderPath(tree: Tree, folderId: string | null): Folder[] {
  const path: Folder[] = []
  const seen = new Set<string>()
  let current = folderId ? tree.foldersById.get(folderId) : undefined
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    path.unshift(current)
    current = current.parentFolderId ? tree.foldersById.get(current.parentFolderId) : undefined
  }
  return path
}

/** `folderId` and every folder below it. */
export function folderAndDescendants(tree: Tree, folderId: string): Set<string> {
  const result = new Set<string>()
  const stack = [folderId]
  while (stack.length > 0) {
    const id = stack.pop()!
    if (result.has(id)) continue
    result.add(id)
    for (const child of tree.childFolders.get(id) ?? []) stack.push(child.id)
  }
  return result
}

/** What deleting a folder takes with it. */
export function countContents(tree: Tree, folderId: string) {
  const folderIds = folderAndDescendants(tree, folderId)
  let documents = 0
  for (const id of folderIds) documents += tree.childDocuments.get(id)?.length ?? 0
  return { subfolders: folderIds.size - 1, documents }
}

/** Every folder in tree order with its depth, for pickers. */
export function flattenFolders(tree: Tree): { folder: Folder; depth: number }[] {
  const result: { folder: Folder; depth: number }[] = []
  const visit = (key: ParentKey, depth: number) => {
    for (const folder of tree.childFolders.get(key) ?? []) {
      result.push({ folder, depth })
      visit(folder.id, depth + 1)
    }
  }
  visit(ROOT, 0)
  return result
}

/** Folder and document names: 1-100 characters after trimming (backend rule). */
export function checkItemName(value: string, what: 'folder' | 'document'): string | undefined {
  const name = value.trim()
  if (!name) return `Give the ${what} a name.`
  if (name.length > 100) return 'Use at most 100 characters.'
  return undefined
}

/*
 * Names are unique per location (a folder, or the root): no two folders and no two documents
 * may share one there, ignoring case and surrounding spaces (backend rule). A folder and a
 * document may share a name.
 */

const nameKey = (name: string) => name.trim().toLocaleLowerCase()

function nameTaken(items: { id: string; name: string }[], name: string, exceptId?: string) {
  const wanted = nameKey(name)
  return items.some((item) => item.id !== exceptId && nameKey(item.name) === wanted)
}

export function folderNameTaken(
  tree: Tree,
  parentFolderId: string | null,
  name: string,
  exceptFolderId?: string,
): boolean {
  return nameTaken(tree.childFolders.get(parentKey(parentFolderId)) ?? [], name, exceptFolderId)
}

export function documentNameTaken(
  tree: Tree,
  folderId: string | null,
  name: string,
  exceptDocumentId?: string,
): boolean {
  return nameTaken(tree.childDocuments.get(parentKey(folderId)) ?? [], name, exceptDocumentId)
}

/** Whether `item` may move to `folderId`: nothing of its kind there has its name. */
export function nameTakenAt(tree: Tree, target: TreeItem, folderId: string | null): boolean {
  return target.kind === 'folder'
    ? folderNameTaken(tree, folderId, target.item.name, target.item.id)
    : documentNameTaken(tree, folderId, target.item.name, target.item.id)
}

/**
 * Whether `target` may move into `folderId` (null = root): not where it already is, not a
 * folder into itself or below itself, and not where something of its kind has its name.
 */
export function canMoveInto(tree: Tree, target: TreeItem, folderId: string | null): boolean {
  const currentParent =
    target.kind === 'folder' ? target.item.parentFolderId : target.item.folderId
  if (folderId === currentParent) return false
  if (folderId !== null && !tree.foldersById.has(folderId)) return false
  if (
    target.kind === 'folder' &&
    folderId !== null &&
    folderAndDescendants(tree, target.item.id).has(folderId)
  ) {
    return false
  }
  return !nameTakenAt(tree, target, folderId)
}

/** `base`, or `base 2`, `base 3`... : the first name no document in the folder uses yet. */
export function freeDocumentName(
  documents: DocumentItem[],
  folderId: string | null,
  base: string,
): string {
  const used = new Set(
    documents.filter((document) => document.folderId === folderId).map((d) => nameKey(d.name)),
  )
  if (!used.has(nameKey(base))) return base
  for (let n = 2; ; n += 1) {
    const candidate = `${base} ${n}`
    if (!used.has(nameKey(candidate))) return candidate
  }
}
