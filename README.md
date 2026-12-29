# MCP Requester

**Developer tool** · Source under review

Track structured requests, responses and reports between local projects.

[Current scope](docs/STATUS.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## Try a small example

Start with [`samples/projects.json`](samples/projects.json).

Trace one request through a sample project, response and report. Check the project identity at each step. The packaged release also expects separate skills, compiled outputs and operator documents.

## Scope and data

This project specifies Node 24 and SQLite 3.51.3 or later. The full release check also requires skill and contract files outside this snapshot.

Use fictional inputs in a separate workspace. Keep credentials, personal data, exports and backups outside the checkout.

## Check the source

Use Node 24.18 or a compatible later 24.x release and npm. See [package scripts](package.json) for the available checks. Start in a clean checkout at the repository root.

```sh
npm ci --ignore-scripts
npm run check:public
```

Builds the core and adapters and runs the core suite with disposable SQLite fixtures. Host integration, release layout and native qualification remain separate. This command uses the checked-out source and its declared dependencies. It needs no additional repository access.

For a source check, build first and run the core tests. The full release verifier expects a separate release layout.

These checks cover selected components. See [validation boundaries](docs/STATUS.md) before using the results to assess a release.

## License

[Source-available evaluation](LICENSE) applies to the original project material. Third-party components retain their own terms.
