import { Workbench } from "../components/Workbench";
import { useTitle } from "../lib/title";
import { patchBench, useStore } from "../state/store";
import { EXAMPLE } from "../worker/example.ts";

const LANGUAGES = { c: "C", cpp: "C++" } as const;

export default function Bench() {
  useTitle("Bench");
  const { board, code, language } = useStore((s) => s.bench);
  return (
    <Workbench
      id="bench"
      board={board}
      code={code}
      language={language}
      onBoard={(next) => patchBench({ board: next })}
      onCode={(text) => patchBench({ code: text })}
      header={
        <div className="row-between">
          <h1 className="h3">Bench</h1>
          <label className="bench-language">Language
            <select value={language} onChange={(e) => patchBench({ language: e.target.value as "c" | "cpp" })}>
              {Object.entries(LANGUAGES).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
          </label>
        </div>
      }
      actions={<button className="btn btn-sm btn-ghost" onClick={() => patchBench({ code: EXAMPLE, language: "c" })} disabled={code === EXAMPLE}>Blink example</button>}
    />
  );
}
