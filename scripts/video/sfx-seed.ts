// Download the Mixkit starter sounds (src/server/video/sfx.ts SFX_SEED, Mixkit free licence) into
// data/video/sfx and add them to the library. Skips files already there. Same as the Sounds page button.
//   bun scripts/video/sfx-seed.ts
import { seedSfx } from "../../src/server/video/sfx";

const r = await seedSfx((m) => console.log(m));
console.log(`sounds: ${r.added} downloaded, ${r.failed.length} failed${r.failed.length ? ` (${r.failed.join(", ")})` : ""}`);
