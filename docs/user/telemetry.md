# Privacy and diagnostics

Matter collects no usage data, sends no crash reports, and sends no relay connection traces.

## Outbound telemetry is off

Analytics, relay tracing, and mobile crash reporting are disabled in Matter across the server, web app, desktop app, and mobile apps.

- **Product usage events**: Disabled. Matter never sends usage events to `ingest.t3.codes` or any other analytics service.
- **Relay connection tracing**: Disabled. Matter never sends connection traces to Axiom or third-party trace collectors.
- **Mobile crash reporting**: Disabled. Crash reports are never uploaded automatically. To share a startup crash, copy the local report from **Settings → About → Diagnostics** and attach it to a GitHub issue.
- **Agent feedback**: Not uploaded. Local reports stay on your machine. To report a bug, open an issue on [GitHub](https://github.com/current/matter/issues).

## Optional host features that send data

- **Agent providers**: Prompts, responses, and files go directly from your host machine to the coding-agent providers you sign in to (such as Claude Code, Codex, or OpenCode).
- **Mobile notifications**: Turning on **Settings → Sharing & access → Publish agent activity** sends project and thread titles, model names, and turn status to your Matter Connect relay for [mobile notifications and live activities](./mobile-notifications.md). Turn it off on the host if you do not want that.

## Export diagnostics to your own OpenTelemetry receiver

You can still export local server diagnostics to your own OpenTelemetry collector. Open **Settings → Maintenance → Diagnostics** (per environment), enter your OTLP HTTP endpoints (for example, `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to verify connectivity.

`T3CODE_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` environment variables override saved settings (use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents for auth and protobuf). Saved endpoints are sent without headers (neither `T3CODE_OTLP_HEADERS` nor `OTEL_EXPORTER_OTLP_*HEADERS`). For a collector that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
