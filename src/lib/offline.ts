/** Lets the site open without a connection from now on. A browser that does not allow it loses only that. */
export async function goOffline() {
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
    const { active } = await navigator.serviceWorker.ready;
    active!.postMessage(performance.getEntriesByType("resource").map(({ name }) => name));
  } catch (error) {
    console.warn("The site will not open offline.", error);
  }
}
