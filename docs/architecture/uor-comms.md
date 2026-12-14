# UOR Comms architecture

Observed source boundaries at `794ba49d90b048aced49a785f2560b7da1f07ba9`.

| Boundary | Canonical sources |
| --- | --- |
| Model | [app/src/Comms](../../app/src/Comms), [app/src/RoomKernel.lex.tex](../../app/src/RoomKernel.lex.tex) |
| Host and transport | [host](../../host), [host/test.mjs](../../host/test.mjs) |
| Evidence | [docs/STATUS.md](../../docs/STATUS.md), [docs/DESIGN.md](../../docs/DESIGN.md) |
| Claims | [model](../../model), [features](../../features), [crates/conformance](../../crates/conformance) |
| Publication | [site](../../site), [.github/workflows/pages.yml](../../.github/workflows/pages.yml) |
| Native acceptance | [Justfile](../../Justfile), [bootstrap](../../.github/workflows/bootstrap.yml), [VERIFICATION.md](../../VERIFICATION.md) |

Preserve the distinction between kernel proofs, host tests and unverified real-network, privacy and deployment claims. Generated claims remain source-owned. Accountable owner is NOT_ESTABLISHED; this map grants no release, publication or policy exception.
