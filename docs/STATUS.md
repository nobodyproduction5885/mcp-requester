# MCP Requester · Current scope

Track structured requests, responses and reports between local projects.

This project specifies Node 24 and SQLite 3.51.3 or later. The full release check also requires skill and contract files outside this snapshot.

## Validation boundaries

Start with the [source instructions](../README.md) and the [example or implementation](../samples/projects.json). Compare the observed result with the expected behavior before relying on it.

For a source check, build first and run the core tests. The full release verifier expects a separate release layout.

Run `python scripts/check-public-source.py` with Python 3.10 or later for an offline link and inventory check. It does not install dependencies, start a service or validate application behavior.

## Test references

- [`tests/brief.test.mjs`](../tests/brief.test.mjs)
- [`tests/cli.test.mjs`](../tests/cli.test.mjs)
- [`tests/concurrency.test.mjs`](../tests/concurrency.test.mjs)

## Reporting results

Record the commit, operating system, tool versions, exact command and observed output. Distinguish source checks from interactive use, installation and release qualification. Mark checks that require unavailable inputs as unverified.

## Request lifecycle

Use two fictional projects in a separate sample store. Submit a request for the number of rows in a tiny fixture, return a response of three and create a report. Confirm that the report references that response and its original request. Compare a backup restored into a new directory before discarding either copy.

Run `npm run build` and `npm run test:core` before testing integrations. The full `npm run verify` also checks the assembled distribution, including skill assets. Keep real project mappings, credentials and databases out of shared samples.
