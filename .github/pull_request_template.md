## Summary

<!-- Briefly describe what this PR changes and why. -->

## Related Issue

<!-- Closes # -->

## Type of Change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor / performance improvement
- [ ] Documentation / CI / tooling

## Verification Checklist

- [ ] `npm run typecheck` passes
- [ ] `npm test` passes
- [ ] `npm run build` passes
- [ ] If `src/server/db/schema.ts` changed: added manual idempotent SQL migration in `src/server/db/migrate.ts`
- [ ] If UI strings changed: updated both `src/client/i18n/locales/es.json` and `en.json`
- [ ] If formulas, routes, tables, or Coach behavior changed: updated `docs/CONTEXT.md` and/or `docs/COMO_FUNCIONA_PETAO.md`
- [ ] If `wear/` changed: `./gradlew testDebugUnitTest` passes
