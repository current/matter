# Privacy

Matter collects no usage data.

The product analytics, relay connection traces and mobile crash reports that T3 Code sends are switched off in Matter on every client and on the server. There is no setting that turns them back on.

- **Startup crashes on the phone** stay on the phone. To share one, open **Settings → About → Diagnostics**, copy the report and add it to a [GitHub issue](https://github.com/current/matter/issues).
- **Logs** stay on the machine that runs Matter.
- **Agent feedback** is off too, and agents aren't offered a way to file reports. Reports saved by an earlier version stay on your computer; `t3 feedback list` shows them.

See also the [security policy](../../SECURITY.md) and the [license](../../LICENSE).

## What still leaves your machine

- **Your agents.** Prompts, replies and the files an agent reads go from your machine to the provider you signed in to, such as Anthropic or OpenAI. Their privacy terms apply.
- **Matter Connect.** If you sign in to reach your machine from elsewhere, a relay run by Matter's maintainer sets up the connection, and the traffic itself goes through a Cloudflare tunnel. Skip it if you connect over your own network or Tailscale.
- **Agent activity.** **Settings → Sharing & access → Publish agent activity** sends project and thread titles, model names and turn status to that relay for [mobile notifications](./remote-access.md#mobile-notifications). Turn it off on the machine that runs your agents.
- **Add-ons and tools you connect**, such as email, Slack or phone calls, talk to the service you connect them to.

## Send traces to your own collector

You can send a machine's traces to your own OpenTelemetry receiver. Open **Settings → Maintenance → Diagnostics**, choose the environment, enter the OTLP HTTP endpoints (for example `http://localhost:4318/v1/traces`), save and restart the server. **Test** checks the connection.

`T3CODE_OTLP_*_URL` and the standard `OTEL_EXPORTER_OTLP_*` variables override saved endpoints. Saved endpoints are sent without headers. For a collector that needs headers, use one of these pairs:

- `T3CODE_OTLP_*_URL` with `T3CODE_OTLP_HEADERS`
- `OTEL_EXPORTER_OTLP_ENDPOINT` or `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` with the matching `OTEL_EXPORTER_OTLP_HEADERS`

Set `T3CODE_OTLP_PROTOCOL=http/protobuf` for protobuf.
