# Contributing to Hyparvisor

Thank you for your interest in Hyparvisor. Bug reports, ideas and pull requests are welcome.

## Before you start

- **Bugs and ideas:** open an issue. Describe what you did, what you expected and what happened, with the version of Hyparvisor from *System → About this host*.
- **Security problems:** do not open a public issue. Report them privately through *Security → Report a vulnerability*, see [Security](README.md#security).
- **Larger changes:** open an issue first, so we can agree on the approach before you spend time on it.

## Contributor License Agreement

Hyparvisor is free software under the [GNU Affero General Public License v3](LICENSE). Its maintainer also offers it under commercial licenses, for those who cannot use the AGPL. To be able to do this with contributions too, every contributor accepts the [Contributor License Agreement](CLA.md) once:

- You keep the copyright in your contribution.
- You allow the maintainer to distribute it under the AGPL and under other licenses, including commercial ones.
- You confirm that you may submit the contribution, for example that your employer agrees.

On your first pull request, a bot asks you to accept it with a comment. A pull request can only be merged after that.

## Making a change

Hyparvisor runs on Arch Linux; see [Building](README.md#building) for the tools.

```
cd application
bun install --frozen-lockfile
bun run lint
bun run typecheck
(cd backend && bun test)
```

All four must pass; the CI checks them on every pull request.

- Keep a pull request to one topic, in small commits that each make sense on their own.
- Write commit messages that say what changes and why. Prefix them with `Frontend:` or `Backend:` when the change belongs to one side only.
- Add tests for logic in the backend where it is possible without a host, like the existing `*.test.ts` files.
- Scripts that run as root (`application/system/usr/lib/hyparvisor/scripts`) check every argument they get, since Hyparvisor calls them with sudo.
