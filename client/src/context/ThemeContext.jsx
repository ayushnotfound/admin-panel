import { createContext, useContext, useEffect, useState } from 'react'

// 1. Create the context (an empty "shared box" for the theme)
const ThemeContext = createContext(null)

// Decide the starting theme: a saved choice wins; otherwise DARK.
//
// It used to fall back to the computer's own light/dark setting. The app now has
// a look of its own — the black-and-purple design — and someone opening it on a
// light-mode laptop should still see the dashboard as it was designed, so dark
// is the default and the toggle (saved below) is how you leave it.
//
// Keep this in step with `client/public/theme-init.js`, which does the same
// thing a moment earlier to stop a white flash on refresh.
function getInitialTheme() {
  const saved = localStorage.getItem('theme')
  if (saved === 'light' || saved === 'dark') return saved
  return 'dark'
}

// 2. The Provider holds the real value and shares it with every component inside it
export function ThemeProvider({ children }) {
  // Passing the function (not calling it) means it runs only once, on first render
  const [theme, setTheme] = useState(getInitialTheme)

  // Every time `theme` changes:
  //  - put data-theme="dark" (or "light") on <html> so the CSS can react
  //  - save it so it's remembered after a page refresh
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('theme', theme)
  }, [theme])

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))
  }

  // React 19 lets us use <ThemeContext> directly
  // (older tutorials write <ThemeContext.Provider> — same thing)
  return <ThemeContext value={{ theme, toggleTheme }}>{children}</ThemeContext>
}

// 3. A small helper hook so components can just write: const { theme } = useTheme()
// (Keeping the hook next to its Provider is a common pattern; the linter rule below
//  only affects hot-reload speed while editing this file, so we switch it off here.)
// oxlint-disable-next-line react/only-export-components
export function useTheme() {
  const context = useContext(ThemeContext)
  if (!context) {
    throw new Error('useTheme must be used inside <ThemeProvider>')
  }
  return context
}
