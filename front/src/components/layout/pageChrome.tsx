import { createContext, useContext } from 'react'

interface PageChromeContextValue {
  setTitle: (title: string) => void
  actionsTarget: HTMLElement | null
  descriptionTarget: HTMLElement | null
}

export const PageChromeContext = createContext<PageChromeContextValue>({
  setTitle: () => {},
  actionsTarget: null,
  descriptionTarget: null,
})

export function usePageChrome() {
  return useContext(PageChromeContext)
}
