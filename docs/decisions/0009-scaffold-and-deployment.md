# 0009: Scaffold and deployment choices

Context: first code session (2026-12-09). Task 2 needed a scaffold, CI and a deploy. Several choices could each be defended or questioned, so they are recorded once here instead of living only in the commit body.

Options and decision, per choice:

- Hand-written scaffold vs `create-next-app`: create-next-app is faster but would overwrite the existing README and pull in boilerplate (SVG assets, font wiring, its own eslint config) that the owner would then have to explain. Decision: hand-written, ~15 files, every one deliberate.
- Package manager: npm ships with Node and adds nothing to explain; pnpm is faster but is one more tool to defend. Decision: npm. `npm ci` in CI, never `npm install`.
- Node version: local machine runs Node 25, which is not LTS and is not supported by Vitest 5's engine range. Decision: pin 24 LTS in CI via `.nvmrc`; CI is the source of truth, local drift is tolerated rather than fought.
- ESLint major: 10 is current but eslint-config-next's nested plugins cap their peer at ^9 and every install printed an ERESOLVE wall. Decision: ^9, warning-free installs.
- TypeScript: 7.0.2 (the native rewrite) is current, but the Next toolchain is proven on 5.9. Decision: ~5.9.3; TS 7 becomes its own revisit task, not a scaffold-day beta.
- Docker database: part of task 2 as written, but there is no schema to run against it and Docker is not installed on the machine. Decision: deferred into task 3, where the first migration gives it something to do.
- Deploy gate: `push` to `main` deploys, and CI also runs on `pull_request`. Decision: no PR gate during the scaffold; direct pushes to the default branch. The PR gate earns its place at task 4, when auth makes a bad merge expensive.

Consequences: pushes to `main` deploy automatically, so nothing reaches `main` without CI having a chance to run - but nothing stops a red commit either, until the gate is added. Task 3 must start with Docker Desktop installed. The Docker/Neon/Prisma combination is now one task instead of half of two.
