import { useMemo } from 'react'
import { boardFromContent } from '../model'
import { RoadmapFrame } from './roadmap-frame'

/** A stored roadmap shown read-only: an old version, or one still being prepared. */
export default function StaticRoadmap({ content }: { content: unknown }) {
  const board = useMemo(() => boardFromContent(content), [content])
  return <RoadmapFrame board={board} store={null} />
}
