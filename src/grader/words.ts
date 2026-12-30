// Small helpers for the sentences of the Office graders.

/** Text as the graders compare it: Office changes quotes, spaces and capitals by itself. */
export const plain = (text: string) => text.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim();
export const sameText = (a: string, b: string) => plain(a) === plain(b);

/** "A, B and C". */
export const inWords = (items: string[], and: string) => [items.slice(0, -1).join(", "), ...items.slice(-1)].filter(Boolean).join(` ${and} `);

/** The attempt with the fewest problems, when a file has several pivot tables, charts or headings. */
export const fewest = (attempts: string[][]): string[] | undefined => [...attempts].sort((a, b) => a.length - b.length)[0];
