# Security Policy

## Local-First Guarantee

`pippy-factory` runs 100% locally with zero telemetry, zero external API calls, and no credential harvesting.

## Spec Lock Threat Model

`.pippy/spec.json` and `.pippy/spec.lock.json` protect project invariants and allowed state transitions against accidental or unauthorized agent modification. A SHA-256 tamper mismatch blocks factory progression with exit code `2` until a person reviews the change and runs `pippy spec lock` to re-lock the updated specification. Validation also runs on every read, so a hand-recomputed lock over a weakened spec is still refused.

## Reporting a Vulnerability

Please report security issues privately through GitHub Security Advisories on the project repository rather than opening a public issue with exploit details.
