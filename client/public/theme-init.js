// Applies the saved theme BEFORE the page is drawn, so dark-mode users don't see a white flash
// on refresh. React (ThemeContext) takes over after that.
//
// Why a separate file instead of a <script> written inside index.html? Our server sends a
// security policy (CSP, set by helmet) that only allows scripts loaded from files on our own
// website — inline scripts are blocked, because that's exactly how most injected attacks run.
;(function () {
  const savedTheme = localStorage.getItem('theme')
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  document.documentElement.dataset.theme = savedTheme || (prefersDark ? 'dark' : 'light')
})()
