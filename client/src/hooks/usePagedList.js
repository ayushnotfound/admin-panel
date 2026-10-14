import { useEffect, useState } from 'react'

// Loads one page of a list from the server, and loads again whenever `params` change.
// Shared by the Users, Products and Orders pages.
//
//   const { data, isLoading, error, reload } = usePagedList(getUsers, { search, page })
//
//  - data:      the server's answer { items, total, page, pages, limit }, or null before the
//               first load. While a NEW page loads, the old one stays, so the table doesn't flash empty.
//  - isLoading: true while waiting for the server
//  - error:     the message if the last load failed ('' otherwise)
//  - reload():  fetch the same page again (e.g. after adding or deleting something)
//
// `fetchPage` must be defined outside the component (like getUsers from api/users.js),
// so it's the very same function on every render.
export function usePagedList(fetchPage, params) {
  const [reloadCount, setReloadCount] = useState(0)

  // useEffect compares its dependencies with ===, and `params` is a NEW object on every
  // render — so we compare its text version instead: same text = same request.
  const paramsKey = JSON.stringify(params)
  const requestKey = `${paramsKey}#${reloadCount}`

  // The answer to the LAST finished request, labelled with which request it answers.
  // "Loading" then simply means: the answer we have isn't for the current request yet.
  const [result, setResult] = useState({ key: null, data: null, error: '' })

  useEffect(() => {
    let ignore = false // a slow, outdated answer must not overwrite a newer one

    fetchPage(JSON.parse(paramsKey))
      .then((data) => {
        if (!ignore) setResult({ key: requestKey, data, error: '' })
      })
      .catch((error) => {
        // Keep the previous data on screen, and add the error message
        if (!ignore) setResult((previous) => ({ key: requestKey, data: previous.data, error: error.message }))
      })

    return () => {
      ignore = true
    }
  }, [fetchPage, paramsKey, requestKey])

  return {
    data: result.data,
    isLoading: result.key !== requestKey,
    error: result.key === requestKey ? result.error : '',
    reload: () => setReloadCount((count) => count + 1),
  }
}
