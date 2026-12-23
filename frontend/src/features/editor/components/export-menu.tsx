import { useState } from 'react'
import type { Editor, JSONContent } from '@tiptap/react'
import { DownloadIcon } from '@/components/icons'
import { buttonStyles } from '@/components/ui/button-styles'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { useToast } from '@/components/ui/toast-context'
import type { DocumentType } from '@/features/documents/types'
import type { PaperDetails } from '@/features/paper/types'
import type { ResumeDetails } from '@/features/resume/types'
import { toMarkdown } from '../markdown'
import { printDocument, printElements } from '../print-document'

interface ExportMenuProps {
  editor: Editor
  name: string
  type: DocumentType
  /** Lays the text out on pages of its own; other documents are printed as they are. */
  makePages?: (content: JSONContent) => Promise<HTMLElement[]>
  /** Research papers: their format and authors. */
  paper?: PaperDetails
  /** Resumes: their design and contact details. */
  resume?: ResumeDetails
}

/**
 * Takes the document as it is now somewhere else: a file, or (blog posts) copied for another
 * site's editor. For everyone who can read it.
 */
export function ExportMenu({ editor, name, type, makePages, paper, resume }: ExportMenuProps) {
  const toast = useToast()
  const [preparing, setPreparing] = useState<'Word' | 'LaTeX' | null>(null)

  async function print() {
    try {
      const content = editor.getJSON()
      if (makePages) printElements(name, await makePages(content))
      else printDocument(editor.schema, name, content)
    } catch {
      toast.error('Could not prepare the pages', 'Check your connection and try again.')
    }
  }

  /** What makes the file is loaded only now. */
  async function exportFile(kind: 'Word' | 'LaTeX', make: () => Promise<Blob>, ending: string) {
    setPreparing(kind)
    try {
      download(await make(), `${fileName(name)}${ending}`)
    } catch {
      toast.error(`Could not create the ${kind} file`, 'Check your connection and try again.')
    }
    setPreparing(null)
  }

  async function wordFile() {
    if (paper) {
      const { paperToWord } = await import('@/features/paper/word')
      return paperToWord(name, paper, editor.getJSON())
    }
    if (resume) {
      const { resumeToWord } = await import('@/features/resume/word')
      return resumeToWord(name, resume, editor.getJSON())
    }
    const { documentToWord } = await import('../export-word')
    return documentToWord(name, editor.getJSON())
  }

  async function latexFile(details: PaperDetails) {
    const { latexZip } = await import('@/features/paper/latex')
    return latexZip(name, details, editor.getJSON())
  }

  async function copy(kind: 'Markdown' | 'HTML') {
    try {
      if (kind === 'Markdown') {
        await navigator.clipboard.writeText(toMarkdown(name, editor.getJSON()))
      } else {
        await copyHtml(name, editor.getHTML())
      }
      toast.success(`Copied as ${kind}`)
    } catch {
      toast.error("Couldn't copy", 'Your browser did not allow it. Click the page and try again.')
    }
  }

  // A resume without its name and contact details would be of no use.
  const isLoading = type === 'RESUME' && !resume

  return (
    <Menu
      label="Export"
      triggerClassName={buttonStyles({ variant: 'ghost', size: 'sm', iconOnly: true })}
      trigger={<DownloadIcon className="size-4" />}
    >
      <MenuItem disabled={isLoading} onSelect={() => void print()}>
        Save as PDF or print…
      </MenuItem>
      <MenuItem
        disabled={isLoading || preparing !== null}
        onSelect={() => void exportFile('Word', wordFile, '.docx')}
      >
        {preparing === 'Word' ? 'Preparing the Word file…' : 'Download as Word (.docx)'}
      </MenuItem>
      {paper && (
        <MenuItem
          disabled={preparing !== null}
          onSelect={() => void exportFile('LaTeX', () => latexFile(paper), '.zip')}
        >
          {preparing === 'LaTeX' ? 'Preparing the LaTeX file…' : 'Download for LaTeX (.zip)'}
        </MenuItem>
      )}
      {type === 'BLOG_POST' && (
        <>
          <MenuSeparator />
          <MenuItem onSelect={() => void copy('Markdown')}>Copy as Markdown</MenuItem>
          <MenuItem onSelect={() => void copy('HTML')}>Copy as HTML</MenuItem>
        </>
      )}
    </Menu>
  )
}

/** Pasted into a visual editor (Medium, WordPress) it is formatted text; elsewhere, the code. */
async function copyHtml(name: string, text: string): Promise<void> {
  const heading = document.createElement('h1')
  heading.textContent = name
  const html = `${heading.outerHTML}\n${text}`
  await navigator.clipboard.write([
    new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([html], { type: 'text/plain' }),
    }),
  ])
}

/** The document's name without the characters Windows and macOS refuse in file names. */
function fileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '-').trim() || 'Document'
}

function download(file: Blob, name: string) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  // Some browsers start the download a moment after the click.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
