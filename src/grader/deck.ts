// Judges a PowerPoint deck: titles, how much is on a slide, figures with a description, slide numbers and notes.
import type { OfficeCheck } from "../content/office.ts";
import type { Deck, Figure, Slide } from "../office/pptx.ts";
import { inWords, plain, sameText } from "./words.ts";

type Of<K extends OfficeCheck["check"]> = Extract<OfficeCheck, { check: K }>;

const nameOf = (slide: Slide, { slides }: Deck) => `Slide ${slides.indexOf(slide) + 1}${slide.title ? ` "${slide.title}"` : ""}`;
/** A title may say more than what is asked for: "Risks: board C". */
const has = (title: string) => (slide: Slide) => plain(slide.title ?? "").startsWith(plain(title));
const noSlide = (title: string) => `No slide has the title "${title}".`;
const wordsIn = (text: string) => text.split(/\s+/).filter((word) => /[\p{L}\d]/u.test(word)).length;
const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

export function checkSlides(deck: Deck, { titles }: Of<"slides">): string[] {
  const { slides } = deck;
  const lost = titles.flatMap((title) => {
    if (slides.some(has(title))) return [];
    const loose = slides.find(({ lines }) => lines.some((line) => sameText(line, title)));
    return [loose ? `"${title}" stands on slide ${slides.indexOf(loose) + 1} as ordinary text. A title has to be in the title placeholder: choose Home, Layout, Title and Content.` : noSlide(title)];
  });
  const places = titles.map((title) => slides.findIndex(has(title)));
  const swapped = lost.length ? [] : titles.flatMap((title, i) => (places[i] < places[i - 1] ? [`"${title}" comes before "${titles[i - 1]}". The order should be ${inWords(titles, "and")}.`] : []));
  const untitled = slides.filter(({ title }) => !title).map((slide) => `${nameOf(slide, deck)} has no title. A screen reader and the outline need one on every slide.`);
  const twice = slides.filter((slide, i) => slide.title && slides.slice(0, i).some(({ title }) => sameText(title ?? "", slide.title!))).map((slide) => `${nameOf(slide, deck)} has the same title as an earlier slide. Say in the title what is different.`);
  return [...lost, ...swapped, ...untitled, ...twice];
}

export function checkShort(deck: Deck, { lines: most, words }: Of<"short">): string[] {
  return deck.slides.flatMap((slide) => {
    const { lines, figures } = slide;
    const name = nameOf(slide, deck);
    if (lines.length === 0 && figures.length === 0) return [`${name} has nothing on it but its title.`];
    const count = wordsIn(lines.join(" "));
    if (lines.length > most) return [`${name} has ${counted(lines.length, "line")}. Keep it to ${most}: split it, or move the detail to the notes.`];
    return count > words ? [`${name} has ${counted(count, "word")}. Keep it to ${words}: people read or listen, not both.`] : [];
  });
}

/** Names that PowerPoint or a camera gave, and descriptions that say no more than what kind of thing it is. */
const EMPTY_ALT = /\.(png|jpe?g|gif|svg|emf|bmp)$/i;
const WORDS_IN_ALT = 3;

export function checkShows(deck: Deck, { slide: title, figures }: Of<"shows">): string[] {
  const slide = deck.slides.find(has(title));
  if (!slide) return [noSlide(title)];
  const fits = slide.figures.filter(({ is }) => figures.includes(is));
  if (fits.length === 0) return [`${nameOf(slide, deck)} shows no ${inWords(figures, "or")}.`];
  const problem = ({ is, alt }: Figure) => {
    // A screen reader reads the cells of a table.
    if (is === "table") return [];
    if (alt.trim() === "") return `The ${is} on ${nameOf(slide, deck)} has no alternative text. Right-click it, choose View Alt Text, and say what it shows.`;
    return EMPTY_ALT.test(alt.trim()) || wordsIn(alt) < WORDS_IN_ALT ? `The alternative text of the ${is} on ${nameOf(slide, deck)} is "${alt.trim()}". Say what someone would learn from seeing it.` : [];
  };
  return fits.flatMap(problem);
}

export function checkSlideNumbers(deck: Deck): string[] {
  const without = deck.slides.slice(1).filter(({ numbered }) => !numbered).map((slide) => `${deck.slides.indexOf(slide) + 1}`);
  return without.length ? [`There is no number on slide ${inWords(without, "and")}. Choose Insert, Slide Number, tick Slide number, and Apply to All.`] : [];
}

export function checkNotes(deck: Deck, { slides, words }: Of<"notes">): string[] {
  return slides.flatMap((title) => {
    const slide = deck.slides.find(has(title));
    if (!slide) return [noSlide(title)];
    const count = wordsIn(slide.notes);
    if (count === 0) return [`${nameOf(slide, deck)} has no notes. Write under the slide what you will say.`];
    return count < words ? [`The notes of ${nameOf(slide, deck)} have ${counted(count, "word")}. Write at least ${words}, in whole sentences.`] : [];
  });
}
