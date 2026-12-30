// The Career page's content, checked against everything on the site that can be finished.
import career from "../../content/career/career.yaml";
import { readCareer } from "../content/career.ts";
import { itemsIn } from "./site.ts";

export const CAREER = readCareer(career, new Set(itemsIn({ learn: {}, office: { done: [], sheets: {} }, sprint: [] }).keys()));
