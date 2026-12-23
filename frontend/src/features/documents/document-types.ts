import type { ComponentType, SVGProps } from 'react'
import {
  BlogPostIcon,
  DocumentIcon,
  PrdIcon,
  ResearchPaperIcon,
  ResumeIcon,
  RoadmapIcon,
} from '@/components/icons'
import type { DocumentType } from './types'

interface DocumentTypeInfo {
  label: string
  /** The name a new one starts with. */
  untitled: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
  /** Its screen is finished: offered to everyone. The others show only while developing. */
  ready: boolean
}

/** Every document type, in the order the New menus list them. */
export const documentTypes: Record<DocumentType, DocumentTypeInfo> = {
  DOCUMENT: {
    label: 'Blank document',
    untitled: 'Untitled document',
    icon: DocumentIcon,
    ready: true,
  },
  ROADMAP: { label: 'Roadmap', untitled: 'Untitled roadmap', icon: RoadmapIcon, ready: true },
  PRD: { label: 'PRD', untitled: 'Untitled PRD', icon: PrdIcon, ready: true },
  BLOG_POST: {
    label: 'Blog post',
    untitled: 'Untitled blog post',
    icon: BlogPostIcon,
    ready: true,
  },
  RESEARCH_PAPER: {
    label: 'Research paper',
    untitled: 'Untitled research paper',
    icon: ResearchPaperIcon,
    ready: true,
  },
  RESUME: { label: 'Resume', untitled: 'Untitled resume', icon: ResumeIcon, ready: true },
}

/** The types the New menus offer. */
export const creatableTypes = (Object.keys(documentTypes) as DocumentType[]).filter(
  (type) => documentTypes[type].ready || import.meta.env.DEV,
)
