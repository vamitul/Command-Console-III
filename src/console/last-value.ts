import { parseCommand } from "./awaits";

/**
 * UXPSCRIPT does not give back a script's last value, so a last expression statement
 * becomes `return (<expression>);`. It stays on its line, so error lines do not
 * move.
 *
 * For the user's command only, never the init script.
 */
export function echoLastValue(source: string, ast = parseCommand(source)): string {
  if (ast === null) return source;
  const body = ast.body.filter((s) => s.type !== "EmptyStatement");
  const last = body[body.length - 1];
  // The engine echoes a lone expression itself (uxp-prelude.ts).
  if (body.length < 2 || last.type !== "ExpressionStatement" || !last.expression) return source;
  const { start, end } = last.expression;
  return (
    source.slice(0, last.start) +
    "return (" +
    source.slice(start, end) +
    ");" +
    source.slice(last.end)
  );
}
