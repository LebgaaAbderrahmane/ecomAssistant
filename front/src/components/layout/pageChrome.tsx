import { createContext, useContext } from 'react'

interface PageChromeContextValue {
  setTitle: (title: string) => void
  actionsTarget: HTMLElement | null
}

export const PageChromeContext = createContext<PageChromeContextValue>({
  setTitle: () => {},
  actionsTarget: null,
})

export function usePageChrome() {
  return useContext(PageChromeContext)
}
