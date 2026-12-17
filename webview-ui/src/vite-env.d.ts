/// <reference types="vite/client" />

/** False only in `pnpm build:release` (MODE=release): the bridge size probe is compiled out. */
declare const __CC3_PROBE__: boolean;

/** package.json's version, and whether this is `pnpm package:beta`'s build: `:help` names the build. */
declare const __CC3_VERSION__: string;
declare const __CC3_BETA__: boolean;
