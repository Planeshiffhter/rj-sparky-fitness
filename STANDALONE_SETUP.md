# rj-sparky-fitness standalone setup

This distribution builds the web app, backend and Garmin service from this repository. Exercise JSON, exercise images, announcements and Leaflet marker images are local. Registry packages, operating-system packages and container base images still require their normal registries during a fresh installation or build. Garmin synchronization and other enabled third-party integrations still contact their configured providers.

## Source and dependency pins

The application snapshot is based on `CodeWithCJ/SparkyFitness` commit `b8182561900a51723457f0519c03cbc98fbd90b1` on `main`. The source contains no inherited Git history or embedded repository metadata. See [vendor/MANIFEST.md](vendor/MANIFEST.md) for sources, exact commits and license checksums.

| Vendored repository               | Ref      | Commit                                     | Preserved legal file                                                      |
| --------------------------------- | -------- | ------------------------------------------ | ------------------------------------------------------------------------- |
| `yuhonas/free-exercise-db`        | `main`   | `1932bd844ae839ec2d9bcdc95be43f49636ee0d4` | `vendor/free-exercise-db/LICENSE.md` — Unlicense/public-domain dedication |
| `cyberjunky/python-garminconnect` | `0.3.20` | `3eee7a4db6c2242967aae1780b8839599ea7dcbb` | `vendor/python-garminconnect/LICENSE` — MIT                               |

The application legal file is [LICENSE](LICENSE), preserved with its original terms and copyright. Legal files inside the vendored repositories remain unchanged.

Only the two application Git dependencies above are vendored. Other application dependencies use the unchanged `pnpm-lock.yaml`, `patches/` and standard npm/pnpm or PyPI package resolution. `node_modules`, compiled application outputs, virtual environments and Python caches are not repository artifacts. The vendored exercise repository's own `dist/exercises.json` is its required source dataset, not an application build output. Exercise images are stored once in `vendor/free-exercise-db/exercises/`.

The optional Nix toolchain retains its GitHub flake inputs (`NixOS/nixpkgs` and `numtide/flake-utils`, pinned by `flake.lock`). These are toolchain inputs, not additional application Git dependencies. The Docker and normal pnpm/Python workflows do not invoke Nix.

## Docker startup

Use Docker Engine with the Compose v2 plugin, or Docker Desktop. From the repository root:

```sh
cp -n docker/.env.example docker/.env
```

Edit `docker/.env` before starting. Set these values for your own deployment; keep this file untracked:

| Variable                            | Value                                                                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SPARKY_FITNESS_DB_USER`            | Database owner, for example `sparky`; keep it consistent after the database is initialized.                                                      |
| `SPARKY_FITNESS_DB_PASSWORD`        | A strong, unique database password.                                                                                                              |
| `SPARKY_FITNESS_API_ENCRYPTION_KEY` | A stable 32-byte key encoded as **64 hexadecimal characters**.                                                                                   |
| `BETTER_AUTH_SECRET`                | A stable secret containing at least **32 decoded bytes**, encoded as Base64.                                                                     |
| `SPARKY_FITNESS_FRONTEND_URL`       | The exact browser origin, including scheme and port; for a local install, `http://localhost:3004`. Use your HTTPS origin behind a reverse proxy. |

Generate the encryption key with `openssl rand -hex 32`, and the auth secret with `openssl rand -base64 32`, then place each result in the appropriate local variable. Keep these values stable across restarts and backups: replacing them can make stored credentials or two-factor secrets unreadable. Do not commit `.env` files or generated secrets.

The default published frontend port is `3004`. Set `SPARKY_FITNESS_FRONTEND_PORT` and the origin together if changing it. Optional `SPARKY_FITNESS_APP_DB_USER`/`SPARKY_FITNESS_APP_DB_PASSWORD` can be configured for an externally managed database; otherwise the backend prepares its application role during startup.

```sh
docker compose -f docker/docker-compose.prod.yml config --quiet
docker compose -f docker/docker-compose.prod.yml up -d --build
docker compose -f docker/docker-compose.prod.yml ps
```

Compose resolves the build contexts relative to `docker/docker-compose.prod.yml`; `context: ..` is the repository root. All three application services have local build instructions and `rj-sparky-fitness-*:local` image names. No `codewithcj/*` application image is required. PostgreSQL uses a standard registry image.

Compose loads `docker/.env` from the project directory. If another `.env` in your current directory supplies different values, use an explicit `--env-file docker/.env` before `-f` in every command. The database, uploads and backup bind paths are relative to the Compose project directory unless you supply absolute paths. Preserve those persistent directories when upgrading; `down` does not erase bind-mounted data.

Check readiness through the frontend proxy:

```sh
curl --fail http://localhost:3004/api/health/ready
curl --fail http://localhost:3004/api/freeexercisedb/schema.json
```

On Windows, enable WSL 2 and Docker Desktop's WSL integration. Clone into the Linux filesystem inside WSL, run the commands in a WSL shell, and use `cp` there rather than Windows command-prompt syntax. Docker Desktop must have enough memory and disk space for the Node builds, PostgreSQL and local exercise images.

## Toolchains and native development

The Docker Node pin is **26.13.1** and the root `packageManager` pin is **pnpm 10.33.4**. Python packages require **Python 3.12 or newer**; the Garmin production image pins **Python 3.13.7**. Use the repository's package manager and frozen lockfile:

```sh
pnpm install --frozen-lockfile
pnpm --dir SparkyFitnessServer run validate
pnpm --dir SparkyFitnessServer test
pnpm --dir SparkyFitnessFrontend run validate
pnpm --dir SparkyFitnessFrontend run test:ci
pnpm --dir SparkyFitnessFrontend run build
```

The backend executes TypeScript through `tsx` rather than a separate emitted JavaScript build. Its package guide documents native startup with PostgreSQL and a repository-root `.env`: [SparkyFitnessServer/AGENTS.md](SparkyFitnessServer/AGENTS.md). The Docker deployment is the default complete-stack workflow. Optional integrations may need additional user-supplied credentials.

Install Garmin requirements **from the repository root**, because the local package requirement is relative to that working directory:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r SparkyFitnessGarmin/requirements.txt
.venv/bin/python -c "import garminconnect, fastapi, uvicorn; print('Garmin imports succeeded')"
```

The requirement `./vendor/python-garminconnect` installs the pinned local package; all its ordinary Python dependencies still come from PyPI. Docker copies that directory to `/app/vendor/python-garminconnect` and installs the same requirements from `/app`. No Git clone occurs in the Garmin Docker build.

## Local runtime assets and version checks

`FREE_EXERCISE_DB_PATH` optionally overrides the native dataset path, which otherwise resolves to this checkout's `vendor/free-exercise-db`. The backend image sets it to `/app/vendor/free-exercise-db`.

- `GET /api/freeexercisedb/schema.json` serves the local schema.
- `GET /api/freeexercisedb/images/<exerciseId>/<imageFileName>` serves local images.
- Existing `/api/uploads/exercises/...` and `/uploads/exercises/...` requests prefer user uploads, then resolve matching vendored images locally.
- Search reads `dist/exercises.json`; individual lookups read `exercises/<id>.json`. Imported exercises keep dataset-relative image paths, without copying the dataset to frontend public assets or upload storage.
- Announcements are read from local `announcement.md`; `ANNOUNCEMENT_PATH` can select another local file. The frontend also includes a clean `public/announcement.md`. Missing or inactive announcements produce an empty notice.
- Leaflet markers are the local `/leaflet/marker-icon.png`, `/leaflet/marker-icon-2x.png` and `/leaflet/marker-shadow.png` files copied from the Leaflet package. Map tile providers are separate from these local marker assets.

GitHub release checks are **off by default**. To explicitly enable fork update checks, set `SPARKY_FITNESS_ENABLE_VERSION_CHECK=true` on the backend and enable version checks in the admin settings. The only release API queried is `https://api.github.com/repos/Planeshiffhter/rj-sparky-fitness/releases/latest`. A missing release (404), an offline connection or a failed request falls back to the running version. The browser's repository-star query returns a local zero count without contacting GitHub.

## Runtime change map

| Purpose                                                      | Modified or added runtime files                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exercise filesystem reads and local image URLs               | `SparkyFitnessServer/integrations/freeexercisedb/FreeExerciseDBService.ts`                                                                                                                                                                                                                                |
| Public schema/image asset routes                             | `SparkyFitnessServer/routes/freeExerciseDBAssetRoutes.ts`, `SparkyFitnessServer/routes/freeExerciseDBRoutes.ts`                                                                                                                                                                                           |
| Existing upload-image fallback and public route declarations | `SparkyFitnessServer/SparkyFitnessServer.ts`                                                                                                                                                                                                                                                              |
| Import without duplicate image downloads                     | `SparkyFitnessServer/services/exerciseService.ts`                                                                                                                                                                                                                                                         |
| Frontend local schema request                                | `SparkyFitnessFrontend/src/api/Exercises/freeExerciseDB.ts`                                                                                                                                                                                                                                               |
| Local announcement and fork version behavior                 | `SparkyFitnessServer/services/announcementService.ts`, `SparkyFitnessServer/services/versionService.ts`, `SparkyFitnessFrontend/src/api/general.ts`, `announcement.md`, `SparkyFitnessFrontend/public/announcement.md`                                                                                    |
| Local Leaflet markers                                        | `SparkyFitnessFrontend/src/pages/Reports/ActivityReportMap.tsx`, `SparkyFitnessFrontend/public/leaflet/marker-icon.png`, `SparkyFitnessFrontend/public/leaflet/marker-icon-2x.png`, `SparkyFitnessFrontend/public/leaflet/marker-shadow.png`                                                              |
| Web identity and project links                               | `SparkyFitnessFrontend/src/layouts/MainLayout.tsx`, `SparkyFitnessFrontend/src/components/AboutDialog.tsx`, `SparkyFitnessFrontend/src/components/GitHubSponsorButton.tsx`, `SparkyFitnessFrontend/src/components/NewReleaseDialog.tsx`, `SparkyFitnessFrontend/src/pages/Settings/DevloperResources.tsx` |
| Mobile project links and identity                            | `SparkyFitnessMobile/src/screens/AboutScreen.tsx`, `SparkyFitnessMobile/src/components/PrivacyPolicyModal.tsx`                                                                                                                                                                                            |
| Local Garmin package installation                            | `SparkyFitnessGarmin/requirements.txt`, `start_garmin_microservice.sh`, `start_garmin_microservice.bat`, `vendor/python-garminconnect/`                                                                                                                                                                   |
| Production build wiring                                      | `docker/Dockerfile.backend`, `docker/Dockerfile.frontend`, `docker/Dockerfile.garmin_microservice`, `docker/docker-compose.prod.yml`, `.dockerignore`                                                                                                                                                     |

Repository documentation, README translations, app metadata, development Compose files, deployment templates and relevant assertions also carry the fork URLs and image/service names. Internal package/import names remain compatible. Legal attributions remain in their original files.

## CI behavior

All upstream workflow files are retained. Core `.github/workflows/ci-tests.yml` supports pushes to `main` and manual dispatch, uses `ubuntu-latest`, and caps `NODE_OPTIONS=--max-old-space-size=4096`. Its component jobs cover lint, typecheck, tests and builds as configured in that workflow; the Garmin job installs the vendored package. Supported artifact upload/download actions use `@v4`.

Release/tag creation, registry publishing, docs publishing, translation synchronization and upstream-only bots are guarded so a normal push in this fork cannot create releases/tags or publish upstream images. These retained jobs require the upstream repository guard or a deliberate manual workflow and configured credentials, as defined in each workflow. Do not assume a gated workflow ran: check the Actions result for the actual commit. This document describes configuration, not a claim that local or hosted checks have completed.

## Builds behind a trusted HTTPS proxy

TLS, package signatures and checksums stay enabled. If an HTTPS-inspecting development proxy requires an additional trusted CA, the production Dockerfiles accept the optional BuildKit secret `build_ca_bundle`. Supply a PEM trust bundle from your administrator; keep it outside the checkout. For example, add a private Compose override:

```yaml
secrets:
  build_ca_bundle:
    file: /absolute/path/to/trusted-ca-bundle.pem
services:
  rj-sparky-fitness-server:
    build:
      secrets: [build_ca_bundle]
  rj-sparky-fitness-frontend:
    build:
      secrets: [build_ca_bundle]
  rj-sparky-fitness-garmin:
    build:
      secrets: [build_ca_bundle]
```

Pass this file after the production Compose file using another `-f /absolute/path/to/private-ca-override.yml`. BuildKit mounts the secret only for the dependency commands; the trust bundle is not copied into the application image. Standard builds require no override. Native package managers can use their supported CA-bundle settings; never disable TLS verification to make a build pass.
