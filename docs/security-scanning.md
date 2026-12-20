# Security scanning

This fork scans itself with free, open-source tools, plus the GitHub features that are free on
public repositories. No code is uploaded to a third party.

| What | Tool | Where it runs | Blocks a pull request |
| --- | --- | --- | --- |
| Secrets in any commit | gitleaks | `security.yml` | Yes |
| Known-vulnerable npm packages | OSV-Scanner over `package-lock.json` | `security.yml`, weekly too | Yes |
| Risky code patterns | Semgrep Community Edition (TypeScript, JavaScript, React, Node, Dockerfile rules) | `security.yml` | ERROR findings only |
| Workflow hardening | zizmor | `security.yml` | Fork-owned workflows only |
| Data-flow code scanning | CodeQL (free on public repositories) | `codeql.yml` | Shown under Security > Code scanning |
| Leaked tokens on push | GitHub secret scanning and push protection | Repository setting (on) | Push is refused |
| Vulnerable dependencies | Dependabot alerts and security updates | Repository setting | Opens fix pull requests |

## Run it yourself

```sh
node scripts/security-scan.mjs                 # every scanner
node scripts/security-scan.mjs deps secrets    # a subset
```

Each scanner uses its installed command, or else a pinned Docker image (zizmor through `uvx`).
The versions live only in `scripts/security-scan.mjs`.

## Accepting a finding

- **OSV-Scanner:** add an `[[IgnoredVulns]]` entry to `osv-scanner.toml` with a reason and an
  `ignoreUntil` date, so the acceptance expires and is looked at again.
- **gitleaks:** add an allowlist to `.gitleaks.toml` only for a proven false positive. Rotate a
  real secret first.
- **Semgrep:** add `// nosemgrep: <rule-id>` with a reason on the line.

## Why no self-hosted runner

The scans run on GitHub's runners only. This repository is public, so a self-hosted runner
attached to it could run code from anyone's pull request on that machine. If GitHub's runners
are unavailable, run the command above locally.

## Inherited workflows

The release and Pages workflows come from upstream and run only on tag pushes, manual dispatch,
or pushes to `docs/`. zizmor lists their findings (unpinned actions, broad permissions, an input
interpolated into a shell step) without failing the check, so they stay identical to upstream.
Harden them here if the fork starts publishing its own releases.

## Accepted findings

- **Containers run as root** (Semgrep `missing-user`, both Dockerfiles). The API image runs
  `prisma migrate deploy` against a bind-mounted `./data` whose existing files are root-owned on
  the NAS, so moving to a non-root user needs a one-time ownership change there first. nginx
  already runs its workers as the `nginx` user. Revisit together with the NAS update script.
