// npm run build: packs the add-on into dist/<name>-<version>.xpi (see scripts/lib/xpi.js).

import path from "node:path";
import { buildXpi, ROOT } from "./lib/xpi.js";

const { file, names } = await buildXpi();
console.log(`${path.relative(ROOT, file)} (${names.length} files)`);
