// Apply the last saved appearance before the first paint while the database opens.
try {
  const appearance = localStorage.getItem('dayclear:appearance')
  if (appearance === 'system') {
    document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  } else if (['light', 'dark', 'miku', 'miku-dark'].includes(appearance)) {
    document.documentElement.dataset.theme = appearance
  }
  if (appearance === 'miku-dark') document.querySelector('meta[name="theme-color"]').content = '#0A1419'
} catch {
  // The store will apply the authoritative preference when it becomes available.
}
