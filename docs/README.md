# Phoenix documentation

Phoenix is a clinic EHR for a single-doctor outpatient clinic — Swasthya Clinic, Pondicherry — built on
FHIR R4 for the Medblocks FHIR challenge (submission 2026-12-02 ET, demo 2026-12-03).

| Document | What it answers |
|---|---|
| [requirements.md](requirements.md) | Who uses Phoenix, what they need, and what the challenge requires — with traceability to specs |
| [architecture.md](architecture.md) | How the system is put together: components, data flow, environments, front-end structure |
| [fhir-api.md](fhir-api.md) | Every FHIR interaction the app and scripts make; identifiers, tags, status models |
| [security.md](security.md) | Threat model, controls, known gaps, supply-chain policy |
| [operations.md](operations.md) | Environments, deploy flow, operator scripts, demo-day runbook, rollback |
| [decisions.md](decisions.md) | Architecture decision log (why things are the way they are) |
| [roadmap.md](roadmap.md) | Stages done and planned, what we have learned, backlog |
| [help/help.md](help/help.md) | The users' help, shown in the app at `/help` and `/tour` — keep it in step with the screens |
| [specs/](specs/) | One spec per stage, written by Claudio, implemented by Codio, with Codio's report at the end |
| [../CHANGELOG.md](../CHANGELOG.md) | What changed, per release |

## Keeping these current

Documentation is part of the definition of done. Every spec's work updates:

1. `CHANGELOG.md` — an entry under **Unreleased** (Added / Changed / Fixed / Security).
2. Any document above whose content the change makes untrue (new FHIR call → `fhir-api.md`; new script →
   `operations.md`; new trust boundary or secret → `security.md`; a real design choice → `decisions.md`).
3. `requirements.md` traceability, when a requirement is delivered.

At merge, the Operator turns **Unreleased** into a version heading (`## [0.5.0] — 2026-11-21`) and tags `main`
(`git tag v0.5.0 && git push github v0.5.0 && git push forgejo v0.5.0`).

Docs describe the system **as it is on `main`**, not as planned. Plans live in specs.
