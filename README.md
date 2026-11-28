# Avelios HackaTUM 2026 · Virtual Interview Patient

Interview a fictional patient in English and examine them using the supplied full-body GLB. Dialogue and examination share one session. The FastAPI backend runs with a local dialogue adapter and deterministic exam results, with no AI or speech credentials.

| Case ID | Patient | Encounter |
| --- | --- | --- |
| `wrist-fall` | Nora Weber | Acute right wrist pain after a fall |
| `ankle-twist` | Lena Ortiz | Left ankle twist with bilateral comparison |
| `shoulder-overhead` | Sam Idris | Right shoulder pain with overhead use |

## Run locally

Use Python 3.11 or later. Verification used Python 3.12.

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Open the Swagger UI at [localhost:8000/docs](http://127.0.0.1:8000/docs), or start an encounter from the terminal.

```sh
curl -s http://127.0.0.1:8000/api/v1/cases
curl -s http://127.0.0.1:8000/api/v1/sessions \
  -H 'Content-Type: application/json' \
  -d '{"case_id":"wrist-fall","case_version":1}'
```

Use one Uvicorn worker. Sessions are isolated in memory and disappear on server restart. Session IDs are opaque demo handles. Keep the API on loopback for local use. The server allows browser requests from `localhost` and `127.0.0.1` on ports 5173 and 3000 by default. Set `AVELIOS_CORS_ORIGINS` to a comma-separated origin list to override it.

## Verify

```sh
python -m pip install -r requirements-dev.txt
python -m pytest -q
python scripts/generate_patient.py --output /tmp/avelios-regenerated
for file in assets/*.glb assets/manifest.json; do
  cmp "$file" "/tmp/avelios-regenerated/${file##*/}" || exit 1
done
```

The tests start their own live Uvicorn server on a loopback port. Exam tests raycast the served GLB and submit the resulting coordinates to the API.

## Project files

- [Frontend handoff](docs/FRONTEND_HANDOFF.md) covers the API, camera presets, coordinate conversion, and reaction cues.
- [Implementation summary](docs/IMPLEMENTATION_SUMMARY.md) records verification, role-play comparisons, and mentor review.
- [Asset manifest](assets/manifest.json) provides the asset URL, version, checksum, camera presets, and CC0 provenance.
- `backend/cases/` and `backend/landmarks/` hold instructor case data and exam mappings. Treat these paths as private when serving an encounter.

The shipped GLBs are procedural exam proxies. The cases use authored fictional data and are intended for educational role-play. Clinical findings and landmark placement are flagged for Avelios mentor review.
