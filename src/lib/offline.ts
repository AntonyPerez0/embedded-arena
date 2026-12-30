/** Lets the site open without a connection from now on. A browser that does not allow it loses only that. */
export async function goOffline() {
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
    const { active } = await navigator.serviceWorker.ready;
    // The worker keeps what goes through it. It hears here of what the page asked for before that, also when the file arrives only later.
    new PerformanceObserver((list) => active!.postMessage(list.getEntries().map(({ name }) => name))).observe({ type: "resource", buffered: true });
  } catch (error) {
    console.warn("The site will not open offline.", error);
  }
}
