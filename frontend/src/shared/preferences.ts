// A browser can disable local storage or run out of space. Session secrets never go here.
export function preference(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* In-memory UI state still works. */
  }
}
