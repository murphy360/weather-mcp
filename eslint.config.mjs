// From murphy360/standards templates/eslint.config.mjs. The complexity limits come from
// node-lint, not here. Change a rule only with a reason written beside it.
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/", "node_modules/", "coverage/", ".standards/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
);
