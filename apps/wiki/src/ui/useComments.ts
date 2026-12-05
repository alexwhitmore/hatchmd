import { type CommentFile, emptyComments, type FoundThread, mentions } from '@hatch/comments'
import { useEffect, useState } from 'react'
import { useSession, useVaultVersion } from './state.ts'

/** A page's comments, read again when they change here or the disk is read again */
export function useComments(path: string): { file: CommentFile; broken: boolean } {
  const { comments } = useSession().wiki
  const version = useVaultVersion()
  const [n, setN] = useState(0)
  const [state, setState] = useState<{ path: string; file: CommentFile; broken: boolean }>({ path, file: emptyComments(), broken: false })
  useEffect(() => comments.onChange(() => setN((x) => x + 1)), [comments])
  useEffect(() => {
    let live = true
    void comments.load(path).then((r) => live && setState({ path, ...r }))
    return () => {
      live = false
    }
  }, [comments, path, version, n])
  // Another page's comments never show while this one's are read
  return state.path === path ? state : { file: emptyComments(), broken: false }
}

/** Open threads where someone else mentions you as @Name, newest first */
export function useMentions(me: string): FoundThread[] {
  const { comments } = useSession().wiki
  const version = useVaultVersion()
  const [n, setN] = useState(0)
  const [found, setFound] = useState<FoundThread[]>([])
  useEffect(() => comments.onChange(() => setN((x) => x + 1)), [comments])
  useEffect(() => {
    if (!me) return
    let live = true
    void comments.all().then((all) => {
      if (!live) return
      setFound(all.filter(({ thread }) => !thread.resolved && thread.messages.some((m) => m.author !== me && mentions(m.text, me))))
    })
    return () => {
      live = false
    }
  }, [comments, me, version, n])
  return me ? found : []
}
