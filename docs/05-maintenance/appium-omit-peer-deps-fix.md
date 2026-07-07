# Driver fails to load: `Cannot find module '@appium/logger'`

## Symptom

When the Appium server starts, the driver fails to load:

```
[Appium] Attempting to load driver novawindows2...
[Appium] Could not load driver 'novawindows2', so it will not be available.
         Error in loading the driver was: Cannot find module '@appium/logger'
Require stack:
- .../appium-novawindows2-driver/node_modules/@appium/support/build/lib/logging.js
- .../appium-novawindows2-driver/node_modules/@appium/base-driver/build/lib/index.js
- .../appium-novawindows2-driver/build/lib/driver.js
```

`appium driver list --installed` shows the driver as installed, but it never becomes available. Reinstalling, clearing the npm cache, or deleting `~/.appium/node_modules` does **not** help — a fresh `appium driver install` reproduces it every time (verified on a wiped machine with only Node + a fresh Appium).

## Root cause

Two things combine:

1. **Appium omits peer deps on install.** Appium 3's bootstrap (`node_modules/appium/build/lib/bootstrap/node-helpers.js`) sets `process.env.APPIUM_OMIT_PEER_DEPS = '1'` and wires `NODE_PATH` to Appium's own `node_modules`. `@appium/support`'s installer then runs:

   ```
   npm install --save-dev --omit=peer --save-exact --global-style --no-package-lock <driver> --json
   ```

   Under npm 11, `--omit=peer` **over-prunes**: it drops `@appium/logger` even though `@appium/logger` is a normal (non-peer) dependency of `@appium/support`. Isolation test: a plain `npm install` keeps `@appium/logger`; adding `--omit=peer` deletes it; `--global-style` alone is harmless. This behaviour is present in **every** Appium 3.x (3.0.0–3.5.x), so choosing a different Appium 3 version does not avoid it, and the driver's `appium` peer (`^3.x`) rules out Appium 2.

2. **The driver bundled `@appium/base-driver` and imported it directly.** By listing `@appium/base-driver` in `dependencies`, the install created a nested `@appium/support` whose transitive `@appium/logger` was the one `--omit=peer` dropped. And by importing `@appium/base-driver` as a bare scoped package, the driver relied on resolving it from a location Appium's `NODE_PATH` does not cover.

### Why bundling is wrong for Appium 3

Appium 3 **provides** `@appium/base-driver`, `@appium/support`, and `@appium/logger` to extensions at runtime via `NODE_PATH` (pointed at the directory that contains the `appium` package). Extensions are **not** meant to bundle them. `--omit=peer` is intentional — it stops each driver from installing duplicate copies. Because `NODE_PATH` points at the *parent* of the `appium` package, a bare `require('@appium/base-driver')` does not resolve (that package lives nested inside `appium`), but `require('appium/driver')` does — Appium ships a shim at `appium/driver.js`:

```js
// appium/driver.js
module.exports = require('@appium/base-driver'); // runs inside the appium package, where it resolves
```

The official drivers (e.g. `appium-windows-driver`) follow this: zero `@appium/*` runtime deps, import `appium/driver`, and load cleanly.

## The fix (two parts — package.json alone is not enough)

1. **`package.json`**
   - Remove `@appium/base-driver` and `@appium/logger` from `dependencies`.
   - Keep `@appium/base-driver` and `@appium/types` in `devDependencies`, and add `appium` there too, so the TypeScript build can resolve `appium/driver` and its types. (`appium` stays a `peerDependency` for runtime.)

2. **Imports** — change every `from '@appium/base-driver'` to `from 'appium/driver'` (this driver is CommonJS; ESM drivers use `'appium/driver.js'`). `@appium/support` was already imported as `appium/support`. `@appium/types` stays as-is — it is type-only and erased at build time, so it needs no runtime resolution.

At runtime the driver then resolves `@appium/base-driver`/`@appium/support`/`@appium/logger` from the running Appium via `NODE_PATH`, so all three are the single consistent set Appium ships.

## Verification

Published `1.1.23-test.1` under the `test` dist-tag, installed via `appium driver install --source=npm appium-novawindows2-driver@1.1.23-test.1`, started the server:

```
[Appium] NovaWindows2Driver has been successfully loaded in 0.178s
[Appium]   - novawindows2@1.1.23-test.1 (automationName 'NovaWindows2')
```

Note: `--source=local` is not a valid test — it symlinks the driver and runs build scripts, which does not represent the `--source=npm` module resolution.

## Interim workaround (no code change, older releases)

After `appium driver install`, run a full reconcile once:

```powershell
npm install --prefix "$env:USERPROFILE\.appium"
```

A plain `npm install` ignores `--omit=peer` and hoists `@appium/logger` to the top level, so the driver loads. This is what `appium driver uninstall` incidentally does (which is why uninstalling "heals" the tree but is slow). Not needed once the fix above is released.
