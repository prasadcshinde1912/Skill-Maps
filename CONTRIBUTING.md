# Contributing

Follow the [README](README.md) installation and checks. Use npm and retain one lockfile. Keep changes focused, respect provider terms and attribution, and document new configuration without values. Follow [SECURITY.md](SECURITY.md) before sharing changes.

Keep routine tests offline and deterministic. Run `npm run smoke` separately for rendering changes; it contacts OpenFreeMap and uses an explicitly synthetic device fix. Describe browser, viewport, permission state and any remaining device limitations. Check keyboard access, reduced motion, touch targets and cleanup. Update the checkpoint when scope or verification changes.
