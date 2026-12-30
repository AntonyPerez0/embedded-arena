// The drills as the page uses them: every file in content/drills/, checked, and the recorded pictures of the scope.
import traces from "../../content/drills/traces.json";
import { DRILL_KINDS, readDrills, type Drill, type DrillKind, type Picture } from "../content/drills.ts";

const files = import.meta.glob("../../content/drills/*.yaml", { eager: true, import: "default" });

export const KINDS = Object.keys(DRILL_KINDS) as DrillKind[];
export const DRILLS: Drill[] = Object.values(files).flatMap(readDrills);
export const PICTURES = traces as unknown as Record<string, Picture>;
