# Deployment threat model

Protected assets include server-side provider credentials, the internal API token, session signing material, personal saved records and the provenance of published evidence. The web gateway, private API, OAuth redirect, exchange and provider HTTP clients, delivery callbacks and local volumes are separate boundaries.

An unauthenticated browser may try to read private data or cause a state change. In private-host mode every app path except sign-in and readiness requires a signed session, an approved email and secure cookies. Writes require the configured Origin. The separate API token protects internal REST and WebSocket calls. Keep the API off the public network.

A configured provider may be unavailable or untrusted. Outbound AI requests retain the existing endpoint checks, redirects policy, timeout and body constraints. Private-host mode disallows private AI destinations. Do not give AI providers, archive importers or notification services credentials they do not need.

The operating system and deployment operator remain trusted. A compromised account or server can access its own data. Rotate keys after a suspected exposure, revoke affected Google access, and secure backups. Public proxy rate limits, TLS, OAuth tenant configuration and restoration remain operator-controlled. The demo snapshot must be reviewed before publication.
