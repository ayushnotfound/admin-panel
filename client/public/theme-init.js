// Applies the saved theme BEFORE the page is drawn, so dark-mode users don't see a white flash
// on refresh. React (ThemeContext) takes over after that.
//
// Why a separate file instead of a <script> written inside index.html? Our server sends a
// security policy (CSP, set by helmet) that only allows scripts loaded from files on our own
// website — inline scripts are blocked, because that's exactly how most injected attacks run.
;(function () {
  const savedTheme = localStorage.getItem('theme')
  // Dark is this app's OWN look — the black-and-purple design is what it was
  // drawn for — so it is the default rather than "whatever the computer uses".
  // A choice already made with the toggle still wins, every time.
  document.documentElement.dataset.theme = savedTheme === 'light' ? 'light' : 'dark'
})()
