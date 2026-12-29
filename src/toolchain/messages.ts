export type Diagnostic = { severity: "error" | "warning"; /** Counted from 1. */ line: number; column: number; message: string };

const COMPILER = /^(?<file>[^:\s]+):(?<line>\d+):(?<column>\d+): (?:fatal )?(?<severity>error|warning): (?<message>.*)$/;
const LINKER = /^ld\.lld: (?<severity>error|warning): (?<message>.*)$/;

/** The errors and warnings in what Clang and LLD printed, at their lines in `file`. One without a line there gets line 1. */
export function readMessages(messages: string, file: string): Diagnostic[] {
  const lines = messages.split("\n");
  const found: Diagnostic[] = [];
  lines.forEach((text, i) => {
    const compiler = COMPILER.exec(text)?.groups;
    const linker = LINKER.exec(text)?.groups;
    const severity = (compiler ?? linker)?.severity as Diagnostic["severity"];
    if (compiler) {
      const here = compiler.file === file;
      found.push({ severity, line: here ? Number(compiler.line) : 1, column: here ? Number(compiler.column) : 1, message: here ? compiler.message : `${compiler.file}: ${compiler.message}` });
    } else if (linker) {
      // LLD names the place that needed the symbol on the next line: ">>> referenced by main.c:12".
      const place = /^>>> referenced by ([^:]+):(\d+)/.exec(lines[i + 1] ?? "");
      found.push({ severity, line: place?.[1] === file ? Number(place[2]) : 1, column: 1, message: linker.message });
    }
  });
  return found;
}
