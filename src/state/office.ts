import type { Entries } from "../office/sheet.ts";

/** What the learner did on the Office page. Their files are not kept, only which tasks a file passed. */
export type Office = {
  /** The ids of the tasks that are done. */
  done: string[];
  /** What is in the spreadsheet of the page, by task. */
  sheets: Record<string, Entries>;
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The saved work without what is damaged. */
export function readOffice(saved: unknown): Office {
  const { done, sheets } = isObject(saved) ? saved : {};
  return {
    done: Array.isArray(done) ? done.filter((id) => typeof id === "string") : [],
    sheets: Object.fromEntries(
      Object.entries(isObject(sheets) ? sheets : {}).flatMap(([id, cells]) =>
        isObject(cells) ? [[id, Object.fromEntries(Object.entries(cells).filter(([cell, typed]) => /^[A-Z]{1,2}[1-9]\d?$/.test(cell) && typeof typed === "string")) as Entries]] : [],
      ),
    ),
  };
}

export const finish = (office: Office, id: string): Office => (office.done.includes(id) ? office : { ...office, done: [...office.done, id] });
/** Without `cells` the sheet is as the task gives it. */
export function keepSheet(office: Office, id: string, cells?: Entries): Office {
  const { [id]: _, ...others } = office.sheets;
  return { ...office, sheets: cells ? { ...others, [id]: cells } : others };
}
