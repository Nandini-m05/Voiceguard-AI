import { createContext, useContext, useEffect, useReducer, useState } from 'react'

export const Session = createContext(null)
export const useSession = () => useContext(Session)

export function useResource(path) {
  const { api } = useSession()
  const [ revision, reload ] = useReducer(value => value + 1, 0)
  const [state, setState] = useState(null)
  useEffect(() => {
    if (!path) return undefined
    const controller = new AbortController()
    api(path, { signal: controller.signal }).then(
      data => { if (!controller.signal.aborted) setState({ path, revision, data }) },
      error => { if (!controller.signal.aborted) setState({ path, revision, error }) },
    )
    return () => controller.abort()
  }, [api, path, revision])
  return { ...(state?.path === path && state?.revision === revision ? state : { loading: true }), reload }
}
