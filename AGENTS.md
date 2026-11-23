<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- The browser talks to FHIR only through the `/api/fhir/*` server route (`src/lib/fhir-proxy.ts`), which adds the Authorization header from server env — keeps the token out of the browser.
- The proxy rewrites absolute FHIR server URLs in responses to `/api/fhir` so paging links can be followed from the browser.
- Patient form rules and resource building live in `src/lib/patient.ts` with tests beside them — one place to change validation.
- Clinical data shaping (vitals by LOINC, conditions, medications) lives in `src/lib/clinical.ts` with tests beside it; components only render its rows.
- Patient details fetches client-side with React Query (keys under `["patients", ...]`) because the proxy is a relative URL unavailable during SSR; saving a patient invalidates every patient query.
- The vitals search also requests LOINC 85354-9 alongside 55284-4, since common servers (e.g. Synthea data) store blood pressure under the 85354-9 panel.
- When a change renames a button or changes a flow, update `docs/help/help.md` in the same branch (it is the in-app help at `/help` and `/tour`; `src/lib/help.test.tsx` fails on Markdown it can't render).
- No internal identifiers on clinic-facing screens: no FHIR ids, no request lines (`PUT Patient/…`), no LOINC/SNOMED codes outside the places that deliberately show them (the vital-sign chart captions). Patients are identified by name and MRN (`patientMrn` in `src/lib/patient.ts`); server messages go through `clinicMessage` in `src/lib/fhir-client.ts`.
