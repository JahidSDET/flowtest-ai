# ADR 001: Self-hosted per-client install with one Compose bundle

Status: accepted (M1)

FlowTest is installed on each client's own servers, so the client keeps its tests and data. One Docker Compose bundle runs staging and every client install; only `.env` differs. Client differences (branding, SMTP, license key, storage driver) are configuration, never forks. The data model keeps organizations so a hosted version stays possible later.
