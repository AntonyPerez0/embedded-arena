import { marked } from "marked";

/** The site's own text, which may scroll sideways in its code blocks, so those take the keyboard's focus. */
export const html = (text: string) => ({ __html: marked.parse(text, { async: false }).replaceAll("<pre>", '<pre tabindex="0">') });
