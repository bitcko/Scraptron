import { createContext, useContext } from 'react'

/** The place in the phone's top bar that a page may fill (a chat puts its name and menu there); null on wide screens. */
export const TopBar = createContext<HTMLElement | null>(null)
export const useTopBar = () => useContext(TopBar)

/** Screens without the sidebar beside the page. */
export const NARROW = '(max-width: 1023px)'
