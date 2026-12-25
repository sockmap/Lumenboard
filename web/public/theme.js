const saved = localStorage.getItem('lumenboard-theme')
const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches
document.documentElement.dataset.theme = saved === 'light' || saved === 'dark' ? saved : prefersDark ? 'dark' : 'light'
